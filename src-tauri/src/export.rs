//! Markdown export of a meeting: notes plus transcript.

use crate::store::{MeetingDetail, Note, STATUS_READY};
use crate::stt::registry;

pub fn markdown(detail: &MeetingDetail) -> String {
    let mut out = String::with_capacity(2048);
    out.push_str(&format!("# {}\n\n", detail.title));

    out.push_str(&format!("**Date:** {}\n\n", detail.started_at));
    out.push_str(&format!(
        "**Duration:** {}\n\n",
        human_duration(detail.duration_ms.max(0) as u64)
    ));
    let language = registry::language(&detail.language)
        .map(|l| l.label.to_string())
        .unwrap_or_else(|| {
            if detail.language == registry::AUTO {
                "Auto-detect".to_string()
            } else {
                detail.language.clone()
            }
        });
    out.push_str(&format!("**Language:** {language}\n\n"));

    if !detail.segments.is_empty() {
        let mut speakers: Vec<String> = detail
            .segments
            .iter()
            .map(|s| display_name(detail, &s.speaker))
            .collect();
        speakers.sort();
        speakers.dedup();
        out.push_str(&format!("**Speakers:** {}\n\n", speakers.join(", ")));
    }

    match &detail.summary {
        Some(summary) if !summary.trim().is_empty() => {
            out.push_str("## Summary\n\n");
            out.push_str(summary.trim());
            out.push_str("\n\n");
        }
        _ => {
            out.push_str("## Summary\n\n_Not generated yet._\n\n");
        }
    }

    if !detail.user_notes.trim().is_empty() {
        out.push_str("## Your notes\n\n");
        out.push_str(detail.user_notes.trim());
        out.push_str("\n\n");
    }

    let actions: Vec<_> = detail.items.iter().filter(|i| i.kind == "action").collect();
    out.push_str("## Action items\n\n");
    if actions.is_empty() {
        out.push_str("_None._\n\n");
    } else {
        for item in actions {
            let owner = item
                .owner
                .as_deref()
                .filter(|o| !o.trim().is_empty())
                .map(|o| format!(" - {o}"))
                .unwrap_or_default();
            out.push_str(&format!("- [ ] {}{owner}\n", item.text.trim()));
        }
        out.push('\n');
    }

    let decisions: Vec<_> = detail
        .items
        .iter()
        .filter(|i| i.kind == "decision")
        .collect();
    out.push_str("## Decisions\n\n");
    if decisions.is_empty() {
        out.push_str("_None._\n\n");
    } else {
        for item in decisions {
            out.push_str(&format!("- {}\n", item.text.trim()));
        }
        out.push('\n');
    }

    if !detail.segments.is_empty() {
        out.push_str("## Transcript\n\n");
        for segment in &detail.segments {
            out.push_str(&format!(
                "**[{}] {}:** {}\n\n",
                timestamp(segment.start_ms.max(0) as u64),
                display_name(detail, &segment.speaker),
                segment.text.trim()
            ));
        }
    }

    if detail.status != STATUS_READY && detail.status == crate::store::STATUS_FAILED {
        if let Some(error) = &detail.error {
            out.push_str(&format!("---\n\n_Last error: {error}_\n"));
        }
    }

    out
}

/// Markdown for a standalone note.
pub fn note_markdown(note: &Note) -> String {
    let mut out = String::with_capacity(note.body.len() + 128);
    let title = if note.title.trim().is_empty() {
        "Quick note"
    } else {
        note.title.trim()
    };
    out.push_str(&format!("# {title}\n\n"));
    out.push_str(&format!("**Created:** {}\n\n", note.created_at));
    if !note.body.trim().is_empty() {
        out.push_str(note.body.trim());
        out.push('\n');
    }
    out
}

fn escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Inline Markdown to HTML. Escape first, so a note cannot inject markup.
fn inline(value: &str) -> String {
    let mut text = escape(value);
    // Longest markers first, so `**` is never read as two italics.
    for (open, close, tag) in [
        ("**", "**", "strong"),
        ("__", "__", "strong"),
        ("~~", "~~", "s"),
        ("`", "`", "code"),
        ("*", "*", "em"),
        ("_", "_", "em"),
    ] {
        while let Some(start) = text.find(open) {
            let Some(relative) = text[start + open.len()..].find(close) else {
                break;
            };
            let end = start + open.len() + relative;
            if end == start + open.len() {
                break;
            }
            let inner = text[start + open.len()..end].to_string();
            text = format!(
                "{}<{tag}>{inner}</{tag}>{}",
                &text[..start],
                &text[end + close.len()..]
            );
        }
    }
    // Links last, so a label may carry emphasis. Only http and https, which is
    // the same allowlist the in-app renderer keeps.
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(open) = rest.find('[') {
        let Some(close) = rest[open..].find("](") else {
            break;
        };
        let label_end = open + close;
        let Some(url_end) = rest[label_end + 2..].find(')') else {
            break;
        };
        let target = &rest[label_end + 2..label_end + 2 + url_end];
        if !(target.starts_with("https://") || target.starts_with("http://")) {
            out.push_str(&rest[..label_end + 2]);
            rest = &rest[label_end + 2..];
            continue;
        }
        out.push_str(&rest[..open]);
        out.push_str(&format!(
            "<a href=\"{target}\">{}</a>",
            &rest[open + 1..label_end]
        ));
        rest = &rest[label_end + 2 + url_end + 1..];
    }
    out.push_str(rest);
    out
}

const NOTE_STYLE: &str = ":root{color-scheme:light dark}\
body{margin:0 auto;padding:64px 24px;max-width:68ch;\
font:17px/1.7 ui-sans-serif,-apple-system,'Segoe UI',sans-serif;\
color:#221f1b;background:#f7f2e8}\
h1{font-size:34px;line-height:1.15;margin:0 0 8px;letter-spacing:-.01em}\
h2{font-size:23px;margin:36px 0 10px}h3{font-size:19px;margin:28px 0 8px}\
p,li{margin:0 0 12px}ul,ol{padding-left:22px}\
blockquote{margin:24px 0;padding-left:16px;border-left:3px solid #c9bfae;color:#5b5348}\
code{font:.9em ui-monospace,'SF Mono',Menlo,monospace;background:#efe6d6;padding:1px 5px;border-radius:4px}\
.meta{color:#6d6559;font-size:14px;margin-bottom:36px}\
.speaker{font-weight:600}.ts{font-variant-numeric:tabular-nums;color:#8b8377;font-size:13px}\
@media (prefers-color-scheme:dark){body{color:#ece6da;background:#171513}\
blockquote{border-color:#4a443a;color:#b9b1a3}code{background:#241f19}.meta{color:#8b8377}.ts{color:#8b8377}}";

fn note_paragraphs(body: &str) -> String {
    let mut out = String::new();
    for raw in body.split('\n') {
        let line = raw.trim_end();
        if line.trim().is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("### ") {
            out.push_str(&format!("<h3>{}</h3>\n", inline(rest.trim())));
        } else if let Some(rest) = line.strip_prefix("## ") {
            out.push_str(&format!("<h2>{}</h2>\n", inline(rest.trim())));
        } else if let Some(rest) = line.strip_prefix("# ") {
            out.push_str(&format!("<h2>{}</h2>\n", inline(rest.trim())));
        } else if let Some(rest) = line
            .trim()
            .strip_prefix("- ")
            .or_else(|| line.trim().strip_prefix("* "))
        {
            out.push_str(&format!("<li>{}</li>\n", inline(rest)));
        } else if let Some(rest) = line.trim().strip_prefix("> ") {
            out.push_str(&format!("<blockquote>{}</blockquote>\n", inline(rest)));
        } else {
            out.push_str(&format!("<p>{}</p>\n", inline(line.trim())));
        }
    }
    out
}

/// One standalone HTML document for a note. No app needed to read it.
pub fn note_html(note: &Note) -> String {
    let title = if note.title.trim().is_empty() {
        "Quick note"
    } else {
        note.title.trim()
    };
    format!(
        "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">\
<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<title>{}</title><style>{NOTE_STYLE}</style></head><body>\
<h1>{}</h1><p class=\"meta\">Created {}</p>\n{}\n\
<p class=\"meta\" style=\"margin-top:48px\">Shared from Muesli</p>\
</body></html>",
        escape(title),
        escape(title),
        escape(&note.created_at),
        note_paragraphs(&note.body),
    )
}

/// One standalone HTML document for a meeting: notes, items, and transcript.
pub fn meeting_html(detail: &MeetingDetail) -> String {
    let mut body = String::new();
    if let Some(summary) = detail.summary.as_deref().filter(|s| !s.trim().is_empty()) {
        body.push_str("<h2>Summary</h2>\n");
        body.push_str(&note_paragraphs(summary));
    }
    if let Some(enhanced) = detail
        .enhanced_summary
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        body.push_str("<h2>Enhanced notes</h2>\n");
        body.push_str(&note_paragraphs(enhanced));
    }
    if !detail.user_notes.trim().is_empty() {
        body.push_str("<h2>Notes</h2>\n");
        body.push_str(&note_paragraphs(&detail.user_notes));
    }
    let actions: Vec<&crate::store::MeetingItem> = detail
        .items
        .iter()
        .filter(|item| item.kind == "action")
        .collect();
    if !actions.is_empty() {
        body.push_str("<h2>Action items</h2><ul>\n");
        for item in actions {
            let owner = item
                .owner
                .as_deref()
                .filter(|o| !o.trim().is_empty())
                .map(|o| format!("<strong>{}</strong>: ", escape(o)))
                .unwrap_or_default();
            body.push_str(&format!("<li>{owner}{}</li>\n", inline(&item.text)));
        }
        body.push_str("</ul>\n");
    }
    let decisions: Vec<&crate::store::MeetingItem> = detail
        .items
        .iter()
        .filter(|item| item.kind == "decision")
        .collect();
    if !decisions.is_empty() {
        body.push_str("<h2>Decisions</h2><ul>\n");
        for item in decisions {
            body.push_str(&format!("<li>{}</li>\n", inline(&item.text)));
        }
        body.push_str("</ul>\n");
    }
    if !detail.segments.is_empty() {
        body.push_str("<h2>Transcript</h2>\n");
        for segment in &detail.segments {
            body.push_str(&format!(
                "<p><span class=\"ts\">{}</span> <span class=\"speaker\">{}</span> {}</p>\n",
                timestamp(segment.start_ms.max(0) as u64),
                escape(&display_name(detail, &segment.speaker)),
                inline(&segment.text),
            ));
        }
    }
    format!(
        "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">\
<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
<title>{title}</title><style>{NOTE_STYLE}</style></head><body>\
<h1>{title}</h1><p class=\"meta\">{date} · {duration} · {language}</p>\n{body}\n\
<p class=\"meta\" style=\"margin-top:48px\">Shared from Muesli</p>\
</body></html>",
        title = escape(&detail.title),
        date = escape(&detail.started_at),
        duration = human_duration(detail.duration_ms.max(0) as u64),
        language = escape(&detail.language),
        body = body,
    )
}

fn display_name(detail: &MeetingDetail, label: &str) -> String {
    detail
        .speakers
        .get(label)
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| label.to_string())
}

/// `h:mm:ss` or `m:ss`.
pub fn timestamp(ms: u64) -> String {
    let total_seconds = ms / 1000;
    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;
    let seconds = total_seconds % 60;
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes}:{seconds:02}")
    }
}

fn human_duration(ms: u64) -> String {
    let minutes = ms / 60_000;
    if minutes < 60 {
        format!("{minutes} min")
    } else {
        format!("{} h {} min", minutes / 60, minutes % 60)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{MeetingItem, TranscriptSegment};

    fn detail() -> MeetingDetail {
        MeetingDetail {
            folder_id: None,
            id: "m1".into(),
            title: "Design review".into(),
            started_at: "2026-01-10T10:00:00Z".into(),
            ended_at: Some("2026-01-10T10:30:00Z".into()),
            duration_ms: 1_865_000,
            language: "es".into(),
            model: Some("nemo-parakeet-tdt-0.6b-v3-int8".into()),
            status: STATUS_READY.into(),
            summary: Some("El equipo reviso el diseno.".into()),
            enhanced_summary: None,
            error: None,
            app: Some("Zoom".into()),
            user_notes: "Ask legal about the license.".into(),
            speakers: std::collections::BTreeMap::from([(
                "Speaker 1".to_string(),
                "Ana".to_string(),
            )]),
            audio_present: true,
            can_recover: false,
            segments: vec![
                TranscriptSegment {
                    index: 0,
                    start_ms: 0,
                    end_ms: 4000,
                    speaker: "Speaker 1".into(),
                    text: "Empezamos con el diseno.".into(),
                },
                TranscriptSegment {
                    index: 1,
                    start_ms: 4_000,
                    end_ms: 9_000,
                    speaker: "Speaker 2".into(),
                    text: "Hay que enviar el spec.".into(),
                },
            ],
            items: vec![
                MeetingItem {
                    id: 1,
                    kind: "action".into(),
                    text: "Send the spec".into(),
                    owner: Some("Ana".into()),
                    quote: None,
                    done: false,
                },
                MeetingItem {
                    id: 2,
                    kind: "decision".into(),
                    text: "Ship on Friday".into(),
                    owner: None,
                    quote: None,
                    done: false,
                },
            ],
        }
    }

    #[test]
    fn exports_all_sections() {
        let md = markdown(&detail());
        assert!(md.starts_with("# Design review"));
        assert!(md.contains("**Language:** Spanish"));
        assert!(md.contains("**Speakers:** Ana, Speaker 2"));
        assert!(md.contains("## Your notes"));
        assert!(md.contains("Ask legal about the license."));
        assert!(md.contains("## Summary"));
        assert!(md.contains("El equipo reviso el diseno."));
        assert!(md.contains("- [ ] Send the spec - Ana"));
        assert!(md.contains("- Ship on Friday"));
        assert!(md.contains("**[0:00] Ana:** Empezamos con el diseno."));
        assert!(md.contains("**[0:04] Speaker 2:** Hay que enviar el spec."));
    }

    #[test]
    fn empty_sections_are_labelled() {
        let mut meeting = detail();
        meeting.summary = None;
        meeting.items.clear();
        let md = markdown(&meeting);
        assert!(md.contains("_Not generated yet._"));
        assert!(md.contains("_None._"));
    }

    #[test]
    fn formats_timestamps() {
        assert_eq!(timestamp(0), "0:00");
        assert_eq!(timestamp(65_000), "1:05");
        assert_eq!(timestamp(3_661_000), "1:01:01");
    }

    #[test]
    fn formats_durations() {
        assert_eq!(human_duration(600_000), "10 min");
        assert_eq!(human_duration(5_400_000), "1 h 30 min");
    }

    #[test]
    fn unknown_language_falls_back_to_code() {
        let mut meeting = detail();
        meeting.language = "xx".into();
        assert!(markdown(&meeting).contains("**Language:** xx"));
    }

    #[test]
    fn inline_matches_the_toolbar_markup() {
        assert!(inline("an *important* word").contains("<em>important</em>"));
        assert!(inline("**bold**").contains("<strong>bold</strong>"));
        assert!(inline("~~gone~~").contains("<s>gone</s>"));
        assert!(inline("`code`").contains("<code>code</code>"));
    }

    #[test]
    fn inline_links_only_http_targets() {
        let linked = inline("[site](https://example.com)");
        assert!(linked.contains("<a href=\"https://example.com\">site</a>"));
        let rejected = inline("[bad](javascript:alert(1))");
        assert!(!rejected.contains("<a "));
    }

    #[test]
    fn note_html_is_self_contained_and_escaped() {
        let note = Note {
            id: "n1".into(),
            title: "Plan".into(),
            body: "## Head\n\n- *soft* point".into(),
            created_at: "2026-01-01T00:00:00Z".into(),
            updated_at: "2026-01-01T00:00:00Z".into(),
            pinned: false,
            folder_id: None,
        };
        let html = note_html(&note);
        assert!(html.starts_with("<!doctype html>"));
        assert!(html.contains("<h2>Head</h2>"));
        assert!(html.contains("<em>soft</em>"));
        assert!(html.contains("<style>"));
        assert!(note_html(&Note {
            body: "<script>x</script>".into(),
            ..note
        })
        .contains("&lt;script&gt;"));
    }
}
