package app

// ASR market: open-weight speech models listed from the Hugging Face Hub.
// // sherpa-onnx families in the registry run the files.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Package-level vars so tests can point the hub at a local server.
var hubAPI = "https://huggingface.co/api/models"
var hubPage = "https://huggingface.co"

var openLicenses = []string{
	"mit", "apache-2.0", "bsd-3-clause", "bsd-2-clause", "cc-by-4.0", "cc-by-sa-4.0",
	"cc0-1.0", "isc", "mpl-2.0", "lgpl-3.0-only", "lgpl-3.0-or-later",
	"gpl-3.0-only", "gpl-3.0-or-later", "unlicense",
}

// AsrMarketModel is one browsable Hub repo.
type AsrMarketModel struct {
	ID            string   `json:"id"`
	Author        string   `json:"author"`
	Name          string   `json:"name"`
	Downloads     uint64   `json:"downloads"`
	Likes         uint64   `json:"likes"`
	License       string   `json:"license"`
	Library       *string  `json:"library"`
	LastModified  *string  `json:"lastModified"`
	CreatedAt     *string  `json:"createdAt"`
	TrendingScore *float64 `json:"trendingScore"`
	URL           string   `json:"url"`
	SizeBytes     uint64   `json:"sizeBytes"`
	AvatarURL     string   `json:"avatarUrl"`
	Runnable      bool     `json:"runnable"`
	Languages     []string `json:"languages"`
	Engine        string   `json:"engine"`
}

type hubSibling struct {
	Rfilename string  `json:"rfilename"`
	Size      *uint64 `json:"size"`
	Lfs       *struct {
		Size *uint64 `json:"size"`
	} `json:"lfs"`
}

type hubModel struct {
	ID            string          `json:"id"`
	Downloads     uint64          `json:"downloads"`
	Likes         uint64          `json:"likes"`
	Tags          []string        `json:"tags"`
	LibraryName   *string         `json:"library_name"`
	Gated         json.RawMessage `json:"gated"`
	LastModified  *string         `json:"lastModified"`
	CreatedAt     *string         `json:"createdAt"`
	TrendingScore *float64        `json:"trendingScore"`
	Siblings      []hubSibling    `json:"siblings"`
	CardData      *hubCardData    `json:"cardData"`
}

type hubCardData struct {
	Language []string `json:"language"`
}

func licenseOf(tags []string) string {
	for _, tag := range tags {
		license, ok := strings.CutPrefix(tag, "license:")
		if !ok {
			continue
		}
		for _, open := range openLicenses {
			if license == open {
				return license
			}
		}
	}
	return ""
}

func isGated(gated json.RawMessage) bool {
	if len(gated) == 0 || string(gated) == "null" {
		return false
	}
	var asBool bool
	if err := json.Unmarshal(gated, &asBool); err == nil {
		return asBool
	}
	return true
}

// marketRunnable reports whether sherpa-onnx can run this repo layout.
// Safetensors repos stay downloadable references only.
func marketRunnable(siblings []hubSibling) bool {
	base := func(name string) string {
		name = strings.ToLower(name)
		if idx := strings.LastIndex(name, "/"); idx >= 0 {
			return name[idx+1:]
		}
		return name
	}
	hasOnnx := func(needle string) bool {
		for _, sibling := range siblings {
			name := base(sibling.Rfilename)
			if strings.HasSuffix(name, ".onnx") && strings.Contains(name, needle) {
				return true
			}
		}
		return false
	}
	hasTokens := false
	hasGgml := false
	for _, sibling := range siblings {
		name := base(sibling.Rfilename)
		if strings.HasSuffix(name, ".txt") && strings.Contains(name, "token") {
			hasTokens = true
		}
		if strings.HasPrefix(name, "ggml") && strings.HasSuffix(name, ".bin") {
			hasGgml = true
		}
	}
	if hasGgml {
		return true
	}
	if !hasTokens {
		return false
	}
	return (hasOnnx("encoder") && hasOnnx("decoder")) || hasOnnx("model")
}

// languagesOf reads Hub card metadata first, then language tags.
func languagesOf(model hubModel) []string {
	if model.CardData != nil && len(model.CardData.Language) > 0 {
		return model.CardData.Language
	}
	languages := []string{}
	for _, tag := range model.Tags {
		if language, ok := strings.CutPrefix(tag, "language:"); ok {
			languages = append(languages, language)
		}
	}
	return languages
}

// engineLabelOf names the weight format a repo ships.
func engineLabelOf(siblings []hubSibling) string {
	engine := "Other"
	for _, sibling := range siblings {
		name := strings.ToLower(sibling.Rfilename)
		switch {
		case strings.HasPrefix(name, "ggml") && strings.HasSuffix(name, ".bin"):
			return "GGML"
		case strings.HasSuffix(name, ".onnx"):
			engine = "ONNX"
		case engine == "Other" && strings.HasSuffix(name, ".safetensors"):
			engine = "Safetensors"
		case engine == "Other" && strings.HasSuffix(name, ".gguf"):
			engine = "GGUF"
		}
	}
	return engine
}

func toMarketModel(model hubModel) (AsrMarketModel, bool) {
	if isGated(model.Gated) {
		return AsrMarketModel{}, false
	}
	license := licenseOf(model.Tags)
	if license == "" {
		return AsrMarketModel{}, false
	}
	author, name, found := strings.Cut(model.ID, "/")
	if !found {
		author = model.ID
		name = model.ID
	}
	var sizeBytes uint64
	for _, sibling := range model.Siblings {
		if sibling.Size != nil {
			sizeBytes += *sibling.Size
		} else if sibling.Lfs != nil && sibling.Lfs.Size != nil {
			sizeBytes += *sibling.Lfs.Size
		}
	}
	return AsrMarketModel{
		ID:            model.ID,
		Author:        author,
		Name:          name,
		Downloads:     model.Downloads,
		Likes:         model.Likes,
		License:       license,
		LastModified:  model.LastModified,
		CreatedAt:     model.CreatedAt,
		TrendingScore: model.TrendingScore,
		Library:       model.LibraryName,
		URL:           hubPage + "/" + model.ID,
		SizeBytes:     sizeBytes,
		AvatarURL:     hubPage + "/api/avatars/" + author,
		Runnable:      marketRunnable(model.Siblings),
		Languages:     languagesOf(model),
		Engine:        engineLabelOf(model.Siblings),
	}, true
}

func sortMarketTrending(models []AsrMarketModel) {
	sort.SliceStable(models, func(i, j int) bool {
		a, b := models[i].TrendingScore, models[j].TrendingScore
		if a == nil && b == nil {
			return false
		}
		if a == nil {
			return false
		}
		if b == nil {
			return true
		}
		return *a > *b
	})
}

var curatedMarketIDs = []string{
	"CohereLabs/cohere-transcribe-2.0",
	"CohereLabs/cohere-transcribe-arabic-07-2026",
	"CohereLabs/cohere-transcribe-2.0-nano",
	"CohereLabs/cohere-transcribe-03-2026",
	"nvidia/canary-180m-flash",
	"Qwen/Qwen3-ASR-1.7B",
}

func marketListed(model AsrMarketModel, downloaded map[string]bool) bool {
	return model.Runnable || downloaded[model.ID]
}

// FetchMarket lists trending open-weight ASR models from the Hub.
// Results come from the local cache when fresh. See market_cache.go.
func FetchMarket(query *string, root string) ([]AsrMarketModel, error) {
	return fetchMarketCached(query, root, false)
}

// fetchMarketFromHub makes the network calls. The cache wraps this.
func fetchMarketFromHub(query *string, root string) ([]AsrMarketModel, error) {
	client := &http.Client{Timeout: 120 * time.Second}
	params := url.Values{}
	params.Set("pipeline_tag", "automatic-speech-recognition")
	params.Set("limit", "1000")
	params.Set("full", "true")
	if query != nil && strings.TrimSpace(*query) != "" {
		params.Set("search", strings.TrimSpace(*query))
	}
	resp, err := client.Get(hubAPI + "?" + params.Encode())
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("Hub model listing failed with HTTP %s", resp.Status)
	}
	var models []hubModel
	if err := json.NewDecoder(resp.Body).Decode(&models); err != nil {
		return nil, err
	}
	market := []AsrMarketModel{}
	for _, model := range models {
		if converted, ok := toMarketModel(model); ok {
			market = append(market, converted)
		}
	}
	seen := map[string]bool{}
	for _, model := range market {
		seen[model.ID] = true
	}
	// Missing curated repos fetch in parallel, capped at four at once.
	// Results land in curated order, so the listing stays stable.
	var missing []string
	for _, id := range curatedMarketIDs {
		if !seen[id] {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		found := make([]*AsrMarketModel, len(missing))
		sem := make(chan struct{}, 4)
		var wg sync.WaitGroup
		for i, id := range missing {
			wg.Add(1)
			go func(index int, repo string) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				curatedResp, err := client.Get(hubAPI + "/" + repo + "?full=true")
				if err != nil {
					return
				}
				var model hubModel
				decodeErr := json.NewDecoder(curatedResp.Body).Decode(&model)
				curatedResp.Body.Close()
				if decodeErr != nil || curatedResp.StatusCode/100 != 2 {
					return
				}
				if converted, ok := toMarketModel(model); ok {
					found[index] = &converted
				}
			}(i, id)
		}
		wg.Wait()
		for _, model := range found {
			if model != nil {
				market = append(market, *model)
			}
		}
	}
	downloaded := map[string]bool{}
	for _, id := range DownloadedMarketIDs(root) {
		downloaded[id] = true
	}
	kept := []AsrMarketModel{}
	for _, model := range market {
		if marketListed(model, downloaded) {
			kept = append(kept, model)
		}
	}
	sortMarketTrending(kept)
	return kept, nil
}

// MarketDir returns the folder for one downloaded repo: market/<author>/<name>.
func MarketDir(root, id string) (string, error) {
	author, name, found := strings.Cut(id, "/")
	if !found {
		return "", fmt.Errorf("Invalid model id: %s", id)
	}
	for _, part := range []string{author, name} {
		if part == "" || part == "." || part == ".." || !isSafeRepoPart(part) {
			return "", fmt.Errorf("Invalid model id: %s", id)
		}
	}
	return filepath.Join(root, "market", author, name), nil
}

func isSafeRepoPart(part string) bool {
	for _, c := range part {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '.' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// DownloadedMarketIDs lists repo ids with files on disk, as author/name.
func DownloadedMarketIDs(root string) []string {
	ids := []string{}
	authors, err := os.ReadDir(filepath.Join(root, "market"))
	if err != nil {
		return ids
	}
	for _, author := range authors {
		if !author.IsDir() {
			continue
		}
		names, err := os.ReadDir(filepath.Join(root, "market", author.Name()))
		if err != nil {
			continue
		}
		for _, name := range names {
			if name.IsDir() {
				ids = append(ids, author.Name()+"/"+name.Name())
			}
		}
	}
	sort.Strings(ids)
	return ids
}

// RemoveMarketRepo deletes one downloaded repo folder.
func RemoveMarketRepo(root, id string) error {
	dir, err := MarketDir(root, id)
	if err != nil {
		return err
	}
	if fileExists(dir) {
		if err := os.RemoveAll(dir); err != nil {
			return err
		}
	}
	_ = os.Remove(filepath.Dir(dir))
	return nil
}

var marketPaused sync.Map // string -> *atomic.Bool

// SetMarketPaused pauses or resumes one repo download.
func SetMarketPaused(id string, paused bool) {
	marketPausedFlag(id).Store(paused)
}

func marketPausedFlag(id string) *atomic.Bool {
	flag, _ := marketPaused.LoadOrStore(id, &atomic.Bool{})
	return flag.(*atomic.Bool)
}

type hubTreeEntry struct {
	Path string  `json:"path"`
	Size *uint64 `json:"size"`
	Lfs  *struct {
		Size *uint64 `json:"size"`
	} `json:"lfs"`
}

func repoSizes(client *http.Client, id string) map[string]uint64 {
	sizes := map[string]uint64{}
	resp, err := client.Get(hubAPI + "/" + id + "/tree/main?recursive=true")
	if err != nil {
		return sizes
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return sizes
	}
	var entries []hubTreeEntry
	if err := json.NewDecoder(resp.Body).Decode(&entries); err != nil {
		return sizes
	}
	for _, entry := range entries {
		if entry.Size != nil {
			sizes[entry.Path] = *entry.Size
		} else if entry.Lfs != nil && entry.Lfs.Size != nil {
			sizes[entry.Path] = *entry.Lfs.Size
		}
	}
	return sizes
}

func siblingSize(sibling hubSibling, sizes map[string]uint64) (uint64, bool) {
	if known, ok := sizes[sibling.Rfilename]; ok {
		return known, true
	}
	if sibling.Size != nil {
		return *sibling.Size, true
	}
	if sibling.Lfs != nil && sibling.Lfs.Size != nil {
		return *sibling.Lfs.Size, true
	}
	return 0, false
}

// safeRepoPath rejects paths that could escape a repository directory on
// any platform. Hub filenames use forward slashes, never backslashes.
func safeRepoPath(name string) bool {
	if name == "" || strings.Contains(name, "\\") {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	cleaned := filepath.FromSlash(name)
	return !filepath.IsAbs(cleaned) && filepath.VolumeName(cleaned) == ""
}

// DownloadMarketRepo downloads every repo file (except test wavs) into
// the market folder, with pause support and byte progress.
func DownloadMarketRepo(root, id string, onProgress func(done, total uint64)) error {
	dir, err := MarketDir(root, id)
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 600 * time.Second}
	req, _ := http.NewRequest(http.MethodGet, hubAPI+"/"+id, nil)
	req.Header.Set("User-Agent", "oatara/0.1")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("Download failed with HTTP %s for %s", resp.Status, id)
	}
	var info hubModel
	if err := json.NewDecoder(resp.Body).Decode(&info); err != nil {
		return err
	}
	files := []hubSibling{}
	for _, sibling := range info.Siblings {
		if sibling.Rfilename == "" || strings.HasPrefix(sibling.Rfilename, "test_wavs/") || sibling.Rfilename == ".gitattributes" {
			continue
		}
		if safeRepoPath(sibling.Rfilename) {
			files = append(files, sibling)
		}
	}
	sizes := repoSizes(client, id)
	var total uint64
	for _, sibling := range files {
		if size, ok := siblingSize(sibling, sizes); ok {
			total += size
		}
	}
	var done uint64
	paused := marketPausedFlag(id)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	for _, sibling := range files {
		for paused.Load() {
			time.Sleep(250 * time.Millisecond)
		}
		target := filepath.Join(dir, sibling.Rfilename)
		if parent := filepath.Dir(target); parent != dir {
			if err := os.MkdirAll(parent, 0o755); err != nil {
				return err
			}
		}
		downloadURL := hubPage + "/" + id + "/resolve/main/" + sibling.Rfilename
		fileResp, err := client.Get(downloadURL)
		if err != nil {
			return err
		}
		if fileResp.StatusCode/100 != 2 {
			fileResp.Body.Close()
			return fmt.Errorf("Download failed with HTTP %s for %s", fileResp.Status, sibling.Rfilename)
		}
		if _, known := siblingSize(sibling, sizes); !known && fileResp.ContentLength > 0 {
			total += uint64(fileResp.ContentLength)
		}
		if onProgress != nil {
			onProgress(done, total)
		}
		file, err := os.Create(target)
		if err != nil {
			fileResp.Body.Close()
			return err
		}
		buf := make([]byte, 32*1024)
		var copyErr error
		for {
			for paused.Load() {
				time.Sleep(250 * time.Millisecond)
			}
			n, readErr := fileResp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := file.Write(buf[:n]); writeErr != nil {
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
		file.Close()
		fileResp.Body.Close()
		if copyErr != nil {
			return copyErr
		}
	}
	if onProgress != nil {
		finalTotal := total
		if done > finalTotal {
			finalTotal = done
		}
		onProgress(done, finalTotal)
	}
	return nil
}
