package app

// Local cache for the Hub market listing.
//
// The listing request returns 100 repos with full sibling metadata.
// Settings and Onboarding both mount the market list, so one fetch per
// page open wastes bandwidth and latency. Entries live in memory for
// the session and on disk under <models root>/cache for later launches.
// A fresh entry skips the network. A failed refresh returns the stale
// entry when one exists.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var marketCacheTTL = 6 * time.Hour

type marketCacheEntry struct {
	FetchedAt time.Time        `json:"fetchedAt"`
	Models    []AsrMarketModel `json:"models"`
}

type marketCacheFile struct {
	Entries map[string]marketCacheEntry `json:"entries"`
}

var marketCacheFileMu sync.Mutex

type marketCall struct {
	done   chan struct{}
	models []AsrMarketModel
	err    error
}

var marketCacheState = struct {
	sync.Mutex
	mem      map[string]marketCacheEntry
	inflight map[string]*marketCall
}{
	mem:      map[string]marketCacheEntry{},
	inflight: map[string]*marketCall{},
}

func marketCacheKey(source, query, root string) string {
	return source + "|" + hubAPI + "|" + root + "|" + strings.TrimSpace(query)
}

func marketCachePath(root string) string {
	return filepath.Join(root, "cache", "asr-market.json")
}

func marketDiskKey(source, query string) string {
	return source + "|" + strings.TrimSpace(query)
}

func marketEntryFresh(entry marketCacheEntry) bool {
	age := time.Since(entry.FetchedAt)
	return age >= 0 && age < marketCacheTTL
}

func cloneMarketModels(models []AsrMarketModel) []AsrMarketModel {
	out := make([]AsrMarketModel, len(models))
	copy(out, models)
	return out
}

func marketMemGet(key string) (marketCacheEntry, bool) {
	marketCacheState.Lock()
	defer marketCacheState.Unlock()
	entry, ok := marketCacheState.mem[key]
	return entry, ok
}

func marketMemPut(key string, entry marketCacheEntry) {
	marketCacheState.Lock()
	defer marketCacheState.Unlock()
	marketCacheState.mem[key] = entry
}

func loadMarketCacheDisk(root, source, query string) (marketCacheEntry, bool) {
	if root == "" {
		return marketCacheEntry{}, false
	}
	marketCacheFileMu.Lock()
	defer marketCacheFileMu.Unlock()
	data, err := os.ReadFile(marketCachePath(root))
	if err != nil {
		return marketCacheEntry{}, false
	}
	var file marketCacheFile
	if err := json.Unmarshal(data, &file); err != nil {
		return marketCacheEntry{}, false
	}
	entry, ok := file.Entries[marketDiskKey(source, query)]
	return entry, ok
}

func saveMarketCacheDisk(root, source, query string, entry marketCacheEntry) {
	if root == "" {
		return
	}
	marketCacheFileMu.Lock()
	defer marketCacheFileMu.Unlock()
	path := marketCachePath(root)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return
	}
	var file marketCacheFile
	if data, err := os.ReadFile(path); err == nil {
		_ = json.Unmarshal(data, &file)
	}
	if file.Entries == nil {
		file.Entries = map[string]marketCacheEntry{}
	}
	file.Entries[marketDiskKey(source, query)] = entry
	data, err := json.Marshal(file)
	if err != nil {
		return
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return
	}
	_ = os.Rename(tmp, path)
}

// pruneLegacyCacheFiles removes versioned cache files from older builds.
func pruneLegacyCacheFiles(root string) {
	if root == "" {
		return
	}
	dir := filepath.Join(root, "cache")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		legacy := (strings.HasPrefix(name, "asr-market-") && strings.HasSuffix(name, ".json")) ||
			(strings.HasPrefix(name, "asr-catalog-v") && strings.HasSuffix(name, ".json")) ||
			(strings.HasPrefix(name, "asr-benchmarks-v") && strings.HasSuffix(name, ".json"))
		if legacy {
			_ = os.Remove(filepath.Join(dir, name))
		}
	}
}

func staleMarketEntry(key, root, source, query string) (marketCacheEntry, bool) {
	if entry, ok := marketMemGet(key); ok {
		return entry, true
	}
	if entry, ok := loadMarketCacheDisk(root, source, query); ok {
		marketMemPut(key, entry)
		return entry, true
	}
	return marketCacheEntry{}, false
}

// fetchMarketCached serves the Hugging Face market listing. Kept for
// callers and tests that do not select a market source.
func fetchMarketCached(query *string, root string, force bool) ([]AsrMarketModel, error) {
	return fetchMarketCachedSource(marketSourceHuggingFace, query, root, force)
}

// fetchMarketCachedSource serves the market listing from memory or disk when
// fresh, shares one in-flight fetch between concurrent callers, and
// falls back to a stale entry when the source refresh fails. Force skips
// the fresh check: the settings refresh button uses it.
func fetchMarketCachedSource(source string, query *string, root string, force bool) ([]AsrMarketModel, error) {
	source = normalizeMarketSource(source)
	q := ""
	if query != nil {
		q = strings.TrimSpace(*query)
	}
	key := marketCacheKey(source, q, root)

	if !force {
		if entry, ok := marketMemGet(key); ok && marketEntryFresh(entry) {
			return cloneMarketModels(entry.Models), nil
		}
		if entry, ok := loadMarketCacheDisk(root, source, q); ok && marketEntryFresh(entry) {
			marketMemPut(key, entry)
			return cloneMarketModels(entry.Models), nil
		}
	}

	for {
		marketCacheState.Lock()
		if call, ok := marketCacheState.inflight[key]; ok {
			marketCacheState.Unlock()
			<-call.done
			if !force {
				if call.err == nil {
					return cloneMarketModels(call.models), nil
				}
				if entry, ok := staleMarketEntry(key, root, source, q); ok {
					return cloneMarketModels(entry.Models), nil
				}
				return nil, call.err
			}
			continue
		}
		call := &marketCall{done: make(chan struct{})}
		marketCacheState.inflight[key] = call
		marketCacheState.Unlock()

		var models []AsrMarketModel
		var err error
		if source == marketSourceModelScope {
			models, err = fetchModelScopeMarket(query)
		} else {
			models, err = fetchMarketFromHub(query, root)
		}
		if err == nil {
			entry := marketCacheEntry{FetchedAt: time.Now(), Models: models}
			marketMemPut(key, entry)
			saveMarketCacheDisk(root, source, q, entry)
			call.models = models
		} else if entry, ok := staleMarketEntry(key, root, source, q); ok {
			call.models = entry.Models
			err = nil
		} else {
			call.err = err
		}

		marketCacheState.Lock()
		delete(marketCacheState.inflight, key)
		close(call.done)
		marketCacheState.Unlock()

		if call.err != nil {
			return nil, call.err
		}
		return cloneMarketModels(call.models), nil
	}
}
