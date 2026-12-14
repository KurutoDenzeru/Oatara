package osintegrate

import (
	"os"
	"path/filepath"

	"golang.org/x/sys/windows"
)

// instanceLockFile stays open for the process lifetime. The byte lock
// releases when the process dies, so a crash never leaves a stale lock.
var instanceLockFile *os.File

// acquireInstanceLock takes an immediate exclusive byte lock on
// <dataDir>/oatara.lock. A second launch exits before it opens the
// store or migrates data.
func AcquireInstanceLock(dataDir string) bool {
	f, err := os.OpenFile(filepath.Join(dataDir, "oatara.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return false
	}
	err = windows.LockFileEx(windows.Handle(f.Fd()),
		windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY,
		0, 1, 0, &windows.Overlapped{})
	if err != nil {
		f.Close()
		return false
	}
	instanceLockFile = f
	return true
}
