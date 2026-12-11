//go:build !windows

package osintegrate

import (
	"os"
	"path/filepath"
	"syscall"
)

// instanceLockFile stays open for the process lifetime. The flock releases
// when the process dies, so a crash never leaves a stale lock behind.
var instanceLockFile *os.File

// acquireInstanceLock takes an exclusive non-blocking flock on
// <dataDir>/muesli.lock, replacing the Tauri single-instance plugin. A
// second launch exits before it opens the store or migrates data.
func AcquireInstanceLock(dataDir string) bool {
	f, err := os.OpenFile(filepath.Join(dataDir, "muesli.lock"), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return false
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return false
	}
	instanceLockFile = f
	return true
}
