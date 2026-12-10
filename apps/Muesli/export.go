package main

// Markdown and HTML export of meetings and notes. Port of
// src-tauri/src/export.rs.

import (
	"fmt"
	"sort"
	"strings"
)

func humanDuration(ms uint64) string {
	minutes := ms / 60000
	if minutes < 60 {
		return fmt.Sprintf("%d min", minutes)
	}
	return fmt.Sprintf("%d h %d min", minutes/60, minutes%60)
}

func displaySpeakerName(detail MeetingDetail, label string) string {
	if name, ok := detail.Speakers[label]; ok && strings.TrimSpace(name) != "" {
		return strings.TrimSpace(name)
	}
	return label
}

// MeetingMarkdown renders one meeting as Markdown.
func MeetingMarkdown(detail MeetingDetail) string {
	var out strings.Builder
	out.WriteString(fmt.Sprintf("# %s\n\n", detail.Title))
	out.WriteString(fmt.Sprintf("**Date:** %s\n\n", detail.StartedAt))
	duration := detail.DurationMs
	if duration < 0 {
		duration = 0
	}
	out.WriteString(fmt.Sprintf("**Duration:** %s\n\n", humanDuration(uint64(duration))))
	language := detail.Language
	if lang, ok := LanguageFor(detail.Language); ok {
		language = lang.Label
	} else if detail.Language == AutoLanguage {
		language = "Auto-detect"
	}
	out.WriteString(fmt.Sprintf("**Language:** %s\n\n", language))

	if len(detail.Segments) > 0 {
		speakerSet := map[string]bool{}
		speakers := []string{}
		for _, segment := range detail.Segments {
			name := displaySpeakerName(detail, segment.Speaker)
			if !speakerSet[name] {
				speakerSet[name] = true
				speakers = append(speakers, name)
			}
		}
		sort.Strings(speakers)
		out.WriteString(fmt.Sprintf("**Speakers:** %s\n\n", strings.Join(speakers, ", ")))
	}

	out.WriteString("## Summary\n\n")
	if detail.Summary != nil && strings.TrimSpace(*detail.Summary) != "" {
		out.WriteString(strings.TrimSpace(*detail.Summary) + "\n\n")
	} else {
		out.WriteString("_Not generated yet._\n\n")
	}

	if strings.TrimSpace(detail.UserNotes) != "" {
		out.WriteString("## Your notes\n\n")
		out.WriteString(strings.TrimSpace(detail.UserNotes) + "\n\n")
	}

	actions := []MeetingItem{}
	decisions := []MeetingItem{}
	for _, item := range detail.Items {
		if item.Kind == "action" {
			actions = append(actions, item)
		}
		if item.Kind == "decision" {
			decisions = append(decisions, item)
		}
	}
	out.WriteString("## Action items\n\n")
	if len(actions) == 0 {
		out.WriteString("_None._\n\n")
	} else {
		for _, item := range actions {
			owner := ""
			if item.Owner != nil && strings.TrimSpace(*item.Owner) != "" {
				owner = " - " + *item.Owner
			}
			out.WriteString(fmt.Sprintf("- [ ] %s%s\n", strings.TrimSpace(item.Text), owner))
		}
		out.WriteString("\n")
	}

	out.WriteString("## Decisions\n\n")
	if len(decisions) == 0 {
		out.WriteString("_None._\n\n")
	} else {
		for _, item := range decisions {
			out.WriteString(fmt.Sprintf("- %s\n", strings.TrimSpace(item.Text)))
		}
		out.WriteString("\n")
	}

	if len(detail.Segments) > 0 {
		out.WriteString("## Transcript\n\n")
		for _, segment := range detail.Segments {
			startMs := segment.StartMs
			if startMs < 0 {
				startMs = 0
			}
			out.WriteString(fmt.Sprintf("**[%s] %s:** %s\n\n",
				TimestampMs(uint64(startMs)), displaySpeakerName(detail, segment.Speaker), strings.TrimSpace(segment.Text)))
		}
	}

	if detail.Status == statusFailed && detail.Error != nil {
		out.WriteString(fmt.Sprintf("---\n\n_Last error: %s_\n", *detail.Error))
	}
	return out.String()
}

// NoteMarkdown renders one standalone note as Markdown.
func NoteMarkdown(note Note) string {
	title := strings.TrimSpace(note.Title)
	if title == "" {
		title = "Quick note"
	}
	var out strings.Builder
	out.WriteString(fmt.Sprintf("# %s\n\n", title))
	out.WriteString(fmt.Sprintf("**Created:** %s\n\n", note.CreatedAt))
	if strings.TrimSpace(note.Body) != "" {
		out.WriteString(strings.TrimSpace(note.Body) + "\n")
	}
	return out.String()
}

func htmlEscape(value string) string {
	value = strings.ReplaceAll(value, "&", "&amp;")
	value = strings.ReplaceAll(value, "<", "&lt;")
	value = strings.ReplaceAll(value, ">", "&gt;")
	value = strings.ReplaceAll(value, "\"", "&quot;")
	return value
}

// htmlInline escapes first, then applies inline markup in longest-first
// order, so a note cannot inject markup.
func htmlInline(value string) string {
	text := htmlEscape(value)
	type marker struct{ open, close, tag string }
	for _, m := range []marker{
		{"**", "**", "strong"},
		{"__", "__", "strong"},
		{"~~", "~~", "s"},
		{"`", "`", "code"},
		{"*", "*", "em"},
		{"_", "_", "em"},
	} {
		for {
			start := strings.Index(text, m.open)
			if start < 0 {
				break
			}
			rel := strings.Index(text[start+len(m.open):], m.close)
			if rel < 0 {
				break
			}
			end := start + len(m.open) + rel
			if end == start+len(m.open) {
				break
			}
			inner := text[start+len(m.open) : end]
			text = text[:start] + "<" + m.tag + ">" + inner + "</" + m.tag + ">" + text[end+len(m.close):]
		}
	}
	// Links last, http/https only.
	var out strings.Builder
	rest := text
	for {
		open := strings.Index(rest, "[")
		if open < 0 {
			break
		}
		closeRel := strings.Index(rest[open:], "](")
		if closeRel < 0 {
			break
		}
		labelEnd := open + closeRel
		urlRel := strings.Index(rest[labelEnd+2:], ")")
		if urlRel < 0 {
			break
		}
		target := rest[labelEnd+2 : labelEnd+2+urlRel]
		if !strings.HasPrefix(target, "https://") && !strings.HasPrefix(target, "http://") {
			out.WriteString(rest[:labelEnd+2])
			rest = rest[labelEnd+2:]
			continue
		}
		out.WriteString(rest[:open])
		out.WriteString(fmt.Sprintf("<a href=\"%s\">%s</a>", target, rest[open+1:labelEnd]))
		rest = rest[labelEnd+2+urlRel+1:]
	}
	out.WriteString(rest)
	return out.String()
}

const noteHTMLStyle = ":root{color-scheme:light dark}" +
	"body{margin:0 auto;padding:64px 24px;max-width:68ch;" +
	"font:17px/1.7 ui-sans-serif,-apple-system,'Segoe UI',sans-serif;" +
	"color:#221f1b;background:#f7f2e8}" +
	"h1{font-size:34px;line-height:1.15;margin:0 0 8px;letter-spacing:-.01em}" +
	"h2{font-size:23px;margin:36px 0 10px}h3{font-size:19px;margin:28px 0 8px}" +
	"p,li{margin:0 0 12px}ul,ol{padding-left:22px}" +
	"blockquote{margin:24px 0;padding-left:16px;border-left:3px solid #c9bfae;color:#5b5348}" +
	"code{font:.9em ui-monospace,'SF Mono',Menlo,monospace;background:#efe6d6;padding:1px 5px;border-radius:4px}" +
	".meta{color:#6d6559;font-size:14px;margin-bottom:36px}" +
	".speaker{font-weight:600}.ts{font-variant-numeric:tabular-nums;color:#8b8377;font-size:13px}" +
	"@media (prefers-color-scheme:dark){body{color:#ece6da;background:#171513}" +
	"blockquote{border-color:#4a443a;color:#b9b1a3}code{background:#241f19}.meta{color:#8b8377}.ts{color:#8b8377}}"

func noteParagraphs(body string) string {
	var out strings.Builder
	for _, raw := range strings.Split(body, "\n") {
		line := strings.TrimRight(raw, " \t\r")
		if strings.TrimSpace(line) == "" {
			continue
		}
		trimmed := strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "### "):
			out.WriteString(fmt.Sprintf("<h3>%s</h3>\n", htmlInline(strings.TrimSpace(line[4:]))))
		case strings.HasPrefix(line, "## "):
			out.WriteString(fmt.Sprintf("<h2>%s</h2>\n", htmlInline(strings.TrimSpace(line[3:]))))
		case strings.HasPrefix(line, "# "):
			out.WriteString(fmt.Sprintf("<h2>%s</h2>\n", htmlInline(strings.TrimSpace(line[2:]))))
		case strings.HasPrefix(trimmed, "- "):
			out.WriteString(fmt.Sprintf("<li>%s</li>\n", htmlInline(trimmed[2:])))
		case strings.HasPrefix(trimmed, "* "):
			out.WriteString(fmt.Sprintf("<li>%s</li>\n", htmlInline(trimmed[2:])))
		case strings.HasPrefix(trimmed, "> "):
			out.WriteString(fmt.Sprintf("<blockquote>%s</blockquote>\n", htmlInline(trimmed[2:])))
		default:
			out.WriteString(fmt.Sprintf("<p>%s</p>\n", htmlInline(trimmed)))
		}
	}
	return out.String()
}

// NoteHTML renders one standalone HTML document for a note.
func NoteHTML(note Note) string {
	title := strings.TrimSpace(note.Title)
	if title == "" {
		title = "Quick note"
	}
	return fmt.Sprintf("<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">"+
		"<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"+
		"<title>%s</title><style>%s</style></head><body>"+
		"<h1>%s</h1><p class=\"meta\">Created %s</p>\n%s\n"+
		"<p class=\"meta\" style=\"margin-top:48px\">Shared from Muesli</p>"+
		"</body></html>",
		htmlEscape(title), noteHTMLStyle, htmlEscape(title), htmlEscape(note.CreatedAt), noteParagraphs(note.Body))
}

// MeetingHTML renders one standalone HTML document for a meeting.
func MeetingHTML(detail MeetingDetail) string {
	var body strings.Builder
	if detail.Summary != nil && strings.TrimSpace(*detail.Summary) != "" {
		body.WriteString("<h2>Summary</h2>\n")
		body.WriteString(noteParagraphs(*detail.Summary))
	}
	if detail.EnhancedSummary != nil && strings.TrimSpace(*detail.EnhancedSummary) != "" {
		body.WriteString("<h2>Enhanced notes</h2>\n")
		body.WriteString(noteParagraphs(*detail.EnhancedSummary))
	}
	if strings.TrimSpace(detail.UserNotes) != "" {
		body.WriteString("<h2>Notes</h2>\n")
		body.WriteString(noteParagraphs(detail.UserNotes))
	}
	actions := []MeetingItem{}
	decisions := []MeetingItem{}
	for _, item := range detail.Items {
		if item.Kind == "action" {
			actions = append(actions, item)
		}
		if item.Kind == "decision" {
			decisions = append(decisions, item)
		}
	}
	if len(actions) > 0 {
		body.WriteString("<h2>Action items</h2><ul>\n")
		for _, item := range actions {
			owner := ""
			if item.Owner != nil && strings.TrimSpace(*item.Owner) != "" {
				owner = "<strong>" + htmlEscape(*item.Owner) + "</strong>: "
			}
			body.WriteString(fmt.Sprintf("<li>%s%s</li>\n", owner, htmlInline(item.Text)))
		}
		body.WriteString("</ul>\n")
	}
	if len(decisions) > 0 {
		body.WriteString("<h2>Decisions</h2><ul>\n")
		for _, item := range decisions {
			body.WriteString(fmt.Sprintf("<li>%s</li>\n", htmlInline(item.Text)))
		}
		body.WriteString("</ul>\n")
	}
	if len(detail.Segments) > 0 {
		body.WriteString("<h2>Transcript</h2>\n")
		for _, segment := range detail.Segments {
			startMs := segment.StartMs
			if startMs < 0 {
				startMs = 0
			}
			body.WriteString(fmt.Sprintf("<p><span class=\"ts\">%s</span> <span class=\"speaker\">%s</span> %s</p>\n",
				TimestampMs(uint64(startMs)), htmlEscape(displaySpeakerName(detail, segment.Speaker)), htmlInline(segment.Text)))
		}
	}
	duration := detail.DurationMs
	if duration < 0 {
		duration = 0
	}
	return fmt.Sprintf("<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">"+
		"<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"+
		"<title>%s</title><style>%s</style></head><body>"+
		"<h1>%s</h1><p class=\"meta\">%s · %s · %s</p>\n%s\n"+
		"<p class=\"meta\" style=\"margin-top:48px\">Shared from Muesli</p>"+
		"</body></html>",
		htmlEscape(detail.Title), noteHTMLStyle,
		htmlEscape(detail.Title), htmlEscape(detail.StartedAt),
		humanDuration(uint64(duration)), htmlEscape(detail.Language), body.String())
}
