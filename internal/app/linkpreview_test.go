package app

import (
	"net"
	"testing"
)

func TestBlockedPreviewIP(t *testing.T) {
	blocked := []string{"127.0.0.1", "10.0.0.1", "192.168.1.5", "169.254.1.1", "::1", "0.0.0.0"}
	for _, value := range blocked {
		if !blockedPreviewIP(net.ParseIP(value)) {
			t.Errorf("blockedPreviewIP(%s) = false, want true", value)
		}
	}
	if blockedPreviewIP(net.ParseIP("8.8.8.8")) {
		t.Fatal("public address was blocked")
	}
}
