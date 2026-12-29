package app

// Model family install commands: status, install, uninstall, pause.

import (
	"fmt"
	"os"
	"path/filepath"
)

// --- Models ---

// ModelsStatusCmd lists every family with install state.
func (s *AppState) ModelsStatusCmd() []FamilyStatus {
	labels := map[Family]string{}
	statuses := FamilyStatuses(func(family Family) (bool, uint64) {
		dir := filepath.Join(s.ModelsRoot, family.ID())
		installed := ModelInstalled(dir, family)
		var bytes uint64
		if installed {
			bytes = DirSize(dir)
		}
		for _, repo := range MarketFamilyDirs(s.ModelsRoot, family) {
			runnable := ModelInstalled(repo, family)
			if !runnable {
				_, err := ResolveMarketFiles(repo)
				runnable = err == nil
			}
			if !runnable {
				continue
			}
			installed = true
			bytes += DirSize(repo)
			if labels[family] == "" {
				labels[family] = marketRepoLabel(repo)
			}
		}
		if family == FamilyWhisper {
			if model, ok := GgmlInMarket(s.ModelsRoot); ok {
				installed = true
				if info, err := os.Stat(model); err == nil {
					bytes += uint64(info.Size())
				}
				if labels[family] == "" {
					labels[family] = marketRepoLabel(filepath.Dir(model))
				}
			}
		}
		return installed, bytes
	})
	for i := range statuses {
		statuses[i].InstalledLabel = labels[statuses[i].Family]
	}
	return statuses
}

func marketRepoLabel(dir string) string {
	name := filepath.Base(dir)
	author := filepath.Base(filepath.Dir(dir))
	model := AsrMarketModel{ID: author + "/" + name, Author: author, Name: name}
	if catalog, ok := catalogForMarket(model); ok && catalog.Name != "" {
		return catalog.Name
	}
	return name
}

// UninstallModelCmd removes one family installed files.
func (s *AppState) UninstallModelCmd(family Family) ([]FamilyStatus, error) {
	s.recorderMu.Lock()
	recording := s.recorder != nil
	s.recorderMu.Unlock()
	if recording {
		return nil, fmt.Errorf("Stop the recording before removing a model")
	}
	dir := filepath.Join(s.ModelsRoot, family.ID())
	if fileExists(dir) {
		if err := os.RemoveAll(dir); err != nil {
			return nil, err
		}
	}
	for _, repo := range MarketFamilyDirs(s.ModelsRoot, family) {
		_ = os.RemoveAll(repo)
	}
	os.Remove(filepath.Join(s.ModelsRoot, family.ID()+".tar.bz2"))
	return s.ModelsStatusCmd(), nil
}

// InstallModelCmd downloads and unpacks one family with progress events.
func (s *AppState) InstallModelCmd(family Family) ([]FamilyStatus, error) {
	_, err := InstallFamily(family, s.ModelsRoot, func(done, total uint64, phase string) {
		s.reportDownloadProgress(family.ID(), done, total, phase)
	})
	if err != nil {
		return nil, err
	}
	s.finishDownload(family.Label())
	return s.ModelsStatusCmd(), nil
}

func (s *AppState) PauseModelInstallCmd(family Family) {
	SetDownloadPaused(family, true)
}

func (s *AppState) ResumeModelInstallCmd(family Family) {
	SetDownloadPaused(family, false)
}

// CancelModelInstallCmd cancels an in-flight model install.
func (s *AppState) CancelModelInstallCmd(family Family) {
	SetDownloadCancelled(family, true)
}
