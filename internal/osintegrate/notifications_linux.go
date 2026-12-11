//go:build linux

package osintegrate

import "os/exec"

func notifyLinux(title, body string) {
	if _, err := exec.LookPath("notify-send"); err != nil {
		return
	}
	_ = exec.Command("notify-send", title, body).Start()
}

func notifySystem(title, body string) {
	notifyLinux(title, body)
}
