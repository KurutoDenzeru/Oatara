package app

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func vec384(index int) []float32 {
	vector := make([]float32, embeddingDim)
	vector[index] = 1
	return vector
}

func TestVecStoreRoundTrip(t *testing.T) {
	store, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.CloseDB()
	semantic := NewSemantic(t.TempDir())
	semantic.AttachDB(store.DB())

	v7, v9 := vec384(0), vec384(1)
	if err := semantic.upsertVectors([]int64{7, 9}, [][]float32{v7, v9}); err != nil {
		t.Fatal(err)
	}
	if got := semantic.Size(); got != 2 {
		t.Fatalf("size = %d, want 2", got)
	}
	hits, err := semantic.searchVector(v7, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].ID != 7 || hits[0].Similarity < 0.99 {
		t.Fatalf("hits = %v, want id 7 near similarity 1", hits)
	}

	if err := semantic.upsertVectors([]int64{9}, [][]float32{v7}); err != nil {
		t.Fatal(err)
	}
	if got := semantic.Size(); got != 2 {
		t.Fatalf("size after replace = %d, want 2", got)
	}
	if err := semantic.Remove([]int64{7}); err != nil {
		t.Fatal(err)
	}
	if got := semantic.Size(); got != 1 {
		t.Fatalf("size after remove = %d, want 1", got)
	}
	hits, err = semantic.searchVector(v7, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].ID != 9 {
		t.Fatalf("hits after remove = %v, want id 9", hits)
	}
}

func TestVecLegacyJSONMigratesOnAttach(t *testing.T) {
	dir := t.TempDir()
	v7, v9 := vec384(0), vec384(1)
	data, err := json.Marshal(map[string][]float32{"7": v7, "9": v9})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "semantic.vectors.json"), data, 0o644); err != nil {
		t.Fatal(err)
	}
	store, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.CloseDB()
	semantic := NewSemantic(dir)
	semantic.AttachDB(store.DB())
	if got := semantic.Size(); got != 2 {
		t.Fatalf("migrated size = %d, want 2", got)
	}
	if _, err := os.Stat(filepath.Join(dir, "semantic.vectors.json")); !os.IsNotExist(err) {
		t.Fatalf("legacy JSON still present, stat err = %v", err)
	}
	hits, err := semantic.searchVector(v9, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0].ID != 9 {
		t.Fatalf("hits = %v, want id 9", hits)
	}
}

func TestVecLegacyBinaryDecodes(t *testing.T) {
	var buf bytes.Buffer
	buf.WriteString(vectorIndexMagic)
	var word [8]byte
	binary.LittleEndian.PutUint32(word[:4], 4)
	binary.LittleEndian.PutUint32(word[4:], 1)
	buf.Write(word[:])
	binary.LittleEndian.PutUint64(word[:], 7)
	buf.Write(word[:])
	binary.LittleEndian.PutUint32(word[:4], math.Float32bits(1.0/127))
	buf.Write(word[:4])
	buf.Write([]byte{127, 0, 0, 0})

	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "semantic.vectors.bin"), buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	legacy := NewSemantic(dir).legacyVectors()
	if len(legacy) != 1 || math.Abs(float64(legacy[7][0]-1)) > 0.01 {
		t.Fatalf("legacy = %v, want id 7 near [1 0 0 0]", legacy)
	}
}

func TestVecStoreWithoutDB(t *testing.T) {
	semantic := NewSemantic(t.TempDir())
	if got := semantic.Size(); got != 0 {
		t.Fatalf("size = %d, want 0", got)
	}
	if err := semantic.upsertVectors([]int64{7}, [][]float32{vec384(0)}); err == nil {
		t.Fatal("upsert without database succeeded, want error")
	}
	hits, err := semantic.searchVector(vec384(0), 1)
	if err != nil || len(hits) != 0 {
		t.Fatalf("search without database = %v, %v", hits, err)
	}
}

func TestRemoveLegacyE5ModelKeepsSharedBlob(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink test needs unix permissions")
	}
	root := t.TempDir()
	modelRoot := filepath.Join(root, "embedding-model")
	flat := filepath.Join(modelRoot, "onnx")
	if err := os.MkdirAll(flat, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(flat, "model.onnx"), []byte("fp32"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(flat, "model_quantized.onnx"), []byte("int8"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := e5ModelIn(modelRoot); got != filepath.Join(flat, "model_quantized.onnx") {
		t.Fatalf("e5ModelIn picked %q, want quantized", got)
	}

	blob := filepath.Join(modelRoot, "blobs", "fp32blob")
	if err := os.MkdirAll(filepath.Dir(blob), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(blob, []byte("fp32 blob"), 0o644); err != nil {
		t.Fatal(err)
	}
	snapshots := filepath.Join(modelRoot, "models--intfloat--multilingual-e5-small", "snapshots")
	links := []string{}
	for _, revision := range []string{"rev1", "rev2"} {
		linkDir := filepath.Join(snapshots, revision, "onnx")
		if err := os.MkdirAll(linkDir, 0o755); err != nil {
			t.Fatal(err)
		}
		link := filepath.Join(linkDir, "model.onnx")
		if err := os.Symlink(blob, link); err != nil {
			t.Fatal(err)
		}
		links = append(links, link)
	}

	removeLegacyE5Model(root)
	if _, err := os.Stat(filepath.Join(flat, "model.onnx")); !os.IsNotExist(err) {
		t.Fatalf("flat FP32 still present, stat err = %v", err)
	}
	if _, err := os.Stat(blob); err != nil {
		t.Fatalf("shared blob removed early: %v", err)
	}
	if err := os.Remove(links[1]); err != nil {
		t.Fatal(err)
	}
	removeLegacyE5Model(root)
	if _, err := os.Stat(blob); !os.IsNotExist(err) {
		t.Fatalf("unshared blob still present, stat err = %v", err)
	}
	if _, err := os.Stat(links[0]); !os.IsNotExist(err) {
		t.Fatalf("last symlink still present, stat err = %v", err)
	}
}

func TestEnsureQuantizedWithoutModelDownloadsNothing(t *testing.T) {
	dir := t.TempDir()
	if err := NewSemantic(dir).EnsureQuantized(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "embedding-model")); !os.IsNotExist(err) {
		t.Fatalf("model dir created without a model, stat err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "onnxruntime")); !os.IsNotExist(err) {
		t.Fatalf("runtime dir created without a model, stat err = %v", err)
	}
}

func TestEmbedderClosesAfterIdle(t *testing.T) {
	previous := embedderIdleTimeout
	embedderIdleTimeout = 10 * time.Millisecond
	defer func() { embedderIdleTimeout = previous }()

	semantic := NewSemantic(t.TempDir())
	fake := &E5Embedder{}
	semantic.embedder = fake
	used := false
	if err := semantic.withEmbedder(func(embedder *E5Embedder) error {
		used = embedder == fake
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if !used {
		t.Fatal("withEmbedder did not use the cached embedder")
	}
	deadline := time.Now().Add(time.Second)
	for {
		semantic.mu.Lock()
		embedder := semantic.embedder
		semantic.mu.Unlock()
		if embedder == nil {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("embedder stayed open after idle timeout")
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestScheduleAndStartBackgroundIndexWithoutModel(t *testing.T) {
	state := &AppState{Semantic: NewSemantic(t.TempDir())}
	state.StartBackgroundIndex()
	if state.indexRunning.Load() {
		t.Fatal("index started without a model on disk")
	}
	state.scheduleSemanticIndex()
	state.indexMu.Lock()
	timer := state.indexTimer
	state.indexMu.Unlock()
	if timer == nil {
		t.Fatal("schedule left no timer")
	}
	timer.Stop()
}
