//go:build windows

package osintegrate

import (
	"os"

	"golang.org/x/sys/windows/registry"
)

const autostartRunKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run"
const autostartValueName = "Oatara"

func launchAtLoginEnabled() bool {
	key, err := registry.OpenKey(registry.CURRENT_USER, autostartRunKey, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer key.Close()
	_, _, err = key.GetStringValue(autostartValueName)
	return err == nil
}

// SetLaunchAtLogin registers or removes the current user Run entry.
func SetLaunchAtLogin(enabled bool) error {
	key, _, err := registry.CreateKey(registry.CURRENT_USER, autostartRunKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	if !enabled {
		if err := key.DeleteValue(autostartValueName); err != nil && err != registry.ErrNotExist {
			return err
		}
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	return key.SetStringValue(autostartValueName, "\""+exe+"\" --hidden")
}
