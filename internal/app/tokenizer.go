package app

// Gemma SentencePiece BPE tokenizer loaded from Hugging Face tokenizer.json:
// spaces become the metaspace marker, merges apply in rank order, unknown
// characters fall back to byte tokens, and <bos> ... <eos> wrap each input.

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"strings"
)

const gemmaMaxTokens = 2048

type gemmaTokenizer struct {
	vocab          map[string]int32
	mergeRank      map[[2]int32]int
	mergeNewID     map[[2]int32]int32
	unkID          int32
	bosID          int32
	eosID          int32
	padID          int32
	byteFallback   [256]int32
	byteFallbackOn bool
}

type gemmaTokenizerFile struct {
	Model struct {
		Type         string           `json:"type"`
		Vocab        map[string]int32 `json:"vocab"`
		Merges       [][]string       `json:"merges"`
		ByteFallback bool             `json:"byte_fallback"`
		UnkToken     string           `json:"unk_token"`
	} `json:"model"`
}

func loadGemmaTokenizer(path string) (*gemmaTokenizer, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var file gemmaTokenizerFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("read tokenizer: %w", err)
	}
	if file.Model.Type != "BPE" {
		return nil, fmt.Errorf("tokenizer model is %q, want BPE", file.Model.Type)
	}
	tok := &gemmaTokenizer{
		vocab:          file.Model.Vocab,
		mergeRank:      make(map[[2]int32]int, len(file.Model.Merges)),
		mergeNewID:     make(map[[2]int32]int32, len(file.Model.Merges)),
		byteFallbackOn: file.Model.ByteFallback,
	}
	for rank, pair := range file.Model.Merges {
		if len(pair) != 2 {
			continue
		}
		left, okLeft := tok.vocab[pair[0]]
		right, okRight := tok.vocab[pair[1]]
		merged, okMerged := tok.vocab[pair[0]+pair[1]]
		if !okLeft || !okRight || !okMerged {
			continue
		}
		key := [2]int32{left, right}
		if _, exists := tok.mergeRank[key]; exists {
			continue
		}
		tok.mergeRank[key] = rank
		tok.mergeNewID[key] = merged
	}
	tok.unkID = tok.lookup(file.Model.UnkToken, 3)
	tok.bosID = tok.lookup("<bos>", 2)
	tok.eosID = tok.lookup("<eos>", 1)
	tok.padID = tok.lookup("<pad>", 0)
	for b := range 256 {
		tok.byteFallback[b] = tok.lookup(fmt.Sprintf("<0x%02X>", b), tok.unkID)
	}
	return tok, nil
}

func (t *gemmaTokenizer) lookup(token string, fallback int32) int32 {
	if id, ok := t.vocab[token]; ok {
		return id
	}
	return fallback
}

func (t *gemmaTokenizer) initialSymbols(text string) []int32 {
	text = strings.ReplaceAll(text, " ", "▁")
	symbols := make([]int32, 0, len(text))
	for _, r := range text {
		if id, ok := t.vocab[string(r)]; ok {
			symbols = append(symbols, id)
			continue
		}
		if !t.byteFallbackOn {
			symbols = append(symbols, t.unkID)
			continue
		}
		for _, b := range []byte(string(r)) {
			symbols = append(symbols, t.byteFallback[b])
		}
	}
	return symbols
}

func (t *gemmaTokenizer) merge(symbols []int32) []int32 {
	for len(symbols) > 1 {
		bestRank := len(t.mergeRank) + 1
		var best [2]int32
		found := false
		for i := 0; i+1 < len(symbols); i++ {
			pair := [2]int32{symbols[i], symbols[i+1]}
			rank, ok := t.mergeRank[pair]
			if ok && rank < bestRank {
				bestRank = rank
				best = pair
				found = true
			}
		}
		if !found {
			break
		}
		merged := t.mergeNewID[best]
		next := make([]int32, 0, len(symbols))
		for i := 0; i < len(symbols); i++ {
			if i+1 < len(symbols) && symbols[i] == best[0] && symbols[i+1] == best[1] {
				next = append(next, merged)
				i++
				continue
			}
			next = append(next, symbols[i])
		}
		symbols = next
	}
	return symbols
}

// Encode tokenizes one text into input ids capped at maxLen with specials.
func (t *gemmaTokenizer) Encode(text string, maxLen int) []int64 {
	if maxLen <= 0 {
		maxLen = gemmaMaxTokens
	}
	symbols := t.merge(t.initialSymbols(text))
	ids := make([]int64, 0, len(symbols)+2)
	ids = append(ids, int64(t.bosID))
	for _, id := range symbols {
		ids = append(ids, int64(id))
	}
	ids = append(ids, int64(t.eosID))
	if len(ids) > maxLen {
		trimmed := make([]int64, maxLen)
		copy(trimmed, ids[:maxLen-1])
		trimmed[maxLen-1] = int64(t.eosID)
		ids = trimmed
	}
	return ids
}

// EncodeBatch tokenizes texts and pads to the longest row.
func (t *gemmaTokenizer) EncodeBatch(texts []string, maxLen int) (ids, mask []int64, width int) {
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
	for i, row := range rows {
		for j, id := range row {
			ids[i*width+j] = id
			mask[i*width+j] = 1
		}
		for j := len(row); j < width; j++ {
			ids[i*width+j] = int64(t.padID)
		}
	}
	return ids, mask, width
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
