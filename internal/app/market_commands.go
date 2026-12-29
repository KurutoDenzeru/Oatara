package app

// Market commands on AppState.

import (
	"fmt"
	"strings"
)

// AsrMarketCmd lists trending open-weight ASR models from one source.
func (s *AppState) AsrMarketCmd(query *string, source string) ([]AsrMarketModel, error) {
	ensureAsrCatalog(s.ModelsRoot, false)
	models, err := FetchMarketSource(source, query, s.ModelsRoot)
	if err != nil {
		return models, err
	}
	benchmarks, _ := FetchAsrBenchmarks(s.ModelsRoot, false)
	for i := range models {
		applyCatalogMetadata(&models[i])
		if b, ok := bestBenchmarkForMarket(models[i], benchmarks); ok {
			wer, speed := b.WER, b.Speed
			models[i].BenchmarkWER = &wer
			models[i].BenchmarkSpeed = &speed
			models[i].BenchmarkModel = b.Model
		}
	}
	return models, nil
}

// AsrRecommendationCmd recommends a runnable speech model for the language
// using the current public leaderboard and Hub catalog.
func (s *AppState) AsrRecommendationCmd(language *string) (*AsrRecommendation, error) {
	ensureAsrCatalog(s.ModelsRoot, false)
	lang := ""
	if language != nil {
		lang = strings.TrimSpace(*language)
	}
	market, _ := FetchMarket(nil, s.ModelsRoot)
	for i := range market {
		applyCatalogMetadata(&market[i])
	}
	benchmarks, _ := FetchAsrBenchmarks(s.ModelsRoot, false)
	return RecommendAsrModelForHardware(lang, market, benchmarks, ProbeHardware()), nil
}

// AsrRecommendationsCmd returns several ranked options for Best Match.
func (s *AppState) AsrRecommendationsCmd(language *string) ([]AsrRecommendation, error) {
	ensureAsrCatalog(s.ModelsRoot, false)
	lang := ""
	if language != nil {
		lang = strings.TrimSpace(*language)
	}
	market, _ := FetchMarket(nil, s.ModelsRoot)
	for i := range market {
		applyCatalogMetadata(&market[i])
	}
	benchmarks, _ := FetchAsrBenchmarks(s.ModelsRoot, false)
	return RecommendAsrModelsForHardware(lang, market, benchmarks, ProbeHardware(), asrRecommendationLimit), nil
}

// AsrModelDetailsCmd fetches the full model card for the ASR dialog.
func (s *AppState) AsrModelDetailsCmd(id, source string) (*AsrModelDetails, error) {
	return FetchAsrModelDetailsSource(id, source)
}

// RefreshAsrMarketCmd bypasses the local cache and fetches a fresh listing.
func (s *AppState) RefreshAsrMarketCmd(source string) ([]AsrMarketModel, error) {
	ensureAsrCatalog(s.ModelsRoot, true)
	models, err := fetchMarketCachedSource(normalizeMarketSource(source), nil, s.ModelsRoot, true)
	if err != nil {
		return models, err
	}
	for i := range models {
		applyCatalogMetadata(&models[i])
	}
	return models, nil
}

// DownloadedMarketModelsCmd lists repo ids already on disk.
func (s *AppState) DownloadedMarketModelsCmd() []string {
	return DownloadedMarketIDs(s.ModelsRoot)
}

// DownloadMarketModelCmd downloads one market repo with progress events.
func (s *AppState) DownloadMarketModelCmd(id, source string) ([]string, error) {
	eventID := "market:" + id
	err := DownloadMarketRepoSource(s.ModelsRoot, id, source, func(done, total uint64) {
		s.reportDownloadProgress(eventID, done, total)
	})
	if err != nil {
		return nil, err
	}
	s.finishDownload(id)
	return DownloadedMarketIDs(s.ModelsRoot), nil
}

func (s *AppState) PauseMarketDownloadCmd(id string) {
	SetMarketPaused(id, true)
}

func (s *AppState) ResumeMarketDownloadCmd(id string) {
	SetMarketPaused(id, false)
}

// CancelMarketDownloadCmd cancels one market repo download.
func (s *AppState) CancelMarketDownloadCmd(id string) {
	SetMarketCancelled(id, true)
}

// RemoveMarketModelCmd deletes one downloaded market repo folder.
func (s *AppState) RemoveMarketModelCmd(id string) ([]string, error) {
	if err := RemoveMarketRepo(s.ModelsRoot, id); err != nil {
		return nil, fmt.Errorf("%s", err)
	}
	return DownloadedMarketIDs(s.ModelsRoot), nil
}
