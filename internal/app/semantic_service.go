package app

// Semantic index service: chunk rows plus a backfill pass. Vectors
// live in a sqlite-vec vec0 table inside the app database (int8,
// cosine, about 410 bytes per 384-dim vector on disk) and rebuild
// from the chunk rows on first run. Legacy vector files migrate
// into the table once on attach and then leave the data folder.

import (
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite/vec"
)

// SemanticProgress mirrors the Rust progress struct for the settings page.
type SemanticProgress struct {
	Running       bool   `json:"running"`
	Done          int    `json:"done"`
	Total         int    `json:"total"`
	Detail        string `json:"detail"`
	DownloadDone  uint64 `json:"downloadDone"`
	DownloadTotal uint64 `json:"downloadTotal"`
	Error         string `json:"error,omitempty"`
}

// SemanticItem pairs a chunk row id with its chunk text.
type SemanticItem struct {
	ID    int64
	Chunk SemanticChunk
}

// Semantic owns the embedder, the vector store, and download progress.
type Semantic struct {
	dir string
	db  *sql.DB

	mu           sync.Mutex
	embedderMu   sync.Mutex
	embedder     *E5Embedder
	embedderIdle *time.Timer
	progress     SemanticProgress
	watch        func(done, total uint64)
	sizes        map[string]uint64
}

// embedderIdleTimeout releases the ONNX session after a quiet period. The
// model is the largest optional allocation; searches reopen it on demand.
var embedderIdleTimeout = 2 * time.Minute

// NewSemantic creates the service. Dir is the app data folder.
func NewSemantic(dir string) *Semantic {
	return &Semantic{dir: dir, sizes: map[string]uint64{}}
}

func (s *Semantic) indexPath() string {
	return filepath.Join(s.dir, "semantic.vectors.json")
}

func (s *Semantic) binaryIndexPath() string {
	return filepath.Join(s.dir, "semantic.vectors.bin")
}

const vecChunksTable = `CREATE VIRTUAL TABLE IF NOT EXISTS vec_chunks USING vec0(chunk_id INTEGER PRIMARY KEY, embedding int8[384] distance_metric=cosine)`

const semanticIndexVersion = "e5-query-passage-v1"

// AttachDB binds the app database and creates the vector table.
// It runs once at construction, before any concurrent use. Legacy
// vector files migrate into the table on the first attach only.
func (s *Semantic) AttachDB(db *sql.DB) {
	if db == nil {
		return
	}
	s.db = db
	if _, err := db.Exec(vecChunksTable); err != nil {
		return
	}
	versionPath := filepath.Join(s.dir, "semantic-index-version")
	if data, err := os.ReadFile(versionPath); err != nil || strings.TrimSpace(string(data)) != semanticIndexVersion {
		_, _ = db.Exec("DELETE FROM vec_chunks")
		_, _ = db.Exec("DELETE FROM chunks")
		_, _ = db.Exec("DELETE FROM memory_chunks")
		_ = os.MkdirAll(s.dir, 0o700)
		_ = os.WriteFile(versionPath, []byte(semanticIndexVersion+"\n"), 0o600)
	}
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM vec_chunks`).Scan(&count); err == nil && count > 0 {
		s.removeLegacyFiles()
		return
	}
	legacy := s.legacyVectors()
	ids := make([]int64, 0, len(legacy))
	vectors := make([][]float32, 0, len(legacy))
	for id, vector := range legacy {
		if len(vector) != embeddingDim {
			continue
		}
		ids = append(ids, id)
		vectors = append(vectors, vector)
	}
	if len(ids) > 0 {
		if err := s.upsertVectors(ids, vectors); err != nil {
			return
		}
	}
	s.removeLegacyFiles()
}

func (s *Semantic) removeLegacyFiles() {
	_ = os.Remove(s.binaryIndexPath())
	_ = os.Remove(s.indexPath())
}

func (s *Semantic) legacyVectors() map[int64][]float32 {
	if data, err := os.ReadFile(s.binaryIndexPath()); err == nil {
		if decoded, ok := decodeVectorIndex(data); ok {
			return decoded
		}
	}
	out := map[int64][]float32{}
	data, err := os.ReadFile(s.indexPath())
	if err != nil {
		return out
	}
	var raw map[string][]float32
	if jsonErr := json.Unmarshal(data, &raw); jsonErr == nil {
		for key, vector := range raw {
			var id int64
			if _, err := fmt.Sscan(key, &id); err == nil {
				out[id] = vector
			}
		}
	}
	return out
}

func int8Raw(vector []float32) []byte {
	_, values := quantizeVector(vector)
	raw := make([]byte, len(values))
	for i, value := range values {
		raw[i] = byte(value)
	}
	return raw
}

func placeholders(count int) string {
	return strings.TrimSuffix(strings.Repeat("?,", count), ",")
}

const vectorIndexMagic = "OATARA-VEC-1\n"

// quantizeVector scales one vector to int8 with a per-vector scale.
func quantizeVector(vector []float32) (float32, []int8) {
	var maxAbs float32
	for _, value := range vector {
		if abs := float32(math.Abs(float64(value))); abs > maxAbs {
			maxAbs = abs
		}
	}
	scale := maxAbs / 127
	out := make([]int8, len(vector))
	if scale == 0 {
		return 1, out
	}
	for i, value := range vector {
		q := math.Round(float64(value / scale))
		if q > 127 {
			q = 127
		}
		if q < -127 {
			q = -127
		}
		out[i] = int8(q)
	}
	return scale, out
}

func dequantizeVector(scale float32, values []int8) []float32 {
	out := make([]float32, len(values))
	for i, value := range values {
		out[i] = float32(value) * scale
	}
	return out
}

func decodeVectorIndex(data []byte) (map[int64][]float32, bool) {
	header := len(vectorIndexMagic) + 8
	if len(data) < header || string(data[:len(vectorIndexMagic)]) != vectorIndexMagic {
		return nil, false
	}
	dim := int(binary.LittleEndian.Uint32(data[len(vectorIndexMagic):]))
	count := int(binary.LittleEndian.Uint32(data[len(vectorIndexMagic)+4:]))
	if dim <= 0 || dim > 8192 || count < 0 {
		return nil, false
	}
	entrySize := 12 + dim
	if len(data) != header+count*entrySize {
		return nil, false
	}
	index := make(map[int64][]float32, count)
	offset := header
	for range count {
		id := int64(binary.LittleEndian.Uint64(data[offset:]))
		scale := math.Float32frombits(binary.LittleEndian.Uint32(data[offset+8:]))
		values := make([]int8, dim)
		for i := range values {
			values[i] = int8(data[offset+12+i])
		}
		index[id] = dequantizeVector(scale, values)
		offset += entrySize
	}
	return index, true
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

// SetError records the last indexing failure for the settings screen.
func (s *Semantic) SetError(errText string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.progress.Error = errText
}

func (s *Semantic) withEmbedder(run func(*E5Embedder) error) error {
	s.embedderMu.Lock()
	defer s.embedderMu.Unlock()
	s.mu.Lock()
	embedder := s.embedder
	if s.embedderIdle != nil {
		s.embedderIdle.Stop()
		s.embedderIdle = nil
	}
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
	err := run(embedder)
	s.mu.Lock()
	var timer *time.Timer
	timer = time.AfterFunc(embedderIdleTimeout, func() {
		s.embedderMu.Lock()
		defer s.embedderMu.Unlock()
		s.mu.Lock()
		if s.embedderIdle != timer {
			s.mu.Unlock()
			return
		}
		s.embedderIdle = nil
		idle := s.embedder
		s.embedder = nil
		s.mu.Unlock()
		if idle != nil {
			idle.Close()
		}
	})
	s.embedderIdle = timer
	s.mu.Unlock()
	return err
}

// EnsureQuantized swaps the FP32 embedding model for the INT8 copy
// once, in the background. Installs without a model download nothing.
// A failed download keeps the working FP32 model in place.
func (s *Semantic) EnsureQuantized() error {
	modelDir, found := ResolveE5ModelDir(s.dir)
	if !found || e5IsQuantized(modelDir) {
		return nil
	}
	report := func(done, total uint64) { s.reportDownload(done, total) }
	runtimeLib, err := EnsureOnnxRuntime(s.dir, report)
	if err != nil {
		return err
	}
	downloaded, err := DownloadE5Model(s.dir, report)
	if err != nil {
		return err
	}
	s.SetDownload(0, 0)
	embedder, err := OpenE5Embedder(downloaded, runtimeLib)
	if err != nil {
		return err
	}
	embedder.Close()
	removeLegacyE5Model(s.dir)
	return nil
}

func (s *Semantic) openEmbedder() (*E5Embedder, error) {
	report := func(done, total uint64) { s.reportDownload(done, total) }
	runtimeLib, err := EnsureOnnxRuntime(s.dir, report)
	if err != nil {
		return nil, err
	}
	modelDir, found := ResolveE5ModelDir(s.dir)
	if found && e5IsQuantized(modelDir) {
		s.SetDownload(0, 0)
		embedder, err := OpenE5Embedder(modelDir, runtimeLib)
		if err == nil {
			removeLegacyE5Model(s.dir)
		}
		return embedder, err
	}
	downloaded, downloadErr := DownloadE5Model(s.dir, report)
	if downloadErr == nil {
		s.SetDownload(0, 0)
		embedder, openErr := OpenE5Embedder(downloaded, runtimeLib)
		if openErr == nil {
			removeLegacyE5Model(s.dir)
			return embedder, nil
		}
		if found {
			return OpenE5Embedder(modelDir, runtimeLib)
		}
		return nil, openErr
	}
	if found {
		s.SetDownload(0, 0)
		return OpenE5Embedder(modelDir, runtimeLib)
	}
	return nil, downloadErr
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

// SQLite caps bound variables per statement, so writes batch at 500.
const vecBatchSize = 500

func (s *Semantic) upsertVectors(ids []int64, vectors [][]float32) error {
	if s.db == nil {
		return fmt.Errorf("Vector store is not attached")
	}
	for start := 0; start < len(ids); start += vecBatchSize {
		end := min(start+vecBatchSize, len(ids))
		if err := s.upsertBatch(ids[start:end], vectors[start:end]); err != nil {
			return err
		}
	}
	return nil
}

func (s *Semantic) upsertBatch(ids []int64, vectors [][]float32) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	if _, err := tx.Exec(`DELETE FROM vec_chunks WHERE chunk_id IN (`+placeholders(len(ids))+`)`, args...); err != nil {
		return err
	}
	stmt, err := tx.Prepare(`INSERT INTO vec_chunks(chunk_id, embedding) VALUES (?, vec_int8(?))`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for i, id := range ids {
		if _, err := stmt.Exec(id, int8Raw(vectors[i])); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Semantic) searchVector(query []float32, count int) ([]VectorHit, error) {
	if s.db == nil {
		return []VectorHit{}, nil
	}
	k := count
	if k <= 0 {
		k = s.Size()
	}
	if k == 0 {
		return []VectorHit{}, nil
	}
	rows, err := s.db.Query(`SELECT chunk_id, distance FROM vec_chunks WHERE embedding MATCH vec_int8(?) AND k = ? ORDER BY distance`, int8Raw(query), k)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hits := []VectorHit{}
	for rows.Next() {
		var id int64
		var distance float64
		if err := rows.Scan(&id, &distance); err != nil {
			return nil, err
		}
		hits = append(hits, VectorHit{ID: id, Similarity: float32(1 - distance)})
	}
	return hits, rows.Err()
}

// Add embeds chunks and stores them by row id.
func (s *Semantic) Add(items []SemanticItem) error {
	if len(items) == 0 {
		return nil
	}
	texts := make([]string, len(items))
	for i, item := range items {
		texts[i] = e5Passage(item.Chunk.Text)
	}
	vectors, err := s.Embed(texts)
	if err != nil {
		return err
	}
	if len(vectors) != len(items) {
		return fmt.Errorf("Embedding count mismatch")
	}
	ids := make([]int64, len(items))
	for i, item := range items {
		if len(vectors[i]) != embeddingDim {
			return fmt.Errorf("Embedding has %d dimensions, expected %d", len(vectors[i]), embeddingDim)
		}
		ids[i] = item.ID
	}
	return s.upsertVectors(ids, vectors)
}

// Remove deletes chunks from the index.
func (s *Semantic) Remove(ids []int64) error {
	if len(ids) == 0 || s.db == nil {
		return nil
	}
	for start := 0; start < len(ids); start += vecBatchSize {
		end := min(start+vecBatchSize, len(ids))
		args := make([]any, end-start)
		for i, id := range ids[start:end] {
			args[i] = id
		}
		if _, err := s.db.Exec(`DELETE FROM vec_chunks WHERE chunk_id IN (`+placeholders(len(args))+`)`, args...); err != nil {
			return err
		}
	}
	return nil
}

// Size returns the number of indexed chunks.
func (s *Semantic) Size() int {
	if s.db == nil {
		return 0
	}
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM vec_chunks`).Scan(&count); err != nil {
		return 0
	}
	return count
}

// Search returns nearest chunks, best first. Similarity is cosine.
func (s *Semantic) Search(question string, count int) ([]VectorHit, error) {
	vectors, err := s.Embed([]string{e5Query(question)})
	if err != nil {
		return nil, err
	}
	if len(vectors) == 0 {
		return []VectorHit{}, nil
	}
	if len(vectors[0]) != embeddingDim {
		return nil, fmt.Errorf("Embedding has %d dimensions, expected %d", len(vectors[0]), embeddingDim)
	}
	return s.searchVector(vectors[0], count)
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
	report := func(p SemanticProgress) {
		semantic.SetProgress(p.Running, p.Done, p.Total, p.Detail)
		if onProgress != nil {
			onProgress(p)
		}
	}
	for {
		pending, err := store.MeetingsNeedingChunks()
		if err != nil {
			return err
		}
		if len(pending) == 0 {
			break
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
	}
	orphans, err := store.OrphanMemoryChunkIDs()
	if err != nil {
		return err
	}
	if len(orphans) > 0 {
		if err := semantic.Remove(orphans); err != nil {
			return err
		}
		if err := store.DeleteMemoryChunks(orphans); err != nil {
			return err
		}
	}
	documents, err := store.MemoryDocumentsNeedingChunks()
	if err != nil {
		return err
	}
	if len(documents) > 0 {
		total := len(documents)
		report(SemanticProgress{Running: true, Done: 0, Total: total, Detail: "Embedding notes and chats"})
		for index, document := range documents {
			chunks := MemoryChunks(document)
			oldIDs, ids, err := store.ReplaceMemoryChunks(document.Kind, document.SourceID, document.UpdatedAt, chunks)
			if err != nil {
				return err
			}
			if len(oldIDs) > 0 {
				if err := semantic.Remove(oldIDs); err != nil {
					return err
				}
			}
			if len(chunks) == 0 {
				continue
			}
			items := make([]SemanticItem, len(ids))
			for i := range ids {
				items[i] = SemanticItem{ID: ids[i], Chunk: chunks[i]}
			}
			if err := semantic.Add(items); err != nil {
				return err
			}
			if err := store.MarkMemoryChunksEmbedded(ids); err != nil {
				return err
			}
			report(SemanticProgress{Running: true, Done: index + 1, Total: total, Detail: "Embedding notes and chats"})
		}
	}
	report(SemanticProgress{Running: false, Done: 0, Total: 0, Detail: "Ready"})
	return nil
}
