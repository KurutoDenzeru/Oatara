package app

import (
	"os"
	"path/filepath"
	"testing"
)

func touchModelFiles(t *testing.T, dir string, names ...string) {
	t.Helper()
	for _, name := range names {
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestResolveMarketFilesEngines(t *testing.T) {
	root := t.TempDir()
	cases := []struct {
		repo   string
		files  []string
		engine string
	}{
		{
			repo:   "csukuangfj/sherpa-onnx-paraformer-en-2024-03-09",
			files:  []string{"model.int8.onnx", "tokens.txt"},
			engine: "paraformer",
		},
		{
			repo:   "csukuangfj/sherpa-onnx-zipformer-ctc-en-2024-03-12",
			files:  []string{"onnx/model.onnx", "tokens.txt"},
			engine: "zipformer_ctc",
		},
		{
			repo:   "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8",
			files:  []string{"encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"},
			engine: "nemo_transducer",
		},
		{
			repo:   "openai/whisper-small",
			files:  []string{"encoder.onnx", "decoder.onnx", "tokens.txt"},
			engine: "whisper",
		},
		{
			repo:   "csukuangfj/sherpa-onnx-wenet-ctc-en-2024-12-01",
			files:  []string{"model.onnx", "tokens.txt"},
			engine: "wenet_ctc",
		},
		{
			repo:   "csukuangfj/sherpa-onnx-w2vbert-en-2024-08-28",
			files:  []string{"model.onnx", "tokens.txt"},
			engine: "w2vbert_ctc",
		},
	}
	for _, tc := range cases {
		dir := filepath.Join(root, "market", filepath.FromSlash(tc.repo))
		touchModelFiles(t, dir, tc.files...)
		files, err := ResolveMarketFiles(dir)
		if err != nil {
			t.Fatalf("%s: %v", tc.repo, err)
		}
		if files.Engine != tc.engine {
			t.Fatalf("%s: engine = %q, want %q", tc.repo, files.Engine, tc.engine)
		}
	}
}

func TestResolveMarketFilesRejectsSafetensorsOnly(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "market", "someone", "some-model")
	touchModelFiles(t, dir, "model.safetensors", "config.json")
	if _, err := ResolveMarketFiles(dir); err == nil {
		t.Fatal("safetensors-only repo resolved")
	}
}

func TestMarketLanguagesAndEngineLabel(t *testing.T) {
	model := hubModelFixture([]string{"license:mit", "language:fr"}, "")
	model.CardData = &hubCardData{Language: []string{"en", "de"}}
	model.Siblings = []hubSibling{{Rfilename: "model.safetensors"}}
	converted, ok := toMarketModel(model)
	if !ok {
		t.Fatal("model rejected")
	}
	if len(converted.Languages) != 2 || converted.Languages[0] != "en" {
		t.Fatalf("languages = %v, want card data", converted.Languages)
	}
	if converted.Engine != "Safetensors" {
		t.Fatalf("engine = %q, want Safetensors", converted.Engine)
	}

	tagged := hubModelFixture([]string{"license:mit", "language:fr", "language:es"}, "")
	tagged.Siblings = []hubSibling{{Rfilename: "onnx/model.onnx"}}
	converted, ok = toMarketModel(tagged)
	if !ok {
		t.Fatal("tagged model rejected")
	}
	if len(converted.Languages) != 2 || converted.Engine != "ONNX" {
		t.Fatalf("languages = %v engine = %q", converted.Languages, converted.Engine)
	}
}
