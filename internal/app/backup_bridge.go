package app

import "com.muesli.app/internal/backup"

type BackupResult = backup.BackupResult
type StorageFolder = backup.StorageFolder

func createArchive(data BackupData, includeAudio bool, meetingsRoot, dataDir string, passphrase *string) (string, string, error) {
	return backup.CreateArchive(data, includeAudio, meetingsRoot, dataDir, passphrase)
}

func restoreArchive(store *Store, meetingsRoot, dataDir, archivePath string, passphrase *string) (ImportOutcome, error) {
	return backup.RestoreArchive(store, meetingsRoot, dataDir, archivePath, passphrase)
}

func uploadBackup(settings BackupSettings, archivePath, name, createdAt string) (BackupResult, error) {
	return backup.UploadBackup(backup.BackupSettings(settings), archivePath, name, createdAt)
}

func pruneLocalBackups(dataDir string, keep int) error {
	return backup.PruneLocalBackups(dataDir, keep)
}

func storageFolders(home string) []StorageFolder {
	return backup.StorageFolders(home)
}

func removeMeetingDir(root, dir string) (bool, error) {
	return backup.RemoveMeetingDir(root, dir)
}
