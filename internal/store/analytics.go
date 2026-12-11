package store

// Meeting analytics: who spoke when, and how much. Port of
// src-tauri/src/analytics.rs. Energy per 50 ms frame decides which stream
// carried speech; the louder stream wins overlaps.

import (
	"math"
	"sort"
)

const analyticsFrameMs = 50

const (
	SpeakerMic    = "Speaker 1"
	SpeakerSystem = "Speaker 2"
)

// SpeakerSegment is one stretch of speech by one speaker.
type SpeakerSegment struct {
	StartMs uint64 `json:"startMs"`
	EndMs   uint64 `json:"endMs"`
	Speaker string `json:"speaker"`
}

// RmsFrames returns root-mean-square energy of each frame.
func RmsFrames(samples []float32, sampleRate, frameMs uint32) []float32 {
	frameLen := int(uint64(sampleRate) * uint64(frameMs) / 1000)
	if frameLen == 0 {
		return []float32{}
	}
	out := []float32{}
	for start := 0; start < len(samples); start += frameLen {
		end := start + frameLen
		if end > len(samples) {
			end = len(samples)
		}
		frame := samples[start:end]
		var sum float32
		for _, s := range frame {
			sum += s * s
		}
		out = append(out, float32(math.Sqrt(float64(sum/float32(len(frame))))))
	}
	return out
}

// SilenceThreshold tracks room noise from the finite frames.
func SilenceThreshold(frames []float32) float32 {
	finite := []float32{}
	for _, v := range frames {
		if !math.IsInf(float64(v), 0) && !math.IsNaN(float64(v)) {
			finite = append(finite, v)
		}
	}
	if len(finite) == 0 {
		return float32(math.Inf(1))
	}
	sort.Slice(finite, func(i, j int) bool { return finite[i] < finite[j] })
	index := int(float64(len(finite)) * 0.2)
	if index > len(finite)-1 {
		index = len(finite) - 1
	}
	floor := finite[index]
	threshold := floor * 3.0
	if threshold < 0.0025 {
		threshold = 0.0025
	}
	return threshold
}

// FrameFlags marks frames above the threshold.
func FrameFlags(frames []float32, threshold float32) []bool {
	out := make([]bool, len(frames))
	for i, v := range frames {
		out[i] = !math.IsInf(float64(v), 0) && !math.IsNaN(float64(v)) && v > threshold
	}
	return out
}

// RangesFromFlags converts per-frame flags to millisecond ranges.
func RangesFromFlags(flags []bool, frameMs uint32, gapFrames, minFrames int) [][2]uint64 {
	ranges := [][2]uint64{}
	start := -1
	silentRun := 0
	for i, active := range flags {
		switch {
		case active && start < 0:
			start = i
			silentRun = 0
		case active:
			silentRun = 0
		case !active && start >= 0:
			silentRun++
			if silentRun > gapFrames {
				endFrame := i + 1 - silentRun
				ranges = append(ranges, [2]uint64{uint64(start) * uint64(frameMs), uint64(endFrame) * uint64(frameMs)})
				start = -1
				silentRun = 0
			}
		}
	}
	if start >= 0 {
		ranges = append(ranges, [2]uint64{uint64(start) * uint64(frameMs), uint64(len(flags)) * uint64(frameMs)})
	}
	filtered := [][2]uint64{}
	for _, r := range ranges {
		if (r[1]-r[0])/uint64(frameMs) >= uint64(minFrames) {
			filtered = append(filtered, r)
		}
	}
	return filtered
}

func speechRanges(samples []float32, sampleRate uint32) [][2]uint64 {
	frames := RmsFrames(samples, sampleRate, analyticsFrameMs)
	threshold := SilenceThreshold(frames)
	flags := FrameFlags(frames, threshold)
	return RangesFromFlags(flags, analyticsFrameMs, 6, 4)
}

func overlapMs(ranges [][2]uint64, start, end uint64) uint64 {
	var total uint64
	for _, r := range ranges {
		lo := r[0]
		if start > lo {
			lo = start
		}
		hi := r[1]
		if end < hi {
			hi = end
		}
		if hi > lo {
			total += hi - lo
		}
	}
	return total
}

func mergeRanges(mic, system [][2]uint64) []SpeakerSegment {
	bounds := []uint64{}
	for _, r := range mic {
		bounds = append(bounds, r[0], r[1])
	}
	for _, r := range system {
		bounds = append(bounds, r[0], r[1])
	}
	sort.Slice(bounds, func(i, j int) bool { return bounds[i] < bounds[j] })
	unique := bounds[:0]
	for i, b := range bounds {
		if i == 0 || b != bounds[i-1] {
			unique = append(unique, b)
		}
	}
	out := []SpeakerSegment{}
	for i := 0; i+1 < len(unique); i++ {
		start, end := unique[i], unique[i+1]
		if end <= start {
			continue
		}
		micOverlap := overlapMs(mic, start, end)
		systemOverlap := overlapMs(system, start, end)
		var speaker string
		switch {
		case micOverlap == 0 && systemOverlap == 0:
			continue
		case micOverlap >= systemOverlap:
			speaker = SpeakerMic
		default:
			speaker = SpeakerSystem
		}
		if n := len(out); n > 0 && out[n-1].Speaker == speaker && out[n-1].EndMs == start {
			out[n-1].EndMs = end
		} else {
			out = append(out, SpeakerSegment{StartMs: start, EndMs: end, Speaker: speaker})
		}
	}
	return out
}

// SpeakerTimeline merges two speaker streams into one timeline.
func SpeakerTimeline(mic, systemSamples []float32, sampleRate uint32) []SpeakerSegment {
	return mergeRanges(speechRanges(mic, sampleRate), speechRanges(systemSamples, sampleRate))
}

// SpeakerInWindow returns the speaker who talked most in [startMs, endMs).
func SpeakerInWindow(segments []SpeakerSegment, startMs, endMs uint64) string {
	var bestName string
	var bestMs uint64
	found := false
	for _, segment := range segments {
		lo := segment.StartMs
		if startMs > lo {
			lo = startMs
		}
		hi := segment.EndMs
		if endMs < hi {
			hi = endMs
		}
		if hi <= lo {
			continue
		}
		overlap := hi - lo
		if !found {
			bestName = segment.Speaker
			bestMs = overlap
			found = true
			continue
		}
		if segment.Speaker == bestName {
			bestMs += overlap
		} else if overlap > bestMs {
			bestName = segment.Speaker
			bestMs = overlap
		}
	}
	if !found {
		return ""
	}
	return bestName
}
