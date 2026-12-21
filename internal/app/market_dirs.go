package app

// Downloaded market folders a family can run.

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func matchesFamily(family Family, name string) bool {
	switch family {
	case FamilyParakeet:
		return strings.Contains(name, "parakeet") && !strings.Contains(name, "-v2")
	case FamilyParakeetV2:
		return strings.Contains(name, "parakeet") && strings.Contains(name, "-v2")
	case FamilySenseVoice:
		return strings.Contains(name, "sensevoice")
	case FamilyWhisper:
		return strings.HasPrefix(name, "whisper-small") || name == "whisper"
	case FamilyWhisperMedium:
		return strings.HasPrefix(name, "whisper-medium")
	case FamilyWhisperTiny:
		return strings.HasPrefix(name, "whisper-tiny")
	case FamilyWhisperBase:
		return strings.HasPrefix(name, "whisper-base")
	case FamilyWhisperLarge:
		return name == "whisper-large-v3"
	case FamilyWhisperTurbo:
		return strings.Contains(name, "whisper-large-v3-turbo") || strings.HasPrefix(name, "whisper-turbo")
	case FamilyDistilWhisper:
		return strings.Contains(name, "distil-whisper")
	case FamilyCohereTranscribe:
		return strings.Contains(name, "cohere") && !strings.Contains(name, "nano")
	case FamilyCohereNano:
		return strings.Contains(name, "cohere") && strings.Contains(name, "nano")
	case FamilyCanaryFlash:
		return strings.Contains(name, "canary-180m-flash")
	case FamilyMoonshineTiny:
		return strings.Contains(name, "moonshine-tiny")
	case FamilyQwen3Asr:
		return strings.Contains(name, "qwen3-asr") || strings.Contains(name, "qwen3_asr")
	case FamilyParaformer:
		return strings.Contains(name, "paraformer")
	}
	return false
}

// MarketFamilyDirs lists downloaded market folders whose repo a family
// can run, sorted.
func MarketFamilyDirs(root string, family Family) []string {
	dirs := []string{}
	authors, err := os.ReadDir(filepath.Join(root, "market"))
	if err != nil {
		return dirs
	}
	for _, author := range authors {
		if !author.IsDir() {
			continue
		}
		repos, err := os.ReadDir(filepath.Join(root, "market", author.Name()))
		if err != nil {
			continue
		}
		for _, repo := range repos {
			if repo.IsDir() && matchesFamily(family, strings.ToLower(repo.Name())) {
				dirs = append(dirs, filepath.Join(root, "market", author.Name(), repo.Name()))
			}
		}
	}
	sort.Strings(dirs)
	return dirs
}
