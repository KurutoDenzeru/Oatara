package app

// Local speaker diarization for the two audio sources. The microphone and
// system audio diarize separately, so a cluster never mixes a voice from
// the room with a voice from the call.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"

	sherpa_onnx "github.com/k2-fsa/sherpa-onnx-go/v2/sherpa_onnx"
)

const diarizationSegmentationURL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2"
const diarizationEmbeddingURL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/nemo_en_titanet_small.onnx"
const diarizationSegmentationDir = "sherpa-onnx-pyannote-segmentation-3-0"

// DiarizeModels holds the two model file paths.
type DiarizeModels struct {
	Segmentation string
	Embedding    string
}

// SpeakerTurn is one diarized stretch.
type SpeakerTurn struct {
	StartMs int64
	EndMs   int64
	Speaker int32
}

// EnsureDiarizeModels downloads the two models once.
func EnsureDiarizeModels(modelsRoot string) (DiarizeModels, error) {
	dir := filepath.Join(modelsRoot, "diarization")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return DiarizeModels{}, err
	}
	segmentation := filepath.Join(dir, "segmentation.onnx")
	embedding := filepath.Join(dir, "embedding.onnx")
	models := DiarizeModels{Segmentation: segmentation, Embedding: embedding}
	if fileExists(segmentation) && fileExists(embedding) {
		return models, nil
	}
	if !fileExists(segmentation) {
		archive := filepath.Join(dir, "segmentation.tar.bz2")
		if err := downloadFile(diarizationSegmentationURL, archive, nil); err != nil {
			return DiarizeModels{}, err
		}
		// shortcut: uses the system tar, which exists on macOS/Linux.
		cmd := exec.Command("tar", "-xjf", "--no-same-owner", "--no-same-permissions", archive, "-C", dir)
		if err := cmd.Run(); err != nil {
			os.Remove(archive)
			return DiarizeModels{}, fmt.Errorf("Cannot run tar: %s", err)
		}
		extracted := filepath.Join(dir, diarizationSegmentationDir, "model.onnx")
		if !fileExists(extracted) {
			return DiarizeModels{}, fmt.Errorf("Cannot extract the diarization model")
		}
		if err := os.Rename(extracted, segmentation); err != nil {
			return DiarizeModels{}, err
		}
		os.RemoveAll(filepath.Join(dir, diarizationSegmentationDir))
		os.Remove(archive)
	}
	if !fileExists(embedding) {
		if err := downloadFile(diarizationEmbeddingURL, embedding, nil); err != nil {
			return DiarizeModels{}, err
		}
	}
	return models, nil
}

// RunDiarization diarizes one mono WAV. Turns come back sorted by start.
func RunDiarization(wav string, models DiarizeModels) ([]SpeakerTurn, error) {
	rate, samples, err := readMonoAudio(wav)
	if err != nil {
		return nil, err
	}
	if len(samples) == 0 {
		return []SpeakerTurn{}, nil
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	config := sherpa_onnx.OfflineSpeakerDiarizationConfig{
		Segmentation: sherpa_onnx.OfflineSpeakerSegmentationModelConfig{
			Pyannote: sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig{
				Model:            models.Segmentation,
				WindowShiftRatio: 0.1,
			},
			NumThreads: 2,
			Provider:   "cpu",
		},
		Embedding: sherpa_onnx.SpeakerEmbeddingExtractorConfig{
			Model:      models.Embedding,
			NumThreads: 2,
			Provider:   "cpu",
		},
		Clustering: sherpa_onnx.FastClusteringConfig{
			NumClusters:       -1,
			Threshold:         0.5,
			ComputeConfidence: 0,
		},
		MinDurationOn:  0.3,
		MinDurationOff: 0.5,
	}
	diarizer := sherpa_onnx.NewOfflineSpeakerDiarization(&config)
	if diarizer == nil {
		return nil, fmt.Errorf("Cannot load the diarization models")
	}
	defer sherpa_onnx.DeleteOfflineSpeakerDiarization(diarizer)
	segments := diarizer.Process(samples)
	if segments == nil {
		return []SpeakerTurn{}, nil
	}
	turns := make([]SpeakerTurn, len(segments))
	for i, segment := range segments {
		turns[i] = SpeakerTurn{
			StartMs: int64(segment.Start * 1000),
			EndMs:   int64(segment.End * 1000),
			Speaker: int32(segment.Speaker),
		}
	}
	return turns, nil
}

// dominantTurn is the turn that covers the most of [start, end]. Overlap
// sees two people talking at once; when nothing overlaps, the nearest turn
// by start distance wins.
func dominantTurn(turns []SpeakerTurn, start, end int64) *SpeakerTurn {
	var best *SpeakerTurn
	var bestScore int64
	for i := range turns {
		turn := &turns[i]
		overlap := min64(end, turn.EndMs) - max64(start, turn.StartMs)
		if overlap <= 0 {
			continue
		}
		if best == nil || overlap > bestScore {
			best = turn
			bestScore = overlap
		}
	}
	if best != nil {
		return best
	}
	var nearest *SpeakerTurn
	var nearestDist int64 = -1
	for i := range turns {
		turn := &turns[i]
		dist := turn.StartMs - start
		if dist < 0 {
			dist = -dist
		}
		if nearestDist < 0 || dist < nearestDist {
			nearest = turn
			nearestDist = dist
		}
	}
	return nearest
}

func min64(a, b int64) int64 {
	if a < b {
		return a
	}
	return b
}

func max64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

type clusterKey struct {
	fromMic bool
	speaker int32
}

// splitSegmentsAtTurns cuts segments at diarization turn boundaries so one
// segment never carries two speakers. Words divide by piece duration.
// A second speaker needs at least a fifth of the segment to force a cut.
func splitSegmentsAtTurns(segments []TranscriptSegment, mic, system []SpeakerTurn) []TranscriptSegment {
	out := []TranscriptSegment{}
	for _, segment := range segments {
		turns := system
		if segment.Speaker != SpeakerSystem {
			turns = mic
		}
		pieces := turnBoundaries(segment, turns)
		if len(pieces) <= 1 {
			out = append(out, segment)
			continue
		}
		out = append(out, pieces...)
	}
	for i := range out {
		out[i].Index = int64(i)
	}
	return out
}

// turnBoundaries returns the pieces of one segment cut at turn edges.
// Returns nil when no cut applies and the caller keeps the segment whole.
func turnBoundaries(segment TranscriptSegment, turns []SpeakerTurn) []TranscriptSegment {
	duration := segment.EndMs - segment.StartMs
	if duration <= 0 || len(turns) == 0 {
		return nil
	}
	points := []int64{segment.StartMs, segment.EndMs}
	overlapBySpeaker := map[int32]int64{}
	for _, turn := range turns {
		overlap := min64(segment.EndMs, turn.EndMs) - max64(segment.StartMs, turn.StartMs)
		if overlap <= 0 {
			continue
		}
		overlapBySpeaker[turn.Speaker] += overlap
		if turn.StartMs > segment.StartMs && turn.StartMs < segment.EndMs {
			points = append(points, turn.StartMs)
		}
		if turn.EndMs > segment.StartMs && turn.EndMs < segment.EndMs {
			points = append(points, turn.EndMs)
		}
	}
	if len(overlapBySpeaker) < 2 {
		return nil
	}
	var overlaps []int64
	for _, value := range overlapBySpeaker {
		overlaps = append(overlaps, value)
	}
	sort.Slice(overlaps, func(i, j int) bool { return overlaps[i] > overlaps[j] })
	if float64(overlaps[1]) < 0.2*float64(duration) {
		return nil
	}
	sort.Slice(points, func(i, j int) bool { return points[i] < points[j] })
	unique := points[:1]
	for _, point := range points[1:] {
		if point != unique[len(unique)-1] {
			unique = append(unique, point)
		}
	}
	type piece struct {
		start, end int64
		speaker    int32
	}
	pieces := []piece{}
	for i := 0; i+1 < len(unique); i++ {
		start, end := unique[i], unique[i+1]
		best := int32(-1)
		var bestOverlap int64
		for _, turn := range turns {
			overlap := min64(end, turn.EndMs) - max64(start, turn.StartMs)
			if overlap > bestOverlap {
				bestOverlap = overlap
				best = turn.Speaker
			}
		}
		if best < 0 {
			continue
		}
		if len(pieces) > 0 && pieces[len(pieces)-1].speaker == best {
			pieces[len(pieces)-1].end = end
			continue
		}
		pieces = append(pieces, piece{start: start, end: end, speaker: best})
	}
	if len(pieces) <= 1 {
		return nil
	}
	words := strings.Fields(segment.Text)
	out := []TranscriptSegment{}
	consumed := 0
	for i, p := range pieces {
		var take int
		if i == len(pieces)-1 {
			take = len(words) - consumed
		} else {
			endFrac := float64(p.end-segment.StartMs) / float64(duration)
			take = int(float64(len(words))*endFrac+0.5) - consumed
			if take < 0 {
				take = 0
			}
		}
		if take <= 0 {
			continue
		}
		text := strings.Join(words[consumed:consumed+take], " ")
		consumed += take
		out = append(out, TranscriptSegment{
			StartMs: p.start, EndMs: p.end, Speaker: segment.Speaker, Text: text,
		})
	}
	if len(out) <= 1 {
		return nil
	}
	return out
}

// AssignSpeakerLabels relabels transcript segments from diarization turns.
// Label order follows first appearance; the source label stays when a
// source has no turns. Introduced names then replace cluster labels.
func AssignSpeakerLabels(segments []TranscriptSegment, mic, system []SpeakerTurn, custom []Introduction) []TranscriptSegment {
	names := map[clusterKey]string{}
	next := 1
	for i := range segments {
		fromMic := segments[i].Speaker != SpeakerSystem
		turns := system
		if fromMic {
			turns = mic
		}
		if len(turns) == 0 {
			continue
		}
		turn := dominantTurn(turns, segments[i].StartMs, segments[i].EndMs)
		if turn == nil {
			continue
		}
		key := clusterKey{fromMic: fromMic, speaker: turn.Speaker}
		label, ok := names[key]
		if !ok {
			label = fmt.Sprintf("Speaker %d", next)
			next++
			names[key] = label
		}
		segments[i].Speaker = label
	}
	ApplyIntroducedNames(segments, custom)
	return segments
}

// IntroducedName returns the name when the text reads like a person name.
func IntroducedName(text string) string {
	lower := strings.ToLower(text)
	markers := []string{"i'm ", "i am ", "my name is ", "this is ", "name's "}
	for _, marker := range markers {
		start := strings.Index(lower, marker)
		if start < 0 {
			continue
		}
		rest := text[start+len(marker):]
		if end := strings.IndexAny(rest, ".,;:?!"); end >= 0 {
			rest = rest[:end]
		}
		words := []string{}
		for _, word := range splitNameWords(rest) {
			if word == "" {
				continue
			}
			capitalized := isCapitalized(word)
			if len(words) == 0 {
				if !capitalized {
					break
				}
				words = append(words, word)
				continue
			}
			if !capitalized || len(words) >= 2 {
				break
			}
			words = append(words, word)
		}
		if len(words) > 0 {
			joined := strings.Join(words, " ")
			if len(joined) >= 2 && len(joined) <= 40 {
				return joined
			}
		}
	}
	return ""
}

func splitNameWords(rest string) []string {
	return strings.FieldsFunc(rest, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r == '\'' || r == '-' || r > 127)
	})
}

func isCapitalized(word string) bool {
	for _, r := range word {
		return r >= 'A' && r <= 'Z'
	}
	return false
}

// ApplyIntroducedNames maps cluster labels to introduced names. Custom
// phrases from settings win; spoken introductions fill the rest. First
// mention wins.
func ApplyIntroducedNames(segments []TranscriptSegment, custom []Introduction) {
	names := map[string]string{}
	for _, segment := range segments {
		if _, done := names[segment.Speaker]; done {
			continue
		}
		if name := customIntroducedName(segment.Text, custom); name != "" {
			names[segment.Speaker] = name
		} else if name := IntroducedName(segment.Text); name != "" {
			names[segment.Speaker] = name
		}
	}
	if len(names) == 0 {
		return
	}
	for i := range segments {
		if name, ok := names[segments[i].Speaker]; ok {
			segments[i].Speaker = name
		}
	}
}

func customIntroducedName(text string, custom []Introduction) string {
	lower := strings.ToLower(text)
	for _, intro := range custom {
		phrase := strings.ToLower(strings.TrimSpace(intro.Phrase))
		name := strings.TrimSpace(intro.Name)
		if phrase != "" && name != "" && strings.Contains(lower, phrase) {
			return name
		}
	}
	return ""
}
