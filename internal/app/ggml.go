package app

// GGML Whisper models (a single .bin file from whisper.cpp) transcribe
// through the upstream Go bindings in third_party/whisper.cpp.
//
// The static whisper.cpp libraries build once per machine with
// scripts/build-whisper.sh. Without them the link fails on -lwhisper.

/*
#cgo CFLAGS: -I${SRCDIR}/../../third_party/whisper.cpp/include -I${SRCDIR}/../../third_party/whisper.cpp/ggml/include
#cgo darwin LDFLAGS: -L${SRCDIR}/../../third_party/whisper.cpp/build_go/src -L${SRCDIR}/../../third_party/whisper.cpp/build_go/ggml/src -L${SRCDIR}/../../third_party/whisper.cpp/build_go/ggml/src/ggml-blas -L${SRCDIR}/../../third_party/whisper.cpp/build_go/ggml/src/ggml-metal
#cgo linux LDFLAGS: -L${SRCDIR}/../../third_party/whisper.cpp/build_go/src -L${SRCDIR}/../../third_party/whisper.cpp/build_go/ggml/src
#cgo windows LDFLAGS: -L${SRCDIR}/../../third_party/whisper.cpp/build_go/src -L${SRCDIR}/../../third_party/whisper.cpp/build_go/ggml/src
*/
import "C"

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	whisper "github.com/ggerganov/whisper.cpp/bindings/go/pkg/whisper"
)

// GgmlModelFile finds the first root-level ggml Whisper model file in a
// folder, if any. Names sort so the pick stays stable across runs.
func GgmlModelFile(dir string) (string, bool) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", false
	}
	var found []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := strings.ToLower(entry.Name())
		if strings.HasPrefix(name, "ggml") && strings.HasSuffix(name, ".bin") {
			found = append(found, filepath.Join(dir, entry.Name()))
		}
	}
	if len(found) == 0 {
		return "", false
	}
	sort.Strings(found)
	return found[0], true
}

// GgmlInMarket finds a downloaded market repo holding a ggml Whisper model.
func GgmlInMarket(modelsRoot string) (string, bool) {
	authors, err := os.ReadDir(filepath.Join(modelsRoot, "market"))
	if err != nil {
		return "", false
	}
	var repos []string
	for _, author := range authors {
		if !author.IsDir() {
			continue
		}
		authorDir := filepath.Join(modelsRoot, "market", author.Name())
		entries, err := os.ReadDir(authorDir)
		if err != nil {
			continue
		}
		for _, repo := range entries {
			if repo.IsDir() {
				repos = append(repos, filepath.Join(authorDir, repo.Name()))
			}
		}
	}
	sort.Strings(repos)
	for _, repo := range repos {
		if model, ok := GgmlModelFile(repo); ok {
			return model, true
		}
	}
	return "", false
}

// TranscribeGgml transcribes a mono WAV with a ggml Whisper model. Progress
// reports percent already done out of 100.
func TranscribeGgml(wav, model string, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	return TranscribeGgmlWithOptions(wav, model, language, TranscribeOptions{}, progress)
}

// TranscribeGgmlWithOptions transcribes with optional vocabulary terms.
func TranscribeGgmlWithOptions(wav, model string, language string, options TranscribeOptions, progress func(done, total uint32)) ([]RawSegment, error) {
	sampleRate, samples, err := readMonoAudio(wav)
	if err != nil {
		return nil, err
	}
	if len(samples) == 0 {
		return nil, fmt.Errorf("Recording is empty")
	}
	if sampleRate != TargetRate {
		samples = resampleAudio(samples, sampleRate, TargetRate)
	}

	whisperModel, err := whisper.New(model)
	if err != nil {
		return nil, fmt.Errorf("whisper.cpp could not load the ggml model: %v", err)
	}
	defer whisperModel.Close()

	ctx, err := whisperModel.NewContext()
	if err != nil {
		return nil, fmt.Errorf("whisper.cpp could not load the ggml model: %v", err)
	}

	// English-only (.en) models refuse SetLanguage in the binding and
	// transcribe English by construction, so only multilingual models
	// take a language here.
	if whisperModel.IsMultilingual() {
		lang := WhisperLanguage(language)
		if lang == "" {
			lang = "auto"
		}
		if err := ctx.SetLanguage(lang); err != nil {
			return nil, fmt.Errorf("whisper.cpp failed: %v", err)
		}
	}
	ctx.SetThreads(uint(recognitionThreads(8)))
	ctx.SetBeamSize(5)
	if prompt := vocabularyPrompt(options.Vocabulary); prompt != "" {
		ctx.SetInitialPrompt(prompt)
	}

	var segments []RawSegment
	err = ctx.Process(samples, nil, func(segment whisper.Segment) {
		text := strings.TrimSpace(segment.Text)
		if text == "" {
			return
		}
		segments = append(segments, RawSegment{
			StartMs: uint64(maxI64(segment.Start.Milliseconds(), 0)),
			EndMs:   uint64(maxI64(segment.End.Milliseconds(), 0)),
			Text:    text,
		})
	}, func(percent int) {
		if progress != nil {
			progress(uint32(clampInt(percent, 0, 100)), 100)
		}
	})
	if err != nil {
		return nil, fmt.Errorf("whisper.cpp failed: %v", err)
	}
	if progress != nil {
		progress(100, 100)
	}
	return segments, nil
}

type ggmlDictationDecoder struct {
	model whisper.Model
	ctx   whisper.Context
}

func vocabularyPrompt(terms []string) string {
	cleaned := make([]string, 0, len(terms))
	for _, term := range terms {
		if term = strings.TrimSpace(term); term != "" {
			cleaned = append(cleaned, term)
		}
	}
	if len(cleaned) == 0 {
		return ""
	}
	return "Names and terms: " + strings.Join(cleaned, ", ")
}

func openGgmlDictationDecoder(path, language string, vocabulary ...string) (*ggmlDictationDecoder, error) {
	model, err := whisper.New(path)
	if err != nil {
		return nil, fmt.Errorf("whisper.cpp could not load the ggml model: %v", err)
	}
	ctx, err := model.NewContext()
	if err != nil {
		model.Close()
		return nil, fmt.Errorf("whisper.cpp could not load the ggml model: %v", err)
	}
	if model.IsMultilingual() {
		lang := WhisperLanguage(language)
		if lang == "" {
			lang = "auto"
		}
		if err := ctx.SetLanguage(lang); err != nil {
			model.Close()
			return nil, fmt.Errorf("whisper.cpp failed: %v", err)
		}
	}
	ctx.SetThreads(uint(recognitionThreads(2)))
	// Dictation favors low latency and CPU headroom over beam search.
	ctx.SetBeamSize(1)
	if prompt := vocabularyPrompt(vocabulary); prompt != "" {
		ctx.SetInitialPrompt(prompt)
	}
	return &ggmlDictationDecoder{model: model, ctx: ctx}, nil
}

func (d *ggmlDictationDecoder) Decode(samples []float32) (string, error) {
	if len(samples) == 0 {
		return "", nil
	}
	var parts []string
	err := d.ctx.Process(samples, nil, func(segment whisper.Segment) {
		text := strings.TrimSpace(segment.Text)
		if text != "" {
			parts = append(parts, text)
		}
	}, nil)
	if err != nil {
		return "", fmt.Errorf("whisper.cpp failed: %v", err)
	}
	return strings.Join(parts, " "), nil
}

func (d *ggmlDictationDecoder) Close() {
	if d.model != nil {
		d.model.Close()
		d.model = nil
	}
}

func maxI64(v, floor int64) int64 {
	if v < floor {
		return floor
	}
	return v
}

func clampInt(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
