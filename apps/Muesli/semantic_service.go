package main

// Semantic index service. Port of the Semantic service in
// src-tauri/src/semantic.rs plus the backfill from commands.rs. Vectors
// persist as JSON in our own file; the Rust usearch index rebuilds from
// the chunk rows on first run, same as a half-written index did there.

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
)

// SemanticProgress mirrors the Rust progress struct for the settings page.
type SemanticProgress struct {
	Running       bool   `json:"running"`
	Done          int    `json:"done"`
	Total         int    `json:"total"`
	Detail        string `json:"detail"`
	DownloadDone  uint64 `json:"downloadDone"`
	DownloadTotal uint64 `json:"downloadTotal"`
}

// SemanticItem pairs a chunk row id with its chunk text.
type SemanticItem struct {
	ID    int64
	Chunk SemanticChunk
}

// Semantic owns the embedder, the vector index, and download progress.
type Semantic struct {
	dir string

	mu         sync.Mutex
	embedder   *E5Embedder
	index      map[int64][]float32
	indexReady bool
	progress   SemanticProgress
	watch      func(done, total uint64)
	sizes      map[string]uint64
}

// NewSemantic creates the service. Dir is the app data folder.
func NewSemantic(dir string) *Semantic {
	return &Semantic{dir: dir, sizes: map[string]uint64{}}
}

func (s *Semantic) indexPath() string {
	return filepath.Join(s.dir, "semantic.vectors.json")
}

// WatchDownload registers a sink for byte counts during model downloads.
func (s *Semantic) WatchDownload(sink func(done, total uint64)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.watch = sink
}

func (s *Semantic) reportDownload(done, total uint64) {
	s.mu.Lock()
	s.progress.DownloadDone = done
	s.progress.DownloadTotal = total
	watch := s.watch
	s.mu.Unlock()
	if watch != nil {
		watch(done, total)
	}
}

// Progress returns the current progress snapshot.
func (s *Semantic) Progress() SemanticProgress {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.progress
}

// SetProgress updates the meeting counter fields.
func (s *Semantic) SetProgress(running bool, done, total int, detail string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.progress.Running = running
	s.progress.Done = done
	s.progress.Total = total
	s.progress.Detail = detail
}

// SetDownload updates byte counters without touching the meeting counter.
func (s *Semantic) SetDownload(done, total uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.progress.DownloadDone = done
	s.progress.DownloadTotal = total
}

func (s *Semantic) withEmbedder(run func(*E5Embedder) error) error {
	s.mu.Lock()
	embedder := s.embedder
	s.mu.Unlock()
	if embedder == nil {
		opened, err := s.openEmbedder()
		if err != nil {
			return err
		}
		s.mu.Lock()
		s.embedder = opened
		s.mu.Unlock()
		embedder = opened
	}
	return run(embedder)
}

func (s *Semantic) openEmbedder() (*E5Embedder, error) {
	report := func(done, total uint64) { s.reportDownload(done, total) }
	runtimeLib, err := EnsureOnnxRuntime(s.dir, report)
	if err != nil {
		return nil, err
	}
	modelDir, found := ResolveE5ModelDir(s.dir)
	if !found {
		modelDir, err = DownloadE5Model(s.dir, report)
		if err != nil {
			return nil, err
		}
	}
	s.SetDownload(0, 0)
	return OpenE5Embedder(modelDir, runtimeLib)
}

// Embed returns one vector per text.
func (s *Semantic) Embed(texts []string) ([][]float32, error) {
	var out [][]float32
	err := s.withEmbedder(func(e *E5Embedder) error {
		vectors, err := e.Embed(texts)
		out = vectors
		return err
	})
	return out, err
}

func (s *Semantic) loadIndexLocked() error {
	if s.indexReady {
		return nil
	}
	s.index = map[int64][]float32{}
	data, err := os.ReadFile(s.indexPath())
	if err == nil {
		var raw map[string][]float32
		if jsonErr := json.Unmarshal(data, &raw); jsonErr == nil {
			for key, vector := range raw {
				var id int64
				if _, err := fmt.Sscan(key, &id); err == nil {
					s.index[id] = vector
				}
			}
		}
	}
	s.indexReady = true
	return nil
}

func (s *Semantic) saveIndexLocked() error {
	raw := make(map[string][]float32, len(s.index))
	for id, vector := range s.index {
		raw[fmt.Sprint(id)] = vector
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return err
	}
	tmp := s.indexPath() + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.indexPath())
}

// Add embeds chunks and upserts them by row id. The index saves after the
// batch so a restart does not re-embed the library.
func (s *Semantic) Add(items []SemanticItem) error {
	if len(items) == 0 {
		return nil
	}
	texts := make([]string, len(items))
	for i, item := range items {
		texts[i] = item.Chunk.Text
	}
	vectors, err := s.Embed(texts)
	if err != nil {
		return err
	}
	if len(vectors) != len(items) {
		return fmt.Errorf("Embedding count mismatch")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadIndexLocked(); err != nil {
		return err
	}
	for i, item := range items {
		if len(vectors[i]) != embeddingDim {
			return fmt.Errorf("Embedding has %d dimensions, expected %d", len(vectors[i]), embeddingDim)
		}
		s.index[item.ID] = vectors[i]
	}
	return s.saveIndexLocked()
}

// Remove deletes chunks from the index and saves.
func (s *Semantic) Remove(ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadIndexLocked(); err != nil {
		return err
	}
	for _, id := range ids {
		delete(s.index, id)
	}
	return s.saveIndexLocked()
}

// Size returns the number of indexed chunks.
func (s *Semantic) Size() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = s.loadIndexLocked()
	return len(s.index)
}

// Search returns nearest chunks, best first. Similarity is cosine.
func (s *Semantic) Search(question string, count int) ([]VectorHit, error) {
	vectors, err := s.Embed([]string{question})
	if err != nil {
		return nil, err
	}
	if len(vectors) == 0 {
		return []VectorHit{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.loadIndexLocked(); err != nil {
		return nil, err
	}
	if len(s.index) == 0 {
		return []VectorHit{}, nil
	}
	return SearchVectors(vectors[0], s.index, count), nil
}

// since the last question. Progress reports through onProgress.
func EnsureSemanticIndex(store *Store, semantic *Semantic, onProgress func(SemanticProgress)) error {
	embedded, err := store.EmbeddedChunkCount()
	if err != nil {
		return err
	}
	if embedded > 0 && semantic.Size() == 0 {
		if err := store.ResetEmbedded(); err != nil {
			return err
		}
	}
	pending, err := store.MeetingsNeedingChunks()
	if err != nil {
		return err
	}
	report := func(p SemanticProgress) {
		semantic.SetProgress(p.Running, p.Done, p.Total, p.Detail)
		if onProgress != nil {
			onProgress(p)
		}
	}
	if len(pending) == 0 {
		report(SemanticProgress{Running: false})
		return nil
	}
	total := len(pending)
	report(SemanticProgress{Running: true, Done: 0, Total: total, Detail: "Loading the embedding model"})
	for index, id := range pending {
		detail, err := store.Detail(id)
		if err != nil {
			return err
		}
		chunks := MeetingChunks(detail)
		ids, err := store.ReplaceChunks(id, chunks)
		if err != nil {
			return err
		}
		if len(chunks) == 0 {
			continue
		}
		report(SemanticProgress{Running: true, Done: index, Total: total, Detail: "Embedding meetings"})
		items := make([]SemanticItem, len(ids))
		for i := range ids {
			items[i] = SemanticItem{ID: ids[i], Chunk: chunks[i]}
		}
		if err := semantic.Add(items); err != nil {
			return err
		}
		if err := store.MarkChunksEmbedded(ids); err != nil {
			return err
		}
		report(SemanticProgress{Running: true, Done: index + 1, Total: total, Detail: "Embedding meetings"})
	}
	report(SemanticProgress{Running: false, Done: total, Total: total, Detail: "Ready"})
	return nil
}
