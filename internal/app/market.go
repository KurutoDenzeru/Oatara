package app

// ASR market: open-weight speech models listed from the Hugging Face Hub.
// // sherpa-onnx families in the registry run the files.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Package-level vars so tests can point the hub at a local server.
var hubAPI = "https://huggingface.co/api/models"
var hubPage = "https://huggingface.co"

var openLicenses = []string{
	"mit", "apache-2.0", "bsd-3-clause", "bsd-2-clause", "cc-by-4.0", "cc-by-sa-4.0",
	"cc0-1.0", "isc", "mpl-2.0", "lgpl-3.0-only", "lgpl-3.0-or-later",
	"gpl-3.0-only", "gpl-3.0-or-later", "unlicense",
}

// AsrMarketModel is one browsable Hub repo.
type AsrMarketModel struct {
	ID                        string             `json:"id"`
	Author                    string             `json:"author"`
	Name                      string             `json:"name"`
	Downloads                 uint64             `json:"downloads"`
	Likes                     uint64             `json:"likes"`
	License                   string             `json:"license"`
	Library                   *string            `json:"library"`
	LastModified              *string            `json:"lastModified"`
	CreatedAt                 *string            `json:"createdAt"`
	TrendingScore             *float64           `json:"trendingScore"`
	URL                       string             `json:"url"`
	SizeBytes                 uint64             `json:"sizeBytes"`
	AvatarURL                 string             `json:"avatarUrl"`
	Runnable                  bool               `json:"runnable"`
	Languages                 []string           `json:"languages"`
	Engine                    string             `json:"engine"`
	BenchmarkWER              *float64           `json:"benchmarkWer,omitempty"`
	BenchmarkSpeed            *float64           `json:"benchmarkSpeed,omitempty"`
	BenchmarkModel            string             `json:"benchmarkModel,omitempty"`
	DisplayName               string             `json:"displayName,omitempty"`
	Description               string             `json:"description,omitempty"`
	Streaming                 bool               `json:"streaming,omitempty"`
	SupportsTranslation       bool               `json:"supportsTranslation,omitempty"`
	SupportsLanguageDetection bool               `json:"supportsLanguageDetection,omitempty"`
	SupportsTokenTimestamps   bool               `json:"supportsTokenTimestamps,omitempty"`
	BenchmarkAccuracy         map[string]float64 `json:"benchmarkAccuracy,omitempty"`
	BenchmarkSeconds          map[string]float64 `json:"benchmarkSeconds,omitempty"`
	Source                    string             `json:"source,omitempty"`
}

type hubSibling struct {
	Rfilename string  `json:"rfilename"`
	Size      *uint64 `json:"size"`
	Lfs       *struct {
		Size *uint64 `json:"size"`
	} `json:"lfs"`
}

type hubModel struct {
	ID            string          `json:"id"`
	Downloads     uint64          `json:"downloads"`
	Likes         uint64          `json:"likes"`
	Tags          []string        `json:"tags"`
	LibraryName   *string         `json:"library_name"`
	Gated         json.RawMessage `json:"gated"`
	LastModified  *string         `json:"lastModified"`
	CreatedAt     *string         `json:"createdAt"`
	TrendingScore *float64        `json:"trendingScore"`
	Siblings      []hubSibling    `json:"siblings"`
	CardData      *hubCardData    `json:"cardData"`
}

type hubCardData struct {
	Language []string `json:"language"`
}

func licenseOf(tags []string) string {
	for _, tag := range tags {
		license, ok := strings.CutPrefix(tag, "license:")
		if !ok {
			continue
		}
		for _, open := range openLicenses {
			if license == open {
				return license
			}
		}
	}
	return ""
}

func isGated(gated json.RawMessage) bool {
	if len(gated) == 0 || string(gated) == "null" {
		return false
	}
	var asBool bool
	if err := json.Unmarshal(gated, &asBool); err == nil {
		return asBool
	}
	return true
}

func hubBaseName(name string) string {
	name = strings.ToLower(name)
	if idx := strings.LastIndex(name, "/"); idx >= 0 {
		return name[idx+1:]
	}
	return name
}

func transformersWeightName(name string) bool {
	return strings.HasSuffix(name, ".safetensors") ||
		name == "pytorch_model.bin" ||
		(strings.HasPrefix(name, "pytorch_model-") && strings.HasSuffix(name, ".bin")) ||
		strings.HasSuffix(name, ".pt") ||
		strings.HasSuffix(name, ".pth") ||
		strings.HasSuffix(name, ".h5") ||
		strings.HasSuffix(name, ".msgpack")
}

func ggufModelName(name string) bool {
	return strings.HasSuffix(name, ".gguf") && !strings.Contains(name, "mmproj")
}

func nemoModelName(name string) bool {
	return strings.HasSuffix(name, ".nemo") || strings.HasSuffix(name, ".ckpt")
}

type hubFormats struct {
	ggml        bool
	gguf        bool
	nemo        bool
	ctranslate2 bool
	openvino    bool
	onnx        bool
	config      bool
	weights     bool
	safetensors bool
	export      bool
	hasTokens   bool
	onnxEncoder bool
	onnxDecoder bool
	onnxModel   bool
}

func detectHubFormats(siblings []hubSibling) hubFormats {
	var f hubFormats
	hasModelBin := false
	hasCT2Sidecar := false
	hasXML, hasBIN := false, false
	hasCoreML, hasTorchScript := false, false
	hasTFLite, hasQNN, hasNCNN, hasMNN, hasPaddle, hasTensorRT := false, false, false, false, false, false
	for _, sibling := range siblings {
		raw := strings.ToLower(sibling.Rfilename)
		name := hubBaseName(raw)
		if strings.HasSuffix(name, ".txt") && strings.Contains(name, "token") {
			f.hasTokens = true
		}
		if strings.HasPrefix(name, "ggml") && strings.HasSuffix(name, ".bin") {
			f.ggml = true
		}
		if name == "config.json" {
			f.config = true
		}
		if name == "model.bin" {
			hasModelBin = true
		}
		if strings.HasSuffix(name, ".json") && (strings.Contains(name, "tokenizer") || strings.Contains(name, "vocabulary")) {
			hasCT2Sidecar = true
		}
		if strings.HasSuffix(name, ".txt") && strings.Contains(name, "vocabulary") {
			hasCT2Sidecar = true
		}
		if strings.HasSuffix(name, ".xml") {
			hasXML = true
		}
		if strings.HasSuffix(name, ".bin") {
			hasBIN = true
		}
		if transformersWeightName(name) {
			f.weights = true
			if strings.HasSuffix(name, ".safetensors") {
				f.safetensors = true
			}
		}
		if ggufModelName(name) {
			f.gguf = true
		}
		if nemoModelName(name) {
			f.nemo = true
		}
		if strings.HasSuffix(name, ".onnx") {
			f.onnx = true
			if strings.Contains(name, "encoder") {
				f.onnxEncoder = true
			}
			if strings.Contains(name, "decoder") {
				f.onnxDecoder = true
			}
			if strings.Contains(name, "model") {
				f.onnxModel = true
			}
		}
		switch {
		case strings.Contains(raw, ".mlmodel") || strings.Contains(raw, ".mlpackage"):
			hasCoreML = true
		case strings.HasSuffix(name, ".pt") || strings.HasSuffix(name, ".pth"):
			hasTorchScript = true
		case strings.HasSuffix(name, ".tflite"):
			hasTFLite = true
		case strings.HasSuffix(name, ".qnn") || strings.Contains(raw, "qnn_context_binary"):
			hasQNN = true
		case strings.HasSuffix(name, ".param"):
			hasNCNN = true
		case strings.HasSuffix(name, ".mnn"):
			hasMNN = true
		case strings.HasSuffix(name, ".pdmodel") || strings.HasSuffix(name, ".pdiparams"):
			hasPaddle = true
		case strings.HasSuffix(name, ".engine") || strings.HasSuffix(name, ".plan") || strings.HasSuffix(name, ".trt"):
			hasTensorRT = true
		}
	}
	f.ctranslate2 = hasModelBin && hasCT2Sidecar && !hasQNN && !hasTensorRT && !hasNCNN && !hasMNN && !hasPaddle && !hasTFLite
	f.openvino = hasXML && hasBIN
	f.export = hasCoreML || hasTFLite || hasQNN || hasNCNN || hasMNN || hasPaddle || hasTensorRT || (hasTorchScript && !f.config)
	return f
}

func isRemoteAPIModel(model hubModel) bool {
	id := strings.ToLower(model.ID)
	for _, vendor := range []string{
		"assemblyai", "deepgram", "elevenlabs", "speechmatics", "soniox", "gladia",
		"bytedance-seed/seed-asr", "seed-asr", "seed_asr", "amazon/nova",
	} {
		if strings.Contains(id, vendor) {
			return true
		}
	}
	for _, tag := range model.Tags {
		switch strings.ToLower(tag) {
		case "remote", "api", "remote-api", "inference-api":
			return true
		}
	}
	return false
}

func isDiarizationModel(model hubModel) bool {
	id := strings.ToLower(model.ID)
	for _, hint := range []string{"diarization", "diarize", "pyannote", "speaker-segmentation"} {
		if strings.Contains(id, hint) {
			return true
		}
	}
	for _, tag := range model.Tags {
		lower := strings.ToLower(tag)
		if strings.Contains(lower, "diarization") || strings.Contains(lower, "speaker-diar") {
			return true
		}
	}
	return false
}

// marketRunnable reports whether one of Oatara's local engines can run this
// repo layout: sherpa-onnx, generic ONNX/OpenVINO, GGML, GGUF, NeMo,
// Transformers, or CTranslate2.
func marketRunnable(siblings []hubSibling) bool {
	f := detectHubFormats(siblings)
	if f.ggml || f.gguf || f.nemo || f.ctranslate2 {
		return true
	}
	if f.openvino && f.config {
		return true
	}
	if f.config && f.weights {
		return true
	}
	if f.onnx && f.config {
		return true
	}
	if !f.hasTokens {
		return false
	}
	return (f.onnxEncoder && f.onnxDecoder) || f.onnxModel
}

// marketFilesOnly lists recognized export, remote, and diarization repos
// even though Oatara has no local engine for them yet.
func marketFilesOnly(engine string) bool {
	switch engine {
	case "ONNX", "OpenVINO", "CTranslate2", "NeMo", "Export", "Remote API", "Diarization":
		return true
	}
	return false
}

// languagesOf reads Hub card metadata first, then language tags.
func languagesOf(model hubModel) []string {
	if model.CardData != nil && len(model.CardData.Language) > 0 {
		return model.CardData.Language
	}
	languages := []string{}
	for _, tag := range model.Tags {
		if language, ok := strings.CutPrefix(tag, "language:"); ok {
			languages = append(languages, language)
		}
	}
	return languages
}

// engineLabelOf names the weight format a repo ships. Related export
// formats collapse into Export so the market filter stays short.
func engineLabelOf(model hubModel) string {
	f := detectHubFormats(model.Siblings)
	switch {
	case f.ggml:
		return "GGML"
	case f.nemo:
		return "NeMo"
	case f.ctranslate2:
		return "CTranslate2"
	case f.gguf:
		return "GGUF"
	case f.openvino:
		return "OpenVINO"
	case isDiarizationModel(model) && !f.config:
		return "Diarization"
	case f.onnx:
		return "ONNX"
	case f.config && f.weights:
		return "Transformers"
	case f.export:
		return "Export"
	case f.safetensors:
		return "Safetensors"
	case isRemoteAPIModel(model):
		return "Remote API"
	default:
		return "Other"
	}
}

func toMarketModel(model hubModel) (AsrMarketModel, bool) {
	if isGated(model.Gated) {
		return AsrMarketModel{}, false
	}
	license := licenseOf(model.Tags)
	if license == "" && strings.HasPrefix(strings.ToLower(model.ID), "nvidia/") {
		for _, tag := range model.Tags {
			if tag == "license:other" {
				license = "other"
				break
			}
		}
	}
	if license == "" {
		return AsrMarketModel{}, false
	}
	author, name, found := strings.Cut(model.ID, "/")
	if !found {
		author = model.ID
		name = model.ID
	}
	var sizeBytes uint64
	for _, sibling := range model.Siblings {
		if sibling.Size != nil {
			sizeBytes += *sibling.Size
		} else if sibling.Lfs != nil && sibling.Lfs.Size != nil {
			sizeBytes += *sibling.Lfs.Size
		}
	}
	engine := engineLabelOf(model)
	if engine == "Transformers" && strings.Contains(strings.ToLower(model.ID), "mlx") {
		engine = "MLX"
	}
	converted := AsrMarketModel{
		ID:            model.ID,
		Author:        author,
		Name:          name,
		Downloads:     model.Downloads,
		Likes:         model.Likes,
		License:       license,
		LastModified:  model.LastModified,
		CreatedAt:     model.CreatedAt,
		TrendingScore: model.TrendingScore,
		Library:       model.LibraryName,
		URL:           hubPage + "/" + model.ID,
		SizeBytes:     sizeBytes,
		AvatarURL:     hubPage + "/api/avatars/" + author,
		Runnable:      marketRunnable(model.Siblings),
		Languages:     languagesOf(model),
		Engine:        engine,
		Source:        marketSourceHuggingFace,
	}
	applyCatalogMetadata(&converted)
	return converted, true
}

// applyCatalogMetadata copies the current catalog row onto a Hub model.
func applyCatalogMetadata(model *AsrMarketModel) {
	model.DisplayName = ""
	model.Description = ""
	model.Streaming = false
	model.SupportsTranslation = false
	model.SupportsLanguageDetection = false
	model.SupportsTokenTimestamps = false
	model.BenchmarkAccuracy = nil
	model.BenchmarkSeconds = nil
	catalog, ok := catalogForMarket(*model)
	if !ok {
		return
	}
	model.DisplayName = catalog.Name
	model.Description = catalog.Description
	model.Streaming = catalog.SupportsStreaming
	model.SupportsTranslation = catalog.SupportsTranslation
	model.SupportsLanguageDetection = catalog.SupportsLanguageDetection
	model.SupportsTokenTimestamps = catalog.SupportsTokenTimestamps
	model.BenchmarkAccuracy = catalogAccuracyMap(catalog)
	model.BenchmarkSeconds = catalogSecondsMap(catalog)
	// Market size is the repo file total. The catalog size is one quant or
	// component and would under-report other engines (for example a NeMo repo
	// showing its GGUF size).
}

func sortMarketTrending(models []AsrMarketModel) {
	sort.SliceStable(models, func(i, j int) bool {
		a, b := models[i].TrendingScore, models[j].TrendingScore
		if a == nil && b == nil {
			return false
		}
		if a == nil {
			return false
		}
		if b == nil {
			return true
		}
		return *a > *b
	})
}

var curatedMarketIDs = []string{
	"CohereLabs/cohere-transcribe-2.0",
	"CohereLabs/cohere-transcribe-arabic-07-2026",
	"CohereLabs/cohere-transcribe-2.0-nano",
	"CohereLabs/cohere-transcribe-03-2026",
	"nvidia/canary-180m-flash",
	"Qwen/Qwen3-ASR-1.7B",
	"mistralai/Voxtral-Mini-4B-Realtime-2602",
	"nvidia/parakeet-unified-en-0.6b",
	"nvidia/nemotron-3.5-asr-streaming-0.6b",
	"nvidia/parakeet-tdt-0.6b-v3",
	"nvidia/parakeet-tdt-0.6b-v2",
	"nvidia/canary-1b-v2",
	"nvidia/stt_en_fastconformer_transducer_large",
	"bobNight/parakeet-unified-en-0.6b-onnx",
	"handy-computer/cohere-transcribe-2.0-gguf",
	"handy-computer/cohere-transcribe-arabic-07-2026-gguf",
	"handy-computer/parakeet-ultra-gguf",
	"handy-computer/whisper-large-v3-gguf",
	"handy-computer/gigaam-v4-e2e-rnnt-gguf",
	"salesforce-sovereign-intelligence/SOV-Transcribe-1",
}

// FetchMarket lists trending open-weight ASR models from the Hub.
// Results come from the local cache when fresh. See market_cache.go.
func FetchMarket(query *string, root string) ([]AsrMarketModel, error) {
	return FetchMarketSource(marketSourceHuggingFace, query, root)
}

// FetchMarketSource lists open-weight ASR models from one market source.
func FetchMarketSource(source string, query *string, root string) ([]AsrMarketModel, error) {
	return fetchMarketCachedSource(normalizeMarketSource(source), query, root, false)
}

// fetchMarketFromHub makes the network calls. The cache wraps this.
func fetchMarketFromHub(query *string, root string) ([]AsrMarketModel, error) {
	client := &http.Client{Timeout: 120 * time.Second}
	params := url.Values{}
	params.Set("pipeline_tag", "automatic-speech-recognition")
	params.Set("limit", "1000")
	params.Set("full", "true")
	params.Set("blobs", "true")
	if query != nil && strings.TrimSpace(*query) != "" {
		params.Set("search", strings.TrimSpace(*query))
	}
	resp, err := client.Get(hubAPI + "?" + params.Encode())
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("Hub model listing failed with HTTP %s", resp.Status)
	}
	var models []hubModel
	if err := json.NewDecoder(resp.Body).Decode(&models); err != nil {
		return nil, err
	}
	market := []AsrMarketModel{}
	for _, model := range models {
		if converted, ok := toMarketModel(model); ok {
			market = append(market, converted)
		}
	}
	// Curated repos fetch per-model blobs too: the list endpoint omits file
	// sizes, and hardware fit needs the real weight footprint.
	seen := map[string]int{}
	for i, model := range market {
		seen[model.ID] = i
	}
	found := make([]*AsrMarketModel, len(curatedMarketIDs))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, id := range curatedMarketIDs {
		wg.Add(1)
		go func(index int, repo string) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			curatedResp, err := client.Get(hubAPI + "/" + repo + "?full=true&blobs=true")
			if err != nil {
				return
			}
			var model hubModel
			decodeErr := json.NewDecoder(curatedResp.Body).Decode(&model)
			curatedResp.Body.Close()
			if decodeErr != nil || curatedResp.StatusCode/100 != 2 {
				return
			}
			if converted, ok := toMarketModel(model); ok {
				found[index] = &converted
			}
		}(i, id)
	}
	wg.Wait()
	for _, model := range found {
		if model == nil {
			continue
		}
		if index, ok := seen[model.ID]; ok {
			market[index] = *model
		} else {
			seen[model.ID] = len(market)
			market = append(market, *model)
		}
	}
	downloaded := map[string]bool{}
	for _, id := range DownloadedMarketIDs(root) {
		downloaded[id] = true
	}
	kept := []AsrMarketModel{}
	for _, model := range market {
		if model.Runnable || marketFilesOnly(model.Engine) || downloaded[model.ID] {
			kept = append(kept, model)
		}
	}
	sortMarketTrending(kept)
	return kept, nil
}

// MarketDir returns the folder for one downloaded repo: market/<author>/<name>.
func MarketDir(root, id string) (string, error) {
	author, name, found := strings.Cut(id, "/")
	if !found {
		return "", fmt.Errorf("Invalid model id: %s", id)
	}
	for _, part := range []string{author, name} {
		if part == "" || part == "." || part == ".." || !isSafeRepoPart(part) {
			return "", fmt.Errorf("Invalid model id: %s", id)
		}
	}
	return filepath.Join(root, "market", author, name), nil
}

func isSafeRepoPart(part string) bool {
	for _, c := range part {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '.' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// DownloadedMarketIDs lists repo ids with files on disk, as author/name.
func DownloadedMarketIDs(root string) []string {
	ids := []string{}
	authors, err := os.ReadDir(filepath.Join(root, "market"))
	if err != nil {
		return ids
	}
	for _, author := range authors {
		if !author.IsDir() {
			continue
		}
		names, err := os.ReadDir(filepath.Join(root, "market", author.Name()))
		if err != nil {
			continue
		}
		for _, name := range names {
			if name.IsDir() {
				ids = append(ids, author.Name()+"/"+name.Name())
			}
		}
	}
	sort.Strings(ids)
	return ids
}

// RemoveMarketRepo deletes one downloaded repo folder.
func RemoveMarketRepo(root, id string) error {
	dir, err := MarketDir(root, id)
	if err != nil {
		return err
	}
	if fileExists(dir) {
		if err := os.RemoveAll(dir); err != nil {
			return err
		}
	}
	_ = os.Remove(filepath.Dir(dir))
	return nil
}

var (
	marketPaused    sync.Map // string -> *atomic.Bool
	marketCancelled sync.Map // string -> *atomic.Bool
)

// SetMarketPaused pauses or resumes one repo download.
func SetMarketPaused(id string, paused bool) {
	marketPausedFlag(id).Store(paused)
}

func marketPausedFlag(id string) *atomic.Bool {
	flag, _ := marketPaused.LoadOrStore(id, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

// SetMarketCancelled stops one repo download.
func SetMarketCancelled(id string, cancelled bool) {
	marketCancelledFlag(id).Store(cancelled)
}

func marketCancelledFlag(id string) *atomic.Bool {
	flag, _ := marketCancelled.LoadOrStore(id, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

type hubTreeEntry struct {
	Path string  `json:"path"`
	Size *uint64 `json:"size"`
	Lfs  *struct {
		Size *uint64 `json:"size"`
	} `json:"lfs"`
}

func repoSizes(client *http.Client, id string) map[string]uint64 {
	sizes := map[string]uint64{}
	resp, err := client.Get(hubAPI + "/" + id + "/tree/main?recursive=true")
	if err != nil {
		return sizes
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return sizes
	}
	var entries []hubTreeEntry
	if err := json.NewDecoder(resp.Body).Decode(&entries); err != nil {
		return sizes
	}
	for _, entry := range entries {
		if entry.Size != nil {
			sizes[entry.Path] = *entry.Size
		} else if entry.Lfs != nil && entry.Lfs.Size != nil {
			sizes[entry.Path] = *entry.Lfs.Size
		}
	}
	return sizes
}

func siblingSize(sibling hubSibling, sizes map[string]uint64) (uint64, bool) {
	if known, ok := sizes[sibling.Rfilename]; ok {
		return known, true
	}
	if sibling.Size != nil {
		return *sibling.Size, true
	}
	if sibling.Lfs != nil && sibling.Lfs.Size != nil {
		return *sibling.Lfs.Size, true
	}
	return 0, false
}

// safeRepoPath rejects paths that could escape a repository directory on
// any platform. Hub filenames use forward slashes, never backslashes.
func safeRepoPath(name string) bool {
	if name == "" || strings.Contains(name, "\\") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	cleaned := filepath.FromSlash(name)
	return !filepath.IsAbs(cleaned) && filepath.VolumeName(cleaned) == ""
}

// DownloadMarketRepo downloads every repo file (except test wavs) into
// the market folder, with pause support and byte progress.
func DownloadMarketRepo(root, id string, onProgress func(done, total uint64)) error {
	return DownloadMarketRepoSource(root, id, marketSourceHuggingFace, onProgress)
}

// DownloadMarketRepoSource downloads one repo from the selected market source.
func DownloadMarketRepoSource(root, id, source string, onProgress func(done, total uint64)) error {
	if normalizeMarketSource(source) == marketSourceModelScope {
		return DownloadModelScopeRepo(root, id, onProgress)
	}
	return downloadHuggingFaceRepo(root, id, onProgress)
}

func downloadHuggingFaceRepo(root, id string, onProgress func(done, total uint64)) error {
	dir, err := MarketDir(root, id)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 600 * time.Second}
	req, _ := http.NewRequest(http.MethodGet, hubAPI+"/"+id, nil)
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("Download failed with HTTP %s for %s", resp.Status, id)
	}
	var info hubModel
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return err
	}
	files := []hubSibling{}
	for _, sibling := range info.Siblings {
		if sibling.Rfilename == "" || strings.HasPrefix(sibling.Rfilename, "test_wavs/") || sibling.Rfilename == ".gitattributes" {
			continue
		}
		if safeRepoPath(sibling.Rfilename) {
			files = append(files, sibling)
		}
	}
	sizes := repoSizes(client, id)
	var total uint64
	for _, sibling := range files {
		if size, ok := siblingSize(sibling, sizes); ok {
			total += size
		}
	}
	var done uint64
	paused := marketPausedFlag(id)
	cancelled := marketCancelledFlag(id)
	cancelled.Store(false)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	defer func() {
		if cancelled.Load() {
			_ = os.RemoveAll(dir)
		}
	}()
	for _, sibling := range files {
		for paused.Load() {
			if cancelled.Load() {
				return ErrDownloadCancelled
			}
			time.Sleep(250 * time.Millisecond)
		}
		if cancelled.Load() {
			return ErrDownloadCancelled
		}
		target := filepath.Join(dir, sibling.Rfilename)
		if parent := filepath.Dir(target); parent != dir {
			if err := os.MkdirAll(parent, 0o755); err != nil {
				return err
			}
		}
		downloadURL := hubPage + "/" + id + "/resolve/main/" + sibling.Rfilename
		fileResp, err := client.Get(downloadURL)
		if err != nil {
			return err
		}
		if fileResp.StatusCode/100 != 2 {
			fileResp.Body.Close()
			return fmt.Errorf("Download failed with HTTP %s for %s", fileResp.Status, sibling.Rfilename)
		}
		if _, known := siblingSize(sibling, sizes); !known && fileResp.ContentLength > 0 {
			total += uint64(fileResp.ContentLength)
		}
		if onProgress != nil {
			onProgress(done, total)
		}
		file, err := os.Create(target)
		if err != nil {
			fileResp.Body.Close()
			return err
		}
		buf := make([]byte, 32*1024)
		var copyErr error
		for {
			for paused.Load() {
				if cancelled.Load() {
					copyErr = ErrDownloadCancelled
					break
				}
				time.Sleep(250 * time.Millisecond)
			}
			if copyErr != nil {
				break
			}
			if cancelled.Load() {
				copyErr = ErrDownloadCancelled
				break
			}
			n, readErr := fileResp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := file.Write(buf[:n]); writeErr != nil {
					copyErr = writeErr
					break
				}
				done += uint64(n)
				if onProgress != nil {
					onProgress(done, total)
				}
			}
			if readErr == io.EOF {
				break
			}
			if readErr != nil {
				copyErr = readErr
				break
			}
		}
		file.Close()
		fileResp.Body.Close()
		if copyErr != nil {
			return copyErr
		}
	}
	if cancelled.Load() {
		return ErrDownloadCancelled
	}
	if onProgress != nil {
		finalTotal := total
		if done > finalTotal {
			finalTotal = done
		}
		onProgress(done, finalTotal)
	}
	return nil
}
