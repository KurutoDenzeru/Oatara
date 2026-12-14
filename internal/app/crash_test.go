package app

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestCrashReportWriteAndList(t *testing.T) {
	dir := t.TempDir()
	if err := WriteCrashReportFile(dir, "window.onerror", "boom", "stack trace"); err != nil {
		t.Fatal(err)
	}
	state := &AppState{DataDir: dir}
	reports := state.ListCrashReportsCmd()
	if len(reports) != 1 {
		t.Fatalf("reports = %+v", reports)
	}
	if reports[0].Size == 0 {
		t.Fatal("report size is zero")
	}
	data, err := os.ReadFile(filepath.Join(crashReportsDir(dir), reports[0].Name))
	if err != nil {
		t.Fatal(err)
	}
	if len(data) == 0 {
		t.Fatal("report file empty")
	}
}

func TestImportSystemCrashReportsCopiesOataraOnly(t *testing.T) {
	if testing.Short() {
		t.Skip("short mode")
	}
	if runtime.GOOS != "darwin" {
		t.Skip("macOS diagnostic reports only")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	reportsDir := filepath.Join(home, "Library", "Logs", "DiagnosticReports")
	if err := os.MkdirAll(reportsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(reportsDir, "oatara-2026.ips"), []byte("ours"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(reportsDir, "other-2026.ips"), []byte("theirs"), 0o644); err != nil {
		t.Fatal(err)
	}
	state := &AppState{DataDir: t.TempDir()}
	state.ImportSystemCrashReports()
	state.ImportSystemCrashReports()
	copied := state.ListCrashReportsCmd()
	if len(copied) != 1 || copied[0].Name != "oatara-2026.ips" {
		t.Fatalf("copied = %+v", copied)
	}
}
