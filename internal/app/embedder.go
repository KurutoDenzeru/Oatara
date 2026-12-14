package app

// Multilingual E5 embeddings through ONNX Runtime. The runtime library
// downloads once into the app data folder, same as the Rust model files.
// The embedder mirrors fastembed: mean pooling, L2 normalization, batches
// of 16.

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
const embedderMaxLen = 512

const e5Repo = "intfloat/multilingual-e5-small"

// Quantized INT8 weights keep the same tokenizer and 384-dim output
// at a quarter of the FP32 size. Only the mirror repo carries the
// quantized ONNX file; tokenizer files stay with the upstream repo.
const e5QuantizedRepo = "Xenova/multilingual-e5-small"
const e5QuantizedFile = "onnx/model_quantized.onnx"
const e5FP32File = "onnx/model.onnx"

type e5DownloadFile struct {
	repo string
	path string
}

var e5ModelFiles = []e5DownloadFile{
	{e5QuantizedRepo, e5QuantizedFile},
	{e5Repo, "tokenizer.json"},
	{e5Repo, "config.json"},
	{e5Repo, "special_tokens_map.json"},
	{e5Repo, "tokenizer_config.json"},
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

// E5Embedder embeds texts with the multilingual E5 small ONNX model.
type E5Embedder struct {
	tokenizer *unigramTokenizer
	session   *ort.DynamicSession[int64, float32]
}

// ResolveE5ModelDir finds model files in our flat layout, falling back to
// the Hugging Face cache layout the Rust app used.
// e5ModelIn returns the embedding model file in dir, quantized first.
func e5ModelIn(dir string) string {
	for _, name := range []string{e5QuantizedFile, e5FP32File} {
		path := filepath.Join(dir, filepath.FromSlash(name))
		if fileExists(path) {
			return path
		}
	}
	return ""
}

func e5UsableDir(dir string) bool {
	return fileExists(filepath.Join(dir, "tokenizer.json")) && e5ModelIn(dir) != ""
}

func e5IsQuantized(dir string) bool {
	return filepath.Base(e5ModelIn(dir)) == "model_quantized.onnx"
}

// removeLegacyE5Model deletes the FP32 model once a quantized copy
// runs. HF blobs go only when no other snapshot still links to them.
func removeLegacyE5Model(cacheRoot string) {
	root := filepath.Join(cacheRoot, "embedding-model")
	_ = os.Remove(filepath.Join(root, filepath.FromSlash(e5FP32File)))
	snapshots := filepath.Join(root, "models--intfloat--multilingual-e5-small", "snapshots")
	entries, err := os.ReadDir(snapshots)
	if err != nil {
		return
	}
	legacyLink := func(revision string) string {
		return filepath.Join(snapshots, revision, filepath.FromSlash(e5FP32File))
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		link := legacyLink(entry.Name())
		target, err := filepath.EvalSymlinks(link)
		if err != nil {
			continue
		}
		refs := 0
		for _, other := range entries {
			if !other.IsDir() {
				continue
			}
			resolved, err := filepath.EvalSymlinks(legacyLink(other.Name()))
			if err == nil && resolved == target {
				refs++
			}
		}
		if refs <= 1 {
			_ = os.Remove(link)
			_ = os.Remove(target)
		}
	}
}

func ResolveE5ModelDir(cacheRoot string) (string, bool) {
	flat := filepath.Join(cacheRoot, "embedding-model")
	if e5UsableDir(flat) {
		return flat, true
	}
	hfRoot := filepath.Join(flat, "models--intfloat--multilingual-e5-small", "snapshots")
	entries, err := os.ReadDir(hfRoot)
	if err != nil {
		return "", false
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(hfRoot, entry.Name())
		if e5UsableDir(dir) {
			return dir, true
		}
	}
	return "", false
}

// DownloadE5Model fetches the five model files with byte progress.
func DownloadE5Model(cacheRoot string, report func(done, total uint64)) (string, error) {
	dest := filepath.Join(cacheRoot, "embedding-model")
	if err := os.MkdirAll(filepath.Join(dest, "onnx"), 0o755); err != nil {
		return "", err
	}
	var doneAll, totalAll uint64
	for _, file := range e5ModelFiles {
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

// OpenE5Embedder loads the tokenizer and ONNX session from modelDir.
// runtimeLib is the ONNX Runtime shared library path.
func OpenE5Embedder(modelDir, runtimeLib string) (*E5Embedder, error) {
	if err := initOnnxRuntime(runtimeLib); err != nil {
		return nil, fmt.Errorf("ONNX Runtime load: %w", err)
	}
	tokenizer, err := loadUnigramTokenizer(filepath.Join(modelDir, "tokenizer.json"))
	if err != nil {
		return nil, err
	}
	modelPath := e5ModelIn(modelDir)
	if modelPath == "" {
		return nil, fmt.Errorf("Embedding model missing in %s", modelDir)
	}
	session, err := ort.NewDynamicSession[int64, float32](
		modelPath,
		[]string{"input_ids", "attention_mask", "token_type_ids"},
		[]string{"last_hidden_state"},
	)
	if err != nil {
		return nil, fmt.Errorf("Embedding model: %w", err)
	}
	return &E5Embedder{tokenizer: tokenizer, session: session}, nil
}

func (e *E5Embedder) Close() {
	if e.session != nil {
		_ = e.session.Destroy()
		e.session = nil
	}
}

// Embed returns one normalized 384-dimension vector per text.
func (e *E5Embedder) Embed(texts []string) ([][]float32, error) {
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

func (e *E5Embedder) embedBatch(texts []string) ([][]float32, error) {
	batch := len(texts)
	ids, mask, types, width := e.tokenizer.EncodeBatch(texts, embedderMaxLen)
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
	tokenTypes, err := ort.NewTensor(shape, types)
	if err != nil {
		return nil, err
	}
	defer tokenTypes.Destroy()
	output, err := ort.NewTensor(ort.NewShape(int64(batch), int64(width), int64(embeddingDim)), make([]float32, batch*width*embeddingDim))
	if err != nil {
		return nil, err
	}
	defer output.Destroy()
	inputs := []*ort.Tensor[int64]{inputIDs, attention, tokenTypes}
	outputs := []*ort.Tensor[float32]{output}
	if err := e.session.Run(inputs, outputs); err != nil {
		return nil, fmt.Errorf("Embedding failed: %w", err)
	}
	data := output.GetData()
	if len(data) < batch*width*embeddingDim {
		return nil, fmt.Errorf("Embedding output has %d values, expected at least %d", len(data), batch*width*embeddingDim)
	}
	return MeanPoolNormalize(data, batch, width, embeddingDim, mask), nil
}
