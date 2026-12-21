package audio

// Lightweight speech detection: adaptive noise floor, energy threshold, and
// a zero-crossing guard that rejects steady broadband noise.

// SpeechDetector classifies 20 ms mono frames at 16 kHz.
type SpeechDetector struct {
	noiseFloor float32
}

// NewSpeechDetector returns a detector with a conservative starting floor.
func NewSpeechDetector() *SpeechDetector {
	return &SpeechDetector{noiseFloor: 0.002}
}

// Analyze returns frame RMS, current threshold, and whether the frame is voiced.
func (d *SpeechDetector) Analyze(frame []float32) (rms, threshold float32, voiced bool) {
	if len(frame) == 0 {
		return 0, 0, false
	}
	rms = RMSLevel(frame)
	if d.noiseFloor <= 0 {
		d.noiseFloor = 0.002
	}
	if rms < 0.05 {
		d.noiseFloor = d.noiseFloor*0.98 + rms*0.02
		if d.noiseFloor < 0.0005 {
			d.noiseFloor = 0.0005
		}
	}
	threshold = d.noiseFloor * 4
	if threshold < 0.008 {
		threshold = 0.008
	}
	if threshold > 0.04 {
		threshold = 0.04
	}
	zcr := zeroCrossingRate(frame)
	voiced = rms >= threshold && zcr >= 0.005 && zcr <= 0.35
	return rms, threshold, voiced
}

func zeroCrossingRate(frame []float32) float32 {
	if len(frame) < 2 {
		return 0
	}
	crossings := 0
	previous := frame[0]
	for _, sample := range frame[1:] {
		if (previous < 0 && sample >= 0) || (previous >= 0 && sample < 0) {
			crossings++
		}
		previous = sample
	}
	return float32(crossings) / float32(len(frame)-1)
}
