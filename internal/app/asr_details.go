package app

// On-demand model details for the ASR Market dialog. The market list stays
// cached; opening one model fetches its card, files, and README from the Hub.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// AsrModelFile is one repo file shown in the detail dialog.
type AsrModelFile struct {
	Name string `json:"name"`
	Size uint64 `json:"size"`
}

// AsrModelDetails is the richer payload fetched when a model dialog opens.
type AsrModelDetails struct {
	ID           string         `json:"id"`
	Author       string         `json:"author"`
	Name         string         `json:"name"`
	PipelineTag  string         `json:"pipelineTag"`
	Library      string         `json:"library,omitempty"`
	License      string         `json:"license"`
	Tags         []string       `json:"tags"`
	Languages    []string       `json:"languages"`
	Downloads    uint64         `json:"downloads"`
	Likes        uint64         `json:"likes"`
	CreatedAt    *string        `json:"createdAt"`
	LastModified *string        `json:"lastModified"`
	Files        []AsrModelFile `json:"files"`
	Readme       string         `json:"readme"`
}

type hubModelDetail struct {
	ID           string          `json:"id"`
	PipelineTag  string          `json:"pipeline_tag"`
	LibraryName  *string         `json:"library_name"`
	Tags         []string        `json:"tags"`
	Downloads    uint64          `json:"downloads"`
	Likes        uint64          `json:"likes"`
	LastModified *string         `json:"lastModified"`
	CreatedAt    *string         `json:"createdAt"`
	Siblings     []hubSibling    `json:"siblings"`
	CardData     *hubCardData    `json:"cardData"`
	Gated        json.RawMessage `json:"gated"`
}

var (
	asrDetailsCacheTTL = 10 * time.Minute
	asrDetailsCache    = struct {
		sync.Mutex
		entries map[string]asrDetailsEntry
	}{entries: map[string]asrDetailsEntry{}}
)

type asrDetailsEntry struct {
	at    time.Time
	value *AsrModelDetails
}

// FetchAsrModelDetails fetches one model card and file list from Hugging Face.
func FetchAsrModelDetails(id string) (*AsrModelDetails, error) {
	return FetchAsrModelDetailsSource(id, marketSourceHuggingFace)
}

// FetchAsrModelDetailsSource fetches one model card from the selected source.
func FetchAsrModelDetailsSource(id, source string) (*AsrModelDetails, error) {
	source = normalizeMarketSource(source)
	id = strings.TrimSpace(id)
	if !safeRepoPath(id) || !strings.Contains(id, "/") {
		return nil, fmt.Errorf("Invalid model id: %s", id)
	}
	cacheKey := source + ":" + id
	asrDetailsCache.Lock()
	if entry, ok := asrDetailsCache.entries[cacheKey]; ok && time.Since(entry.at) < asrDetailsCacheTTL {
		asrDetailsCache.Unlock()
		return entry.value, nil
	}
	asrDetailsCache.Unlock()

	var details *AsrModelDetails
	var err error
	if source == marketSourceModelScope {
		details, err = FetchModelScopeModelDetails(id)
	} else {
		details, err = fetchHuggingFaceModelDetails(id)
	}
	if err != nil {
		return nil, err
	}
	asrDetailsCache.Lock()
	asrDetailsCache.entries[cacheKey] = asrDetailsEntry{at: time.Now(), value: details}
	asrDetailsCache.Unlock()
	return details, nil
}

func fetchHuggingFaceModelDetails(id string) (*AsrModelDetails, error) {
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Get(hubAPI + "/" + id + "?full=true&blobs=true")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("Model details failed with HTTP %s", resp.Status)
	}
	var raw hubModelDetail
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}
	author, name, found := strings.Cut(raw.ID, "/")
	if !found {
		author = raw.ID
		name = raw.ID
	}
	files := make([]AsrModelFile, 0, len(raw.Siblings))
	for _, sibling := range raw.Siblings {
		if sibling.Rfilename == "" || sibling.Rfilename == ".gitattributes" {
			continue
		}
		var size uint64
		if sibling.Size != nil {
			size = *sibling.Size
		} else if sibling.Lfs != nil && sibling.Lfs.Size != nil {
			size = *sibling.Lfs.Size
		}
		files = append(files, AsrModelFile{Name: sibling.Rfilename, Size: size})
	}
	readme := fetchModelReadme(client, id)
	details := &AsrModelDetails{
		ID:           raw.ID,
		Author:       author,
		Name:         name,
		PipelineTag:  raw.PipelineTag,
		License:      licenseOf(raw.Tags),
		Tags:         raw.Tags,
		Languages:    languagesOf(hubModel{Tags: raw.Tags, CardData: raw.CardData}),
		Downloads:    raw.Downloads,
		Likes:        raw.Likes,
		CreatedAt:    raw.CreatedAt,
		LastModified: raw.LastModified,
		Files:        files,
		Readme:       readme,
	}
	if raw.LibraryName != nil {
		details.Library = *raw.LibraryName
	}
	return details, nil
}

func fetchModelReadme(client *http.Client, id string) string {
	resp, err := client.Get(hubPage + "/" + id + "/raw/main/README.md")
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return ""
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return ""
	}
	return stripFrontMatter(string(data))
}

func stripFrontMatter(readme string) string {
	readme = strings.ReplaceAll(readme, "\r\n", "\n")
	if !strings.HasPrefix(readme, "---\n") {
		return readme
	}
	if end := strings.Index(readme[4:], "\n---"); end >= 0 {
		return strings.TrimSpace(readme[4+end+4:])
	}
	return readme
}
