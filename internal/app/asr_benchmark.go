package app

// Dynamic ASR recommendations: rank runnable Oatara models by the current
// Artificial Analysis non-streaming leaderboard, then by the live Hub catalog.

import (
	"encoding/json"
	"fmt"
	"html"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var aaAsrLeaderboardURL = "https://artificialanalysis.ai/speech-to-text/non-streaming"
var asrBenchmarkCacheTTL = 6 * time.Hour

// AsrBenchmark is one row from the public non-streaming leaderboard.
type AsrBenchmark struct {
	Model    string  `json:"model"`
	Provider string  `json:"provider"`
	WER      float64 `json:"wer"`
	Speed    float64 `json:"speed"`
	Price    string  `json:"price,omitempty"`
}

// AsrRecommendation points at the best currently available entry.
type AsrRecommendation struct {
	Kind        string          `json:"kind"`
	Family      string          `json:"family,omitempty"`
	MarketID    string          `json:"marketId,omitempty"`
	Title       string          `json:"title"`
	WER         float64         `json:"wer"`
	Speed       float64         `json:"speed"`
	Benchmark   string          `json:"benchmark,omitempty"`
	Language    string          `json:"language,omitempty"`
	Hardware    HardwareProfile `json:"hardware"`
	Fits        bool            `json:"fits"`
	MemoryBytes uint64          `json:"memoryBytes,omitempty"`
	Role        string          `json:"role,omitempty"`
}

type asrBenchmarkCacheEntry struct {
	FetchedAt  time.Time      `json:"fetchedAt"`
	Benchmarks []AsrBenchmark `json:"benchmarks"`
}

var asrBenchmarkCache = struct {
	sync.Mutex
	entries map[string]asrBenchmarkCacheEntry
}{
	entries: map[string]asrBenchmarkCacheEntry{},
}

var (
	benchmarkRowRE  = regexp.MustCompile(`(?is)<tr[^>]*>(.*?)</tr>`)
	benchmarkCellRE = regexp.MustCompile(`(?is)<td[^>]*>(.*?)</td>`)
	benchmarkTagRE  = regexp.MustCompile(`(?s)<[^>]*>`)
	benchmarkOpenRE = regexp.MustCompile(`(?s)\\"name\\":\\"([^"\\]+)\\",\\"shortName\\":\\"[^"\\]*\\",\\"highlighted\\":(?:true|false),\\"defaultSelected\\":(?:true|false),\\"openWeights\\":true,.*?\\"aaWerIndex\\":([0-9.]+)`)
)

func asrBenchmarkCachePath(root string) string {
	return filepath.Join(root, "cache", "asr-benchmarks-v2.json")
}

func cloneBenchmarks(in []AsrBenchmark) []AsrBenchmark {
	out := make([]AsrBenchmark, len(in))
	copy(out, in)
	return out
}

// FetchAsrBenchmarks returns the leaderboard from cache when fresh and falls
// back to a stale copy when the public page cannot be fetched.
func FetchAsrBenchmarks(root string, force bool) ([]AsrBenchmark, error) {
	key := aaAsrLeaderboardURL + "|" + root
	asrBenchmarkCache.Lock()
	defer asrBenchmarkCache.Unlock()

	entry, ok := asrBenchmarkCache.entries[key]
	if !ok {
		if raw, err := os.ReadFile(asrBenchmarkCachePath(root)); err == nil {
			var disk asrBenchmarkCacheEntry
			if json.Unmarshal(raw, &disk) == nil && len(disk.Benchmarks) > 0 {
				entry = disk
				ok = true
				asrBenchmarkCache.entries[key] = entry
			}
		}
	}
	if !force && ok && time.Since(entry.FetchedAt) >= 0 && time.Since(entry.FetchedAt) < asrBenchmarkCacheTTL {
		return cloneBenchmarks(entry.Benchmarks), nil
	}
	fresh, err := fetchAsrBenchmarks()
	if err != nil {
		if ok {
			return cloneBenchmarks(entry.Benchmarks), nil
		}
		return nil, err
	}
	entry = asrBenchmarkCacheEntry{FetchedAt: time.Now(), Benchmarks: fresh}
	asrBenchmarkCache.entries[key] = entry
	if root != "" {
		if raw, marshalErr := json.Marshal(entry); marshalErr == nil {
			path := asrBenchmarkCachePath(root)
			if mkErr := os.MkdirAll(filepath.Dir(path), 0o755); mkErr == nil {
				tmp := path + ".tmp"
				if writeErr := os.WriteFile(tmp, raw, 0o644); writeErr == nil {
					_ = os.Rename(tmp, path)
				}
			}
		}
	}
	return cloneBenchmarks(fresh), nil
}

func fetchAsrBenchmarks() ([]AsrBenchmark, error) {
	req, err := http.NewRequest(http.MethodGet, aaAsrLeaderboardURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Oatara/0.1")
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("ASR leaderboard failed with HTTP %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	rows := parseAsrBenchmarks(string(body))
	if len(rows) == 0 {
		return nil, fmt.Errorf("ASR leaderboard returned no benchmark rows")
	}
	return rows, nil
}

func cleanBenchmarkCell(raw string) string {
	text := benchmarkTagRE.ReplaceAllString(raw, " ")
	text = html.UnescapeString(text)
	return strings.Join(strings.Fields(text), " ")
}

// parseAsrBenchmarks reads the summary table rows: model, provider, whisper
// version, WER%, median speed factor, price. Dataset tables are skipped.
func parseAsrBenchmarks(raw string) []AsrBenchmark {
	rows := []AsrBenchmark{}
	seen := map[string]bool{}
	for _, rowMatch := range benchmarkRowRE.FindAllStringSubmatch(raw, -1) {
		cellMatches := benchmarkCellRE.FindAllStringSubmatch(rowMatch[1], -1)
		if len(cellMatches) < 6 {
			continue
		}
		cells := make([]string, len(cellMatches))
		for i, cell := range cellMatches {
			cells[i] = cleanBenchmarkCell(cell[1])
		}
		model, provider, werCell, speedCell, priceCell := cells[0], cells[1], cells[3], cells[4], cells[5]
		if model == "" || provider == "" || !strings.HasSuffix(werCell, "%") || !strings.HasPrefix(priceCell, "$") {
			continue
		}
		werValue, err := strconv.ParseFloat(strings.TrimSuffix(werCell, "%"), 64)
		if err != nil || werValue <= 0 || werValue >= 100 {
			continue
		}
		speed, err := strconv.ParseFloat(strings.ReplaceAll(speedCell, ",", ""), 64)
		if err != nil || speed <= 0 {
			continue
		}
		key := strings.ToLower(model + "|" + provider)
		if seen[key] {
			continue
		}
		seen[key] = true
		rows = append(rows, AsrBenchmark{
			Model:    model,
			Provider: provider,
			WER:      werValue / 100,
			Speed:    speed,
			Price:    priceCell,
		})
	}
	// The summary table omits some open-weight releases that only appear in
	// the embedded chart data (for example SOV-Transcribe-1). Keep them so a
	// new open model can become the recommendation without a code change.
	for _, match := range benchmarkOpenRE.FindAllStringSubmatch(raw, -1) {
		model := cleanBenchmarkCell(match[1])
		werValue, err := strconv.ParseFloat(match[2], 64)
		if model == "" || err != nil || werValue <= 0 || werValue >= 1 {
			continue
		}
		duplicate := false
		for _, existing := range rows {
			if strings.EqualFold(existing.Model, model) || strings.EqualFold(existing.Model, strings.Split(model, ",")[0]) {
				duplicate = true
				break
			}
		}
		if duplicate {
			continue
		}
		rows = append(rows, AsrBenchmark{
			Model: model,
			WER:   werValue,
		})
	}
	return rows
}

func benchmarkScore(b AsrBenchmark) float64 {
	accuracy := 1 - b.WER
	speed := math.Log1p(b.Speed) / math.Log1p(600)
	if speed > 1 {
		speed = 1
	}
	if speed < 0 {
		speed = 0
	}
	return accuracy + 0.02*speed
}

// Recommendation policy adapted from T3 Code's speech recommender: trade a
// small amount of accuracy for speed, prefer instant models, and keep fast
// and accurate alternatives within waiting budgets.
const (
	asrDictationSeconds       = 30.0
	asrSpeedTradeErrorShare   = 0.2
	asrErrorOffsetPercent     = 3.0
	asrInstantWaitSeconds     = 1.5
	asrOverallMaxWaitSeconds  = 5.0
	asrAccurateMaxWaitSeconds = 10.0
	asrMaxErrorPercent        = 20.0
	asrBadgeMaxErrorPercent   = 10.0
)

func benchmarkErrorPercent(b AsrBenchmark) float64 {
	return math.Max(0, b.WER*100)
}

// benchmarkWaitSeconds converts a speed factor into seconds needed for a
// 30-second dictation window. Missing speeds use the overall budget.
func benchmarkWaitSeconds(speed float64) float64 {
	if speed <= 0 || math.IsNaN(speed) || math.IsInf(speed, 0) {
		return asrOverallMaxWaitSeconds
	}
	return asrDictationSeconds / speed
}

func benchmarkCost(errorPercent, waitSeconds float64) float64 {
	if math.IsInf(waitSeconds, 1) || math.IsNaN(waitSeconds) {
		return math.Inf(1)
	}
	speedWeight := math.Log(1/(1-asrSpeedTradeErrorShare)) / math.Log(3)
	return math.Log(errorPercent+asrErrorOffsetPercent) +
		speedWeight*math.Log(math.Max(waitSeconds, asrInstantWaitSeconds))
}

func rawTokenSet(text string) map[string]bool {
	fields := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	})
	out := map[string]bool{}
	for _, field := range fields {
		if field != "" {
			out[field] = true
		}
	}
	return out
}

var asrSizeTokens = map[string]bool{
	"mini": true, "small": true, "medium": true, "large": true,
	"tiny": true, "base": true, "turbo": true, "nano": true,
	"lite": true, "flash": true, "pro": true, "ultra": true,
	"plus": true, "max": true,
}

func isVersionToken(token string) bool {
	return len(token) > 1 && token[0] == 'v' && token[1] >= '0' && token[1] <= '9'
}

func hasDigit(token string) bool {
	for _, r := range token {
		if r >= '0' && r <= '9' {
			return true
		}
	}
	return false
}

func tokenMapsIntersect(a, b map[string]bool) bool {
	for token := range a {
		if b[token] {
			return true
		}
	}
	return false
}

func tokenSubset(small, large map[string]bool) bool {
	if len(small) == 0 {
		return false
	}
	for token := range small {
		if !large[token] {
			return false
		}
	}
	return true
}

// variantCompatible rejects benchmark rows that describe a different model
// variant, such as Voxtral Mini Realtime matching Voxtral Small Transcribe.
func variantCompatible(entryText, benchmarkText string) bool {
	entry := rawTokenSet(entryText)
	benchmark := rawTokenSet(benchmarkText)
	entrySize, benchmarkSize := map[string]bool{}, map[string]bool{}
	entryVersion, benchmarkVersion := map[string]bool{}, map[string]bool{}
	entryNumber, benchmarkNumber := map[string]bool{}, map[string]bool{}
	for token := range entry {
		if asrSizeTokens[token] {
			entrySize[token] = true
		}
		if isVersionToken(token) {
			entryVersion[token] = true
		}
		if hasDigit(token) {
			entryNumber[token] = true
		}
	}
	for token := range benchmark {
		if asrSizeTokens[token] {
			benchmarkSize[token] = true
		}
		if isVersionToken(token) {
			benchmarkVersion[token] = true
		}
		if hasDigit(token) {
			benchmarkNumber[token] = true
		}
	}
	if len(entrySize) != len(benchmarkSize) {
		return false
	}
	for token := range entrySize {
		if !benchmarkSize[token] {
			return false
		}
	}
	if len(entryVersion) > 0 && len(benchmarkVersion) > 0 && !tokenMapsIntersect(entryVersion, benchmarkVersion) {
		return false
	}
	entryRealtime := entry["realtime"] || entry["streaming"]
	benchmarkRealtime := benchmark["realtime"] || benchmark["streaming"]
	if entryRealtime != benchmarkRealtime {
		return false
	}
	if len(entryNumber) > 0 && len(benchmarkNumber) > 0 && !tokenMapsIntersect(entryNumber, benchmarkNumber) {
		return false
	}
	return true
}

func familyBenchmarkMatch(family Family, b AsrBenchmark) bool {
	name := strings.ToLower(b.Model + " " + b.Provider)
	has := func(part string) bool { return strings.Contains(name, part) }
	switch family {
	case FamilyParakeet:
		return has("parakeet") && !has("v2") && !has("unified")
	case FamilyParakeetV2:
		return has("parakeet") && has("v2") && !has("unified")
	case FamilyWhisper:
		return has("whisper") && has("small")
	case FamilyWhisperMedium:
		return has("whisper") && has("medium")
	case FamilyWhisperTiny:
		return has("whisper") && has("tiny")
	case FamilyWhisperBase:
		return has("whisper") && has("base")
	case FamilyWhisperLarge:
		return has("whisper") && has("large") && has("v3") && !has("turbo")
	case FamilyWhisperTurbo:
		return has("whisper") && has("turbo")
	case FamilyDistilWhisper:
		return has("distil") && has("whisper")
	case FamilyCohereTranscribe:
		return (has("cohere") || has("transcribe-03") || has("transcribe 03")) && !has("nano")
	case FamilyCohereNano:
		return (has("cohere") || has("transcribe")) && has("nano")
	case FamilyCanaryFlash:
		return has("canary") && (has("flash") || has("180m"))
	case FamilySenseVoice:
		return has("sensevoice")
	case FamilyMoonshineTiny:
		return has("moonshine") && has("tiny")
	case FamilyQwen3Asr:
		return has("qwen3") && has("asr")
	case FamilyParaformer:
		return has("paraformer")
	}
	return false
}

func bestBenchmarkForFamily(family Family, benchmarks []AsrBenchmark) (AsrBenchmark, bool) {
	var best AsrBenchmark
	found := false
	for _, b := range benchmarks {
		if !familyBenchmarkMatch(family, b) {
			continue
		}
		if !found || benchmarkScore(b) > benchmarkScore(best) {
			best = b
			found = true
		}
	}
	return best, found
}

var benchmarkStopTokens = map[string]bool{
	"ai": true, "the": true, "and": true, "for": true, "of": true,
	"transcribe": true, "transcription": true, "speech": true, "text": true,
	"asr": true, "stt": true, "model": true, "models": true, "audio": true,
	"open": true, "weights": true, "api": true, "by": true, "with": true,
	"large": true, "medium": true, "small": true, "mini": true, "base": true,
	"tiny": true, "turbo": true, "v1": true, "v2": true,
	"v3": true, "v4": true, "2bit": true, "4bit": true, "8bit": true,
	"16bit": true, "q2": true, "q3": true, "q4": true, "q5": true, "q6": true,
	"q8": true, "f16": true, "f32": true, "bf16": true, "int4": true, "int8": true,
}

var benchmarkFamilyTokens = map[string]bool{
	"whisper": true, "parakeet": true, "cohere": true, "canary": true,
	"voxtral": true, "qwen": true, "qwen3": true, "nemotron": true,
	"moonshine": true, "sensevoice": true, "wav2vec2": true, "w2vbert": true,
	"distil": true, "sov": true, "granite": true, "funasr": true, "moss": true,
	"gigaam": true, "medasr": true, "paraformer": true, "zipformer": true,
	"wenet": true, "dolphin": true, "omnilingual": true, "firered": true,
	"seed": true, "bark": true,
}

func benchmarkTokens(text string) map[string]bool {
	fields := strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	})
	out := map[string]bool{}
	for _, field := range fields {
		if field == "" || benchmarkStopTokens[field] {
			continue
		}
		out[field] = true
	}
	return out
}

func bestBenchmarkForMarket(model AsrMarketModel, benchmarks []AsrBenchmark) (AsrBenchmark, bool) {
	author := marketAuthor(model)
	entryText := model.ID + " " + model.Name + " " + author
	entryTokens := benchmarkTokens(entryText)
	ignore := modelMatchIgnoreTokens(author)
	var best AsrBenchmark
	bestOverlap := 0.0
	found := false
	for _, b := range benchmarks {
		benchmarkText := b.Model + " " + b.Provider
		if !variantCompatible(entryText, benchmarkText) {
			continue
		}
		bTokens := benchmarkTokens(benchmarkText)
		shared := 0
		familyMatch := false
		extra := false
		for token := range entryTokens {
			if bTokens[token] {
				shared++
				if benchmarkFamilyTokens[token] {
					familyMatch = true
				}
			} else if !ignore[token] {
				extra = true
				break
			}
		}
		if extra || (!familyMatch && !tokenSubset(bTokens, entryTokens)) {
			continue
		}
		if shared == 0 {
			continue
		}
		overlap := float64(shared) / float64(len(bTokens))
		if !found || overlap > bestOverlap || (overlap == bestOverlap && benchmarkScore(b) > benchmarkScore(best)) {
			best = b
			bestOverlap = overlap
			found = true
		}
	}
	return best, found
}

func marketSupportsLanguage(model AsrMarketModel, language string) bool {
	if language == "" || len(model.Languages) == 0 {
		return true
	}
	for _, raw := range model.Languages {
		code := strings.ToLower(strings.TrimSpace(raw))
		if code == language || (language == "fil" && code == "tl") || (language == "tl" && code == "fil") {
			return true
		}
	}
	return false
}

var (
	modelISODateRE   = regexp.MustCompile(`(?:^|[-_ ])(\d{4})-(\d{2})-(\d{2})(?:$|[-_ ])`)
	modelMonthYearRE = regexp.MustCompile(`(?:^|[-_ ])(\d{1,2})-(\d{4})(?:$|[-_ ])`)
	modelYearMonthRE = regexp.MustCompile(`(?:^|[-_ ])(\d{2})(\d{2})(?:$|[-_ ])`)
)

func modelReleaseTime(model AsrMarketModel) (time.Time, bool) {
	for _, raw := range []*string{model.CreatedAt, model.LastModified} {
		if raw == nil || strings.TrimSpace(*raw) == "" {
			continue
		}
		text := strings.TrimSpace(*raw)
		for _, layout := range []string{time.RFC3339, "2006-01-02"} {
			if parsed, err := time.Parse(layout, text); err == nil {
				return parsed, true
			}
		}
	}
	text := model.ID + " " + model.Name
	if match := modelISODateRE.FindStringSubmatch(text); len(match) == 4 {
		if parsed, err := time.Parse("2006-01-02", match[1]+"-"+match[2]+"-"+match[3]); err == nil {
			return parsed, true
		}
	}
	if match := modelMonthYearRE.FindStringSubmatch(text); len(match) == 3 {
		month, monthErr := strconv.Atoi(match[1])
		year, yearErr := strconv.Atoi(match[2])
		if monthErr == nil && yearErr == nil && month >= 1 && month <= 12 && year >= 2000 && year <= 2099 {
			return time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC), true
		}
	}
	if match := modelYearMonthRE.FindStringSubmatch(text); len(match) == 3 {
		year, yearErr := strconv.Atoi(match[1])
		month, monthErr := strconv.Atoi(match[2])
		if yearErr == nil && monthErr == nil && month >= 1 && month <= 12 {
			return time.Date(2000+year, time.Month(month), 1, 0, 0, 0, 0, time.UTC), true
		}
	}
	return time.Time{}, false
}

func modelRecencyCost(model AsrMarketModel, now time.Time) float64 {
	released, ok := modelReleaseTime(model)
	if !ok {
		return 0
	}
	months := now.Sub(released).Hours() / (24 * 30.4375)
	if months <= 6 {
		return 0
	}
	penalty := (months - 6) * 0.05
	if penalty > 0.6 {
		penalty = 0.6
	}
	if penalty < 0 {
		return 0
	}
	return penalty
}

var modelParamRE = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*([bm])(?:[^a-z0-9]|$)`)

// estimateMarketSizeBytes fills in a rough fp16 footprint when the Hub
// listing omits file sizes. Hardware fit needs a non-zero estimate.
func estimateMarketSizeBytes(model AsrMarketModel) uint64 {
	if model.SizeBytes > 0 {
		return model.SizeBytes
	}
	text := model.ID + " " + model.Name
	best := 0.0
	for _, match := range modelParamRE.FindAllStringSubmatch(text, -1) {
		params, err := strconv.ParseFloat(match[1], 64)
		if err != nil {
			continue
		}
		if strings.EqualFold(match[2], "m") {
			params /= 1000
		}
		if params > best {
			best = params
		}
	}
	if best <= 0 {
		return 0
	}
	bytesPerParam := 2.0
	lower := strings.ToLower(model.ID + " " + model.Name)
	switch {
	case strings.Contains(lower, "4bit") || strings.Contains(lower, "q4") || strings.Contains(lower, "int4"):
		bytesPerParam = 0.6
	case strings.Contains(lower, "8bit") || strings.Contains(lower, "q8") || strings.Contains(lower, "fp8") || strings.Contains(lower, "int8"):
		bytesPerParam = 1.1
	case strings.Contains(lower, "f32") || strings.Contains(lower, "fp32"):
		bytesPerParam = 4.0
	}
	return uint64(best * bytesPerParam * 1e9)
}

type asrCandidate struct {
	kind         string
	family       Family
	market       AsrMarketModel
	title        string
	engine       string
	sizeBytes    uint64
	benchmark    AsrBenchmark
	catalogID    string
	matched      bool
	fits         bool
	memoryBytes  uint64
	errorPercent float64
	waitSeconds  float64
	cost         float64
	role         string
}

// asrHardwareTier mirrors T3 Code's benchmark tiers: accelerated when the
// machine has a GPU/Metal/CUDA path, CPU otherwise. Unknown profiles use the
// reference GPU tier so recommendations still return the catalog's picks.
func asrHardwareTier(hardware HardwareProfile) string {
	if hardware.OS == "" || hardware.GPUAccelerated {
		return "accelerated"
	}
	return "cpu"
}

// catalogBenchmarkForCandidate replaces the leaderboard row with the catalog
// row's local accuracy and tier timing. It returns false when the catalog has
// no measurement for the language or tier.
func catalogBenchmarkForCandidate(candidate asrCandidate, lang, tier string, factor float64) (AsrBenchmark, string, bool) {
	var catalog asrCatalogModel
	var ok bool
	if candidate.kind == "family" {
		catalog, ok = catalogForFamily(candidate.family)
	} else {
		catalog, ok = catalogForMarket(candidate.market)
	}
	if !ok {
		return AsrBenchmark{}, "", false
	}
	errorPercent, ok := catalogErrorPercent(catalog, lang)
	if !ok {
		return AsrBenchmark{}, "", false
	}
	seconds, ok := catalogSecondsPer30s(catalog, tier)
	if !ok {
		return AsrBenchmark{}, "", false
	}
	wait := seconds / factor
	if wait <= 0 {
		return AsrBenchmark{}, "", false
	}
	return AsrBenchmark{
		Model: catalog.Name,
		WER:   errorPercent / 100,
		Speed: asrDictationSeconds / wait,
	}, catalog.ID, true
}

// RecommendAsrModel picks the best runnable entry for the language from the
// current benchmark and market data. It falls back to the language family when
// the leaderboard is unavailable.
func RecommendAsrModel(language string, market []AsrMarketModel, benchmarks []AsrBenchmark) *AsrRecommendation {
	return RecommendAsrModelForHardware(language, market, benchmarks, HardwareProfile{})
}

func recommendationFromCandidate(candidate asrCandidate, language string, hardware HardwareProfile) AsrRecommendation {
	return AsrRecommendation{
		Kind:        candidate.kind,
		Family:      string(candidate.family),
		MarketID:    candidate.market.ID,
		Title:       candidate.title,
		WER:         candidate.benchmark.WER,
		Speed:       candidate.benchmark.Speed,
		Benchmark:   candidate.benchmark.Model,
		Language:    language,
		Hardware:    hardware,
		Fits:        candidate.fits,
		MemoryBytes: candidate.memoryBytes,
		Role:        candidate.role,
	}
}

func scoredAsrCandidates(language string, market []AsrMarketModel, benchmarks []AsrBenchmark, hardware HardwareProfile) ([]asrCandidate, string) {
	lang := strings.ToLower(strings.TrimSpace(language))
	if lang == AutoLanguage {
		lang = ""
	}
	candidates := []asrCandidate{}
	for _, family := range allFamilies {
		if lang != "" && !Supports(family, lang) {
			continue
		}
		candidate := asrCandidate{
			kind:      "family",
			family:    family,
			title:     family.Label(),
			engine:    family.Engine(),
			sizeBytes: family.ArchiveSize(),
		}
		if b, ok := bestBenchmarkForFamily(family, benchmarks); ok {
			candidate.benchmark = b
			candidate.matched = true
		}
		candidates = append(candidates, candidate)
	}
	for _, model := range market {
		if !model.Runnable || !marketSupportsLanguage(model, lang) {
			continue
		}
		candidate := asrCandidate{
			kind:      "market",
			market:    model,
			title:     model.Name,
			engine:    model.Engine,
			sizeBytes: estimateMarketSizeBytes(model),
		}
		if b, ok := bestBenchmarkForMarket(model, benchmarks); ok {
			candidate.benchmark = b
			candidate.matched = true
		}
		candidates = append(candidates, candidate)
	}
	now := time.Now()
	tier := asrHardwareTier(hardware)
	scored := make([]asrCandidate, 0, len(candidates))
	for i := range candidates {
		candidate := candidates[i]
		factor := hardwareEngineFactor(candidate.engine, hardware)
		if factor <= 0 {
			continue
		}
		catalogMatched := false
		if b, catalogID, ok := catalogBenchmarkForCandidate(candidate, lang, tier, factor); ok {
			candidate.benchmark = b
			candidate.catalogID = catalogID
			catalogMatched = true
		} else if !candidate.matched {
			continue
		}
		candidate.fits, candidate.memoryBytes = hardwareFit(candidate.sizeBytes, hardware)
		candidate.errorPercent = benchmarkErrorPercent(candidate.benchmark)
		if catalogMatched {
			candidate.waitSeconds = benchmarkWaitSeconds(candidate.benchmark.Speed)
			candidate.cost = benchmarkCost(candidate.errorPercent, candidate.waitSeconds)
		} else {
			candidate.waitSeconds = benchmarkWaitSeconds(candidate.benchmark.Speed) / factor
			candidate.cost = benchmarkCost(candidate.errorPercent, candidate.waitSeconds)
			if candidate.kind == "market" {
				candidate.cost += modelRecencyCost(candidate.market, now)
			}
		}
		scored = append(scored, candidate)
	}
	sizeRank := func(candidate asrCandidate) uint64 {
		if candidate.sizeBytes == 0 {
			return ^uint64(0)
		}
		return candidate.sizeBytes
	}
	sort.SliceStable(scored, func(i, j int) bool {
		if scored[i].fits != scored[j].fits {
			return scored[i].fits
		}
		if scored[i].cost != scored[j].cost {
			return scored[i].cost < scored[j].cost
		}
		if scored[i].kind != scored[j].kind {
			return scored[i].kind == "family"
		}
		if sizeRank(scored[i]) != sizeRank(scored[j]) {
			return sizeRank(scored[i]) < sizeRank(scored[j])
		}
		return false
	})
	seen := map[string]bool{}
	unique := scored[:0]
	for _, candidate := range scored {
		key := strings.ToLower(strings.TrimSpace(candidate.benchmark.Model))
		if candidate.catalogID != "" {
			key = "catalog:" + candidate.catalogID
		}
		if key != "" {
			if seen[key] {
				continue
			}
			seen[key] = true
		}
		unique = append(unique, candidate)
	}
	return unique, lang
}

func fallbackRecommendation(language string, hardware HardwareProfile) AsrRecommendation {
	family := FamilyFor(language, nil)
	fits, memoryBytes := hardwareFit(family.ArchiveSize(), hardware)
	return AsrRecommendation{
		Kind:        "family",
		Family:      string(family),
		Title:       family.Label(),
		Language:    language,
		Hardware:    hardware,
		Fits:        fits,
		MemoryBytes: memoryBytes,
	}
}

func filterCandidates(items []asrCandidate, keep func(asrCandidate) bool) []asrCandidate {
	out := make([]asrCandidate, 0, len(items))
	for _, item := range items {
		if keep(item) {
			out = append(out, item)
		}
	}
	return out
}

func pickLowest(items []asrCandidate, less func(a, b asrCandidate) bool) (asrCandidate, bool) {
	if len(items) == 0 {
		return asrCandidate{}, false
	}
	best := items[0]
	for _, item := range items[1:] {
		if less(item, best) {
			best = item
		}
	}
	return best, true
}

func sameAsrCandidate(a, b asrCandidate) bool {
	return a.kind == b.kind && a.family == b.family && a.market.ID == b.market.ID
}

const asrRecommendationLimit = 15

// chooseAsrRecommendations ranks fitting models for Best Match. It returns
// up to limit options: the overall pick first, then the remaining options
// ordered by fit and cost. Every option carries a badge role; the fastest,
// most accurate, and smallest alternatives replace the default badge.
func chooseAsrRecommendations(scored []asrCandidate, limit int) []asrCandidate {
	if len(scored) == 0 {
		return nil
	}
	if limit <= 0 {
		limit = asrRecommendationLimit
	}
	pool := filterCandidates(scored, func(candidate asrCandidate) bool {
		return candidate.fits
	})
	if len(pool) == 0 {
		pool = scored
	}
	useful := filterCandidates(pool, func(candidate asrCandidate) bool {
		return candidate.errorPercent < asrMaxErrorPercent
	})
	if len(useful) == 0 {
		useful = pool
	}
	withinOverall := filterCandidates(useful, func(candidate asrCandidate) bool {
		return candidate.waitSeconds <= asrOverallMaxWaitSeconds
	})
	withinAccurate := filterCandidates(useful, func(candidate asrCandidate) bool {
		return candidate.waitSeconds <= asrAccurateMaxWaitSeconds
	})
	best, ok := pickLowest(withinOverall, func(a, b asrCandidate) bool {
		return a.cost < b.cost
	})
	if !ok {
		best, ok = pickLowest(withinAccurate, func(a, b asrCandidate) bool {
			return a.cost < b.cost
		})
	}
	if !ok {
		best, ok = pickLowest(useful, func(a, b asrCandidate) bool {
			return a.waitSeconds+a.errorPercent/1000 < b.waitSeconds+b.errorPercent/1000
		})
	}
	chosen := make([]asrCandidate, 0, limit)
	add := func(candidate asrCandidate) {
		if len(chosen) >= limit {
			return
		}
		for _, existing := range chosen {
			if sameAsrCandidate(existing, candidate) {
				return
			}
		}
		candidate.role = "recommended"
		chosen = append(chosen, candidate)
	}
	if ok {
		add(best)
	}
	for _, candidate := range useful {
		if len(chosen) >= limit {
			break
		}
		add(candidate)
	}
	for _, candidate := range scored {
		if len(chosen) >= limit {
			break
		}
		add(candidate)
	}
	if len(chosen) > 1 {
		used := map[int]bool{0: true}
		pick := func(role string, less func(a, b asrCandidate) bool, keep func(asrCandidate) bool) {
			find := func(applyKeep bool) int {
				index := -1
				for i := range chosen {
					if used[i] {
						continue
					}
					if applyKeep && keep != nil && !keep(chosen[i]) {
						continue
					}
					if index < 0 || less(chosen[i], chosen[index]) {
						index = i
					}
				}
				return index
			}
			index := find(true)
			if index < 0 {
				index = find(false)
			}
			if index >= 0 {
				chosen[index].role = role
				used[index] = true
			}
		}
		pick("fastest", func(a, b asrCandidate) bool {
			return a.waitSeconds < b.waitSeconds
		}, func(candidate asrCandidate) bool {
			return candidate.errorPercent < asrBadgeMaxErrorPercent
		})
		pick("accurate", func(a, b asrCandidate) bool {
			return a.errorPercent < b.errorPercent
		}, nil)
		hasSize := false
		for _, candidate := range chosen {
			if candidate.sizeBytes > 0 {
				hasSize = true
				break
			}
		}
		if hasSize {
			sizeOf := func(candidate asrCandidate) uint64 {
				if candidate.sizeBytes == 0 {
					return ^uint64(0)
				}
				return candidate.sizeBytes
			}
			pick("smallest", func(a, b asrCandidate) bool {
				return sizeOf(a) < sizeOf(b)
			}, nil)
		}
		ordered := make([]asrCandidate, 0, len(chosen))
		appendUnique := func(candidate asrCandidate) {
			for _, existing := range ordered {
				if sameAsrCandidate(existing, candidate) {
					return
				}
			}
			ordered = append(ordered, candidate)
		}
		appendUnique(chosen[0])
		for _, role := range []string{"fastest", "accurate", "smallest"} {
			for _, candidate := range chosen[1:] {
				if candidate.role == role {
					appendUnique(candidate)
					break
				}
			}
		}
		for _, candidate := range chosen {
			appendUnique(candidate)
		}
		chosen = ordered
	}
	return chosen
}

// RecommendAsrModelForHardware applies the local CPU, GPU, and memory limits
// before choosing a recommendation.
func RecommendAsrModelForHardware(language string, market []AsrMarketModel, benchmarks []AsrBenchmark, hardware HardwareProfile) *AsrRecommendation {
	scored, lang := scoredAsrCandidates(language, market, benchmarks, hardware)
	chosen := chooseAsrRecommendations(scored, 1)
	if len(chosen) == 0 {
		rec := fallbackRecommendation(lang, hardware)
		return &rec
	}
	rec := recommendationFromCandidate(chosen[0], lang, hardware)
	return &rec
}

// RecommendAsrModelsForHardware returns several ranked options for Best Match.
func RecommendAsrModelsForHardware(language string, market []AsrMarketModel, benchmarks []AsrBenchmark, hardware HardwareProfile, limit int) []AsrRecommendation {
	if limit <= 0 {
		limit = asrRecommendationLimit
	}
	scored, lang := scoredAsrCandidates(language, market, benchmarks, hardware)
	if len(scored) == 0 {
		return []AsrRecommendation{fallbackRecommendation(lang, hardware)}
	}
	chosen := chooseAsrRecommendations(scored, limit)
	out := make([]AsrRecommendation, 0, len(chosen))
	for _, candidate := range chosen {
		out = append(out, recommendationFromCandidate(candidate, lang, hardware))
	}
	return out
}
