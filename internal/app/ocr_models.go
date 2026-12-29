package app

// OCR model downloads and status. Detection and recognition ONNX files
// download as a pair with progress, pause, resume, and size checks.

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"
)

// OcrModelStatus describes one catalog pair and its download state.
type OcrModelStatus struct {
	Generation  string `json:"generation"`
	Tier        string `json:"tier"`
	Label       string `json:"label"`
	TotalBytes  uint64 `json:"totalBytes"`
	Recommended bool   `json:"recommended"`
	Installed   bool   `json:"installed"`
	Downloading bool   `json:"downloading"`
	Paused      bool   `json:"paused"`
	Done        uint64 `json:"done"`
	Total       uint64 `json:"total"`
	Error       string `json:"error"`
}

type ocrDownloadState struct {
	done  atomic.Uint64
	total atomic.Uint64
	errMu sync.Mutex
	err   string
}

var (
	ocrDownloadMu     sync.Mutex
	ocrDownloads      = map[string]*ocrDownloadState{}
	ocrPaused         sync.Map
	ocrCancelled      sync.Map
	ocrHTTPDownloader = &http.Client{Timeout: 600 * time.Second}
)

func ocrKey(generation, tier string) string {
	return generation + ":" + tier
}

func ocrPausedFlag(key string) *atomic.Bool {
	flag, _ := ocrPaused.LoadOrStore(key, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

func ocrCancelledFlag(key string) *atomic.Bool {
	flag, _ := ocrCancelled.LoadOrStore(key, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

func ocrModelDir(root, generation, tier string) string {
	return filepath.Join(root, "ocr", generation, tier)
}

func ocrModelInstalled(root, generation, tier string) bool {
	dir := ocrModelDir(root, generation, tier)
	for _, name := range []string{"det.onnx", "rec.onnx", "rec.yml"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil || info.Size() == 0 {
			return false
		}
	}
	return true
}

func findOcrCatalogModel(models []OcrCatalogModel, generation, tier string) (OcrCatalogModel, bool) {
	for _, model := range models {
		if model.Generation == generation && model.Tier == tier {
			return model, true
		}
	}
	return OcrCatalogModel{}, false
}

func (s *AppState) OcrCatalogCmd() []OcrModelStatus {
	models := FetchOcrCatalog(s.ModelsRoot, false)
	out := make([]OcrModelStatus, 0, len(models))
	ocrDownloadMu.Lock()
	defer ocrDownloadMu.Unlock()
	for _, model := range models {
		key := ocrKey(model.Generation, model.Tier)
		status := OcrModelStatus{
			Generation: model.Generation, Tier: model.Tier, Label: model.Label,
			TotalBytes:  model.TotalBytes,
			Recommended: model.Recommended,
			Installed:   ocrModelInstalled(s.ModelsRoot, model.Generation, model.Tier),
		}
		if state := ocrDownloads[key]; state != nil {
			status.Downloading = true
			status.Done = state.done.Load()
			status.Total = state.total.Load()
			if flag, ok := ocrPaused.Load(key); ok {
				status.Paused = flag.(*atomic.Bool).Load()
			}
			state.errMu.Lock()
			status.Error = state.err
			state.errMu.Unlock()
		}
		out = append(out, status)
	}
	return out
}

func (s *AppState) RefreshOcrCatalogCmd() []OcrModelStatus {
	FetchOcrCatalog(s.ModelsRoot, true)
	return s.OcrCatalogCmd()
}

func (s *AppState) PauseOcrDownloadCmd(key string, paused bool) {
	ocrPausedFlag(key).Store(paused)
}

// CancelOcrDownloadCmd cancels one in-flight OCR model download.
func (s *AppState) CancelOcrDownloadCmd(key string) {
	ocrCancelledFlag(key).Store(true)
}

func (s *AppState) RemoveOcrModelCmd(generation, tier string) error {
	dir := ocrModelDir(s.ModelsRoot, generation, tier)
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	_ = os.Remove(filepath.Dir(dir))
	return nil
}

func (s *AppState) reportOcrProgress(key string, done, total uint64) {
	s.emit("ocr:progress", map[string]any{
		"key": key, "done": done, "total": total,
	})
}

func downloadOcrFile(url, dest, key string, doneBase, totalAll uint64, paused, cancelled *atomic.Bool, report func(done, total uint64)) (uint64, error) {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := ocrHTTPDownloader.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return 0, fmt.Errorf("Download failed with HTTP %s for %s", resp.Status, filepath.Base(dest))
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return 0, err
	}
	tmp := dest + ".part"
	file, err := os.Create(tmp)
	if err != nil {
		return 0, err
	}
	buf := make([]byte, 64*1024)
	var done uint64
	for {
		for paused.Load() {
			if cancelled.Load() {
				file.Close()
				_ = os.Remove(tmp)
				return 0, ErrDownloadCancelled
			}
			time.Sleep(150 * time.Millisecond)
		}
		if cancelled.Load() {
			file.Close()
			_ = os.Remove(tmp)
			return 0, ErrDownloadCancelled
		}
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, writeErr := file.Write(buf[:n]); writeErr != nil {
				file.Close()
				_ = os.Remove(tmp)
				return 0, writeErr
			}
			done += uint64(n)
			if report != nil {
				report(doneBase+done, totalAll)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			file.Close()
			_ = os.Remove(tmp)
			return 0, readErr
		}
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(tmp)
		return 0, err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return 0, err
	}
	return done, nil
}

// DownloadOcrModelCmd downloads one detection and recognition pair.
func (s *AppState) DownloadOcrModelCmd(generation, tier string) error {
	models := FetchOcrCatalog(s.ModelsRoot, false)
	model, ok := findOcrCatalogModel(models, generation, tier)
	if !ok {
		return fmt.Errorf("OCR model %s %s is not in the catalog", generation, tier)
	}
	key := ocrKey(generation, tier)
	ocrDownloadMu.Lock()
	if _, busy := ocrDownloads[key]; busy {
		ocrDownloadMu.Unlock()
		return fmt.Errorf("OCR model download is already running")
	}
	state := &ocrDownloadState{}
	state.total.Store(model.TotalBytes)
	ocrDownloads[key] = state
	ocrDownloadMu.Unlock()
	defer func() {
		ocrDownloadMu.Lock()
		delete(ocrDownloads, key)
		ocrDownloadMu.Unlock()
	}()
	paused := ocrPausedFlag(key)
	paused.Store(false)
	cancelled := ocrCancelledFlag(key)
	cancelled.Store(false)
	dir := ocrModelDir(s.ModelsRoot, generation, tier)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	defer func() {
		if cancelled.Load() {
			_ = os.RemoveAll(dir)
		}
	}()
	base := "https://huggingface.co/"
	steps := []struct {
		repo, path, dest string
		bytes            uint64
	}{
		{model.DetRepo, "inference.onnx", "det.onnx", model.DetBytes},
		{model.RecRepo, "inference.onnx", "rec.onnx", model.RecBytes},
		{model.RecRepo, "inference.yml", "rec.yml", 0},
	}
	var doneBase uint64
	totalAll := model.TotalBytes
	if totalAll == 0 {
		totalAll = model.DetBytes + model.RecBytes
	}
	for _, step := range steps {
		dest := filepath.Join(dir, step.dest)
		if info, err := os.Stat(dest); err == nil && info.Size() > 0 {
			doneBase += uint64(info.Size())
			continue
		}
		url := base + step.repo + "/resolve/main/" + step.path
		written, err := downloadOcrFile(url, dest, key, doneBase, totalAll, paused, cancelled, func(done, total uint64) {
			state.done.Store(done)
			s.reportOcrProgress(key, done, total)
		})
		if err != nil {
			if errors.Is(err, ErrDownloadCancelled) {
				return err
			}
			state.errMu.Lock()
			state.err = err.Error()
			state.errMu.Unlock()
			return err
		}
		if step.bytes > 0 && written != step.bytes {
			err := fmt.Errorf("Downloaded %s is %d bytes, expected %d", step.dest, written, step.bytes)
			state.errMu.Lock()
			state.err = err.Error()
			state.errMu.Unlock()
			return err
		}
		doneBase += written
	}
	state.done.Store(doneBase)
	s.reportOcrProgress(key, doneBase, totalAll)
	s.finishDownload(key)
	return nil
}

// OcrReadiness reports whether OCR models are installed for the default pair.
func (s *AppState) OcrReadiness() bool {
	models := FetchOcrCatalog(s.ModelsRoot, false)
	for _, model := range models {
		if model.Recommended && ocrModelInstalled(s.ModelsRoot, model.Generation, model.Tier) {
			return true
		}
	}
	for _, model := range models {
		if ocrModelInstalled(s.ModelsRoot, model.Generation, model.Tier) {
			return true
		}
	}
	return false
}
