package app

// Crash reports: frontend errors, recovered Go panics, and macOS
// diagnostic reports imported on launch. Files live in
// <dataDir>/logs/crashes and stay on this Mac.

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

// CrashReport is one stored crash record.
type CrashReport struct {
	At      string `json:"at"`
	Source  string `json:"source"`
	Message string `json:"message"`
	Stack   string `json:"stack"`
	OS      string `json:"os"`
	Arch    string `json:"arch"`
}

// CrashReportInfo is one report file in the crash-reports folder.
type CrashReportInfo struct {
	Name string `json:"name"`
	At   string `json:"at"`
	Size int64  `json:"size"`
}

// CrashInput is the frontend error payload for one report.
type CrashInput struct {
	Source  string `json:"source"`
	Message string `json:"message"`
	Stack   string `json:"stack"`
}

// redactUserPaths replaces the current home directory in crash text with ~.
func redactUserPaths(text string) string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return text
	}
	return strings.ReplaceAll(text, home, "~")
}

func crashReportsDir(dataDir string) string {
	return filepath.Join(dataDir, "logs", "crashes")
}

func truncateText(text string, max int) string {
	if len(text) <= max {
		return text
	}
	return text[:max]
}

func crashSourceName(source string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(source) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' {
			b.WriteRune(r)
		} else {
			b.WriteRune('-')
		}
	}
	name := strings.Trim(b.String(), "-")
	if name == "" {
		name = "go-panic"
	}
	if len(name) > 40 {
		name = name[:40]
	}
	return name
}

// WriteCrashReportFile persists one crash report under dataDir.
func WriteCrashReportFile(dataDir, source, message, stack string) error {
	dir := crashReportsDir(dataDir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	now := time.Now().UTC()
	report := CrashReport{
		At:      now.Format(time.RFC3339),
		Source:  source,
		Message: truncateText(redactUserPaths(message), 8192),
		Stack:   truncateText(redactUserPaths(stack), 65536),
		OS:      runtime.GOOS,
		Arch:    runtime.GOARCH,
	}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		return err
	}
	name := fmt.Sprintf(
		"crash-%s-%s.json",
		now.Format("20060102-150405"),
		crashSourceName(source),
	)
	return os.WriteFile(filepath.Join(dir, name), data, 0o600)
}

// SaveCrashReportCmd stores one frontend error report.
func (s *AppState) SaveCrashReportCmd(input CrashInput) error {
	return WriteCrashReportFile(s.DataDir, input.Source, input.Message, input.Stack)
}

// ListCrashReportsCmd lists stored crash reports, newest first.
func (s *AppState) ListCrashReportsCmd() []CrashReportInfo {
	dir := crashReportsDir(s.DataDir)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []CrashReportInfo{}
	}
	out := make([]CrashReportInfo, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		out = append(out, CrashReportInfo{
			Name: entry.Name(),
			At:   info.ModTime().UTC().Format(time.RFC3339),
			Size: info.Size(),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At > out[j].At })
	return out
}

// ImportSystemCrashReports copies this app's macOS diagnostic reports
// into the crash-reports folder, once per file. Other platforms skip.
func (s *AppState) ImportSystemCrashReports() {
	if runtime.GOOS != "darwin" {
		return
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return
	}
	dir := crashReportsDir(s.DataDir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return
	}
	const maxImportSize = 16 << 20
	for _, reportsDir := range []string{
		filepath.Join(home, "Library", "Logs", "DiagnosticReports"),
		filepath.Join(home, "Library", "Logs", "DiagnosticReports", "Retired"),
	} {
		entries, err := os.ReadDir(reportsDir)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || !strings.HasSuffix(name, ".ips") {
				continue
			}
			if !strings.Contains(strings.ToLower(name), "oatara") {
				continue
			}
			dest := filepath.Join(dir, name)
			if _, err := os.Stat(dest); err == nil {
				continue
			}
			src, err := os.Open(filepath.Join(reportsDir, name))
			if err != nil {
				continue
			}
			dst, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY, 0o600)
			if err != nil {
				_ = src.Close()
				continue
			}
			_, _ = io.Copy(dst, io.LimitReader(src, maxImportSize))
			_ = src.Close()
			_ = dst.Close()
		}
	}
}
