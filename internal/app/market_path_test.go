package app

import "testing"

func TestSafeRepoPath(t *testing.T) {
	valid := []string{"tokens.txt", "onnx/model.onnx", "nested/dir/file.bin"}
	for _, name := range valid {
		if !safeRepoPath(name) {
			t.Errorf("safeRepoPath(%q) = false, want true", name)
		}
	}
	invalid := []string{"", "../evil", "a/../../evil", "..\\evil", "/etc/passwd", "a//b"}
	for _, name := range invalid {
		if safeRepoPath(name) {
			t.Errorf("safeRepoPath(%q) = true, want false", name)
		}
	}
}
