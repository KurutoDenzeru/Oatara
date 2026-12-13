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
		t.Fatal("safetensors accepted")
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
}

func TestMarketListedKeepsRunnableOrDownloaded(t *testing.T) {
	model, _ := toMarketModel(hubModelFixture([]string{"license:mit"}, ""))
	empty := map[string]bool{}
	if marketListed(model, empty) {
		t.Fatal("non-runnable listed with nothing downloaded (fixture has no siblings)")
	}
	model.Runnable = true
	if !marketListed(model, empty) {
		t.Fatal("runnable not listed")
	}
	model.Runnable = false
	if !marketListed(model, map[string]bool{model.ID: true}) {
		t.Fatal("downloaded not listed")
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
