package app

// Hardware profile used by ASR recommendations. The probe stays
// best-effort: missing commands leave fields empty instead of failing.

import (
	"context"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// HardwareProfile is the machine information used for ASR fit checks.
type HardwareProfile struct {
	OS                   string `json:"os"`
	Arch                 string `json:"arch"`
	CPU                  string `json:"cpu"`
	CPUCores             int    `json:"cpuCores"`
	MemoryTotalBytes     uint64 `json:"memoryTotalBytes"`
	MemoryAvailableBytes uint64 `json:"memoryAvailableBytes"`
	GPU                  string `json:"gpu,omitempty"`
	GPUAccelerated       bool   `json:"gpuAccelerated"`
	Accelerator          string `json:"accelerator,omitempty"`
}

var (
	hardwareOnce    sync.Once
	hardwareProfile HardwareProfile
)

// ProbeHardware reads the local CPU, memory, GPU, and acceleration details.
func ProbeHardware() HardwareProfile {
	hardwareOnce.Do(func() {
		hardwareProfile = detectHardware()
	})
	return hardwareProfile
}

func commandOutput(timeout time.Duration, name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, args...).Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

func detectHardware() HardwareProfile {
	profile := HardwareProfile{
		OS:       runtime.GOOS,
		Arch:     runtime.GOARCH,
		CPUCores: runtime.NumCPU(),
	}
	switch runtime.GOOS {
	case "darwin":
		profile.CPU = commandOutput(2*time.Second, "sysctl", "-n", "machdep.cpu.brand_string")
		total := commandOutput(2*time.Second, "sysctl", "-n", "hw.memsize")
		if value, err := strconv.ParseUint(strings.TrimSpace(total), 10, 64); err == nil {
			profile.MemoryTotalBytes = value
		}
		pageSize := uint64(4096)
		if raw := commandOutput(time.Second, "sysctl", "-n", "hw.pagesize"); raw != "" {
			if value, err := strconv.ParseUint(strings.TrimSpace(raw), 10, 64); err == nil {
				pageSize = value
			}
		}
		vmStat := commandOutput(2*time.Second, "vm_stat")
		var freePages uint64
		for _, line := range strings.Split(vmStat, "\n") {
			key, value, ok := strings.Cut(line, ":")
			if !ok {
				continue
			}
			switch strings.TrimSpace(key) {
			case "Pages free", "Pages inactive", "Pages speculative":
				raw := strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(value), "."))
				if pages, err := strconv.ParseUint(raw, 10, 64); err == nil {
					freePages += pages
				}
			}
		}
		profile.MemoryAvailableBytes = freePages * pageSize
		if runtime.GOARCH == "arm64" {
			profile.GPU = "Apple Silicon GPU"
			profile.GPUAccelerated = true
			profile.Accelerator = "Metal"
		} else {
			raw := commandOutput(3*time.Second, "system_profiler", "SPDisplaysDataType")
			if idx := strings.Index(raw, "Chipset Model:"); idx >= 0 {
				profile.GPU = strings.TrimSpace(strings.Split(raw[idx+len("Chipset Model:"):], "\n")[0])
				profile.GPUAccelerated = profile.GPU != ""
				if profile.GPUAccelerated {
					profile.Accelerator = "Metal"
				}
			}
		}
	case "linux":
		if raw, err := os.ReadFile("/proc/cpuinfo"); err == nil {
			for _, line := range strings.Split(string(raw), "\n") {
				if strings.HasPrefix(strings.ToLower(strings.TrimSpace(line)), "model name") {
					_, value, _ := strings.Cut(line, ":")
					profile.CPU = strings.TrimSpace(value)
					break
				}
			}
		}
		if raw, err := os.ReadFile("/proc/meminfo"); err == nil {
			for _, line := range strings.Split(string(raw), "\n") {
				fields := strings.Fields(line)
				if len(fields) < 2 {
					continue
				}
				value, err := strconv.ParseUint(fields[1], 10, 64)
				if err != nil {
					continue
				}
				switch strings.TrimSuffix(fields[0], ":") {
				case "MemTotal":
					profile.MemoryTotalBytes = value * 1024
				case "MemAvailable":
					profile.MemoryAvailableBytes = value * 1024
				}
			}
		}
		if gpu := commandOutput(2*time.Second, "nvidia-smi", "--query-gpu=name", "--format=csv,noheader"); gpu != "" {
			profile.GPU = strings.Split(gpu, "\n")[0]
			profile.GPUAccelerated = true
			profile.Accelerator = "CUDA"
		}
	case "windows":
		profile.CPU = commandOutput(4*time.Second, "powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_Processor | Select-Object -First 1).Name")
		mem := commandOutput(4*time.Second, "powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_OperatingSystem).TotalVisibleMemorySize")
		if value, err := strconv.ParseUint(strings.TrimSpace(mem), 10, 64); err == nil {
			profile.MemoryTotalBytes = value * 1024
		}
		free := commandOutput(4*time.Second, "powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory")
		if value, err := strconv.ParseUint(strings.TrimSpace(free), 10, 64); err == nil {
			profile.MemoryAvailableBytes = value * 1024
		}
		gpu := commandOutput(4*time.Second, "powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController | Select-Object -First 1).Name")
		if gpu != "" && !strings.Contains(strings.ToLower(gpu), "basic display") {
			profile.GPU = gpu
			profile.GPUAccelerated = true
			if strings.Contains(strings.ToLower(gpu), "nvidia") {
				profile.Accelerator = "CUDA"
			}
		}
	}
	if profile.Accelerator == "" {
		profile.Accelerator = "CPU"
	}
	return profile
}

func hardwareFit(modelBytes uint64, hardware HardwareProfile) (bool, uint64) {
	if modelBytes == 0 {
		return true, 0
	}
	// Weights plus runtime and KV-cache headroom.
	needed := modelBytes + modelBytes/5 + 256*1024*1024
	if hardware.MemoryTotalBytes == 0 {
		return true, needed
	}
	budget := hardware.MemoryTotalBytes * 3 / 4
	if hardware.MemoryAvailableBytes > 0 {
		reclaimable := hardware.MemoryAvailableBytes + hardware.MemoryTotalBytes/4
		if reclaimable < budget {
			budget = reclaimable
		}
	}
	return needed <= budget, needed
}

func hardwareEngineFactor(engine string, hardware HardwareProfile) float64 {
	if hardware.OS == "" {
		return 1
	}
	factor := 1.0
	switch strings.ToLower(engine) {
	case "mlx":
		if hardware.OS != "darwin" || hardware.Arch != "arm64" {
			return 0
		}
		factor = 1.08
	case "gguf":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.72
		}
	case "onnx":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.86
		}
	case "ggml":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.76
		}
	case "transformers":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.5
		}
	case "nemo":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.5
		}
	case "ctranslate2":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.88
		}
	case "openvino":
		if hardware.GPUAccelerated {
			factor = 1.0
		} else {
			factor = 0.86
		}
	default:
		factor = 0.75
	}
	if hardware.CPUCores > 0 && hardware.CPUCores < 4 {
		factor *= 0.8
	}
	return factor
}
