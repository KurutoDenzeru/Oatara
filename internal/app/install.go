package app

// Model installation: download the official sherpa-onnx archive and extract
// it.

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// ErrDownloadCancelled marks a download stopped by the user.
var ErrDownloadCancelled = errors.New("download cancelled")

var (
	pausedDownloads    sync.Map // Family -> *atomic.Bool
	cancelledDownloads sync.Map // Family -> *atomic.Bool
)

// SetDownloadPaused pauses or resumes an in-flight archive download.
func SetDownloadPaused(family Family, paused bool) {
	pausedDownloadFlag(family).Store(paused)
}

func pausedDownloadFlag(family Family) *atomic.Bool {
	flag, _ := pausedDownloads.LoadOrStore(family, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

// SetDownloadCancelled stops an in-flight archive download.
func SetDownloadCancelled(family Family, cancelled bool) {
	cancelledDownloadFlag(family).Store(cancelled)
}

func cancelledDownloadFlag(family Family) *atomic.Bool {
	flag, _ := cancelledDownloads.LoadOrStore(family, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

// InstallFamily downloads and unpacks one model family. Returns the folder
// to point sherpa at. Progress reports (downloaded, total) byte counts; the
// total is 0 when the server sends no length.
func InstallFamily(family Family, modelsRoot string, onProgress func(downloaded, total uint64, phase string)) (string, error) {
	target := filepath.Join(modelsRoot, family.ID())
	if ModelInstalled(target, family) {
		return target, nil
	}
	SetDownloadPaused(family, false)
	SetDownloadCancelled(family, false)
	cancelled := cancelledDownloadFlag(family)
	if err := os.MkdirAll(modelsRoot, 0o755); err != nil {
		return "", err
	}
	archive := filepath.Join(modelsRoot, family.ID()+".tar.bz2")

	client := &http.Client{}
	req, err := http.NewRequest(http.MethodGet, family.ArchiveURL(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return "", fmt.Errorf("Download failed with HTTP %d for %s", resp.StatusCode, family.Label())
	}
	var total uint64
	if resp.ContentLength > 0 {
		total = uint64(resp.ContentLength)
	}
	downloaded, err := downloadArchive(resp.Body, archive, family, total, onProgress, cancelled)
	if err != nil {
		if errors.Is(err, ErrDownloadCancelled) {
			os.Remove(archive)
		}
		return "", err
	}
	if cancelled.Load() {
		os.Remove(archive)
		return "", ErrDownloadCancelled
	}
	if onProgress != nil {
		onProgress(downloaded, total, "verify")
	}

	expected := family.ArchiveSHA256()
	if expected != "" {
		sum, err := archiveSHA256(archive)
		if err != nil {
			return "", err
		}
		if sum != expected {
			os.Remove(archive)
			return "", fmt.Errorf("Checksum mismatch for %s", family.Label())
		}
	}

	// List first, extract to staging, verify, then promote. A hostile
	// archive must never write outside the models root.
	if cancelled.Load() {
		os.Remove(archive)
		return "", ErrDownloadCancelled
	}
	if !ArchiveEntriesInside(archive, modelsRoot) {
		os.Remove(archive)
		return "", fmt.Errorf("Cannot extract the %s archive safely", family.Label())
	}
	staging := filepath.Join(modelsRoot, ".staging-"+family.ID())
	if fileExists(staging) {
		os.RemoveAll(staging)
	}
	if err := os.MkdirAll(staging, 0o755); err != nil {
		return "", err
	}
	// shortcut: uses the system tar, which exists on macOS/Linux. Swap for a
	// native decompressor when Windows support lands.
	if cancelled.Load() {
		os.RemoveAll(staging)
		os.Remove(archive)
		return "", ErrDownloadCancelled
	}
	if onProgress != nil {
		onProgress(downloaded, total, "extract")
	}
	if err := runTarExtract(archive, staging); err != nil {
		os.RemoveAll(staging)
		os.Remove(archive)
		return "", fmt.Errorf("Cannot extract the %s archive: %w", family.Label(), err)
	}
	if cancelled.Load() {
		os.RemoveAll(staging)
		os.Remove(archive)
		return "", ErrDownloadCancelled
	}
	extracted, err := FindExtractedModel(staging, family)
	if err != nil {
		os.RemoveAll(staging)
		os.Remove(archive)
		return "", err
	}
	if fileExists(target) {
		os.RemoveAll(target)
	}
	if err := os.Rename(extracted, target); err != nil {
		return "", err
	}
	os.RemoveAll(staging)
	os.Remove(archive)
	if _, err := ResolveModelFiles(target, family); err != nil {
		return "", err
	}
	if onProgress != nil {
		onProgress(downloaded, downloaded, "done")
	}
	return target, nil
}

func downloadArchive(body io.Reader, archive string, family Family, total uint64, onProgress func(downloaded, total uint64, phase string), cancelled *atomic.Bool) (uint64, error) {
	file, err := os.Create(archive)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	paused := pausedDownloadFlag(family)
	buf := make([]byte, 32*1024)
	var downloaded uint64
	for {
		for paused.Load() {
			if cancelled.Load() {
				return downloaded, ErrDownloadCancelled
			}
			time.Sleep(200 * time.Millisecond)
			if onProgress != nil {
				onProgress(downloaded, total, "download")
			}
		}
		if cancelled.Load() {
			return downloaded, ErrDownloadCancelled
		}
		n, readErr := body.Read(buf)
		if n > 0 {
			if _, err := file.Write(buf[:n]); err != nil {
				return downloaded, err
			}
			downloaded += uint64(n)
			if onProgress != nil {
				onProgress(downloaded, total, "download")
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return downloaded, readErr
		}
	}
	return downloaded, file.Sync()
}

func archiveSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func runTarExtract(archive, dest string) error {
	cmd := exec.Command("tar", "-xjf", archive, "-C", dest)
	out, err := cmd.CombinedOutput()
	if err != nil {
		detail := strings.TrimSpace(string(out))
		if detail == "" {
			detail = err.Error()
		}
		if len(detail) > 300 {
			detail = detail[len(detail)-300:]
		}
		return fmt.Errorf("tar extract failed: %s", detail)
	}
	return nil
}

// ArchiveEntriesInside reports true when every tar entry resolves inside
// root. It blocks ../ escapes and absolute members before the renamed
// folder is trusted.
func ArchiveEntriesInside(archive, root string) bool {
	cmd := exec.Command("tar", "-tjf", archive)
	out, err := cmd.Output()
	if err != nil {
		return false
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		realRoot, err = filepath.Abs(root)
		if err != nil {
			return false
		}
	}
	for _, line := range strings.Split(string(out), "\n") {
		entry := strings.TrimSpace(line)
		if entry == "" {
			continue
		}
		if filepath.IsAbs(entry) {
			return false
		}
		candidate := filepath.Join(realRoot, entry)
		ancestor := filepath.Dir(candidate)
		for !fileExists(ancestor) {
			parent := filepath.Dir(ancestor)
			if parent == ancestor {
				break
			}
			ancestor = parent
		}
		real, err := filepath.EvalSymlinks(ancestor)
		if err != nil {
			real = ancestor
		}
		if real != realRoot && !strings.HasPrefix(real, realRoot+string(os.PathSeparator)) {
			return false
		}
		if !strings.HasPrefix(candidate, realRoot) {
			return false
		}
	}
	return true
}

// DirSize returns bytes used by a model folder. A missing folder is zero.
func DirSize(path string) uint64 {
	var total uint64
	_ = filepath.Walk(path, func(_ string, info os.FileInfo, err error) error {
		if err != nil {
			return nil
		}
		if info.Mode().IsRegular() {
			total += uint64(info.Size())
		}
		return nil
	})
	return total
}

// FindExtractedModel locates the model folder inside a staging directory.
func FindExtractedModel(root string, family Family) (string, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return "", err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		if strings.Contains(entry.Name(), family.ID()) {
			return filepath.Join(root, entry.Name()), nil
		}
	}
	return "", fmt.Errorf("The %s archive did not contain a model folder", family.Label())
}
