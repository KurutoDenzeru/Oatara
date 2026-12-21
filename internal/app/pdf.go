package app

// Minimal dependency-free PDF writer for exported notes and meetings.

import (
	"bytes"
	"fmt"
	"strings"
)

const (
	pdfPageWidth  = 612
	pdfPageHeight = 792
	pdfMargin     = 48
	pdfLineHeight = 14
	pdfMaxLines   = 48
)

// BuildSimplePDF renders a title and Markdown-like text as a basic PDF.
func BuildSimplePDF(title, body string) []byte {
	lines := []string{}
	for _, raw := range strings.Split(body, "\n") {
		line := strings.TrimRight(raw, "\r")
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "# ") {
			line = strings.TrimPrefix(trimmed, "# ")
		} else if strings.HasPrefix(trimmed, "## ") {
			line = strings.TrimPrefix(trimmed, "## ")
		}
		line = strings.ReplaceAll(line, "**", "")
		if strings.TrimSpace(line) == "" {
			lines = append(lines, "")
			continue
		}
		lines = append(lines, wrapPDFLine(line, 86)...)
	}
	pages := [][]string{}
	titleLines := wrapPDFLine(title, 72)
	current := append([]string{}, titleLines...)
	current = append(current, "")
	if len(current) >= pdfMaxLines {
		pages = append(pages, current[:pdfMaxLines])
		current = current[pdfMaxLines:]
	}
	for _, line := range lines {
		if len(current) >= pdfMaxLines {
			pages = append(pages, current)
			current = []string{}
		}
		current = append(current, line)
	}
	if len(current) > 0 || len(pages) == 0 {
		pages = append(pages, current)
	}

	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n")
	fontRegular := 3 + len(pages)*2
	fontBold := fontRegular + 1
	offsets := make([]int, fontBold+1)
	writeObj := func(id int, body string) {
		offsets[id] = out.Len()
		fmt.Fprintf(&out, "%d 0 obj\n%s\nendobj\n", id, body)
	}
	firstPage := 3
	// Object 1: catalog, object 2: pages.
	writeObj(1, "<< /Type /Catalog /Pages 2 0 R >>")
	kids := make([]string, len(pages))
	for i := range pages {
		kids[i] = fmt.Sprintf("%d 0 R", firstPage+i*2)
	}
	writeObj(2, fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), len(pages)))
	for i, linesOnPage := range pages {
		pageObj := firstPage + i*2
		contentObj := pageObj + 1
		content := buildPDFContent(linesOnPage, i == 0)
		writeObj(contentObj, fmt.Sprintf("<< /Length %d >>\nstream\n%sendstream", len(content), content))
		writeObj(pageObj, fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] /Resources << /Font << /F1 %d 0 R /F2 %d 0 R >> >> /Contents %d 0 R >>",
			pdfPageWidth, pdfPageHeight, fontRegular, fontBold, contentObj))
	}
	writeObj(fontRegular, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	writeObj(fontBold, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
	xref := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n0000000000 65535 f \n", fontBold+1)
	for id := 1; id <= fontBold; id++ {
		fmt.Fprintf(&out, "%010d 00000 n \n", offsets[id])
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", fontBold+1, xref)
	return out.Bytes()
}

func buildPDFContent(lines []string, firstPage bool) string {
	var b strings.Builder
	y := pdfPageHeight - pdfMargin
	if firstPage && len(lines) > 0 {
		b.WriteString("BT\n/F2 16 Tf\n")
		fmt.Fprintf(&b, "1 0 0 1 %d %d Tm\n(%s) Tj\n", pdfMargin, y, pdfEscape(lines[0]))
		y -= 24
		b.WriteString("/F1 11 Tf\n")
		for _, line := range lines[1:] {
			if y < pdfMargin {
				break
			}
			if line != "" {
				fmt.Fprintf(&b, "1 0 0 1 %d %d Tm\n(%s) Tj\n", pdfMargin, y, pdfEscape(line))
			}
			y -= pdfLineHeight
		}
	} else {
		b.WriteString("BT\n/F1 11 Tf\n")
		for _, line := range lines {
			if y < pdfMargin {
				break
			}
			if line != "" {
				fmt.Fprintf(&b, "1 0 0 1 %d %d Tm\n(%s) Tj\n", pdfMargin, y, pdfEscape(line))
			}
			y -= pdfLineHeight
		}
	}
	b.WriteString("ET\n")
	return b.String()
}

func wrapPDFLine(line string, max int) []string {
	runes := []rune(line)
	if len(runes) <= max {
		return []string{line}
	}
	out := []string{}
	for len(runes) > max {
		cut := max
		for i := max; i > max/2; i-- {
			if runes[i] == ' ' || runes[i] == '\t' {
				cut = i
				break
			}
		}
		out = append(out, string(runes[:cut]))
		runes = []rune(strings.TrimSpace(string(runes[cut:])))
	}
	if len(runes) > 0 {
		out = append(out, string(runes))
	}
	return out
}

func pdfEscape(text string) string {
	var b strings.Builder
	for _, r := range text {
		switch {
		case r == '\\' || r == '(' || r == ')':
			b.WriteByte('\\')
			b.WriteRune(r)
		case r == '\t':
			b.WriteByte(' ')
		case r >= 32 && r < 127:
			b.WriteRune(r)
		case r >= 160 && r <= 255:
			b.WriteByte(byte(r))
		default:
			b.WriteByte('?')
		}
	}
	return b.String()
}
