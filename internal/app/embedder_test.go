package app

import (
	"math"
	"os"
	"path/filepath"
	"testing"
)

func TestGemmaTokenizerMergesAndTruncates(t *testing.T) {
	tok := &gemmaTokenizer{
		vocab: map[string]int32{
			"<pad>": 0, "<eos>": 1, "<bos>": 2, "<unk>": 3,
			"▁": 4, "h": 5, "i": 6, "hi": 7, "▁hi": 8,
		},
		mergeRank:  map[[2]int32]int{{5, 6}: 0, {4, 7}: 1},
		mergeNewID: map[[2]int32]int32{{5, 6}: 7, {4, 7}: 8},
		unkID:      3,
		bosID:      2,
		eosID:      1,
		padID:      0,
	}
	ids := tok.Encode("hi", gemmaMaxTokens)
	if len(ids) != 3 || ids[0] != 2 || ids[1] != 7 || ids[2] != 1 {
		t.Fatalf("ids = %v, want [2 7 1]", ids)
	}
	ids = tok.Encode("hi hi", gemmaMaxTokens)
	if len(ids) != 4 || ids[1] != 7 || ids[2] != 8 || ids[3] != 1 {
		t.Fatalf("ids = %v, want [2 7 8 1]", ids)
	}
	// Truncation keeps the closing special token.
	ids = tok.Encode("hi hi", 3)
	if len(ids) != 3 || ids[2] != 1 {
		t.Fatalf("truncated = %v", ids)
	}
}

func TestStoreChunkLifecycle(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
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
	if err := st.ExecForTest("UPDATE meetings SET summary = 'Done.' WHERE id = 'm1'"); err != nil {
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
	if fromEnv := os.Getenv("OATARA_ONNX_RUNTIME_LIB"); fromEnv != "" {
		if _, err := os.Stat(fromEnv); err == nil {
			return fromEnv
		}
		t.Skipf("OATARA_ONNX_RUNTIME_LIB missing: %s", fromEnv)
	}
	cacheRoot, err := os.UserCacheDir()
	if err != nil {
		t.Skipf("no cache dir: %v", err)
	}
	dest := filepath.Join(cacheRoot, "oatara-onnxruntime-test")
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

// TestRealGemmaEmbedder embeds real text when the Gemma model is on disk.
func TestRealGemmaEmbedder(t *testing.T) {
	modelDir, found := ResolveEmbedderModelDir(appDataDir())
	if !found {
		t.Skip("embeddinggemma model not downloaded")
	}
	embedder, err := OpenGemmaEmbedder(modelDir, testRuntimeLib(t))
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
	modelDir, found := ResolveEmbedderModelDir(appDataDir())
	if !found {
		t.Skip("embeddinggemma model not downloaded")
	}
	tok, err := loadGemmaTokenizer(filepath.Join(modelDir, "tokenizer.json"))
	if err != nil {
		t.Fatal(err)
	}
	ids := tok.Encode("Hello world, this is a test of the tokenizer.", 512)
	if len(ids) < 4 {
		t.Fatalf("ids = %v", ids)
	}
	if ids[0] != int64(tok.bosID) || ids[len(ids)-1] != int64(tok.eosID) {
		t.Fatalf("specials missing: %v", ids)
	}
	for _, id := range ids {
		if id == int64(tok.unkID) {
			t.Fatalf("plain English produced unk in %v", ids)
		}
	}
	ids2, mask, width := tok.EncodeBatch([]string{"short", "a much longer sentence here"}, 512)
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
