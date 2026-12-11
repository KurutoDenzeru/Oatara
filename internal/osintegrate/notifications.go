package osintegrate

// Notify shows one system notification. Failures stay silent, same as the
// Rust helper which ignores delivery errors. The per-OS delivery lives in
// notifications_<os>.go behind notifySystem.
func Notify(title, body string) {
	notifySystem(title, body)
}
