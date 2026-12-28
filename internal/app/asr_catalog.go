package app

// ASR benchmark catalog.
//
// The live source is Handy's catalog (handy-computer/models, MIT), which
// carries per-language accuracy and CPU/accelerated timings measured with
// transcribe.cpp on reference hardware. T3 Code's generated speech catalog
// is the fallback source, and asr_catalog.json is the offline snapshot.
// Oatara matches its Hub repos and sherpa families to these rows so
// recommendations use local timings instead of cloud API speeds.

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

//go:embed asr_catalog.json
var asrCatalogJSON []byte

var asrCatalogSources = []string{
	"https://raw.githubusercontent.com/handy-computer/models/main/packages/models/catalog.json",
	"https://raw.githubusercontent.com/pingdotgg/t3code/main/apps/server/src/speech/catalog.json",
}

var asrCatalogCacheTTL = 24 * time.Hour
var asrCatalogRetryTTL = time.Hour

type asrCatalogAccuracy struct {
	Grade        string  `json:"grade"`
	ErrorPercent float64 `json:"errorPercent"`
}

type asrCatalogBenchmark struct {
	Accuracy      map[string]asrCatalogAccuracy `json:"accuracy"`
	SecondsPer30s map[string]*float64           `json:"secondsPer30s"`
}

type asrCatalogModel struct {
	ID                        string               `json:"id"`
	Name                      string               `json:"name"`
	Description               string               `json:"description"`
	Size                      uint64               `json:"size"`
	License                   string               `json:"license"`
	Languages                 []string             `json:"languages"`
	Benchmark                 *asrCatalogBenchmark `json:"benchmark"`
	SupportsStreaming         bool                 `json:"supportsStreaming"`
	SupportsTranslation       bool                 `json:"supportsTranslation,omitempty"`
	SupportsLanguageDetection bool                 `json:"supportsLanguageDetection,omitempty"`
	SupportsTokenTimestamps   bool                 `json:"supportsTokenTimestamps,omitempty"`
}

type asrCatalogFile struct {
	Models []asrCatalogModel `json:"models"`
}

type asrCatalogEntry struct {
	model  asrCatalogModel
	text   string
	tokens map[string]bool
}

type handyCatalogFile struct {
	Models  []handyCatalogModel           `json:"models"`
	Results map[string]handyCatalogResult `json:"results"`
}

type handyCatalogModel struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Description  string   `json:"description"`
	Repository   string   `json:"repository"`
	License      string   `json:"license"`
	Role         string   `json:"role"`
	Quant        string   `json:"quant"`
	Languages    []string `json:"languages"`
	Capabilities struct {
		Streaming         bool `json:"streaming"`
		Translate         bool `json:"translate"`
		LanguageDetection bool `json:"languageDetection"`
		Timestamps        bool `json:"timestamps"`
	} `json:"capabilities"`
	TimestampGranularities []string `json:"timestampGranularities"`
	Files                  map[string]struct {
		Filename string `json:"filename"`
		Size     uint64 `json:"size"`
	} `json:"files"`
}

type handyCatalogResult struct {
	Accuracy map[string]struct {
		Error float64 `json:"error"`
	} `json:"accuracy"`
	Performance map[string]float64 `json:"performance"`
}

type asrCatalogCacheEntry struct {
	FetchedAt time.Time         `json:"fetchedAt"`
	Models    []asrCatalogModel `json:"models"`
}

var asrCatalogState struct {
	sync.RWMutex
	loaded    bool
	byID      map[string]asrCatalogModel
	entries   []asrCatalogEntry
	nextCheck time.Time
}

var asrCatalogFetchMu sync.Mutex

func setAsrCatalogLocked(models []asrCatalogModel) {
	byID := make(map[string]asrCatalogModel, len(models))
	entries := make([]asrCatalogEntry, 0, len(models))
	for _, model := range models {
		byID[model.ID] = model
		entries = append(entries, asrCatalogEntry{
			model:  model,
			text:   model.ID + " " + model.Name,
			tokens: catalogNameTokens(model),
		})
	}
	asrCatalogState.byID = byID
	asrCatalogState.entries = entries
	asrCatalogState.loaded = true
}

func loadEmbeddedAsrCatalogLocked() {
	var file asrCatalogFile
	if err := json.Unmarshal(asrCatalogJSON, &file); err != nil || len(file.Models) == 0 {
		return
	}
	setAsrCatalogLocked(file.Models)
}

func ensureEmbeddedAsrCatalog() {
	asrCatalogState.RLock()
	loaded := asrCatalogState.loaded
	asrCatalogState.RUnlock()
	if loaded {
		return
	}
	asrCatalogState.Lock()
	defer asrCatalogState.Unlock()
	if !asrCatalogState.loaded {
		loadEmbeddedAsrCatalogLocked()
	}
}

func catalogAccuracyGrade(errorPercent float64) string {
	if errorPercent >= 30 {
		return "F"
	}
	if errorPercent >= 20 {
		return "D"
	}
	step := math.Cbrt(2)
	for _, band := range []struct {
		letter string
		limit  float64
	}{{"A", 5}, {"B", 10}, {"C", 20}} {
		if errorPercent >= band.limit {
			continue
		}
		modifier := "-"
		if errorPercent < band.limit/(step*step) {
			modifier = "+"
		} else if errorPercent < band.limit/step {
			modifier = ""
		}
		return band.letter + modifier
	}
	return "F"
}

func convertHandyCatalog(data handyCatalogFile) []asrCatalogModel {
	models := make([]asrCatalogModel, 0, len(data.Models))
	for _, model := range data.Models {
		if model.Role != "asr" || model.Repository == "" {
			continue
		}
		if strings.Contains(strings.ToLower(model.License), "-nc") {
			continue
		}
		benchmark := &asrCatalogBenchmark{
			Accuracy:      map[string]asrCatalogAccuracy{},
			SecondsPer30s: map[string]*float64{},
		}
		result := data.Results[model.ID]
		for lang, cell := range result.Accuracy {
			if cell.Error <= 0 || math.IsNaN(cell.Error) || math.IsInf(cell.Error, 0) {
				continue
			}
			benchmark.Accuracy[strings.ToLower(lang)] = asrCatalogAccuracy{
				Grade:        catalogAccuracyGrade(cell.Error),
				ErrorPercent: cell.Error,
			}
		}
		for tier, xrt := range result.Performance {
			if xrt <= 0 || math.IsNaN(xrt) || math.IsInf(xrt, 0) {
				continue
			}
			seconds := asrDictationSeconds / xrt
			value := seconds
			benchmark.SecondsPer30s[strings.ToLower(tier)] = &value
		}
		var size uint64
		if file, ok := model.Files[model.Quant]; ok {
			size = file.Size
		} else {
			for _, file := range model.Files {
				if file.Size > 0 {
					size = file.Size
					break
				}
			}
		}
		tokenTimestamps := false
		for _, granularity := range model.TimestampGranularities {
			if strings.EqualFold(granularity, "token") {
				tokenTimestamps = true
				break
			}
		}
		models = append(models, asrCatalogModel{
			ID:                        model.Repository,
			Name:                      model.Name,
			Description:               model.Description,
			Size:                      size,
			License:                   model.License,
			Languages:                 model.Languages,
			Benchmark:                 benchmark,
			SupportsStreaming:         model.Capabilities.Streaming,
			SupportsTranslation:       model.Capabilities.Translate,
			SupportsLanguageDetection: model.Capabilities.LanguageDetection,
			SupportsTokenTimestamps:   tokenTimestamps,
		})
	}
	return models
}

func parseAsrCatalog(raw []byte) ([]asrCatalogModel, error) {
	var handy handyCatalogFile
	if err := json.Unmarshal(raw, &handy); err == nil && len(handy.Models) > 0 && len(handy.Results) > 0 {
		if models := convertHandyCatalog(handy); len(models) > 0 {
			return models, nil
		}
	}
	var file asrCatalogFile
	if err := json.Unmarshal(raw, &file); err != nil {
		return nil, err
	}
	if len(file.Models) == 0 {
		return nil, fmt.Errorf("empty ASR catalog")
	}
	return file.Models, nil
}

func fetchAsrCatalog() ([]asrCatalogModel, error) {
	client := &http.Client{Timeout: 5 * time.Second}
	var lastErr error
	for _, source := range asrCatalogSources {
		req, err := http.NewRequest(http.MethodGet, source, nil)
		if err != nil {
			lastErr = err
			continue
		}
		req.Header.Set("User-Agent", "Oatara/0.1")
		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
		resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode/100 != 2 {
			lastErr = fmt.Errorf("ASR catalog failed with HTTP %s", resp.Status)
			continue
		}
		models, parseErr := parseAsrCatalog(body)
		if parseErr != nil {
			lastErr = parseErr
			continue
		}
		return models, nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no ASR catalog source available")
	}
	return nil, lastErr
}

func asrCatalogCachePath(root string) string {
	return filepath.Join(root, "cache", "asr-catalog-v1.json")
}

func readAsrCatalogCache(root string) (asrCatalogCacheEntry, bool) {
	if root == "" {
		return asrCatalogCacheEntry{}, false
	}
	raw, err := os.ReadFile(asrCatalogCachePath(root))
	if err != nil {
		return asrCatalogCacheEntry{}, false
	}
	var entry asrCatalogCacheEntry
	if json.Unmarshal(raw, &entry) != nil || len(entry.Models) == 0 {
		return asrCatalogCacheEntry{}, false
	}
	return entry, true
}

func writeAsrCatalogCache(root string, models []asrCatalogModel, at time.Time) {
	if root == "" {
		return
	}
	raw, err := json.Marshal(asrCatalogCacheEntry{FetchedAt: at, Models: models})
	if err != nil {
		return
	}
	path := asrCatalogCachePath(root)
	if os.MkdirAll(filepath.Dir(path), 0o755) != nil {
		return
	}
	tmp := path + ".tmp"
	if os.WriteFile(tmp, raw, 0o644) != nil {
		return
	}
	_ = os.Rename(tmp, path)
}

// ensureAsrCatalog refreshes the catalog from upstream when the cache is
// stale. A failed refresh keeps the previous catalog and retries after an
// hour.
func ensureAsrCatalog(root string, force bool) {
	now := time.Now()
	asrCatalogState.RLock()
	ready := asrCatalogState.loaded && !force && now.Before(asrCatalogState.nextCheck)
	asrCatalogState.RUnlock()
	if ready {
		return
	}
	asrCatalogFetchMu.Lock()
	defer asrCatalogFetchMu.Unlock()
	asrCatalogState.RLock()
	ready = asrCatalogState.loaded && !force && now.Before(asrCatalogState.nextCheck)
	asrCatalogState.RUnlock()
	if ready {
		return
	}

	cached, hasCached := readAsrCatalogCache(root)
	if !force && hasCached {
		age := now.Sub(cached.FetchedAt)
		if age >= 0 && age < asrCatalogCacheTTL {
			asrCatalogState.Lock()
			setAsrCatalogLocked(cached.Models)
			asrCatalogState.nextCheck = cached.FetchedAt.Add(asrCatalogCacheTTL)
			asrCatalogState.Unlock()
			return
		}
	}

	models, err := fetchAsrCatalog()
	if err == nil && len(models) > 0 {
		asrCatalogState.Lock()
		setAsrCatalogLocked(models)
		asrCatalogState.nextCheck = now.Add(asrCatalogCacheTTL)
		asrCatalogState.Unlock()
		writeAsrCatalogCache(root, models, now)
		return
	}

	asrCatalogState.Lock()
	if hasCached {
		setAsrCatalogLocked(cached.Models)
	} else if !asrCatalogState.loaded {
		loadEmbeddedAsrCatalogLocked()
	}
	asrCatalogState.nextCheck = now.Add(asrCatalogRetryTTL)
	asrCatalogState.Unlock()
}

func asrCatalogByID(id string) (asrCatalogModel, bool) {
	ensureEmbeddedAsrCatalog()
	asrCatalogState.RLock()
	defer asrCatalogState.RUnlock()
	model, ok := asrCatalogState.byID[id]
	return model, ok
}

// familyCatalogIDs pins each sherpa-onnx family to the catalog row for the
// same model. Families without a row keep the leaderboard fallback.
var familyCatalogIDs = map[Family]string{
	FamilyParakeet:         "handy-computer/parakeet-tdt-0.6b-v3-gguf",
	FamilyParakeetV2:       "handy-computer/parakeet-tdt-0.6b-v2-gguf",
	FamilySenseVoice:       "handy-computer/SenseVoiceSmall-gguf",
	FamilyWhisper:          "handy-computer/whisper-small-gguf",
	FamilyWhisperMedium:    "handy-computer/whisper-medium-gguf",
	FamilyWhisperTiny:      "handy-computer/whisper-tiny-gguf",
	FamilyWhisperBase:      "handy-computer/whisper-base-gguf",
	FamilyWhisperLarge:     "handy-computer/whisper-large-v3-gguf",
	FamilyWhisperTurbo:     "handy-computer/whisper-large-v3-turbo-gguf",
	FamilyCohereTranscribe: "handy-computer/cohere-transcribe-03-2026-gguf",
	FamilyCohereNano:       "handy-computer/cohere-transcribe-2.0-nano-gguf",
	FamilyCanaryFlash:      "handy-computer/canary-180m-flash-gguf",
	FamilyMoonshineTiny:    "handy-computer/moonshine-tiny-gguf",
	FamilyQwen3Asr:         "handy-computer/Qwen3-ASR-0.6B-gguf",
}

func catalogForFamily(family Family) (asrCatalogModel, bool) {
	id, ok := familyCatalogIDs[family]
	if !ok {
		return asrCatalogModel{}, false
	}
	return asrCatalogByID(id)
}

var catalogLanguageAliases = map[string]string{
	"english": "en", "french": "fr", "german": "de", "spanish": "es",
	"italian": "it", "portuguese": "pt", "dutch": "nl", "russian": "ru",
	"chinese": "zh", "mandarin": "zh", "japanese": "ja", "korean": "ko",
	"arabic": "ar", "hindi": "hi", "vietnamese": "vi", "turkish": "tr",
	"polish": "pl", "ukrainian": "uk", "greek": "el",
}

// modelFormatTokens are repo-name words that do not change which model a
// file is: engine and quantization markers.
var modelFormatTokens = map[string]bool{
	"onnx": true, "gguf": true, "ggml": true, "mlx": true, "ct2": true,
	"ctranslate2": true, "openvino": true, "transformers": true,
	"safetensors": true, "fp16": true, "fp8": true,
}

func modelMatchIgnoreTokens(author string) map[string]bool {
	ignore := make(map[string]bool, len(modelFormatTokens)+4)
	for token := range modelFormatTokens {
		ignore[token] = true
	}
	for token := range benchmarkTokens(author) {
		ignore[token] = true
	}
	return ignore
}

func catalogNameTokens(model asrCatalogModel) map[string]bool {
	tokens := benchmarkTokens(model.Name + " " + model.ID)
	for word, code := range catalogLanguageAliases {
		if tokens[word] {
			delete(tokens, word)
			tokens[code] = true
		}
	}
	for token := range tokens {
		if token == "handy" || token == "computer" || token == "gguf" {
			delete(tokens, token)
		}
	}
	return tokens
}

func catalogMatchOverlap(entryText string, entry asrCatalogEntry, ignore map[string]bool) (float64, bool) {
	if !variantCompatible(entryText, entry.text) {
		return 0, false
	}
	entryTokens := benchmarkTokens(entryText)
	shared := 0
	familyMatch := false
	for token := range entryTokens {
		if entry.tokens[token] {
			shared++
			if benchmarkFamilyTokens[token] {
				familyMatch = true
			}
		} else if !ignore[token] {
			return 0, false
		}
	}
	if !familyMatch && !tokenSubset(entry.tokens, entryTokens) {
		return 0, false
	}
	if shared == 0 {
		return 0, false
	}
	return float64(shared) / float64(len(entry.tokens)), true
}

// marketAuthor returns the repo owner, falling back to the id prefix when
// the caller built an AsrMarketModel by hand.
func marketAuthor(model AsrMarketModel) string {
	if model.Author != "" {
		return model.Author
	}
	author, _, ok := strings.Cut(model.ID, "/")
	if ok {
		return author
	}
	return ""
}

// catalogForMarket finds the catalog row for one Hub repo.
func catalogForMarket(model AsrMarketModel) (asrCatalogModel, bool) {
	ensureEmbeddedAsrCatalog()
	author := marketAuthor(model)
	entryText := model.ID + " " + model.Name + " " + author
	ignore := modelMatchIgnoreTokens(author)
	asrCatalogState.RLock()
	defer asrCatalogState.RUnlock()
	bestOverlap := 0.0
	var best asrCatalogModel
	found := false
	for _, entry := range asrCatalogState.entries {
		overlap, ok := catalogMatchOverlap(entryText, entry, ignore)
		if !ok {
			continue
		}
		if !found || overlap > bestOverlap {
			best = entry.model
			bestOverlap = overlap
			found = true
		}
	}
	return best, found
}

// catalogErrorPercent returns the measured error percent for lang. A specific
// language must be measured; an empty language falls back to English, then to
// the geometric mean of the row's languages.
func catalogErrorPercent(model asrCatalogModel, lang string) (float64, bool) {
	if model.Benchmark == nil || len(model.Benchmark.Accuracy) == 0 {
		return 0, false
	}
	accuracy := model.Benchmark.Accuracy
	if lang != "" {
		if cell, ok := accuracy[lang]; ok && cell.ErrorPercent > 0 {
			return cell.ErrorPercent, true
		}
		if lang == "tl" {
			if cell, ok := accuracy["fil"]; ok && cell.ErrorPercent > 0 {
				return cell.ErrorPercent, true
			}
		}
		if lang == "fil" {
			if cell, ok := accuracy["tl"]; ok && cell.ErrorPercent > 0 {
				return cell.ErrorPercent, true
			}
		}
		return 0, false
	}
	if cell, ok := accuracy["en"]; ok && cell.ErrorPercent > 0 {
		return cell.ErrorPercent, true
	}
	sum, count := 0.0, 0
	for _, cell := range accuracy {
		if cell.ErrorPercent > 0 {
			sum += math.Log(cell.ErrorPercent)
			count++
		}
	}
	if count == 0 {
		return 0, false
	}
	return math.Exp(sum / float64(count)), true
}

func catalogSecondsPer30s(model asrCatalogModel, tier string) (float64, bool) {
	if model.Benchmark == nil || model.Benchmark.SecondsPer30s == nil {
		return 0, false
	}
	value := model.Benchmark.SecondsPer30s[tier]
	if value == nil || *value <= 0 || math.IsNaN(*value) || math.IsInf(*value, 0) {
		return 0, false
	}
	return *value, true
}

func catalogAccuracyMap(model asrCatalogModel) map[string]float64 {
	if model.Benchmark == nil || len(model.Benchmark.Accuracy) == 0 {
		return nil
	}
	out := make(map[string]float64, len(model.Benchmark.Accuracy))
	for lang, cell := range model.Benchmark.Accuracy {
		if cell.ErrorPercent > 0 {
			out[strings.ToLower(lang)] = cell.ErrorPercent
		}
	}
	return out
}

func catalogSecondsMap(model asrCatalogModel) map[string]float64 {
	if model.Benchmark == nil || len(model.Benchmark.SecondsPer30s) == 0 {
		return nil
	}
	out := map[string]float64{}
	for tier, value := range model.Benchmark.SecondsPer30s {
		if value != nil && *value > 0 {
			out[strings.ToLower(tier)] = *value
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
