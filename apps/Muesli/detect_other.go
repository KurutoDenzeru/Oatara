//go:build !darwin

package main

// ListWindows has no backend outside macOS yet, same as Rust.
func ListWindows() []WindowInfo {
	return []WindowInfo{}
}
