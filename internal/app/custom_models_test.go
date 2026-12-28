package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestInspectCustomModelFormats(t *testing.T) {
	dir := t.TempDir()
	gguf := filepath.Join(dir, "model.gguf")
	if err := os.WriteFile(gguf, []byte("gguf"), 0o644); err != nil {
		t.Fatal(err)
	}
	model, err := InspectCustomModel(gguf)
	if err != nil {
		t.Fatal(err)
	}
	if model.Kind != "gguf" || model.Engine != "GGUF" || model.SizeBytes != 4 {
		t.Fatalf("gguf model = %+v", model)
	}

	ggml := filepath.Join(dir, "ggml-tiny.bin")
	if err := os.WriteFile(ggml, []byte("ggml"), 0o644); err != nil {
		t.Fatal(err)
	}
	model, err = InspectCustomModel(ggml)
	if err != nil {
		t.Fatal(err)
	}
	if model.Kind != "ggml" || model.Engine != "GGML" {
		t.Fatalf("ggml model = %+v", model)
	}

	bad := filepath.Join(dir, "model.bin")
	if err := os.WriteFile(bad, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := InspectCustomModel(bad); err == nil {
		t.Fatal("non-GGML .bin accepted")
	}

	folder := filepath.Join(dir, "folder")
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "model.gguf"), []byte("gguf"), 0o644); err != nil {
		t.Fatal(err)
	}
	model, err = InspectCustomModel(folder)
	if err != nil {
		t.Fatal(err)
	}
	if model.Kind != "folder" || model.Engine != "GGUF" || model.SizeBytes == 0 {
		t.Fatalf("folder model = %+v", model)
	}
}

func TestResolveEngineUsesSelectedCustomModel(t *testing.T) {
	dir := t.TempDir()
	first := filepath.Join(dir, "first.gguf")
	second := filepath.Join(dir, "second.gguf")
	for _, path := range []string{first, second} {
		if err := os.WriteFile(path, []byte("gguf"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	firstModel, err := InspectCustomModel(first)
	if err != nil {
		t.Fatal(err)
	}
	secondModel, err := InspectCustomModel(second)
	if err != nil {
		t.Fatal(err)
	}
	state := &AppState{}
	state.settings = Settings{
		CustomModels:      []CustomModel{firstModel, secondModel},
		ActiveCustomModel: secondModel.ID,
	}
	resolved, err := state.resolveEngine("en", nil)
	if err != nil || resolved.gguf != second {
		t.Fatalf("resolved = %+v, err = %v", resolved, err)
	}
	state.settings.ActiveCustomModel = "missing"
	if _, err := state.resolveEngine("en", nil); err == nil {
		t.Fatal("missing active custom model accepted")
	}
}
