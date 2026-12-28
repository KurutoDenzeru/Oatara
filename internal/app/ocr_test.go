package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func TestParseOcrDictAndDecode(t *testing.T) {
	yml := "PreProcess:\n  name: CTCLabelDecode\n  character_dict:\n  - a\n  - '''\n  - 'b'\n"
	dict := parseOcrDict(yml)
	if len(dict) != 3 || dict[0] != "a" || dict[1] != "'" || dict[2] != "b" {
		t.Fatalf("dict = %#v", dict)
	}
	text := decodeOcrText([]int{0, 1, 1, 2, 3, 4, 1}, dict)
	if text != "a'b a" {
		t.Fatalf("text = %q", text)
	}
}

func TestRecStepsMatchesModelShape(t *testing.T) {
	cases := map[int]int{8: 1, 320: 40, 512: 64, 384: 48}
	for width, want := range cases {
		if got := recSteps(width); got != want {
			t.Fatalf("recSteps(%d) = %d, want %d", width, got, want)
		}
	}
}

func TestOcrDetectBoxesFindsRegions(t *testing.T) {
	w, h := 8, 8
	prob := make([]float32, w*h)
	for y := 2; y <= 4; y++ {
		for x := 1; x <= 5; x++ {
			prob[y*w+x] = 0.9
		}
	}
	boxes := ocrDetectBoxes(prob, w, h, 0.3)
	if len(boxes) != 1 || boxes[0] != [4]int{1, 2, 5, 4} {
		t.Fatalf("boxes = %#v", boxes)
	}
}

func TestOcrCatalogSortsNewestAndPicksSmall(t *testing.T) {
	models := []OcrCatalogModel{
		{Generation: "v5", Tier: "small"},
		{Generation: "v6", Tier: "tiny"},
		{Generation: "v6", Tier: "medium"},
		{Generation: "v6", Tier: "small"},
	}
	sortOcrCatalog(models)
	if models[0].Generation != "v6" || models[0].Tier != "tiny" {
		t.Fatalf("first = %+v", models[0])
	}
	if !models[1].Recommended || models[1].Tier != "small" {
		t.Fatalf("recommended = %+v", models[1])
	}
}

func TestParseOcrReposPairsDetAndRec(t *testing.T) {
	models := parseOcrRepos([]string{
		"PaddlePaddle/PP-OCRv6_small_det_onnx",
		"PaddlePaddle/PP-OCRv6_small_rec_onnx",
		"PaddlePaddle/PP-OCRv5_tiny_det_onnx",
		"PaddlePaddle/PP-OCRv5_tiny_rec_onnx",
		"PaddlePaddle/PP-OCRv6_small_det_safetensors",
	})
	if len(models) != 2 {
		t.Fatalf("models = %+v", models)
	}
	if models[0].Generation != "v6" || models[0].DetRepo != "PaddlePaddle/PP-OCRv6_small_det_onnx" {
		t.Fatalf("first = %+v", models[0])
	}
}

func TestParseOcrReposPicksNewerTierNames(t *testing.T) {
	models := parseOcrRepos([]string{
		"PaddlePaddle/PP-OCRv6_small_det_onnx",
		"PaddlePaddle/PP-OCRv6_small_rec_onnx",
		"PaddlePaddle/PP-OCRv7_tiny_det_onnx",
		"PaddlePaddle/PP-OCRv7_tiny_rec_onnx",
	})
	if len(models) != 2 {
		t.Fatalf("models = %+v", models)
	}
	if models[0].Generation != "v7" || models[0].Tier != "tiny" || !models[0].Recommended {
		t.Fatalf("newest tiny not recommended: %+v", models)
	}
}

func TestFetchOcrCatalogReadsHub(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/list":
			_ = json.NewEncoder(w).Encode([]map[string]string{
				{"id": "PaddlePaddle/PP-OCRv6_small_det_onnx"},
				{"id": "PaddlePaddle/PP-OCRv6_small_rec_onnx"},
				{"id": "PaddlePaddle/PP-OCRv5_tiny_det_onnx"},
				{"id": "PaddlePaddle/PP-OCRv5_tiny_rec_onnx"},
			})
		default:
			id := r.URL.Path[len("/repo/"):]
			size := uint64(1000)
			if id == "PaddlePaddle/PP-OCRv6_small_rec_onnx" {
				size = 2000
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"siblings": []map[string]any{
					{"rfilename": "inference.onnx", "size": size},
				},
			})
		}
	}))
	defer server.Close()
	oldList, oldRepo, oldClient := ocrCatalogListURL, ocrCatalogRepoURL, ocrHTTPClient
	ocrCatalogListURL = server.URL + "/list"
	ocrCatalogRepoURL = func(id string) string { return server.URL + "/repo/" + id }
	ocrHTTPClient = server.Client()
	t.Cleanup(func() {
		ocrCatalogListURL, ocrCatalogRepoURL, ocrHTTPClient = oldList, oldRepo, oldClient
	})

	models := FetchOcrCatalog(t.TempDir(), true)
	if len(models) != 2 {
		t.Fatalf("models = %+v", models)
	}
	if models[0].Generation != "v6" || models[0].TotalBytes != 3000 {
		t.Fatalf("first = %+v", models[0])
	}
	if !models[0].Recommended {
		t.Fatalf("small not recommended: %+v", models)
	}
}

func TestOcrCatalogFallbackWhenOffline(t *testing.T) {
	oldList := ocrCatalogListURL
	ocrCatalogListURL = "http://127.0.0.1:1/unreachable"
	t.Cleanup(func() { ocrCatalogListURL = oldList })
	models := FetchOcrCatalog(t.TempDir(), true)
	if len(models) == 0 || models[0].Generation != "v6" {
		t.Fatalf("fallback = %+v", models)
	}
}

func TestOcrModelInstalledAndRemove(t *testing.T) {
	root := t.TempDir()
	dir := ocrModelDir(root, "v6", "small")
	if err := mkdirForTest(dir); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"det.onnx", "rec.onnx", "rec.yml"} {
		if err := writeFileForTest(dir+"/"+name, "x"); err != nil {
			t.Fatal(err)
		}
	}
	if !ocrModelInstalled(root, "v6", "small") {
		t.Fatal("installed model not detected")
	}
	state := &AppState{ModelsRoot: root}
	if err := state.RemoveOcrModelCmd("v6", "small"); err != nil {
		t.Fatal(err)
	}
	if ocrModelInstalled(root, "v6", "small") {
		t.Fatal("removed model still detected")
	}
}

func mkdirForTest(dir string) error {
	return os.MkdirAll(dir, 0o755)
}

func writeFileForTest(path, text string) error {
	return os.WriteFile(path, []byte(text), 0o644)
}
