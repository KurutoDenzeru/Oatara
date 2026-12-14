//go:build !darwin

package osintegrate

// ListWindows has no backend outside macOS yet, same as Rust.
func ListWindows() []WindowInfo {
	return []WindowInfo{}
}
