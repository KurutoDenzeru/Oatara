package app

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"com.oatara.app/internal/audio"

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

// clusterMergeThreshold is the cosine score where two clusters count as
// one voice across the mic and system sources. TitaNet same-speaker
// pairs sit well above it; cross-speaker pairs sit below.
const clusterMergeThreshold float32 = 0.55

func loadSourceSamples(dir, name string) []float32 {
	path := audio.SourcePath(dir, name)
	if !fileExists(path) {
		return nil
	}
	rate, samples, err := readMonoAudio(path)
	if err != nil {
		return nil
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	return samples
}

func sliceEnergy(samples []float32) float64 {
	if len(samples) == 0 {
		return 0
	}
	total := 0.0
	for _, sample := range samples {
		total += math.Abs(float64(sample))
	}
	return total / float64(len(samples))
}

// bestSourceSlice cuts one span from the louder of the two sources.
func bestSourceSlice(mic, system []float32, startMs, endMs int64) []float32 {
	micSlice := sliceSamples(mic, startMs, endMs)
	systemSlice := sliceSamples(system, startMs, endMs)
	if sliceEnergy(systemSlice) > sliceEnergy(micSlice) {
		return systemSlice
	}
	return micSlice
}

func extractEmbedding(samples []float32, extractor *sherpa_onnx.SpeakerEmbeddingExtractor) []float32 {
	if len(samples) == 0 || extractor == nil {
		return nil
	}
	stream := extractor.CreateStream()
	if stream == nil {
		return nil
	}
	defer sherpa_onnx.DeleteOnlineStream(stream)
	stream.AcceptWaveform(TargetRate, samples)
	stream.InputFinished()
	if !extractor.IsReady(stream) {
		return nil
	}
	return extractor.Compute(stream)
}

func cosine32(a, b []float32) float32 {
	if len(a) == 0 || len(a) != len(b) {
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
	return float32(dot / math.Sqrt(normA*normB))
}

// clusterMergePlan maps each label that matches an earlier cluster to
// that earlier label. Labels arrive in first-appearance order.
func clusterMergePlan(labels []string, embeddings map[string][]float32) map[string]string {
	plan := map[string]string{}
	survivors := []string{}
	for _, label := range labels {
		embedding := embeddings[label]
		if len(embedding) == 0 {
			continue
		}
		merged := ""
		for _, survivor := range survivors {
			if cosine32(embedding, embeddings[survivor]) >= clusterMergeThreshold {
				merged = survivor
				break
			}
		}
		if merged != "" {
			plan[label] = merged
			continue
		}
		survivors = append(survivors, label)
	}
	return plan
}

// labelOrder returns distinct speaker labels in first-appearance order.
func labelOrder(segments []TranscriptSegment) []string {
	seen := map[string]bool{}
	order := []string{}
	for _, segment := range segments {
		if !seen[segment.Speaker] {
			seen[segment.Speaker] = true
			order = append(order, segment.Speaker)
		}
	}
	return order
}

// mergeSimilarClusters folds clusters with matching voice embeddings
// into one label, so one person heard on both sources counts once.
func mergeSimilarClusters(dir string, segments []TranscriptSegment, embeddingModel string) []TranscriptSegment {
	labels := labelOrder(segments)
	if len(labels) < 2 {
		return segments
	}
	extractor := sherpa_onnx.NewSpeakerEmbeddingExtractor(&sherpa_onnx.SpeakerEmbeddingExtractorConfig{Model: embeddingModel})
	if extractor == nil {
		return segments
	}
	defer sherpa_onnx.DeleteSpeakerEmbeddingExtractor(extractor)
	micSamples := loadSourceSamples(dir, "mic")
	systemSamples := loadSourceSamples(dir, "system")
	embeddings := map[string][]float32{}
	for _, label := range labels {
		var longest *TranscriptSegment
		for i := range segments {
			if segments[i].Speaker != label {
				continue
			}
			if longest == nil || segments[i].EndMs-segments[i].StartMs > longest.EndMs-longest.StartMs {
				longest = &segments[i]
			}
		}
		if longest == nil {
			continue
		}
		slice := bestSourceSlice(micSamples, systemSamples, longest.StartMs, longest.EndMs)
		if embedding := extractEmbedding(slice, extractor); len(embedding) > 0 {
			embeddings[label] = embedding
		}
	}
	for from, to := range clusterMergePlan(labels, embeddings) {
		segments = ApplyVoiceName(segments, from, to)
	}
	return segments
}

// majorityName returns the enrolled name with a strict majority of
// sampled segments, or "" when no name clears half.
func majorityName(votes map[string]int, sampled int) string {
	best := ""
	bestVotes := 0
	for name, count := range votes {
		if count > bestVotes {
			best = name
			bestVotes = count
		}
	}
	if sampled > 0 && bestVotes*2 > sampled {
		return best
	}
	return ""
}

// applyEnrolledVoices matches each cluster to enrolled speakers by
// majority vote over per-segment samples, then renames the cluster.
func applyEnrolledVoices(dir string, segments []TranscriptSegment, embeddingModel string, modelsRoot string) []TranscriptSegment {
	enrolled, err := LoadVoiceprints(modelsRoot)
	if err != nil || len(enrolled) == 0 {
		return segments
	}
	extractor := sherpa_onnx.NewSpeakerEmbeddingExtractor(&sherpa_onnx.SpeakerEmbeddingExtractorConfig{Model: embeddingModel})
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
	micSamples := loadSourceSamples(dir, "mic")
	systemSamples := loadSourceSamples(dir, "system")
	for _, label := range labelOrder(segments) {
		candidates := []TranscriptSegment{}
		for _, segment := range segments {
			if segment.Speaker == label {
				candidates = append(candidates, segment)
			}
		}
		sort.Slice(candidates, func(i, j int) bool {
			return candidates[i].EndMs-candidates[i].StartMs > candidates[j].EndMs-candidates[j].StartMs
		})
		sampled := []TranscriptSegment{}
		for _, candidate := range candidates {
			if candidate.EndMs-candidate.StartMs >= 1000 && len(sampled) < 5 {
				sampled = append(sampled, candidate)
			}
		}
		if len(sampled) == 0 && len(candidates) > 0 && candidates[0].EndMs-candidates[0].StartMs >= 300 {
			sampled = append(sampled, candidates[0])
		}
		votes := map[string]int{}
		attempts := 0
		for _, candidate := range sampled {
			slice := bestSourceSlice(micSamples, systemSamples, candidate.StartMs, candidate.EndMs)
			if len(slice) == 0 {
				continue
			}
			attempts++
			if name := matchEnrolledForSamples(slice, enrolled, manager, extractor); name != "" {
				votes[name]++
			}
		}
		if name := majorityName(votes, attempts); name != "" {
			segments = ApplyVoiceName(segments, label, name)
		}
	}
	return segments
}

// DeleteEnrolled removes one voice print from this device.
func DeleteEnrolled(modelsRoot, name string) error {
	speakers, err := LoadVoiceprints(modelsRoot)
	if err != nil {
		return err
	}
	kept := []EnrolledSpeaker{}
	for _, speaker := range speakers {
		if !strings.EqualFold(strings.TrimSpace(speaker.Name), strings.TrimSpace(name)) {
			kept = append(kept, speaker)
		}
	}
	return saveVoiceprints(modelsRoot, kept)
}
