package app

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	sherpa_onnx "github.com/k2-fsa/sherpa-onnx-go/v2/sherpa_onnx"
)

// VoiceIDThreshold is the cosine score a speaker match must clear.
// Sherpa speaker embeddings use 0.25 as the default search threshold.
const VoiceIDThreshold float32 = 0.25

// EnrolledSpeaker is one consented voice print stored on this device.
type EnrolledSpeaker struct {
	Name      string    `json:"name"`
	Embedding []float32 `json:"embedding"`
}

// voiceprintFile holds enrolled speakers for this device.
type voiceprintFile struct {
	Speakers []EnrolledSpeaker `json:"speakers"`
}

func voiceprintPath(modelsRoot string) string {
	return filepath.Join(modelsRoot, "diarization", "voiceprints.json")
}

// LoadVoiceprints reads enrolled speakers. A missing file means none enrolled.
func LoadVoiceprints(modelsRoot string) ([]EnrolledSpeaker, error) {
	path := voiceprintPath(modelsRoot)
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return []EnrolledSpeaker{}, nil
		}
		return nil, err
	}
	var file voiceprintFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, err
	}
	if file.Speakers == nil {
		return []EnrolledSpeaker{}, nil
	}
	return file.Speakers, nil
}

func saveVoiceprints(modelsRoot string, speakers []EnrolledSpeaker) error {
	path := voiceprintPath(modelsRoot)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(voiceprintFile{Speakers: speakers}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// EnrollSpeaker stores one voice print from a WAV clip.
// Consent must be true. The caller records the tap that grants it.
func EnrollSpeaker(modelsRoot, wavPath, name string, consent bool) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return fmt.Errorf("speaker name is required")
	}
	if !consent {
		return fmt.Errorf("voice enrollment needs consent")
	}
	if !fileExists(wavPath) {
		return fmt.Errorf("enrollment clip does not exist")
	}
	models, err := EnsureDiarizeModels(modelsRoot)
	if err != nil {
		return err
	}
	embedding, err := computeEmbedding(wavPath, models.Embedding)
	if err != nil {
		return err
	}
	speakers, err := LoadVoiceprints(modelsRoot)
	if err != nil {
		return err
	}
	for i := range speakers {
		if speakers[i].Name == name {
			speakers[i].Embedding = embedding
			return saveVoiceprints(modelsRoot, speakers)
		}
	}
	speakers = append(speakers, EnrolledSpeaker{Name: name, Embedding: embedding})
	return saveVoiceprints(modelsRoot, speakers)
}

// computeEmbedding extracts one speaker vector from a mono WAV clip.
func computeEmbedding(wavPath, embeddingModel string) ([]float32, error) {
	rate, samples, err := readMonoAudio(wavPath)
	if err != nil {
		return nil, err
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	if len(samples) == 0 {
		return nil, fmt.Errorf("enrollment clip has no audio")
	}
	config := sherpa_onnx.SpeakerEmbeddingExtractorConfig{Model: embeddingModel}
	extractor := sherpa_onnx.NewSpeakerEmbeddingExtractor(&config)
	if extractor == nil {
		return nil, fmt.Errorf("Cannot load the speaker embedding model")
	}
	defer sherpa_onnx.DeleteSpeakerEmbeddingExtractor(extractor)
	stream := extractor.CreateStream()
	if stream == nil {
		return nil, fmt.Errorf("Cannot create the speaker embedding stream")
	}
	defer sherpa_onnx.DeleteOnlineStream(stream)
	stream.AcceptWaveform(TargetRate, samples)
	stream.InputFinished()
	if !extractor.IsReady(stream) {
		return nil, fmt.Errorf("speaker embedding is not ready")
	}
	embedding := extractor.Compute(stream)
	if len(embedding) == 0 {
		return nil, fmt.Errorf("speaker embedding is empty")
	}
	return embedding, nil
}

// matchEnrolledForSamples returns the enrolled name for one sample slice.
func matchEnrolledForSamples(samples []float32, speakers []EnrolledSpeaker, manager *sherpa_onnx.SpeakerEmbeddingManager, extractor *sherpa_onnx.SpeakerEmbeddingExtractor) string {
	if len(samples) == 0 || len(speakers) == 0 || manager == nil || extractor == nil {
		return ""
	}
	stream := extractor.CreateStream()
	if stream == nil {
		return ""
	}
	defer sherpa_onnx.DeleteOnlineStream(stream)
	stream.AcceptWaveform(TargetRate, samples)
	stream.InputFinished()
	if !extractor.IsReady(stream) {
		return ""
	}
	embedding := extractor.Compute(stream)
	if len(embedding) == 0 {
		return ""
	}
	return manager.Search(embedding, VoiceIDThreshold)
}

// sliceSamples cuts one time span out of a sample slice.
func sliceSamples(samples []float32, startMs, endMs int64) []float32 {
	if len(samples) == 0 {
		return nil
	}
	start := int(startMs * int64(TargetRate) / 1000)
	end := int(endMs * int64(TargetRate) / 1000)
	if start < 0 {
		start = 0
	}
	if end > len(samples) {
		end = len(samples)
	}
	if start >= end {
		return nil
	}
	return samples[start:end]
}

// ApplyVoiceName renames one cluster label to an enrolled name.
func ApplyVoiceName(segments []TranscriptSegment, label, name string) []TranscriptSegment {
	if label == "" || name == "" {
		return segments
	}
	for i := range segments {
		if segments[i].Speaker == label {
			segments[i].Speaker = name
		}
	}
	return segments
}

// applyEnrolledVoices matches each cluster span to enrolled speakers.
// Mic and system weavers keep separate spans. A match renames the cluster.
func applyEnrolledVoices(dir string, segments []TranscriptSegment, embeddingModel string, modelsRoot string) []TranscriptSegment {
	enrolled, err := LoadVoiceprints(modelsRoot)
	if err != nil || len(enrolled) == 0 {
		return segments
	}
	config := sherpa_onnx.SpeakerEmbeddingExtractorConfig{Model: embeddingModel}
	extractor := sherpa_onnx.NewSpeakerEmbeddingExtractor(&config)
	if extractor == nil {
		return segments
	}
	defer sherpa_onnx.DeleteSpeakerEmbeddingExtractor(extractor)
	manager := sherpa_onnx.NewSpeakerEmbeddingManager(extractor.Dim())
	if manager == nil {
		return segments
	}
	defer sherpa_onnx.DeleteSpeakerEmbeddingManager(manager)
	for _, speaker := range enrolled {
		if len(speaker.Embedding) > 0 {
			manager.Register(speaker.Name, speaker.Embedding)
		}
	}
	type span struct {
		label string
		start int64
		end   int64
	}
	spans := map[string]span{}
	order := []string{}
	for _, seg := range segments {
		cur, ok := spans[seg.Speaker]
		if !ok {
			spans[seg.Speaker] = span{label: seg.Speaker, start: seg.StartMs, end: seg.EndMs}
			order = append(order, seg.Speaker)
		} else {
			if seg.StartMs < cur.start {
				cur.start = seg.StartMs
			}
			if seg.EndMs > cur.end {
				cur.end = seg.EndMs
			}
			spans[seg.Speaker] = cur
		}
	}
	readSource := func(name string) []float32 {
		path := filepath.Join(dir, name)
		if !fileExists(path) {
			return nil
		}
		rate, samples, readErr := readMonoAudio(path)
		if readErr != nil {
			return nil
		}
		if rate != TargetRate {
			samples = resampleAudio(samples, rate, TargetRate)
		}
		return samples
	}
	micSamples := readSource("mic.wav")
	systemSamples := readSource("system.wav")
	for _, label := range order {
		sp := spans[label]
		full := append(append([]float32{}, sliceSamples(micSamples, sp.start, sp.end)...), sliceSamples(systemSamples, sp.start, sp.end)...)
		if len(full) == 0 {
			continue
		}
		if name := matchEnrolledForSamples(full, enrolled, manager, extractor); name != "" {
			segments = ApplyVoiceName(segments, label, name)
		}
	}
	return segments
}
