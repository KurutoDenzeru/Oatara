package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestModelsStatusCountsInstalledMarketModels(t *testing.T) {
	root := t.TempDir()
	repo := filepath.Join(root, "market", "nvidia", "parakeet-tdt_ctc-110m")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "parakeet-tdt_ctc-110m.nemo"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	statuses := (&AppState{ModelsRoot: root}).ModelsStatusCmd()
	for _, status := range statuses {
		if status.Family != FamilyParakeet {
			continue
		}
		if !status.Installed {
			t.Fatal("Parakeet family not marked installed")
		}
		if status.InstalledLabel != "Parakeet TDT-CTC 110M" {
			t.Fatalf("installed label = %q", status.InstalledLabel)
		}
		return
	}
	t.Fatal("Parakeet family missing from statuses")
}
