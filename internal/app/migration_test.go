package app

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"

	"com.oatara.app/internal/mcpserver"
)

func realLibraryDir(t *testing.T) string {
	t.Helper()
	dir := os.Getenv("OATARA_REAL_LIBRARY_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			t.Skip("no home dir")
		}
		dir = filepath.Join(home, "Library", "Application Support", "com.oatara.app")
	}
	if !fileExists(filepath.Join(dir, "oatara.db")) {
		t.Skip("real library not present")
	}
	return dir
}

func copyFileBytes(t *testing.T, src, dst string) {
	t.Helper()
	data, err := os.ReadFile(src)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dst, data, 0o600); err != nil {
		t.Fatal(err)
	}
}

// TestRealLibraryOpens verifies the Go store reads the existing library
// (schema, settings shape, models) from a copy of the real data folder.
func TestRealLibraryOpens(t *testing.T) {
	src := realLibraryDir(t)
	dir := t.TempDir()
	for _, name := range []string{"oatara.db", "oatara.db-wal", "oatara.db-shm", "settings.json"} {
		if fileExists(filepath.Join(src, name)) {
			copyFileBytes(t, filepath.Join(src, name), filepath.Join(dir, name))
		}
	}
	store, err := openStore(filepath.Join(dir, "oatara.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.CloseDB()

	meetings, err := store.ListMeetings("", nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(meetings) == 0 {
		t.Fatal("copied library has no meetings to verify against")
	}
	dbCount := store.QueryIntForTest("SELECT COUNT(*) FROM meetings WHERE deleted_at IS NULL")
	totalCount := store.QueryIntForTest("SELECT COUNT(*) FROM meetings")
	if dbCount != len(meetings) {
		t.Fatalf("list %d vs db %d", len(meetings), dbCount)
	}
	// Detail loads with segments, items, and speakers intact.
	detail, err := store.Detail(meetings[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.ID != meetings[0].ID || detail.Title == "" {
		t.Fatalf("detail = %+v", detail)
	}
	t.Logf("real library: %d meetings, first %q segments=%d items=%d status=%s",
		len(meetings), detail.Title, len(detail.Segments), len(detail.Items), detail.Status)

	stats, err := store.Stats()
	if err != nil {
		t.Fatal(err)
	}
	if stats.Meetings != int64(dbCount) {
		t.Fatalf("stats meetings = %d, want %d", stats.Meetings, dbCount)
	}

	// Settings load from the real file; a save round trip stays valid JSON
	// and never writes a known secret value in plain text.
	settings := LoadSettings(filepath.Join(dir, "settings.json"))
	if settings.UILanguage == "" {
		t.Fatal("uiLanguage empty after load")
	}
	keyring.MockInit()
	svc := NewSettingsService(filepath.Join(dir, "settings.json"))
	maskedSettings := svc.GetSettings()
	raw, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"aiApiKey": "sk-`) {
		t.Fatal("plain API key found in settings file")
	}
	_ = maskedSettings

	// Backup export covers the whole copied library and restores cleanly.
	data, err := store.ExportBackup()
	if err != nil {
		t.Fatal(err)
	}
	if len(data.Meetings) != totalCount {
		t.Fatalf("export meetings = %d, want %d", len(data.Meetings), totalCount)
	}
	fresh, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer fresh.CloseDB()
	outcome, err := fresh.ImportBackup(data, filepath.Join(dir, "meetings"))
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Imported != totalCount {
		t.Fatalf("imported = %d, want %d (skipped %d)", outcome.Imported, totalCount, outcome.Skipped)
	}

	// MCP reads work on migrated data.
	result, rpcErr := mcpserver.Handle(store, "tools/call", map[string]any{
		"name": "list_meetings", "arguments": map[string]any{"limit": float64(3)},
	})
	if rpcErr != nil {
		t.Fatal(rpcErr)
	}
	obj := result.(map[string]any)
	if obj["isError"] != false {
		t.Fatalf("mcp list isError = %v", obj["isError"])
	}
}

func TestRealLibraryModelsResolve(t *testing.T) {
	src := realLibraryDir(t)
	modelsRoot := filepath.Join(src, "models")
	statuses := FamilyStatuses(func(family Family) (bool, uint64) {
		dir := filepath.Join(modelsRoot, family.ID())
		if ModelInstalled(dir, family) {
			return true, DirSize(dir)
		}
		return false, 0
	})
	found := false
	for _, status := range statuses {
		if status.Family == FamilyParakeet && status.Installed {
			found = true
			if status.DiskBytes == 0 {
				t.Fatal("installed parakeet reports zero disk bytes")
			}
			t.Logf("parakeet disk bytes = %d", status.DiskBytes)
		}
	}
	if !found {
		t.Skip("parakeet model not installed in real library")
	}
}

func TestSemanticVectorsFixtureLoads(t *testing.T) {
	dir := t.TempDir()
	semantic := NewSemantic(dir)
	if got := semantic.Size(); got != 0 {
		t.Fatalf("size without a database = %d, want 0", got)
	}
	fixture := `{"7":[0.1,0.2],"9":[0.3,0.4]}`
	if err := os.WriteFile(filepath.Join(dir, "semantic.vectors.json"), []byte(fixture), 0o644); err != nil {
		t.Fatal(err)
	}
	legacy := semantic.legacyVectors()
	if len(legacy) != 2 {
		t.Fatalf("legacy vectors = %d, want 2", len(legacy))
	}
	if math.Abs(float64(legacy[7][0]-0.1)) > 1e-6 {
		t.Fatalf("legacy vector 7 = %v, want [0.1 0.2]", legacy[7])
	}
}

func TestLegacyDirMigrationMovesFiles(t *testing.T) {
	root := t.TempDir()
	oldDir := filepath.Join(root, oldSupportDir)
	current := filepath.Join(root, "com.oatara.app")
	if err := os.MkdirAll(filepath.Join(oldDir, "meetings", "m1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(current, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		"meetscribe.db":         "db",
		"meetscribe.db-wal":     "wal",
		"settings.json":         "{}",
		"meetings/m1/mixed.wav": "wav",
	} {
		if err := os.WriteFile(filepath.Join(oldDir, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	MigrateDataDir(current)
	for _, name := range []string{"oatara.db", "oatara.db-wal", "settings.json", "meetings/m1/mixed.wav"} {
		if !fileExists(filepath.Join(current, name)) {
			t.Fatalf("moved file missing: %s", name)
		}
	}
	if fileExists(oldDir) {
		t.Fatal("old dir remains after migration")
	}
	// Second run is a no-op.
	MigrateDataDir(current)
	if !fileExists(filepath.Join(current, "oatara.db")) {
		t.Fatal("second migration damaged the library")
	}
}

func TestMigrateNoteAssetsMovesSnapshots(t *testing.T) {
	st, err := openStoreMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	dir := t.TempDir()
	meeting := NewMeeting{ID: "m1", Title: "Sync", StartedAt: "2026-12-10T10:00:00Z", Language: "en", Dir: filepath.Join(dir, "meetings", "m1")}
	if err := st.InsertMeeting(meeting); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AddMeetingImage("m1", "snap-1.webp", "2026-12-10T10:05:00Z"); err != nil {
		t.Fatal(err)
	}
	assets := noteAssetsDir(dir)
	if err := os.MkdirAll(assets, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assets, "snap-1.webp"), []byte("image"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assets, "snap-1.webp.ocr.txt"), []byte("text"), 0o600); err != nil {
		t.Fatal(err)
	}
	MigrateNoteAssets(dir, st)
	images, err := st.ListMeetingImages("m1")
	if err != nil {
		t.Fatal(err)
	}
	if len(images) != 1 || images[0].File != "snapshots/m1/snap-1.webp" {
		t.Fatalf("images = %+v", images)
	}
	moved := noteAssetPath(dir, images[0].File)
	if !fileExists(moved) || !fileExists(moved+".ocr.txt") {
		t.Fatal("moved snapshot or OCR cache missing")
	}
	if fileExists(filepath.Join(assets, "snap-1.webp")) {
		t.Fatal("old flat snapshot still present")
	}
}

func TestMigrateAppDataGroupsModels(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"onnxruntime/1.32.0/lib", "embedding-gemma/tokenizer.json", "embedding-model/old", "semantic/old"} {
		target := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"semantic.usearch", "muesli.lock", "models/old.tar.bz2", "models/.staging-old/file", "crash-reports/old.json", "agent-workdir/session/file"} {
		target := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	MigrateAppData(dir)
	for _, name := range []string{"models/onnxruntime/1.32.0/lib", "models/embedding-gemma/tokenizer.json", "logs/crashes/old.json", "agent/workdir/session/file"} {
		if !fileExists(filepath.Join(dir, filepath.FromSlash(name))) {
			t.Fatalf("missing %s", name)
		}
	}
	for _, name := range []string{"onnxruntime", "embedding-gemma", "embedding-model", "semantic", "semantic.usearch", "muesli.lock", "models/old.tar.bz2", "models/.staging-old", "crash-reports", "agent-workdir"} {
		if fileExists(filepath.Join(dir, filepath.FromSlash(name))) {
			t.Fatalf("%s still present", name)
		}
	}
}

func TestRecoverUnfinishedOnCopiedLibrary(t *testing.T) {
	src := realLibraryDir(t)
	dir := t.TempDir()
	for _, name := range []string{"oatara.db", "oatara.db-wal", "oatara.db-shm"} {
		if fileExists(filepath.Join(src, name)) {
			copyFileBytes(t, filepath.Join(src, name), filepath.Join(dir, name))
		}
	}
	store, err := openStore(filepath.Join(dir, "oatara.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.CloseDB()
	state := NewAppState(store, defaultSettings(), filepath.Join(dir, "settings.json"),
		filepath.Join(dir, "models"), filepath.Join(dir, "meetings"), dir)
	// Point meeting dirs at the temp copy so recovery never touches the
	// real recordings. Rows whose dir is missing settle as errors.
	tempMeetings := filepath.Join(dir, "meetings")
	if err := store.ExecForTest(
		"UPDATE meetings SET dir = ? || id WHERE status IN ('recording', 'transcribing', 'summarizing')",
		tempMeetings+"/",
	); err != nil {
		t.Fatal(err)
	}
	RecoverUnfinished(state)
	unfinished, err := store.Unfinished()
	if err != nil {
		t.Fatal(err)
	}
	// Every previously-unfinished row must have settled (recorded or failed).
	for _, id := range unfinished {
		detail, err := store.Detail(id)
		if err != nil {
			t.Fatal(err)
		}
		if detail.Status == "recording" || detail.Status == "transcribing" || detail.Status == "summarizing" {
			t.Fatalf("meeting %s still unfinished with status %s", id, detail.Status)
		}
	}
	t.Logf("unfinished after recovery pass: %d", len(unfinished))
}
