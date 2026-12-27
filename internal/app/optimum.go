package app

// Optimum engine for generic ONNX and OpenVINO speech repos.

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

//go:embed optimum_sidecar.py
var optimumSidecar string

func optimumRunner(engine string) (string, []string, error) {
	if engine == "openvino" {
		for _, name := range []string{"python3", "python"} {
			if path := findExecutable(name); path != "" {
				if exec.Command(path, "-c", "import optimum.intel.openvino, transformers, torch").Run() == nil {
					return path, []string{"-"}, nil
				}
			}
		}
		if uv := findExecutable("uv"); uv != "" {
			return uv, []string{
				"run", "--quiet", "--python", "3.12",
				"--with", "optimum-intel[openvino]", "--with", "transformers", "--with", "torch",
				"python", "-",
			}, nil
		}
		return "", nil, fmt.Errorf("OpenVINO models need Python with optimum-intel[openvino] and transformers. Install uv or run: pip install 'optimum-intel[openvino]' transformers torch")
	}
	for _, name := range []string{"python3", "python"} {
		if path := findExecutable(name); path != "" {
			if exec.Command(path, "-c", "import optimum.onnxruntime, transformers, torch").Run() == nil {
				return path, []string{"-"}, nil
			}
		}
	}
	if uv := findExecutable("uv"); uv != "" {
		return uv, []string{
			"run", "--quiet", "--python", "3.12",
			"--with", "optimum[onnxruntime]", "--with", "transformers", "--with", "torch",
			"python", "-",
		}, nil
	}
	return "", nil, fmt.Errorf("ONNX models need Python with optimum[onnxruntime] and transformers. Install uv or run: pip install 'optimum[onnxruntime]' transformers torch")
}

// TranscribeOptimum runs a generic ONNX or OpenVINO repo through Optimum.
func TranscribeOptimum(wav, modelDir, language, engine string, progress func(done, total uint32)) ([]RawSegment, error) {
	if strings.TrimSpace(modelDir) == "" {
		return nil, fmt.Errorf("%s model folder is missing", engine)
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
	temp, err := os.CreateTemp("", "oatara-optimum-*.wav")
	if err != nil {
		return nil, err
	}
	tempPath := temp.Name()
	temp.Close()
	defer os.Remove(tempPath)
	if err := WriteMono(tempPath, TargetRate, samples); err != nil {
		return nil, err
	}
	runner, args, err := optimumRunner(engine)
	if err != nil {
		return nil, err
	}
	if progress != nil {
		progress(0, 1)
	}
	cmdArgs := append(append([]string{}, args...), modelDir, tempPath, language, engine)
	cmd := exec.Command(runner, cmdArgs...)
	cmd.Stdin = strings.NewReader(optimumSidecar)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(),
		"PYTHONUNBUFFERED=1",
		"TRANSFORMERS_VERBOSITY=error",
		"HF_HUB_OFFLINE=1",
		"TRANSFORMERS_OFFLINE=1",
	)
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 800 {
			detail = detail[len(detail)-800:]
		}
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("%s engine failed: %s", engine, detail)
	}
	var payload struct {
		Segments []RawSegment `json:"segments"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &payload); err != nil {
		return nil, fmt.Errorf("%s engine returned invalid output: %w", engine, err)
	}
	if progress != nil {
		progress(1, 1)
	}
	return payload.Segments, nil
}
