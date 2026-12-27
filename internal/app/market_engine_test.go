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
			repo:   "bobNight/parakeet-unified-en-0.6b-onnx",
			files:  []string{"encoder.int8.onnx", "decoder_joint.int8.onnx", "vocab.txt"},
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

func TestResolveMarketFilesResolvesTransformersRepo(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "market", "someone", "some-model")
	touchModelFiles(t, dir, "model.safetensors", "config.json")
	files, err := ResolveMarketFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if files.Engine != "transformers" || files.Dir != dir {
		t.Fatalf("files = %+v", files)
	}
}

func TestMarketEngineLabelTransformers(t *testing.T) {
	model := hubModelFixture([]string{"license:mit"}, "")
	model.Siblings = []hubSibling{{Rfilename: "config.json"}, {Rfilename: "model.safetensors"}}
	converted, ok := toMarketModel(model)
	if !ok {
		t.Fatal("model rejected")
	}
	if converted.Engine != "Transformers" || !converted.Runnable {
		t.Fatalf("model = %+v", converted)
	}
}

func TestResolveMarketFilesResolvesGGUFRepo(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "market", "someone", "whisper-gguf")
	touchModelFiles(t, dir, "whisper-large-v3-q4_k_m.gguf")
	files, err := ResolveMarketFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if files.Engine != "gguf" || files.Dir != dir {
		t.Fatalf("files = %+v", files)
	}
}

func TestResolveMarketFilesResolvesNeMoRepo(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "market", "nvidia", "parakeet-unified-en-0.6b")
	touchModelFiles(t, dir, "parakeet-unified-en-0.6b.nemo")
	files, err := ResolveMarketFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if files.Engine != "nemo" || files.Dir != dir {
		t.Fatalf("files = %+v", files)
	}
}

func TestResolveMarketFilesResolvesNewEngines(t *testing.T) {
	cases := []struct {
		repo   string
		files  []string
		engine string
	}{
		{
			repo:   "Systran/faster-whisper-small",
			files:  []string{"model.bin", "config.json", "tokenizer.json"},
			engine: "ctranslate2",
		},
		{
			repo:   "nvidia/parakeet-ckpt",
			files:  []string{"parakeet.ckpt"},
			engine: "nemo",
		},
		{
			repo:   "openvino/whisper-small-int8-ov",
			files:  []string{"config.json", "openvino_encoder_model.xml", "openvino_encoder_model.bin"},
			engine: "openvino",
		},
		{
			repo:   "onnx-community/whisper-small",
			files:  []string{"config.json", "onnx/encoder_model.onnx", "onnx/decoder_model_merged.onnx"},
			engine: "onnx_generic",
		},
	}
	root := t.TempDir()
	for _, tc := range cases {
		dir := filepath.Join(root, "market", filepath.FromSlash(tc.repo))
		touchModelFiles(t, dir, tc.files...)
		files, err := ResolveMarketFiles(dir)
		if err != nil {
			t.Fatalf("%s: %v", tc.repo, err)
		}
		if files.Engine != tc.engine || files.Dir != dir {
			t.Fatalf("%s: files = %+v, want engine %q", tc.repo, files, tc.engine)
		}
	}
}

func TestResolveMarketFilesRejectsFilesOnlyExports(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "market", "apple", "coreml-whisper")
	touchModelFiles(t, dir, "Whisper.mlpackage/Data/model.mlmodel")
	if _, err := ResolveMarketFiles(dir); err == nil {
		t.Fatal("CoreML export resolved as runnable")
	}
}

func TestResolveMarketFilesResolvesMLXRepo(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "market", "mlx-community", "whisper-large-v3")
	touchModelFiles(t, dir, "config.json", "model.safetensors")
	files, err := ResolveMarketFiles(dir)
	if err != nil {
		t.Fatal(err)
	}
	if files.Engine != "mlx" || files.Dir != dir {
		t.Fatalf("files = %+v", files)
	}
}

func TestMarketEngineLabelMLX(t *testing.T) {
	model := hubModelFixture([]string{"license:mit"}, "")
	model.ID = "mlx-community/whisper-large-v3"
	model.Siblings = []hubSibling{{Rfilename: "config.json"}, {Rfilename: "model.safetensors"}}
	converted, ok := toMarketModel(model)
	if !ok {
		t.Fatal("model rejected")
	}
	if converted.Engine != "MLX" || !converted.Runnable {
		t.Fatalf("model = %+v", converted)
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
