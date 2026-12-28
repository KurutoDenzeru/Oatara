package app

// Dynamic OCR catalog. Fetches the newest PaddlePaddle PP-OCR ONNX models
// from the Hugging Face Hub, caches the result for 24 hours, and keeps an
// embedded fallback for offline first run.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// OcrCatalogModel is one detection and recognition ONNX pair.
type OcrCatalogModel struct {
	Generation  string   `json:"generation"`
	Tier        string   `json:"tier"`
	Label       string   `json:"label"`
	DetRepo     string   `json:"detRepo"`
	RecRepo     string   `json:"recRepo"`
	DetBytes    uint64   `json:"detBytes"`
	RecBytes    uint64   `json:"recBytes"`
	TotalBytes  uint64   `json:"totalBytes"`
	Languages   []string `json:"languages"`
	Recommended bool     `json:"recommended"`
}

type ocrCatalogCacheEntry struct {
	FetchedAt time.Time         `json:"fetchedAt"`
	Models    []OcrCatalogModel `json:"models"`
}

var (
	ocrCatalogListURL = "https://huggingface.co/api/models?author=PaddlePaddle&search=PP-OCRv&limit=100"
	ocrCatalogRepoURL = func(id string) string {
		return "https://huggingface.co/api/models/" + id + "?blobs=true"
	}
	ocrHTTPClient = &http.Client{Timeout: 30 * time.Second}
	ocrCatalogTTL = 24 * time.Hour
	ocrRepoIDRE   = regexp.MustCompile(`^PaddlePaddle/PP-OCRv([0-9]+)_([a-z0-9]+)_(det|rec)_onnx$`)
)

var embeddedOcrCatalog = []OcrCatalogModel{
	{
		Generation: "v6", Tier: "tiny", Label: "PP-OCRv6 tiny",
		DetRepo: "PaddlePaddle/PP-OCRv6_tiny_det_onnx", RecRepo: "PaddlePaddle/PP-OCRv6_tiny_rec_onnx",
		DetBytes: 1780590, RecBytes: 4462639, TotalBytes: 6243229,
		Languages: []string{"en", "zh"},
	},
	{
		Generation: "v6", Tier: "small", Label: "PP-OCRv6 small",
		DetRepo: "PaddlePaddle/PP-OCRv6_small_det_onnx", RecRepo: "PaddlePaddle/PP-OCRv6_small_rec_onnx",
		DetBytes: 9880512, RecBytes: 21159378, TotalBytes: 31039890,
		Languages:   []string{"en", "zh", "ja", "latin"},
		Recommended: true,
	},
	{
		Generation: "v6", Tier: "medium", Label: "PP-OCRv6 medium",
		DetRepo: "PaddlePaddle/PP-OCRv6_medium_det_onnx", RecRepo: "PaddlePaddle/PP-OCRv6_medium_rec_onnx",
		DetBytes: 62032837, RecBytes: 76554979, TotalBytes: 138587816,
		Languages: []string{"en", "zh", "ja", "latin"},
	},
}

func ocrCatalogCachePath(root string) string {
	return filepath.Join(root, "cache", "ocr-catalog.json")
}

func ocrTierRank(tier string) int {
	switch tier {
	case "tiny":
		return 0
	case "small":
		return 1
	case "medium":
		return 2
	}
	return 3
}

func sortOcrCatalog(models []OcrCatalogModel) {
	sort.SliceStable(models, func(i, j int) bool {
		gi, _ := strconv.Atoi(models[i].Generation[1:])
		gj, _ := strconv.Atoi(models[j].Generation[1:])
		if gi != gj {
			return gi > gj
		}
		return ocrTierRank(models[i].Tier) < ocrTierRank(models[j].Tier)
	})
	for i := range models {
		models[i].Recommended = false
	}
	if len(models) == 0 {
		return
	}
	bestGen := models[0].Generation
	pick := 0
	for i := range models {
		if models[i].Generation != bestGen {
			break
		}
		if models[i].Tier == "small" {
			pick = i
			break
		}
	}
	models[pick].Recommended = true
}

func parseOcrRepos(ids []string) []OcrCatalogModel {
	type pair struct {
		det, rec string
	}
	groups := map[string]*pair{}
	for _, id := range ids {
		match := ocrRepoIDRE.FindStringSubmatch(id)
		if len(match) != 4 {
			continue
		}
		key := "v" + match[1] + ":" + match[2]
		entry := groups[key]
		if entry == nil {
			entry = &pair{}
			groups[key] = entry
		}
		if match[3] == "det" {
			entry.det = id
		} else {
			entry.rec = id
		}
	}
	models := make([]OcrCatalogModel, 0, len(groups))
	for key, entry := range groups {
		if entry.det == "" || entry.rec == "" {
			continue
		}
		gen, tier, ok := strings.Cut(key, ":")
		if !ok || gen == "" || tier == "" {
			continue
		}
		models = append(models, OcrCatalogModel{
			Generation: gen, Tier: tier, Label: "PP-OCR" + gen + " " + tier,
			DetRepo: entry.det, RecRepo: entry.rec,
			Languages: []string{"en", "zh", "ja", "latin"},
		})
	}
	sortOcrCatalog(models)
	return models
}

func fetchOcrRepoSizes(id string) uint64 {
	resp, err := ocrHTTPClient.Get(ocrCatalogRepoURL(id))
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return 0
	}
	var info struct {
		Siblings []struct {
			Rfilename string  `json:"rfilename"`
			Size      *uint64 `json:"size"`
			LFS       *struct {
				Size *uint64 `json:"size"`
			} `json:"lfs"`
		} `json:"siblings"`
	}
	if json.NewDecoder(resp.Body).Decode(&info) != nil {
		return 0
	}
	for _, sibling := range info.Siblings {
		if sibling.Rfilename != "inference.onnx" {
			continue
		}
		if sibling.Size != nil {
			return *sibling.Size
		}
		if sibling.LFS != nil && sibling.LFS.Size != nil {
			return *sibling.LFS.Size
		}
	}
	return 0
}

func fetchOcrCatalog() ([]OcrCatalogModel, error) {
	resp, err := ocrHTTPClient.Get(ocrCatalogListURL)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("OCR catalog failed with HTTP %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	var rows []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	models := parseOcrRepos(ids)
	if len(models) == 0 {
		return nil, fmt.Errorf("OCR catalog returned no models")
	}
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for i := range models {
		wg.Add(1)
		go func(index int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			models[index].DetBytes = fetchOcrRepoSizes(models[index].DetRepo)
			models[index].RecBytes = fetchOcrRepoSizes(models[index].RecRepo)
			models[index].TotalBytes = models[index].DetBytes + models[index].RecBytes
		}(i)
	}
	wg.Wait()
	sortOcrCatalog(models)
	return models, nil
}

// FetchOcrCatalog returns the newest PP-OCR ONNX pairs. It uses the cache
// when fresh, falls back to the embedded list when the Hub is unreachable.
func FetchOcrCatalog(root string, force bool) []OcrCatalogModel {
	now := time.Now()
	if !force && root != "" {
		if raw, err := os.ReadFile(ocrCatalogCachePath(root)); err == nil {
			var cached ocrCatalogCacheEntry
			if json.Unmarshal(raw, &cached) == nil && len(cached.Models) > 0 &&
				now.Sub(cached.FetchedAt) >= 0 && now.Sub(cached.FetchedAt) < ocrCatalogTTL {
				return cached.Models
			}
		}
	}
	models, err := fetchOcrCatalog()
	if err != nil || len(models) == 0 {
		fallback := make([]OcrCatalogModel, len(embeddedOcrCatalog))
		copy(fallback, embeddedOcrCatalog)
		sortOcrCatalog(fallback)
		return fallback
	}
	if root != "" {
		if raw, marshalErr := json.Marshal(ocrCatalogCacheEntry{FetchedAt: now, Models: models}); marshalErr == nil {
			path := ocrCatalogCachePath(root)
			if os.MkdirAll(filepath.Dir(path), 0o755) == nil {
				tmp := path + ".tmp"
				if os.WriteFile(tmp, raw, 0o644) == nil {
					_ = os.Rename(tmp, path)
				}
			}
		}
	}
	return models
}
