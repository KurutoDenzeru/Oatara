package app

// ModelScope market support. ModelScope exposes a public OpenAPI listing and
// file tree, while Hugging Face remains the default market source.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	marketSourceHuggingFace = "huggingface"
	marketSourceModelScope  = "modelscope"
)

var modelScopeBase = "https://www.modelscope.cn"

func normalizeMarketSource(source string) string {
	if strings.EqualFold(strings.TrimSpace(source), marketSourceModelScope) {
		return marketSourceModelScope
	}
	return marketSourceHuggingFace
}

type modelScopeSearchResponse struct {
	Code    int    `json:"Code"`
	Message string `json:"Message"`
	Data    struct {
		Model struct {
			Models     []modelScopeSearchModel `json:"Models"`
			TotalCount int                     `json:"TotalCount"`
		} `json:"Model"`
	} `json:"Data"`
}

type modelScopeSearchModel struct {
	Path        string `json:"Path"`
	Name        string `json:"Name"`
	ChineseName string `json:"ChineseName"`
	Description string `json:"Description"`
	Downloads   uint64 `json:"Downloads"`
	Stars       uint64 `json:"Stars"`
	License     string `json:"License"`
	Tasks       []struct {
		Name string `json:"Name"`
	} `json:"Tasks"`
	Tags          []string `json:"Tags"`
	StorageSize   uint64   `json:"StorageSize"`
	CreatedTime   int64    `json:"CreatedTime"`
	LastUpdatedAt int64    `json:"LastUpdatedTime"`
	Avatar        string   `json:"Avatar"`
}

type modelScopeCriterion struct {
	Category  string   `json:"category"`
	Predicate string   `json:"predicate"`
	Values    []string `json:"values"`
}

type modelScopeModel struct {
	ID           string   `json:"id"`
	DisplayName  string   `json:"display_name"`
	Description  string   `json:"description"`
	Downloads    uint64   `json:"downloads"`
	Likes        uint64   `json:"likes"`
	License      string   `json:"license"`
	Tasks        []string `json:"tasks"`
	CreatedAt    string   `json:"created_at"`
	LastModified string   `json:"last_modified"`
	FileSize     uint64   `json:"file_size"`
	Tags         []string `json:"tags"`
	Private      bool     `json:"private"`
	Gated        bool     `json:"gated"`
	Readme       string   `json:"readme"`
	Avatar       string   `json:"avatar"`
}

type modelScopeFilesResponse struct {
	Code    int    `json:"Code"`
	Success bool   `json:"Success"`
	Message string `json:"Message"`
	Data    struct {
		Files []modelScopeFile `json:"Files"`
	} `json:"Data"`
}

type modelScopeFile struct {
	Path string `json:"Path"`
	Size uint64 `json:"Size"`
	Type string `json:"Type"`
}

func unixTimeString(seconds int64) string {
	if seconds <= 0 {
		return ""
	}
	return time.Unix(seconds, 0).UTC().Format(time.RFC3339)
}

func (model modelScopeSearchModel) asModel() modelScopeModel {
	tasks := make([]string, 0, len(model.Tasks))
	for _, task := range model.Tasks {
		if name := strings.TrimSpace(task.Name); name != "" {
			tasks = append(tasks, name)
		}
	}
	return modelScopeModel{
		ID:           strings.TrimSpace(model.Path) + "/" + strings.TrimSpace(model.Name),
		DisplayName:  strings.TrimSpace(model.ChineseName),
		Description:  model.Description,
		Downloads:    model.Downloads,
		Likes:        model.Stars,
		License:      model.License,
		Tasks:        tasks,
		CreatedAt:    unixTimeString(model.CreatedTime),
		LastModified: unixTimeString(model.LastUpdatedAt),
		FileSize:     model.StorageSize,
		Tags:         model.Tags,
		Avatar:       model.Avatar,
	}
}

func fetchModelScopeSearchPage(client *http.Client, search string, criterion []modelScopeCriterion, page int) ([]modelScopeModel, int, error) {
	body := map[string]any{
		"PageSize":   100,
		"PageNumber": page,
		"SortBy":     "DownloadsCount",
		"Name":       search,
	}
	if len(criterion) > 0 {
		body["Criterion"] = criterion
	} else {
		body["SingleCriterion"] = []any{}
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return nil, 0, err
	}
	req, err := http.NewRequest(http.MethodPut, modelScopeBase+"/api/v1/dolphin/models", bytes.NewReader(payload))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, 0, fmt.Errorf("ModelScope model listing failed with HTTP %s", resp.Status)
	}
	var data modelScopeSearchResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(&data); err != nil {
		return nil, 0, err
	}
	if data.Code != 200 {
		return nil, 0, fmt.Errorf("ModelScope model listing failed: %s", data.Message)
	}
	models := make([]modelScopeModel, 0, len(data.Data.Model.Models))
	for _, model := range data.Data.Model.Models {
		models = append(models, model.asModel())
	}
	return models, data.Data.Model.TotalCount, nil
}

func fetchModelScopeAllPages(client *http.Client, search string, criterion []modelScopeCriterion) ([]modelScopeModel, error) {
	first, total, err := fetchModelScopeSearchPage(client, search, criterion, 1)
	if err != nil {
		return nil, err
	}
	pages := (total + 99) / 100
	if pages <= 1 {
		return first, nil
	}
	results := make([][]modelScopeModel, pages+1)
	results[1] = first
	var wg sync.WaitGroup
	sem := make(chan struct{}, 8)
	var mu sync.Mutex
	var firstErr error
	for page := 2; page <= pages; page++ {
		wg.Add(1)
		go func(page int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			pageModels, _, pageErr := fetchModelScopeSearchPage(client, search, criterion, page)
			if pageErr != nil {
				mu.Lock()
				if firstErr == nil {
					firstErr = pageErr
				}
				mu.Unlock()
				return
			}
			results[page] = pageModels
		}(page)
	}
	wg.Wait()
	if firstErr != nil {
		return nil, firstErr
	}
	models := make([]modelScopeModel, 0, total)
	for page := 1; page <= pages; page++ {
		models = append(models, results[page]...)
	}
	return models, nil
}

func fetchModelScopeMarket(query *string) ([]AsrMarketModel, error) {
	client := &http.Client{Timeout: 30 * time.Second}
	search := ""
	if query != nil {
		search = strings.TrimSpace(*query)
	}
	var models []modelScopeModel
	var err error
	if search == "" {
		models, err = fetchModelScopeAllPages(client, "", []modelScopeCriterion{{
			Category:  "tasks",
			Predicate: "contains",
			Values:    []string{"auto-speech-recognition"},
		}})
		if err == nil {
			// Qwen3-ASR and a few newer models do not set the task field.
			if supplement, supplementErr := fetchModelScopeAllPages(client, "Qwen3-ASR", nil); supplementErr == nil {
				models = append(models, supplement...)
			}
		}
	} else {
		models, err = fetchModelScopeAllPages(client, search, nil)
	}
	if err != nil {
		return nil, err
	}

	out := make([]AsrMarketModel, 0, len(models))
	seen := map[string]bool{}
	for _, model := range models {
		if !modelScopeIsASR(model) {
			continue
		}
		converted, ok := toModelScopeMarketModel(model)
		if !ok || seen[converted.ID] {
			continue
		}
		seen[converted.ID] = true
		out = append(out, converted)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Downloads != out[j].Downloads {
			return out[i].Downloads > out[j].Downloads
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func modelScopeIsASR(model modelScopeModel) bool {
	for _, task := range model.Tasks {
		if strings.EqualFold(strings.TrimSpace(task), "auto-speech-recognition") {
			return true
		}
	}
	haystack := strings.ToLower(model.ID + " " + model.DisplayName + " " + strings.Join(model.Tags, " "))
	for _, hint := range []string{
		"speech-recognition", "speech_recognition", "asr", "whisper", "paraformer",
		"sensevoice", "parakeet", "voxtral", "moonshine", "wav2vec", "hubert",
		"conformer", "transcribe", "funasr", "gigaam", "canary",
	} {
		if strings.Contains(haystack, hint) {
			return true
		}
	}
	return false
}

func modelScopeLicense(raw string) string {
	license := strings.ToLower(strings.TrimSpace(raw))
	if license == "" {
		return ""
	}
	if license == "other" {
		return "other"
	}
	for _, open := range openLicenses {
		if license == open {
			return open
		}
	}
	switch {
	case strings.Contains(license, "apache"):
		return "apache-2.0"
	case strings.Contains(license, "mit"):
		return "mit"
	case strings.Contains(license, "bsd-3"):
		return "bsd-3-clause"
	case strings.Contains(license, "bsd-2"):
		return "bsd-2-clause"
	case strings.Contains(license, "cc-by-sa"):
		return "cc-by-sa-4.0"
	case strings.Contains(license, "cc-by-4"):
		return "cc-by-4.0"
	case strings.Contains(license, "lgpl-3"):
		return "lgpl-3.0-only"
	case strings.Contains(license, "gpl-3"):
		return "gpl-3.0-only"
	case strings.Contains(license, "mpl-2"):
		return "mpl-2.0"
	}
	return ""
}

func modelScopeEngine(model modelScopeModel) string {
	haystack := strings.ToLower(model.ID + " " + model.DisplayName + " " + strings.Join(model.Tags, " "))
	switch {
	case strings.Contains(haystack, "gguf"):
		return "GGUF"
	case strings.Contains(haystack, "ggml") || strings.Contains(haystack, "whisper.cpp"):
		return "GGML"
	case strings.Contains(haystack, "onnx") || strings.Contains(haystack, "sherpa"):
		return "ONNX"
	case strings.Contains(haystack, "nemo"):
		return "NeMo"
	case strings.Contains(haystack, "mlx"):
		return "MLX"
	case strings.Contains(haystack, "ctranslate") || strings.Contains(haystack, "faster-whisper"):
		return "CTranslate2"
	default:
		return "Transformers"
	}
}

func modelScopeLanguages(model modelScopeModel) []string {
	languages := []string{}
	seen := map[string]bool{}
	for _, tag := range model.Tags {
		lower := strings.ToLower(strings.TrimSpace(tag))
		for _, prefix := range []string{"language:", "languages:", "lang:"} {
			value, ok := strings.CutPrefix(lower, prefix)
			if !ok {
				continue
			}
			for _, part := range strings.Split(value, ",") {
				part = strings.TrimSpace(part)
				if part != "" && !seen[part] {
					seen[part] = true
					languages = append(languages, part)
				}
			}
		}
	}
	return languages
}

func stringPointer(value string) *string {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil
	}
	return &value
}

func toModelScopeMarketModel(model modelScopeModel) (AsrMarketModel, bool) {
	id := strings.TrimSpace(model.ID)
	if id == "" || !safeRepoPath(id) || !strings.Contains(id, "/") {
		return AsrMarketModel{}, false
	}
	license := modelScopeLicense(model.License)
	if license == "" {
		return AsrMarketModel{}, false
	}
	author, name, _ := strings.Cut(id, "/")
	displayName := strings.TrimSpace(model.DisplayName)
	return AsrMarketModel{
		ID:           id,
		Author:       author,
		Name:         name,
		Downloads:    model.Downloads,
		Likes:        model.Likes,
		License:      license,
		LastModified: stringPointer(model.LastModified),
		CreatedAt:    stringPointer(model.CreatedAt),
		AvatarURL:    model.Avatar,
		URL:          modelScopeBase + "/models/" + id,
		SizeBytes:    model.FileSize,
		Runnable:     true,
		Languages:    modelScopeLanguages(model),
		Engine:       modelScopeEngine(model),
		DisplayName:  displayName,
		Description:  model.Description,
		Source:       marketSourceModelScope,
	}, true
}

func fetchModelScopeFiles(client *http.Client, id string) ([]modelScopeFile, error) {
	endpoint := modelScopeBase + "/api/v1/models/" + id + "/repo/files?Revision=master&Recursive=true"
	resp, err := client.Get(endpoint)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("ModelScope files failed with HTTP %s", resp.Status)
	}
	var data modelScopeFilesResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&data); err != nil {
		return nil, err
	}
	if data.Code != 200 && !data.Success {
		return nil, fmt.Errorf("ModelScope files failed: %s", data.Message)
	}
	files := make([]modelScopeFile, 0, len(data.Data.Files))
	for _, file := range data.Data.Files {
		if file.Path == "" || (file.Type != "" && file.Type != "blob") || !safeRepoPath(file.Path) {
			continue
		}
		files = append(files, file)
	}
	return files, nil
}

// FetchModelScopeModelDetails fetches one ModelScope model card and file list.
func FetchModelScopeModelDetails(id string) (*AsrModelDetails, error) {
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Get(modelScopeBase + "/openapi/v1/models/" + id)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("ModelScope details failed with HTTP %s", resp.Status)
	}
	var payload struct {
		Success bool            `json:"success"`
		Data    modelScopeModel `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&payload); err != nil {
		return nil, err
	}
	if !payload.Success || payload.Data.ID == "" {
		return nil, fmt.Errorf("ModelScope details failed")
	}
	files, _ := fetchModelScopeFiles(client, id)
	asrFiles := make([]AsrModelFile, 0, len(files))
	for _, file := range files {
		if file.Path == ".gitattributes" {
			continue
		}
		asrFiles = append(asrFiles, AsrModelFile{Name: file.Path, Size: file.Size})
	}
	readme := stripFrontMatter(payload.Data.Readme)
	if readme == "" {
		if readResp, readErr := client.Get(modelScopeBase + "/models/" + id + "/resolve/master/README.md"); readErr == nil {
			if readResp.StatusCode/100 == 2 {
				if data, readErr := io.ReadAll(io.LimitReader(readResp.Body, 2<<20)); readErr == nil {
					readme = stripFrontMatter(string(data))
				}
			}
			readResp.Body.Close()
		}
	}
	author, name, _ := strings.Cut(id, "/")
	return &AsrModelDetails{
		ID:           id,
		Author:       author,
		Name:         name,
		PipelineTag:  "automatic-speech-recognition",
		License:      modelScopeLicense(payload.Data.License),
		Tags:         payload.Data.Tags,
		Languages:    modelScopeLanguages(payload.Data),
		Downloads:    payload.Data.Downloads,
		Likes:        payload.Data.Likes,
		CreatedAt:    stringPointer(payload.Data.CreatedAt),
		LastModified: stringPointer(payload.Data.LastModified),
		Files:        asrFiles,
		Readme:       readme,
	}, nil
}

func modelScopeSkipPath(path string) bool {
	if path == ".gitattributes" {
		return true
	}
	for _, prefix := range []string{"test_wavs/", "example/", "fig/"} {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return false
}

// DownloadModelScopeRepo downloads every ModelScope repo file into the market folder.
func DownloadModelScopeRepo(root, id string, onProgress func(done, total uint64)) error {
	dir, err := MarketDir(root, id)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 600 * time.Second}
	files, err := fetchModelScopeFiles(client, id)
	if err != nil {
		return err
	}
	kept := make([]modelScopeFile, 0, len(files))
	var total uint64
	for _, file := range files {
		if modelScopeSkipPath(file.Path) {
			continue
		}
		kept = append(kept, file)
		total += file.Size
	}
	var done uint64
	paused := marketPausedFlag(id)
	cancelled := marketCancelledFlag(id)
	cancelled.Store(false)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	defer func() {
		if cancelled.Load() {
			_ = os.RemoveAll(dir)
		}
	}()
	if onProgress != nil {
		onProgress(done, total)
	}
	for _, file := range kept {
		for paused.Load() {
			if cancelled.Load() {
				return ErrDownloadCancelled
			}
			time.Sleep(250 * time.Millisecond)
		}
		if cancelled.Load() {
			return ErrDownloadCancelled
		}
		target := filepath.Join(dir, file.Path)
		if parent := filepath.Dir(target); parent != dir {
			if err := os.MkdirAll(parent, 0o755); err != nil {
				return err
			}
		}
		downloadURL := modelScopeBase + "/models/" + id + "/resolve/master/" + file.Path
		req, err := http.NewRequest(http.MethodGet, downloadURL, nil)
		if err != nil {
			return err
		}
		req.Header.Set("User-Agent", "oatara/0.1")
		fileResp, err := client.Do(req)
		if err != nil {
			return err
		}
		if fileResp.StatusCode/100 != 2 {
			fileResp.Body.Close()
			return fmt.Errorf("Download failed with HTTP %s for %s", fileResp.Status, file.Path)
		}
		fileHandle, err := os.Create(target)
		if err != nil {
			fileResp.Body.Close()
			return err
		}
		buf := make([]byte, 32*1024)
		var copyErr error
		for {
			for paused.Load() {
				if cancelled.Load() {
					copyErr = ErrDownloadCancelled
					break
				}
				time.Sleep(250 * time.Millisecond)
			}
			if copyErr != nil {
				break
			}
			if cancelled.Load() {
				copyErr = ErrDownloadCancelled
				break
			}
			n, readErr := fileResp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := fileHandle.Write(buf[:n]); writeErr != nil {
					copyErr = writeErr
					break
				}
				done += uint64(n)
				if onProgress != nil {
					onProgress(done, total)
				}
			}
			if readErr == io.EOF {
				break
			}
			if readErr != nil {
				copyErr = readErr
				break
			}
		}
		fileHandle.Close()
		fileResp.Body.Close()
		if copyErr != nil {
			return copyErr
		}
	}
	if cancelled.Load() {
		return ErrDownloadCancelled
	}
	if onProgress != nil {
		if done > total {
			total = done
		}
		onProgress(done, total)
	}
	return nil
}
