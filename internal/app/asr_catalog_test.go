package app

import (
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

const handyCatalogFixture = `{
  "models": [
    {
      "id": "cohere-transcribe-2.0",
      "name": "Cohere Transcribe 2",
      "description": "Most accurate multilingual model in 14 languages. Best with a GPU",
      "repository": "handy-computer/cohere-transcribe-2.0-gguf",
      "license": "apache-2.0",
      "role": "asr",
      "quant": "Q8_0",
      "languages": ["en", "fr"],
      "capabilities": {"streaming": false},
      "files": {"Q8_0": {"filename": "q8.gguf", "size": 2352361856}}
    },
    {
      "id": "vad",
      "name": "VAD",
      "repository": "handy-computer/vad",
      "license": "mit",
      "role": "vad",
      "files": {}
    }
  ],
  "results": {
    "cohere-transcribe-2.0": {
      "accuracy": {"en": {"error": 3.27, "ciLower": 2.88}},
      "performance": {"accelerated": 9.41, "cpu": 5.085}
    }
  }
}`

func resetAsrCatalogForTest(t *testing.T) {
	t.Helper()
	asrCatalogState.Lock()
	savedLoaded := asrCatalogState.loaded
	savedByID := asrCatalogState.byID
	savedEntries := asrCatalogState.entries
	savedNext := asrCatalogState.nextCheck
	asrCatalogState.loaded = false
	asrCatalogState.byID = nil
	asrCatalogState.entries = nil
	asrCatalogState.nextCheck = time.Time{}
	asrCatalogState.Unlock()
	oldSources := append([]string(nil), asrCatalogSources...)
	t.Cleanup(func() {
		asrCatalogState.Lock()
		asrCatalogState.loaded = savedLoaded
		asrCatalogState.byID = savedByID
		asrCatalogState.entries = savedEntries
		asrCatalogState.nextCheck = savedNext
		asrCatalogState.Unlock()
		asrCatalogSources = oldSources
	})
}

func TestParseHandyAsrCatalog(t *testing.T) {
	models, err := parseAsrCatalog([]byte(handyCatalogFixture))
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 1 {
		t.Fatalf("models = %d, want 1", len(models))
	}
	model := models[0]
	if model.ID != "handy-computer/cohere-transcribe-2.0-gguf" || model.Size != 2352361856 {
		t.Fatalf("model = %+v", model)
	}
	if model.Benchmark.Accuracy["en"].ErrorPercent != 3.27 || model.Benchmark.Accuracy["en"].Grade != "A" {
		t.Fatalf("accuracy = %+v", model.Benchmark.Accuracy)
	}
	if got := *model.Benchmark.SecondsPer30s["accelerated"]; math.Abs(got-30/9.41) > 1e-9 {
		t.Fatalf("accelerated = %v", got)
	}
	if got := *model.Benchmark.SecondsPer30s["cpu"]; math.Abs(got-30/5.085) > 1e-9 {
		t.Fatalf("cpu = %v", got)
	}
}

func TestParseT3AsrCatalog(t *testing.T) {
	models, err := parseAsrCatalog(asrCatalogJSON)
	if err != nil || len(models) < 20 {
		t.Fatalf("models = %d, err = %v", len(models), err)
	}
}

func TestEnsureAsrCatalogFetchesAndCaches(t *testing.T) {
	resetAsrCatalogForTest(t)
	root := t.TempDir()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		fmt.Fprint(w, handyCatalogFixture)
	}))
	asrCatalogSources = []string{srv.URL}

	ensureAsrCatalog(root, false)
	if calls.Load() != 1 {
		t.Fatalf("calls = %d, want 1", calls.Load())
	}
	if _, ok := asrCatalogByID("handy-computer/cohere-transcribe-2.0-gguf"); !ok {
		t.Fatal("fetched model missing")
	}

	asrCatalogState.Lock()
	asrCatalogState.loaded = false
	asrCatalogState.byID = nil
	asrCatalogState.entries = nil
	asrCatalogState.nextCheck = time.Time{}
	asrCatalogState.Unlock()
	ensureAsrCatalog(root, false)
	if calls.Load() != 1 {
		t.Fatalf("disk cache missed: calls = %d", calls.Load())
	}
	if _, ok := asrCatalogByID("handy-computer/cohere-transcribe-2.0-gguf"); !ok {
		t.Fatal("cached model missing")
	}

	srv.Close()
	ensureAsrCatalog(root, true)
	if calls.Load() != 1 {
		t.Fatalf("calls = %d after failed refresh, want 1", calls.Load())
	}
	if _, ok := asrCatalogByID("handy-computer/cohere-transcribe-2.0-gguf"); !ok {
		t.Fatal("failed refresh dropped the catalog")
	}
}

func TestEnsureAsrCatalogFallsBackToEmbedded(t *testing.T) {
	resetAsrCatalogForTest(t)
	asrCatalogSources = []string{"http://127.0.0.1:1/catalog.json"}
	ensureAsrCatalog(t.TempDir(), true)
	if _, ok := catalogForFamily(FamilyParakeet); !ok {
		t.Fatal("embedded catalog missing after fetch failure")
	}
}
