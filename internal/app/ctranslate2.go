package app

// CTranslate2 engine for faster-whisper model.bin repos.

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

//go:embed ctranslate2_sidecar.py
var ctranslate2Sidecar string

func ctranslate2Runner() (string, []string, error) {
	for _, name := range []string{"python3", "python"} {
		if path := findExecutable(name); path != "" {
			check := "import faster_whisper, av; assert int(av.__version__.split('.')[0]) < 19"
			if exec.Command(path, "-c", check).Run() == nil {
				return path, []string{"-"}, nil
			}
		}
	}
	if uv := findExecutable("uv"); uv != "" {
		return uv, []string{
			"run", "--quiet", "--python", "3.12",
			"--with", "faster-whisper", "--with", "av<19",
			"python", "-",
		}, nil
	}
	return "", nil, fmt.Errorf("CTranslate2 models need Python with faster-whisper and av below 19. Install uv or run: pip install faster-whisper 'av<19'")
}

// TranscribeCT2 runs one downloaded CTranslate2 repo through faster-whisper.
func TranscribeCT2(wav, modelDir, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	if strings.TrimSpace(modelDir) == "" {
		return nil, fmt.Errorf("CTranslate2 model folder is missing")
	}
	rate, samples, err := readMonoAudio(wav)
	if err != nil {
		return nil, err
	}
	if len(samples) == 0 {
		return nil, fmt.Errorf("Recording is empty")
	}
	if rate != TargetRate {
		samples = resampleAudio(samples, rate, TargetRate)
	}
	temp, err := os.CreateTemp("", "oatara-ctranslate2-*.wav")
	if err != nil {
		return nil, err
	}
	tempPath := temp.Name()
	temp.Close()
	defer os.Remove(tempPath)
	if err := WriteMono(tempPath, TargetRate, samples); err != nil {
		return nil, err
	}
	runner, args, err := ctranslate2Runner()
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(0, 1)
	}
	cmdArgs := append(append([]string{}, args...), modelDir, tempPath, language)
	cmd := exec.Command(runner, cmdArgs...)
	cmd.Stdin = strings.NewReader(ctranslate2Sidecar)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(),
		"PYTHONUNBUFFERED=1",
		"HF_HUB_OFFLINE=1",
	)
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 800 {
			detail = detail[len(detail)-800:]
		}
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("CTranslate2 engine failed: %s", detail)
	}
	var payload struct {
		Segments []RawSegment `json:"segments"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &payload); err != nil {
		return nil, fmt.Errorf("CTranslate2 engine returned invalid output: %w", err)
	}
	if progress != nil {
		progress(1, 1)
	}
	return payload.Segments, nil
}
