package app

// Chat attachment text extraction for PDF and image files.

import (
	"fmt"
	"path/filepath"
	"strings"

	"com.oatara.app/internal/osintegrate"
)

// ExtractAttachmentTextCmd extracts text from a PDF or image attachment.
func (s *AppState) ExtractAttachmentTextCmd(name string, data []byte) (string, error) {
	if len(data) == 0 {
		return "", fmt.Errorf("That attachment is empty")
	}
	if len(data) > 8<<20 {
		return "", fmt.Errorf("That attachment is larger than 8 MB")
	}
	ext := strings.ToLower(filepath.Ext(name))
	var text string
	var err error
	switch ext {
	case ".pdf":
		text, err = osintegrate.ExtractPDFText(data)
	case ".png", ".jpg", ".jpeg", ".webp", ".heic":
		text, err = osintegrate.OCRImageText(data)
	default:
		return "", fmt.Errorf("Unsupported attachment type %s", ext)
	}
	if err != nil {
		return "", err
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", fmt.Errorf("No text was found in %s", name)
	}
	if runeCount(text) > 32000 {
		text = takeRunes(text, 32000)
	}
	return text, nil
}
