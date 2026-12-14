package app

// Market commands on AppState.

import "fmt"

// AsrMarketCmd lists trending open-weight ASR models from the Hub.
func (s *AppState) AsrMarketCmd(query *string) ([]AsrMarketModel, error) {
	return FetchMarket(query, s.ModelsRoot)
}

// RefreshAsrMarketCmd bypasses the local cache and fetches a fresh listing.
func (s *AppState) RefreshAsrMarketCmd() ([]AsrMarketModel, error) {
	return fetchMarketCached(nil, s.ModelsRoot, true)
}

// DownloadedMarketModelsCmd lists repo ids already on disk.
func (s *AppState) DownloadedMarketModelsCmd() []string {
	return DownloadedMarketIDs(s.ModelsRoot)
}

// DownloadMarketModelCmd downloads one market repo with progress events.
func (s *AppState) DownloadMarketModelCmd(id string) ([]string, error) {
	eventID := "market:" + id
	err := DownloadMarketRepo(s.ModelsRoot, id, func(done, total uint64) {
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

// RemoveMarketModelCmd deletes one downloaded market repo folder.
func (s *AppState) RemoveMarketModelCmd(id string) ([]string, error) {
	if err := RemoveMarketRepo(s.ModelsRoot, id); err != nil {
		return nil, fmt.Errorf("%s", err)
	}
	return DownloadedMarketIDs(s.ModelsRoot), nil
}
