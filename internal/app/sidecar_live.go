package app

// Persistent sidecar process for live transcription.
//
// The one-shot sidecars load a model, transcribe one file, and exit. Live
// windows arrive every few seconds, so NeMo keeps one process and model alive.
// Requests are a little-endian uint32 byte count followed by float32 PCM.

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

type sidecarLiveDecoder struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout *bufio.Reader
	mu     sync.Mutex
}

func newNemoLiveDecoder(modelDir, language string) (liveDecoder, error) {
	runner, args, err := nemoRunner()
	if err != nil {
		return nil, err
	}
	// The live process uses stdin for PCM frames, so pass the script with -c.
	cmdArgs := append([]string{}, args[:len(args)-1]...)
	cmdArgs = append(cmdArgs, "-c", nemoSidecar, modelDir, "--live", language)
	cmd := exec.Command(runner, cmdArgs...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	cmd.Env = append(os.Environ(), "PYTHONUNBUFFERED=1")
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	reader := bufio.NewReaderSize(stdout, 64*1024)
	line, err := reader.ReadBytes('\n')
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 400 {
			detail = detail[len(detail)-400:]
		}
		if detail != "" {
			return nil, fmt.Errorf("NeMo live engine failed to start: %s", detail)
		}
		return nil, fmt.Errorf("NeMo live engine failed to start: %w", err)
	}
	var ready struct {
		Ready bool `json:"ready"`
	}
	if json.Unmarshal(bytes.TrimSpace(line), &ready) != nil || !ready.Ready {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		detail := strings.TrimSpace(stderr.String())
		if len(detail) > 400 {
			detail = detail[len(detail)-400:]
		}
		if detail != "" {
			return nil, fmt.Errorf("NeMo live engine failed to start: %s", detail)
		}
		return nil, fmt.Errorf("NeMo live engine failed to start")
	}
	return &sidecarLiveDecoder{cmd: cmd, stdin: stdin, stdout: reader}, nil
}

func (d *sidecarLiveDecoder) Decode(samples []float32) (string, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(samples) == 0 || d.stdin == nil || d.stdout == nil {
		return "", nil
	}
	size := len(samples) * 4
	header := make([]byte, 4)
	binary.LittleEndian.PutUint32(header, uint32(size))
	if _, err := d.stdin.Write(header); err != nil {
		return "", err
	}
	buf := make([]byte, size)
	for i, sample := range samples {
		binary.LittleEndian.PutUint32(buf[i*4:], math.Float32bits(sample))
	}
	if _, err := d.stdin.Write(buf); err != nil {
		return "", err
	}
	line, err := d.stdout.ReadBytes('\n')
	if err != nil {
		return "", err
	}
	var payload struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(bytes.TrimSpace(line), &payload); err != nil {
		return "", err
	}
	return strings.TrimSpace(payload.Text), nil
}

func (d *sidecarLiveDecoder) Close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.stdin != nil {
		_ = d.stdin.Close()
		d.stdin = nil
	}
	if d.cmd == nil {
		return
	}
	done := make(chan struct{})
	go func() {
		_ = d.cmd.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		if d.cmd.Process != nil {
			_ = d.cmd.Process.Kill()
		}
		<-done
	}
	d.cmd = nil
}
