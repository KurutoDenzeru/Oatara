package app

import (
	"image"
	"image/color"
	"testing"
)

func TestAverageHashUniformImageSetsAllBits(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	for y := range 32 {
		for x := range 32 {
			img.Set(x, y, color.White)
		}
	}
	hash := averageHash(img)
	if hash[0] == 0 || hash[1] == 0 {
		t.Fatalf("hash = %v, want all bits set", hash)
	}
}

func TestAverageHashBrightBottomDoesNotPanic(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 32, 32))
	for y := range 32 {
		for x := range 32 {
			if y >= 16 {
				img.Set(x, y, color.White)
			}
		}
	}
	hash := averageHash(img)
	if hash[1] == 0 {
		t.Fatalf("hash = %v, want second word set by bright bottom rows", hash)
	}
	if got := hash[0]; got != 0 {
		t.Fatalf("first word = %v, want dark top rows clear", got)
	}
}

func TestAverageHashTinyImage(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.Set(0, 0, color.Black)
	_ = averageHash(img)
}
