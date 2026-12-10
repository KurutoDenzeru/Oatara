package main

// Semantic chunking and vector search math. Port of the pure parts of
// src-tauri/src/semantic.rs: meeting chunking with overlap, timestamps, and
// cosine ranking. The E5 embedder and its on-disk index land in the
// embedding slice; search here runs over caller-supplied vectors.

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

const (
	chunkChars        = 900
	chunkOverlapChars = 160
	embeddingDim      = 384
)

// SemanticChunk is one searchable piece of a meeting.
type SemanticChunk struct {
	StartMs *int64
	EndMs   *int64
	Text    string
}

// TimestampMs formats milliseconds as m:ss or h:mm:ss.
func TimestampMs(ms uint64) string {
	totalSeconds := ms / 1000
	hours := totalSeconds / 3600
	minutes := (totalSeconds % 3600) / 60
	seconds := totalSeconds % 60
	if hours > 0 {
		return fmt.Sprintf("%d:%02d:%02d", hours, minutes, seconds)
	}
	return fmt.Sprintf("%d:%02d", minutes, seconds)
}

func tailChars(text string, max int) string {
	runes := []rune(text)
	if len(runes) <= max {
		return text
	}
	return string(runes[len(runes)-max:])
}

// MeetingChunks turns one meeting into overlapping chunks. The header
// (title, summary, notes) comes first with no transcript time; the
// transcript keeps the first segment time of each chunk.
func MeetingChunks(detail MeetingDetail) []SemanticChunk {
	out := []SemanticChunk{}

	header := strings.TrimSpace(detail.Title) + "\n"
	if detail.Summary != nil && strings.TrimSpace(*detail.Summary) != "" {
		header += "\nSummary:\n" + strings.TrimSpace(*detail.Summary) + "\n"
	}
	notes := strings.TrimSpace(detail.UserNotes)
	if notes != "" {
		header += "\nNotes:\n" + notes + "\n"
	}
	if strings.TrimSpace(header) != "" {
		out = append(out, SemanticChunk{Text: strings.TrimSpace(header)})
	}


	var current strings.Builder
	var start, end *int64
	for _, segment := range detail.Segments {
		speaker := segment.Speaker
		if renamed, ok := detail.Speakers[segment.Speaker]; ok {
			speaker = renamed
		}
		startMs := segment.StartMs
		if startMs < 0 {
			startMs = 0
		}
		line := fmt.Sprintf("[%s] %s: %s\n", TimestampMs(uint64(startMs)), speaker, strings.TrimSpace(segment.Text))
		if strings.TrimSpace(current.String()) != "" && runeCount(current.String())+runeCount(line) > chunkChars {
			out = append(out, SemanticChunk{StartMs: start, EndMs: end, Text: strings.TrimSpace(current.String())})
			tail := tailChars(current.String(), chunkOverlapChars)
			current.Reset()
			current.WriteString(tail)
			s := segment.StartMs
			e := segment.EndMs
			start = &s
			end = &e
		} else {
			if start == nil {
				s := segment.StartMs
				start = &s
			}
			e := segment.EndMs
			end = &e
		}
		current.WriteString(line)
	}
	if strings.TrimSpace(current.String()) != "" {
		out = append(out, SemanticChunk{StartMs: start, EndMs: end, Text: strings.TrimSpace(current.String())})
	}

	kept := []SemanticChunk{}
	for _, chunk := range out {
		if strings.TrimSpace(chunk.Text) != "" {
			kept = append(kept, chunk)
		}
	}
	return kept
}

// CosineSimilarity returns the cosine of two equal-length vectors.
func CosineSimilarity(a, b []float32) float64 {
	if len(a) != len(b) || len(a) == 0 {
		return 0
	}
	var dot, normA, normB float64
	for i := range a {
		dot += float64(a[i]) * float64(b[i])
		normA += float64(a[i]) * float64(a[i])
		normB += float64(b[i]) * float64(b[i])
	}
	if normA == 0 || normB == 0 {
		return 0
	}
	return dot / (math.Sqrt(normA) * math.Sqrt(normB))
}

// VectorHit is one search result: a chunk row id and its similarity.
type VectorHit struct {
	ID         int64
	Similarity float32
}

// SearchVectors ranks ids by cosine similarity to the query, best first.
func SearchVectors(query []float32, vectors map[int64][]float32, count int) []VectorHit {
	hits := []VectorHit{}
	for id, vector := range vectors {
		hits = append(hits, VectorHit{ID: id, Similarity: float32(CosineSimilarity(query, vector))})
	}
	sort.Slice(hits, func(i, j int) bool {
		if hits[i].Similarity != hits[j].Similarity {
			return hits[i].Similarity > hits[j].Similarity
		}
		return hits[i].ID < hits[j].ID
	})
	if count >= 0 && len(hits) > count {
		hits = hits[:count]
	}
	return hits
}
