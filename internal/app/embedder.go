package app

// EmbeddingGemma-300M embeddings through ONNX Runtime. The runtime library
// and INT8 model download once into the app data folder. Outputs are
// truncated to 256 dimensions (Matryoshka) and L2-normalized, batches of 16.

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync"

	ort "github.com/yalue/onnxruntime_go"
)

const onnxRuntimeVersion = "1.32.0"

const embedderBatchSize = 16
const embedderMaxLen = gemmaMaxTokens
const gemmaOutputDim = 768

const gemmaRepo = "onnx-community/embeddinggemma-300m-ONNX"
const gemmaModelFile = "onnx/model_quantized.onnx"
const gemmaModelDataFile = "onnx/model_quantized.onnx_data"

type gemmaDownloadFile struct {
	repo string
	path string
}

var gemmaModelFiles = []gemmaDownloadFile{
	{gemmaRepo, gemmaModelFile},
	{gemmaRepo, gemmaModelDataFile},
	{gemmaRepo, "tokenizer.json"},
	{gemmaRepo, "config.json"},
}

func onnxRuntimeAsset() (archiveName, libName string, windowsZip bool, ok bool) {
	ver := onnxRuntimeVersion
	switch runtime.GOOS {
	case "darwin":
		if runtime.GOARCH == "arm64" {
			return "onnxruntime-osx-arm64-" + ver + ".tgz", "libonnxruntime.dylib", false, true
		}
		return "onnxruntime-osx-x86_64-" + ver + ".tgz", "libonnxruntime.dylib", false, true
	case "linux":
		if runtime.GOARCH == "arm64" {
			return "onnxruntime-linux-aarch64-" + ver + ".tgz", "libonnxruntime.so." + ver, false, true
		}
		return "onnxruntime-linux-x64-" + ver + ".tgz", "libonnxruntime.so." + ver, false, true
	case "windows":
		if runtime.GOARCH == "amd64" {
			return "onnxruntime-win-x64-" + ver + ".zip", "onnxruntime.dll", true, true
		}
	}
	return "", "", false, false
}

// EnsureOnnxRuntime downloads the ONNX Runtime library into dir once and
// returns the library path to load.
func EnsureOnnxRuntime(dir string, report func(done, total uint64)) (string, error) {
	archiveName, libName, windowsZip, ok := onnxRuntimeAsset()
	if !ok {
		return "", fmt.Errorf("ONNX Runtime has no build for %s/%s", runtime.GOOS, runtime.GOARCH)
	}
	destDir := filepath.Join(dir, "onnxruntime", onnxRuntimeVersion)
	libPath := filepath.Join(destDir, libName)
	if fileExists(libPath) {
		return libPath, nil
	}
	if err := os.MkdirAll(destDir, 0o755); err != nil {
		return "", err
	}
	url := "https://github.com/microsoft/onnxruntime/releases/download/v" + onnxRuntimeVersion + "/" + archiveName
	archivePath := filepath.Join(destDir, archiveName)
	if err := downloadFile(url, archivePath, report); err != nil {
		return "", err
	}
	defer os.Remove(archivePath)
	if windowsZip {
		if err := extractZipMember(archivePath, libName, destDir); err != nil {
			return "", err
		}
		// The provider DLL loads beside the main DLL on Windows.
		_ = extractZipMember(archivePath, "onnxruntime_providers_shared.dll", destDir)
	} else {
		if err := extractTarGzMember(archivePath, libName, destDir); err != nil {
			return "", err
		}
	}
	if !fileExists(libPath) {
		return "", fmt.Errorf("ONNX Runtime archive held no %s", libName)
	}
	return libPath, nil
}

func downloadFile(url, dest string, report func(done, total uint64)) error {
	resp, err := http.Get(url) //nolint:gosec // pinned release URL
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("Download failed with HTTP %s for %s", resp.Status, url)
	}
	var total uint64
	if resp.ContentLength > 0 {
		total = uint64(resp.ContentLength)
	}
	f, err := os.Create(dest + ".tmp")
	if err != nil {
		return err
	}
	var done uint64
	buf := make([]byte, 32*1024)
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := f.Write(buf[:n]); err != nil {
				f.Close()
				return err
			}
			done += uint64(n)
			if report != nil {
				report(done, total)
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			f.Close()
			return readErr
		}
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(dest+".tmp", dest)
}

func extractTarGzMember(archivePath, member, destDir string) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if filepath.Base(header.Name) != member {
			continue
		}
		out := filepath.Join(destDir, member)
		file, err := os.OpenFile(out, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(file, tr)
		closeErr := file.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	}
	return fmt.Errorf("archive held no %s", member)
}

func extractZipMember(archivePath, member, destDir string) error {
	reader, err := zip.OpenReader(archivePath)
	if err != nil {
		return err
	}
	defer reader.Close()
	for _, file := range reader.File {
		if filepath.Base(file.Name) != member {
			continue
		}
		rc, err := file.Open()
		if err != nil {
			return err
		}
		defer rc.Close()
		out := filepath.Join(destDir, member)
		dest, err := os.OpenFile(out, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(dest, rc)
		closeErr := dest.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	}
	return fmt.Errorf("archive held no %s", member)
}

var onnxEnvOnce sync.Once
var onnxEnvErr error

func initOnnxRuntime(libPath string) error {
	onnxEnvOnce.Do(func() {
		ort.SetSharedLibraryPath(libPath)
		onnxEnvErr = ort.InitializeEnvironment()
	})
	return onnxEnvErr
}

// GemmaEmbedder embeds texts with EmbeddingGemma-300M ONNX.
type GemmaEmbedder struct {
	tokenizer *gemmaTokenizer
	session   *ort.DynamicAdvancedSession
}

func gemmaModelDir(dataDir string) string {
	return filepath.Join(dataDir, "models", "embedding-gemma")
}

// gemmaModelIn returns the ONNX graph path when its external data file is present.
func gemmaModelIn(dir string) string {
	path := filepath.Join(dir, filepath.FromSlash(gemmaModelFile))
	data := filepath.Join(dir, filepath.FromSlash(gemmaModelDataFile))
	if fileExists(path) && fileExists(data) {
		return path
	}
	return ""
}

func gemmaUsableDir(dir string) bool {
	return fileExists(filepath.Join(dir, "tokenizer.json")) && gemmaModelIn(dir) != ""
}

// removeLegacyEmbeddingModel deletes old E5 and root-level model folders.
func removeLegacyEmbeddingModel(dataDir string) {
	_ = os.RemoveAll(filepath.Join(dataDir, "embedding-model"))
	_ = os.RemoveAll(filepath.Join(dataDir, "embedding-gemma"))
}

// ResolveEmbedderModelDir finds the downloaded EmbeddingGemma files.
func ResolveEmbedderModelDir(cacheRoot string) (string, bool) {
	dir := gemmaModelDir(cacheRoot)
	if gemmaUsableDir(dir) {
		return dir, true
	}
	return "", false
}

// DownloadEmbedderModel fetches the model, external weights, tokenizer, and config.
func DownloadEmbedderModel(cacheRoot string, report func(done, total uint64)) (string, error) {
	dest := gemmaModelDir(cacheRoot)
	if err := os.MkdirAll(filepath.Join(dest, "onnx"), 0o755); err != nil {
		return "", err
	}
	var doneAll, totalAll uint64
	for _, file := range gemmaModelFiles {
		target := filepath.Join(dest, filepath.FromSlash(file.path))
		if fileExists(target) {
			if info, err := os.Stat(target); err == nil {
				doneAll += uint64(info.Size())
				totalAll += uint64(info.Size())
			}
			continue
		}
		url := "https://huggingface.co/" + file.repo + "/resolve/main/" + file.path
		fileDone := uint64(0)
		err := downloadFile(url, target, func(done, total uint64) {
			fileDone = done
			if report != nil {
				report(doneAll+fileDone, totalAll+total)
			}
		})
		if err != nil {
			return "", fmt.Errorf("Model download %s: %w", file.path, err)
		}
		doneAll += fileDone
		if info, err := os.Stat(target); err == nil {
			totalAll += uint64(info.Size())
		}
	}
	return dest, nil
}

// OpenGemmaEmbedder loads the tokenizer and ONNX session from modelDir.
func OpenGemmaEmbedder(modelDir, runtimeLib string) (*GemmaEmbedder, error) {
	if err := initOnnxRuntime(runtimeLib); err != nil {
		return nil, fmt.Errorf("ONNX Runtime load: %w", err)
	}
	tokenizer, err := loadGemmaTokenizer(filepath.Join(modelDir, "tokenizer.json"))
	if err != nil {
		return nil, err
	}
	modelPath := gemmaModelIn(modelDir)
	if modelPath == "" {
		return nil, fmt.Errorf("Embedding model missing in %s", modelDir)
	}
	session, err := ort.NewDynamicAdvancedSession(
		modelPath,
		[]string{"input_ids", "attention_mask"},
		[]string{"sentence_embedding"},
		nil,
	)
	if err != nil {
		return nil, fmt.Errorf("Embedding model: %w", err)
	}
	return &GemmaEmbedder{tokenizer: tokenizer, session: session}, nil
}

func (e *GemmaEmbedder) Close() {
	if e.session != nil {
		_ = e.session.Destroy()
		e.session = nil
	}
}

// Embed returns one normalized embeddingDim vector per text.
func (e *GemmaEmbedder) Embed(texts []string) ([][]float32, error) {
	out := make([][]float32, 0, len(texts))
	for start := 0; start < len(texts); start += embedderBatchSize {
		end := start + embedderBatchSize
		if end > len(texts) {
			end = len(texts)
		}
		vectors, err := e.embedBatch(texts[start:end])
		if err != nil {
			return nil, err
		}
		out = append(out, vectors...)
	}
	return out, nil
}

func (e *GemmaEmbedder) embedBatch(texts []string) ([][]float32, error) {
	batch := len(texts)
	ids, mask, width := e.tokenizer.EncodeBatch(texts, embedderMaxLen)
	shape := ort.NewShape(int64(batch), int64(width))
	inputIDs, err := ort.NewTensor(shape, ids)
	if err != nil {
		return nil, err
	}
	defer inputIDs.Destroy()
	attention, err := ort.NewTensor(shape, mask)
	if err != nil {
		return nil, err
	}
	defer attention.Destroy()
	output, err := ort.NewTensor(ort.NewShape(int64(batch), int64(gemmaOutputDim)), make([]float32, batch*gemmaOutputDim))
	if err != nil {
		return nil, err
	}
	defer output.Destroy()
	if err := e.session.Run([]ort.Value{inputIDs, attention}, []ort.Value{output}); err != nil {
		return nil, fmt.Errorf("Embedding failed: %w", err)
	}
	data := output.GetData()
	if len(data) < batch*gemmaOutputDim {
		return nil, fmt.Errorf("Embedding output has %d values, expected at least %d", len(data), batch*gemmaOutputDim)
	}
	out := make([][]float32, batch)
	for b := range batch {
		vector := make([]float32, embeddingDim)
		copy(vector, data[b*gemmaOutputDim:b*gemmaOutputDim+embeddingDim])
		normalizeL2(vector)
		out[b] = vector
	}
	return out, nil
}
