//go:build !darwin

package osintegrate

import "fmt"

// ExtractPDFText is unavailable on platforms without PDFKit.
func ExtractPDFText(data []byte) (string, error) {
	return "", fmt.Errorf("PDF text extraction is available on macOS")
}

// OCRImageText is unavailable on platforms without Vision.
func OCRImageText(data []byte) (string, error) {
	return "", fmt.Errorf("image text extraction is available on macOS")
}
