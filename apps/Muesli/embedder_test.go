package main

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestUnigramViterbiPicksBestPieces(t *testing.T) {
	tok := &unigramTokenizer{
		vocab: map[string]int32{
			"<s>": 0, "<pad>": 1, "</s>": 2, "<unk>": 3,
			"▁hello": 4, "▁hell": 5, "o": 6, "▁world": 7, "▁": 8,
		},
		scores:        []float64{0, 0, 0, 0, -1, -5, -1, -1, -2},
		piecesByID:    []string{"<s>", "<pad>", "</s>", "<unk>", "▁hello", "▁hell", "o", "▁world", "▁"},
		unkID:         3,
		clsID:         0,
		sepID:         2,
		padID:         1,
		unkScore:      -15,
		maxPieceRunes: 6,
	}
	ids := tok.Encode("Hello", 512)
	if len(ids) != 3 || ids[0] != 0 || ids[1] != 4 || ids[2] != 2 {
		t.Fatalf("ids = %v, want [0 4 2]", ids)
	}
	ids = tok.Encode("hello world", 512)
	if len(ids) != 4 || ids[1] != 4 || ids[2] != 7 {
		t.Fatalf("ids = %v, want [0 4 7 2]", ids)
	}
	// Truncation keeps the closing special token.
	ids = tok.Encode("hello world hello world", 4)
	if len(ids) != 4 || ids[3] != int64(tok.sepID) {
		t.Fatalf("truncated = %v", ids)
	}
}

func TestMeanPoolNormalize(t *testing.T) {
	// batch 2, width 2, dim 2. Row 0 pools both tokens, row 1 pools one.
	vectors := []float32{
		1, 0, 0, 1, // row 0: (1,0),(0,1) → mean (0.5,0.5) → normalized
		2, 0, 9, 9, // row 1: (2,0) masked second → normalized (1,0)
	}
	mask := []int64{1, 1, 1, 0}
	out := MeanPoolNormalize(vectors, 2, 2, 2, mask)
	if len(out) != 2 {
		t.Fatalf("rows = %d", len(out))
	}
	norm0 := math.Sqrt(float64(out[0][0]*out[0][0] + out[0][1]*out[0][1]))
	if math.Abs(norm0-1) > 1e-5 {
		t.Fatalf("row0 norm = %v", norm0)
	}
	if math.Abs(float64(out[0][0]-0.7071)) > 1e-3 {
		t.Fatalf("row0 = %v", out[0])
	}
	if out[1][0] < 0.999 || out[1][1] != 0 {
		t.Fatalf("row1 = %v", out[1])
	}
}

func TestStoreChunkLifecycle(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	meeting := NewMeeting{
		ID: "m1", Title: "Sync", StartedAt: "2026-12-10T10:00:00Z",
		Language: "en", Dir: "/tmp/m1",
	}
	if err := st.InsertMeeting(meeting); err != nil {
		t.Fatal(err)
	}
	if err := st.FinishRecording("m1", "2026-12-10T10:30:00Z", 1800000); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec("UPDATE meetings SET summary = 'Done.' WHERE id = 'm1'"); err != nil {
		t.Fatal(err)
	}
	pending, err := st.MeetingsNeedingChunks()
	if err != nil {
		t.Fatal(err)
	}
	if len(pending) != 1 || pending[0] != "m1" {
		t.Fatalf("pending = %v", pending)
	}

	headerStart := int64(0)
	chunks := []SemanticChunk{
		{Text: "header chunk"},
		{StartMs: &headerStart, EndMs: &headerStart, Text: "transcript chunk"},
	}
	ids, err := st.ReplaceChunks("m1", chunks)
	if err != nil {
		t.Fatal(err)
	}
	if len(ids) != 2 {
		t.Fatalf("ids = %v", ids)
	}
	count, err := st.EmbeddedChunkCount()
	if err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("embedded = %d, want 0", count)
	}
	if err := st.MarkChunksEmbedded(ids); err != nil {
		t.Fatal(err)
	}
	count, _ = st.EmbeddedChunkCount()
	if count != 2 {
		t.Fatalf("embedded = %d, want 2", count)
	}
	pending, _ = st.MeetingsNeedingChunks()
	if len(pending) != 0 {
		t.Fatalf("pending after embed = %v", pending)
	}

	rows, err := st.ChunkRows(ids, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Title != "Sync" || rows[0].Text != "header chunk" {
		t.Fatalf("rows = %+v", rows)
	}
	otherFolder := "nope"
	rows, err = st.ChunkRows(ids, &otherFolder)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 0 {
		t.Fatalf("folder-filtered rows = %+v", rows)
	}

	dropped, err := st.InvalidateChunks("m1")
	if err != nil {
		t.Fatal(err)
	}
	if len(dropped) != 2 {
		t.Fatalf("dropped = %v", dropped)
	}
	count, _ = st.EmbeddedChunkCount()
	if count != 0 {
		t.Fatalf("embedded after invalidate = %d", count)
	}
}

func testRuntimeLib(t *testing.T) string {
	t.Helper()
	if fromEnv := os.Getenv("MUESLI_ONNX_RUNTIME_LIB"); fromEnv != "" {
		if _, err := os.Stat(fromEnv); err == nil {
			return fromEnv
		}
		t.Skipf("MUESLI_ONNX_RUNTIME_LIB missing: %s", fromEnv)
	}
	cacheRoot, err := os.UserCacheDir()
	if err != nil {
		t.Skipf("no cache dir: %v", err)
	}
	dest := filepath.Join(cacheRoot, "muesli-onnxruntime-test")
	_, libName, _, _ := onnxRuntimeAsset()
	cached := filepath.Join(dest, "onnxruntime", onnxRuntimeVersion, libName)
	if _, err := os.Stat(cached); err != nil && os.Getenv("CI") != "" {
		t.Skip("onnxruntime not cached; skipping download in CI")
	}
	libPath, err := EnsureOnnxRuntime(dest, nil)
	if err != nil {
		t.Skipf("onnxruntime provision failed: %v", err)
	}
	return libPath
}

// TestRealE5Embedder embeds real text when the E5 model is on disk. It
// skips cleanly on machines without the model download.
func TestRealE5Embedder(t *testing.T) {
	modelDir, found := ResolveE5ModelDir(appDataDir())
	if !found {
		t.Skip("e5 model not downloaded")
	}
	embedder, err := OpenE5Embedder(modelDir, testRuntimeLib(t))
	if err != nil {
		t.Fatal(err)
	}
	defer embedder.Close()

	texts := []string{
		"the cat sits on the warm mat",
		"quantum chromodynamics lecture notes",
		"where does the cat sit?",
	}
	vectors, err := embedder.Embed(texts)
	if err != nil {
		t.Fatal(err)
	}
	if len(vectors) != 3 {
		t.Fatalf("vectors = %d", len(vectors))
	}
	for i, v := range vectors {
		if len(v) != embeddingDim {
			t.Fatalf("vector %d dim = %d, want %d", i, len(v), embeddingDim)
		}
		var norm float64
		for _, x := range v {
			norm += float64(x) * float64(x)
		}
		if diff := math.Abs(math.Sqrt(norm) - 1); diff > 1e-3 {
			t.Fatalf("vector %d norm off by %v", i, diff)
		}
	}
	cat := CosineSimilarity(vectors[0], vectors[2])
	quantum := CosineSimilarity(vectors[0], vectors[1])
	t.Logf("cat-vs-question %.3f cat-vs-quantum %.3f", cat, quantum)
	if !(cat > quantum) {
		t.Fatalf("expected cat pair closer: %v vs %v", cat, quantum)
	}
}

func TestRealTokenizerOnDisk(t *testing.T) {
	modelDir, found := ResolveE5ModelDir(appDataDir())
	if !found {
		t.Skip("e5 model not downloaded")
	}
	tok, err := loadUnigramTokenizer(filepath.Join(modelDir, "tokenizer.json"))
	if err != nil {
		t.Fatal(err)
	}
	ids := tok.Encode("Hello world, this is a test of the tokenizer.", 512)
	if len(ids) < 4 {
		t.Fatalf("ids = %v", ids)
	}
	if ids[0] != int64(tok.clsID) || ids[len(ids)-1] != int64(tok.sepID) {
		t.Fatalf("specials missing: %v", ids)
	}
	for _, id := range ids {
		if id == int64(tok.unkID) {
			t.Fatalf("plain English produced unk in %v", ids)
		}
	}
	joined := []string{}
	for _, id := range ids[1 : len(ids)-1] {
		joined = append(joined, tok.piecesByID[id])
	}
	if !strings.Contains(strings.Join(joined, ""), "hello") {
		t.Fatalf("pieces = %v", joined)
	}
	ids2, mask, _, width := tok.EncodeBatch([]string{"short", "a much longer sentence here"}, 512)
	if width != len(tok.Encode("a much longer sentence here", 512)) {
		t.Fatalf("width = %d", width)
	}
	maskSum := int64(0)
	for _, m := range mask {
		maskSum += m
	}
	if int(maskSum) != len(tok.Encode("short", 512))+width {
		t.Fatalf("mask sum = %d", maskSum)
	}
	if len(ids2) != 2*width {
		t.Fatalf("padded len = %d", len(ids2))
	}
}
