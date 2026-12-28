package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func hubModelFixture(tags []string, gated string) hubModel {
	trending := 12.0
	downloads := uint64(10)
	likes := uint64(2)
	country := "transformers"
	model := hubModel{
		ID: "openai/whisper-small", Downloads: downloads, Likes: likes,
		Tags: tags, LibraryName: &country, TrendingScore: &trending,
	}
	if gated != "" {
		model.Gated = json.RawMessage(gated)
	}
	return model
}

func TestMarketCatalogEnrichment(t *testing.T) {
	model := hubModelFixture([]string{"license:apache-2.0"}, "")
	model.ID = "CohereLabs/cohere-transcribe-2.0-nano"
	model.Siblings = []hubSibling{siblingFixture("model.safetensors"), siblingFixture("config.json")}
	converted, ok := toMarketModel(model)
	if !ok {
		t.Fatal("model rejected")
	}
	if converted.Description == "" {
		t.Fatal("description missing")
	}
	if converted.BenchmarkAccuracy["en"] <= 0 {
		t.Fatalf("accuracy = %v", converted.BenchmarkAccuracy)
	}
	if converted.BenchmarkSeconds["accelerated"] <= 0 {
		t.Fatalf("seconds = %v", converted.BenchmarkSeconds)
	}
}

func TestMarketOpenLicensePasses(t *testing.T) {
	model, ok := toMarketModel(hubModelFixture([]string{"license:mit"}, ""))
	if !ok {
		t.Fatal("open model rejected")
	}
	if model.License != "mit" || model.Author != "openai" || model.Name != "whisper-small" {
		t.Fatalf("model = %+v", model)
	}
	if model.AvatarURL != "https://huggingface.co/api/avatars/openai" {
		t.Fatalf("avatar = %s", model.AvatarURL)
	}
}

func TestMarketGatedAndUnknownLicenseStayOut(t *testing.T) {
	if _, ok := toMarketModel(hubModelFixture([]string{"license:mit"}, "true")); ok {
		t.Fatal("gated true listed")
	}
	if _, ok := toMarketModel(hubModelFixture([]string{"license:mit"}, `"auto"`)); ok {
		t.Fatal("gated auto listed")
	}
	if _, ok := toMarketModel(hubModelFixture([]string{"license:other"}, "")); ok {
		t.Fatal("unknown license listed")
	}
	if _, ok := toMarketModel(hubModelFixture([]string{}, "")); ok {
		t.Fatal("license-less model listed")
	}
}

func TestMarketTrendingSort(t *testing.T) {
	low, _ := toMarketModel(hubModelFixture([]string{"license:mit"}, ""))
	lowScore := 1.0
	low.TrendingScore = &lowScore
	high, _ := toMarketModel(hubModelFixture([]string{"license:mit"}, ""))
	highScore := 99.0
	high.TrendingScore = &highScore
	none, _ := toMarketModel(hubModelFixture([]string{"license:mit"}, ""))
	none.TrendingScore = nil
	models := []AsrMarketModel{low, none, high}
	sortMarketTrending(models)
	if models[0].TrendingScore == nil || *models[0].TrendingScore != 99 {
		t.Fatalf("first = %+v", models[0])
	}
	if models[2].TrendingScore != nil {
		t.Fatalf("missing score not last: %+v", models[2])
	}
}

func siblingFixture(name string) hubSibling {
	size := uint64(1)
	return hubSibling{Rfilename: name, Size: &size}
}

func TestMarketRunnableShapes(t *testing.T) {
	if !marketRunnable([]hubSibling{siblingFixture("encoder.onnx"), siblingFixture("decoder.onnx"), siblingFixture("tokens.txt")}) {
		t.Fatal("encoder/decoder/tokens rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("model.onnx"), siblingFixture("tokens.txt")}) {
		t.Fatal("model/tokens rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("ggml-tiny.bin")}) {
		t.Fatal("ggml rejected")
	}
	if marketRunnable([]hubSibling{siblingFixture("model.safetensors"), siblingFixture("tokenizer.json")}) {
		t.Fatal("safetensors without config accepted")
	}
	if !marketRunnable([]hubSibling{siblingFixture("config.json"), siblingFixture("model.safetensors")}) {
		t.Fatal("transformers safetensors rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("whisper-large-v3-q4_k_m.gguf")}) {
		t.Fatal("gguf rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("parakeet-unified-en-0.6b.nemo")}) {
		t.Fatal("nemo rejected")
	}
	if marketRunnable([]hubSibling{siblingFixture("encoder.onnx"), siblingFixture("decoder.onnx")}) {
		t.Fatal("tokenless onnx accepted")
	}
	if marketRunnable(nil) {
		t.Fatal("empty accepted")
	}
	// Nested ONNX exports count: the resolver scans one level down.
	if !marketRunnable([]hubSibling{siblingFixture("onnx/encoder.onnx"), siblingFixture("onnx/decoder.onnx"), siblingFixture("onnx/tokens.txt")}) {
		t.Fatal("nested onnx layout rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("model.bin"), siblingFixture("config.json"), siblingFixture("tokenizer.json")}) {
		t.Fatal("CTranslate2 repo rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("config.json"), siblingFixture("encoder_model.onnx"), siblingFixture("decoder_model.onnx")}) {
		t.Fatal("generic ONNX repo rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("config.json"), siblingFixture("openvino_encoder_model.xml"), siblingFixture("openvino_encoder_model.bin")}) {
		t.Fatal("OpenVINO repo rejected")
	}
	if !marketRunnable([]hubSibling{siblingFixture("model.ckpt")}) {
		t.Fatal("NeMo checkpoint rejected")
	}
	if marketRunnable([]hubSibling{siblingFixture("model.mlmodel")}) {
		t.Fatal("CoreML repo accepted as runnable")
	}
}

func TestMarketEngineLabelsForNewFormats(t *testing.T) {
	cases := []struct {
		id       string
		tags     []string
		files    []string
		engine   string
		runnable bool
	}{
		{
			id:       "Systran/faster-whisper-small",
			tags:     []string{"license:mit"},
			files:    []string{"model.bin", "config.json", "tokenizer.json"},
			engine:   "CTranslate2",
			runnable: true,
		},
		{
			id:       "openvino/whisper-small-int8-ov",
			tags:     []string{"license:apache-2.0"},
			files:    []string{"config.json", "openvino_encoder_model.xml", "openvino_encoder_model.bin"},
			engine:   "OpenVINO",
			runnable: true,
		},
		{
			id:       "onnx-community/whisper-small",
			tags:     []string{"license:mit"},
			files:    []string{"config.json", "onnx/encoder_model.onnx", "onnx/decoder_model_merged.onnx"},
			engine:   "ONNX",
			runnable: true,
		},
		{
			id:       "nvidia/parakeet-ckpt",
			tags:     []string{"license:cc-by-4.0"},
			files:    []string{"parakeet.ckpt"},
			engine:   "NeMo",
			runnable: true,
		},
		{
			id:       "apple/coreml-whisper-small",
			tags:     []string{"license:mit"},
			files:    []string{"Whisper.mlpackage/Data/model.mlmodel"},
			engine:   "Export",
			runnable: false,
		},
		{
			id:       "someone/torchscript-asr",
			tags:     []string{"license:mit"},
			files:    []string{"model.pt", "tokenizer.json"},
			engine:   "Export",
			runnable: false,
		},
		{
			id:       "someone/tflite-asr",
			tags:     []string{"license:mit"},
			files:    []string{"model.tflite"},
			engine:   "Export",
			runnable: false,
		},
		{
			id:       "deepgram/nova-3",
			tags:     []string{"license:mit"},
			files:    []string{"README.md"},
			engine:   "Remote API",
			runnable: false,
		},
		{
			id:       "pyannote/speaker-diarization-3.1",
			tags:     []string{"license:mit"},
			files:    []string{"config.yaml", "segmentation.onnx"},
			engine:   "Diarization",
			runnable: false,
		},
	}
	for _, tc := range cases {
		model := hubModelFixture(tc.tags, "")
		model.ID = tc.id
		model.Siblings = make([]hubSibling, 0, len(tc.files))
		for _, file := range tc.files {
			model.Siblings = append(model.Siblings, siblingFixture(file))
		}
		converted, ok := toMarketModel(model)
		if !ok {
			t.Fatalf("%s rejected", tc.id)
		}
		if converted.Engine != tc.engine || converted.Runnable != tc.runnable {
			t.Fatalf("%s: engine = %q runnable = %v, want %q %v", tc.id, converted.Engine, converted.Runnable, tc.engine, tc.runnable)
		}
	}
}

func TestFetchMarketListsFilesOnlyEngines(t *testing.T) {
	root := pointHubAt(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/models/") && r.URL.Path != "/api/models":
			w.WriteHeader(http.StatusNotFound)
		case r.URL.Path == "/api/models":
			fmt.Fprint(w, `[
				{"id":"deepgram/nova-3","downloads":5,"tags":["license:mit"],"siblings":[{"rfilename":"README.md"}]},
				{"id":"pyannote/speaker-diarization-3.1","downloads":4,"tags":["license:mit"],"siblings":[{"rfilename":"config.yaml"}]},
				{"id":"someone/tflite-asr","downloads":3,"tags":["license:mit"],"siblings":[{"rfilename":"model.tflite"}]},
				{"id":"a/safetensors-only","downloads":2,"tags":["license:mit"],"siblings":[{"rfilename":"model.safetensors"}]}
			]`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	models, err := FetchMarket(nil, root)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 3 {
		t.Fatalf("models = %+v", models)
	}
	for _, model := range models {
		if model.Runnable {
			t.Fatalf("%s should be files-only", model.ID)
		}
	}
}

func TestMarketDirValidation(t *testing.T) {
	root := t.TempDir()
	dir, err := MarketDir(root, "openai/whisper-small")
	if err != nil {
		t.Fatal(err)
	}
	if dir != filepath.Join(root, "market", "openai", "whisper-small") {
		t.Fatalf("dir = %s", dir)
	}
	for _, bad := range []string{"../escape", "a/../b", "/abs/path", "a/", ".", "a/b/c"} {
		if _, err := MarketDir(root, bad); err == nil {
			t.Fatalf("id %q accepted", bad)
		}
	}
}

func TestDownloadedIDsAndRemove(t *testing.T) {
	root := t.TempDir()
	repoDir := filepath.Join(root, "market", "openai", "whisper-small")
	if err := os.MkdirAll(repoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repoDir, "tokens.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	ids := DownloadedMarketIDs(root)
	if len(ids) != 1 || ids[0] != "openai/whisper-small" {
		t.Fatalf("ids = %v", ids)
	}
	if err := RemoveMarketRepo(root, "openai/whisper-small"); err != nil {
		t.Fatal(err)
	}
	if fileExists(repoDir) {
		t.Fatal("repo dir remains after remove")
	}
	if ids := DownloadedMarketIDs(root); len(ids) != 0 {
		t.Fatalf("ids after remove = %v", ids)
	}
}

func pointHubAt(t *testing.T, handler http.Handler) (root string) {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	oldAPI, oldPage := hubAPI, hubPage
	hubAPI = srv.URL + "/api/models"
	hubPage = srv.URL
	t.Cleanup(func() { hubAPI, hubPage = oldAPI, oldPage })
	return t.TempDir()
}

func TestFetchMarketFiltersAndSorts(t *testing.T) {
	root := pointHubAt(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/models/") && r.URL.Path != "/api/models":
			// Curated single-model fetches: 404 keeps them out quietly.
			w.WriteHeader(http.StatusNotFound)
		case r.URL.Path == "/api/models":
			fmt.Fprint(w, `[
				{"id":"a/safetensors-only","downloads":5,"tags":["license:mit"],"siblings":[{"rfilename":"model.safetensors"}]},
				{"id":"b/runnable","downloads":9,"trendingScore":50,"tags":["license:apache-2.0"],"siblings":[{"rfilename":"encoder.onnx"},{"rfilename":"decoder.onnx"},{"rfilename":"tokens.txt"}]},
				{"id":"c/gated","tags":["license:mit"],"gated":true,"siblings":[{"rfilename":"tokens.txt"}]},
				{"id":"d/other-license","tags":["license:other"],"siblings":[{"rfilename":"tokens.txt"}]}
			]`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	models, err := FetchMarket(nil, root)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "b/runnable" {
		t.Fatalf("models = %+v", models)
	}
}

func countingHubHandler(listCalls *atomic.Int32, fail *atomic.Bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/api/models/") && r.URL.Path != "/api/models":
			w.WriteHeader(http.StatusNotFound)
		case r.URL.Path == "/api/models":
			listCalls.Add(1)
			if fail.Load() {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			fmt.Fprint(w, `[
				{"id":"b/runnable","downloads":9,"trendingScore":50,"tags":["license:apache-2.0"],"siblings":[{"rfilename":"encoder.onnx"},{"rfilename":"decoder.onnx"},{"rfilename":"tokens.txt"}]}
			]`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	})
}

func TestFetchMarketCachesAndForces(t *testing.T) {
	var listCalls atomic.Int32
	var fail atomic.Bool
	root := pointHubAt(t, countingHubHandler(&listCalls, &fail))

	first, err := FetchMarket(nil, root)
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 1 || first[0].ID != "b/runnable" {
		t.Fatalf("first = %+v", first)
	}
	second, err := FetchMarket(nil, root)
	if err != nil {
		t.Fatal(err)
	}
	if len(second) != 1 {
		t.Fatalf("second = %+v", second)
	}
	if got := listCalls.Load(); got != 1 {
		t.Fatalf("list calls after two fetches = %d, want 1", got)
	}

	if _, err := fetchMarketCached(nil, root, true); err != nil {
		t.Fatal(err)
	}
	if got := listCalls.Load(); got != 2 {
		t.Fatalf("list calls after force = %d, want 2", got)
	}

	fail.Store(true)
	stale, err := fetchMarketCached(nil, root, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(stale) != 1 || stale[0].ID != "b/runnable" {
		t.Fatalf("stale = %+v, want the cached model", stale)
	}
}

func TestFetchMarketDiskCacheSurvivesMemoryClear(t *testing.T) {
	var listCalls atomic.Int32
	var fail atomic.Bool
	root := pointHubAt(t, countingHubHandler(&listCalls, &fail))

	if _, err := FetchMarket(nil, root); err != nil {
		t.Fatal(err)
	}
	marketCacheState.Lock()
	marketCacheState.mem = map[string]marketCacheEntry{}
	marketCacheState.Unlock()

	fail.Store(true)
	models, err := FetchMarket(nil, root)
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 || models[0].ID != "b/runnable" {
		t.Fatalf("models = %+v", models)
	}
	if got := listCalls.Load(); got != 1 {
		t.Fatalf("list calls = %d, want 1 (disk cache hit)", got)
	}
}

func TestMarketCacheSingleFileAndLegacyPrune(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "cache")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	legacy := filepath.Join(dir, "asr-market-v10-huggingface-e3b0c44298fc1c14.json")
	if err := os.WriteFile(legacy, []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	pruneLegacyCacheFiles(root)
	if _, err := os.Stat(legacy); !os.IsNotExist(err) {
		t.Fatalf("legacy cache still exists: %v", err)
	}

	hf := marketCacheEntry{FetchedAt: time.Now(), Models: []AsrMarketModel{{ID: "a/hf"}}}
	ms := marketCacheEntry{FetchedAt: time.Now(), Models: []AsrMarketModel{{ID: "b/ms"}}}
	saveMarketCacheDisk(root, marketSourceHuggingFace, "", hf)
	saveMarketCacheDisk(root, marketSourceModelScope, "", ms)

	files, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0].Name() != "asr-market.json" {
		t.Fatalf("cache files = %v, want only asr-market.json", files)
	}
	gotHF, ok := loadMarketCacheDisk(root, marketSourceHuggingFace, "")
	if !ok || len(gotHF.Models) != 1 || gotHF.Models[0].ID != "a/hf" {
		t.Fatalf("hf entry = %+v, ok = %v", gotHF, ok)
	}
	gotMS, ok := loadMarketCacheDisk(root, marketSourceModelScope, "")
	if !ok || len(gotMS.Models) != 1 || gotMS.Models[0].ID != "b/ms" {
		t.Fatalf("modelscope entry = %+v, ok = %v", gotMS, ok)
	}
}

func TestFetchMarketSharesInflightCall(t *testing.T) {
	var listCalls atomic.Int32
	var fail atomic.Bool
	root := pointHubAt(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/models":
			listCalls.Add(1)
			time.Sleep(50 * time.Millisecond)
			if fail.Load() {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			fmt.Fprint(w, `[{"id":"b/runnable","downloads":9,"tags":["license:apache-2.0"],"siblings":[{"rfilename":"encoder.onnx"},{"rfilename":"decoder.onnx"},{"rfilename":"tokens.txt"}]}]`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))

	var wg sync.WaitGroup
	errs := make([]error, 5)
	for i := range errs {
		wg.Add(1)
		go func(slot int) {
			defer wg.Done()
			_, errs[slot] = FetchMarket(nil, root)
		}(i)
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if got := listCalls.Load(); got != 1 {
		t.Fatalf("list calls = %d, want 1 shared call", got)
	}
}

func TestDownloadMarketRepo(t *testing.T) {
	root := pointHubAt(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/models/openai/whisper-small":
			fmt.Fprint(w, `{"id":"openai/whisper-small","siblings":[
				{"rfilename":"tokens.txt"},
				{"rfilename":"model.onnx"},
				{"rfilename":"test_wavs/a.wav"},
				{"rfilename":".gitattributes"}
			]}`)
		case r.URL.Path == "/api/models/openai/whisper-small/tree/main":
			fmt.Fprint(w, `[{"path":"tokens.txt","size":4},{"path":"model.onnx","size":6}]`)
		case r.URL.Path == "/openai/whisper-small/resolve/main/tokens.txt":
			fmt.Fprint(w, "tok!")
		case r.URL.Path == "/openai/whisper-small/resolve/main/model.onnx":
			fmt.Fprint(w, "onnx!!")
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	var lastDone, lastTotal uint64
	err := DownloadMarketRepo(root, "openai/whisper-small", func(done, total uint64) {
		lastDone, lastTotal = done, total
	})
	if err != nil {
		t.Fatal(err)
	}
	if lastDone != 10 || (lastTotal != 10 && lastTotal != 0) {
		t.Fatalf("progress = %d/%d, want 10 done", lastDone, lastTotal)
	}
	for name, want := range map[string]string{"tokens.txt": "tok!", "model.onnx": "onnx!!"} {
		data, err := os.ReadFile(filepath.Join(root, "market", "openai", "whisper-small", name))
		if err != nil {
			t.Fatal(err)
		}
		if string(data) != want {
			t.Fatalf("%s = %q", name, data)
		}
	}
	if fileExists(filepath.Join(root, "market", "openai", "whisper-small", "test_wavs", "a.wav")) {
		t.Fatal("test wav downloaded")
	}
	ids := DownloadedMarketIDs(root)
	if len(ids) != 1 {
		t.Fatalf("ids = %v", ids)
	}
}
