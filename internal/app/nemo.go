package app

// NVIDIA NeMo engine for .nemo speech archives (Parakeet, Canary,
// FastConformer, and related NVIDIA NeMo models).

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

//go:embed nemo_sidecar.py
var nemoSidecar string

func nemoRunner() (string, []string, error) {
	for _, name := range []string{"python3", "python"} {
		if path := findExecutable(name); path != "" {
			if exec.Command(path, "-c", "import nemo.collections.asr").Run() == nil {
				return path, []string{"-"}, nil
			}
		}
	}
	if uv := findExecutable("uv"); uv != "" {
		return uv, []string{
			"run", "--quiet", "--python", "3.12",
			"--with", "nemo_toolkit[asr]", "--with", "torch>=2.7,<2.16",
			"python", "-",
		}, nil
	}
	return "", nil, fmt.Errorf("NeMo models need Python with nemo_toolkit[asr] and torch below 2.16. Install uv or run: pip install 'nemo_toolkit[asr]' 'torch>=2.7,<2.16'")
}

// TranscribeNeMo runs one downloaded .nemo archive through NeMo ASR.
func TranscribeNeMo(wav, modelDir, language string, progress func(done, total uint32)) ([]RawSegment, error) {
	if strings.TrimSpace(modelDir) == "" {
		return nil, fmt.Errorf("NeMo model folder is missing")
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
	temp, err := os.CreateTemp("", "oatara-nemo-*.wav")
	if err != nil {
		return nil, err
	}
	tempPath := temp.Name()
	temp.Close()
	defer os.Remove(tempPath)
	if err := WriteMono(tempPath, TargetRate, samples); err != nil {
		return nil, err
	}
	runner, args, err := nemoRunner()
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(0, 1)
	}
	cmdArgs := append(append([]string{}, args...), modelDir, tempPath, language)
	cmd := exec.Command(runner, cmdArgs...)
	cmd.Stdin = strings.NewReader(nemoSidecar)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(), "PYTHONUNBUFFERED=1")
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 800 {
			detail = detail[len(detail)-800:]
		}
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("NeMo engine failed: %s", detail)
	}
	var payload struct {
		Segments []RawSegment `json:"segments"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &payload); err != nil {
		return nil, fmt.Errorf("NeMo engine returned invalid output: %w", err)
	}
	if progress != nil {
		progress(1, 1)
	}
	return payload.Segments, nil
}
