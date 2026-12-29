package app

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMemoryChunksAndEmbeddingGemmaPrefixes(t *testing.T) {
	if got := embedPassage("hello"); got != "title: none | text: hello" {
		t.Fatalf("passage = %q", got)
	}
	if got := embedQuery("hello"); got != "task: search result | query: hello" {
		t.Fatalf("query = %q", got)
	}
	doc := MemoryDocument{Kind: "note", SourceID: "n1", Text: strings.Repeat("word ", 400)}
	chunks := MemoryChunks(doc)
	if len(chunks) < 2 {
		t.Fatalf("chunks = %d, want split", len(chunks))
	}
	if !strings.Contains(chunks[0].Text, "word") {
		t.Fatalf("chunk = %q", chunks[0].Text)
	}
}

func TestSemanticNegativeChunkIDs(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	semantic := NewSemantic(t.TempDir())
	semantic.AttachDB(st.DB())
	vec := make([]float32, embeddingDim)
	vec[0] = 1
	if err := semantic.upsertVectors([]int64{-1}, [][]float32{vec}); err != nil {
		t.Fatal(err)
	}
	if semantic.Size() != 1 {
		t.Fatalf("size = %d", semantic.Size())
	}
	if err := semantic.Remove([]int64{-1}); err != nil {
		t.Fatal(err)
	}
	if semantic.Size() != 0 {
		t.Fatalf("size after remove = %d", semantic.Size())
	}
}

func TestSemanticIndexVersionResetsOldVectors(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	dir := t.TempDir()
	first := NewSemantic(dir)
	first.AttachDB(st.DB())
	vec := make([]float32, embeddingDim)
	vec[0] = 1
	if err := first.upsertVectors([]int64{-1}, [][]float32{vec}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "semantic-index-version"), []byte("old\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	second := NewSemantic(dir)
	second.AttachDB(st.DB())
	if second.Size() != 0 {
		t.Fatalf("stale index survived version change: %d", second.Size())
	}
}

func TestWithUserMemory(t *testing.T) {
	if got := withUserMemory("Use metric units.", "Keep it short."); got != "Keep it short.\nUse metric units." {
		t.Fatalf("memory = %q", got)
	}
	if got := withUserMemory("Use metric units.", ""); got != "Use metric units." {
		t.Fatalf("memory only = %q", got)
	}
}
