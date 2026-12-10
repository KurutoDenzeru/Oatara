package main

// SentencePiece Unigram tokenizer for multilingual E5. Port of the encoding
// path the Rust app gets from the tokenizers crate with this tokenizer.json:
// lowercase plus whitespace collapse, metaspace replacement, Viterbi over
// piece scores, then <s> ... </s> wrapping capped at 512 tokens.

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

var spacesCollapse = regexp.MustCompile(` {2,}`)

type unigramTokenizer struct {
	vocab         map[string]int32
	scores        []float64
	unkID         int32
	clsID         int32
	sepID         int32
	padID         int32
	maxPieceRunes int
	unkScore      float64
	piecesByID    []string
}

type unigramModelFile struct {
	Model struct {
		Type  string  `json:"type"`
		UnkID int32   `json:"unk_id"`
		Vocab [][]any `json:"vocab"`
	} `json:"model"`
}

func loadUnigramTokenizer(path string) (*unigramTokenizer, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var file unigramModelFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("read tokenizer: %w", err)
	}
	if file.Model.Type != "Unigram" {
		return nil, fmt.Errorf("tokenizer model is %q, want Unigram", file.Model.Type)
	}
	tok := &unigramTokenizer{
		vocab:      make(map[string]int32, len(file.Model.Vocab)),
		scores:     make([]float64, len(file.Model.Vocab)),
		piecesByID: make([]string, len(file.Model.Vocab)),
		unkID:      file.Model.UnkID,
	}
	minScore := math.Inf(1)
	for id, pair := range file.Model.Vocab {
		if len(pair) != 2 {
			return nil, fmt.Errorf("tokenizer vocab entry %d has %d fields", id, len(pair))
		}
		piece, ok := pair[0].(string)
		if !ok {
			return nil, fmt.Errorf("tokenizer vocab entry %d piece is not a string", id)
		}
		score, _ := pair[1].(float64)
		tok.vocab[piece] = int32(id)
		tok.piecesByID[id] = piece
		tok.scores[id] = score
		if n := utf8.RuneCountInString(piece); n > tok.maxPieceRunes {
			tok.maxPieceRunes = n
		}
		if score < minScore {
			minScore = score
		}
	}
	// The unk piece score in the vocab is a placeholder 0. SentencePiece
	// scores unknowns below the worst real piece.
	tok.unkScore = minScore - 10.0
	tok.clsID = tok.specialID("<s>")
	tok.sepID = tok.specialID("</s>")
	tok.padID = tok.specialID("<pad>")
	return tok, nil
}

func (t *unigramTokenizer) specialID(piece string) int32 {
	if id, ok := t.vocab[piece]; ok {
		return id
	}
	return t.unkID
}

func (t *unigramTokenizer) normalize(text string) string {
	// The Rust precompiled charsmap folds case and compatibility forms. NFKC
	// plus lowercase matches it closely for meeting text.
	normalized, _, err := transform.String(norm.NFKC, text)
	if err == nil {
		text = normalized
	}
	text = strings.ToLower(text)
	text = spacesCollapse.ReplaceAllString(text, " ")
	return text
}

// Encode tokenizes one text into input ids capped at maxLen (with specials).
func (t *unigramTokenizer) Encode(text string, maxLen int) []int64 {
	pieces := t.viterbiPieces(t.normalize(text))
	ids := make([]int64, 0, len(pieces)+2)
	ids = append(ids, int64(t.clsID))
	for _, piece := range pieces {
		ids = append(ids, int64(t.vocab[piece]))
	}
	ids = append(ids, int64(t.sepID))
	if maxLen > 0 && len(ids) > maxLen {
		trimmed := make([]int64, maxLen)
		copy(trimmed, ids[:maxLen-1])
		trimmed[maxLen-1] = int64(t.sepID)
		ids = trimmed
	}
	return ids
}

type latticeNode struct {
	pos  int // rune index at end of this piece
	prev int // index into nodes of previous piece end, or -1
	id   int32
}

func (t *unigramTokenizer) viterbiPieces(text string) []string {
	// Metaspace: every space becomes U+2581, with a prefix marker.
	text = "▁" + strings.ReplaceAll(text, " ", "▁")
	runes := []rune(text)
	n := len(runes)
	if n == 0 {
		return nil
	}
	unkScore := t.unkScore
	best := make([]float64, n+1)
	prevNode := make([]int, n+1)
	prevPiece := make([]int32, n+1)
	for i := range best {
		best[i] = -1e30
		prevNode[i] = -1
	}
	best[0] = 0
	// Unknown pieces never win over a real piece that covers the same span,
	// but single runes always stay reachable through the unk path.
	for i := 0; i < n; i++ {
		if best[i] <= -1e29 {
			continue
		}
		// Unknown single rune.
		if score := best[i] + unkScore; score > best[i+1] {
			best[i+1] = score
			prevNode[i+1] = i
			prevPiece[i+1] = -1
		}
		maxJ := i + t.maxPieceRunes
		if maxJ > n {
			maxJ = n
		}
		for j := i + 1; j <= maxJ; j++ {
			piece := string(runes[i:j])
			id, ok := t.vocab[piece]
			if !ok {
				continue
			}
			if score := best[i] + t.scores[id]; score > best[j] {
				best[j] = score
				prevNode[j] = i
				prevPiece[j] = id
			}
		}
	}
	// Backtrack.
	var reversed []string
	for pos := n; pos > 0; {
		id := prevPiece[pos]
		prev := prevNode[pos]
		if prev < 0 {
			break
		}
		if id < 0 {
			reversed = append(reversed, "<unk>")
		} else {
			reversed = append(reversed, t.piecesByID[id])
		}
		pos = prev
	}
	for i, j := 0, len(reversed)-1; i < j; i, j = i+1, j-1 {
		reversed[i], reversed[j] = reversed[j], reversed[i]
	}
	return reversed
}

// EncodeBatch tokenizes texts and pads to the longest row. It returns input
// ids, attention masks, and token type ids as int64 tensors flattened in
// row-major order, plus the padded length.
func (t *unigramTokenizer) EncodeBatch(texts []string, maxLen int) (ids, mask, types []int64, width int) {
	rows := make([][]int64, len(texts))
	width = 0
	for i, text := range texts {
		rows[i] = t.Encode(text, maxLen)
		if len(rows[i]) > width {
			width = len(rows[i])
		}
	}
	if width == 0 {
		width = 1
	}
	batch := len(texts)
	ids = make([]int64, batch*width)
	mask = make([]int64, batch*width)
	types = make([]int64, batch*width)
	for i, row := range rows {
		for j, id := range row {
			ids[i*width+j] = id
			mask[i*width+j] = 1
		}
		for j := len(row); j < width; j++ {
			ids[i*width+j] = int64(t.padID)
		}
	}
	return ids, mask, types, width
}

// MeanPoolNormalize averages token vectors over the mask and L2-normalizes.
func MeanPoolNormalize(vectors []float32, batch, width, dim int, mask []int64) [][]float32 {
	out := make([][]float32, batch)
	for b := 0; b < batch; b++ {
		pooled := make([]float32, dim)
		count := 0
		for w := 0; w < width; w++ {
			if mask[b*width+w] == 0 {
				continue
			}
			count++
			base := (b*width + w) * dim
			for d := 0; d < dim; d++ {
				pooled[d] += vectors[base+d]
			}
		}
		if count > 0 {
			inv := float32(1.0) / float32(count)
			for d := range pooled {
				pooled[d] *= inv
			}
		}
		normalizeL2(pooled)
		out[b] = pooled
	}
	return out
}

func normalizeL2(v []float32) {
	var sum float32
	for _, x := range v {
		sum += x * x
	}
	if sum == 0 {
		return
	}
	inv := float32(1.0) / float32(math.Sqrt(float64(sum)))
	for i := range v {
		v[i] *= inv
	}
}
