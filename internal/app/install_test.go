package app

import (
	"errors"
	"path/filepath"
	"sync/atomic"
	"testing"
)

type cancelAfterFirstRead struct {
	cancelled *atomic.Bool
}

func (r *cancelAfterFirstRead) Read(p []byte) (int, error) {
	for i := range p {
		p[i] = 1
	}
	r.cancelled.Store(true)
	return len(p), nil
}

func TestDownloadArchiveCancelled(t *testing.T) {
	archive := filepath.Join(t.TempDir(), "model.tar.bz2")
	var cancelled atomic.Bool
	_, err := downloadArchive(
		&cancelAfterFirstRead{cancelled: &cancelled},
		archive,
		FamilyCohereNano,
		0,
		nil,
		&cancelled,
	)
	if !errors.Is(err, ErrDownloadCancelled) {
		t.Fatalf("err = %v, want ErrDownloadCancelled", err)
	}
}
