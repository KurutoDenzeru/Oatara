//go:build windows

package osintegrate

import "os/exec"

func notifySystem(title, body string) {
	notifyWindows(title, body)
}

func notifyWindows(title, body string) {
	if _, err := exec.LookPath("powershell"); err != nil {
		return
	}
	script := `$ErrorActionPreference = 'Stop'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, "ContentType = WindowsRuntime"] > $null
$template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$texts = $template.GetElementsByTagName("text")
$texts.Item(0).AppendChild($template.CreateTextNode($env:MUESLI_NOTIFY_TITLE)) > $null
$texts.Item(1).AppendChild($template.CreateTextNode($env:MUESLI_NOTIFY_BODY)) > $null
$toast = [Windows.UI.Notifications.ToastNotification]::new($template)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("Muesli").Show($toast)`
	cmd := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.Env = append(cmd.Environ(),
		"MUESLI_NOTIFY_TITLE="+title,
		"MUESLI_NOTIFY_BODY="+body,
	)
	_ = cmd.Start()
}
