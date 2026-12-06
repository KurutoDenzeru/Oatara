//! Context for questions about meetings. Notes go to Ollama with the context
//! inline, so a local model never needs a vector database.

use serde::Serialize;

use crate::export::timestamp;
use crate::store::{MeetingDetail, SegmentHit, SummaryRow};

/// Roughly 7k tokens of context, which fits a small local model.
const MAX_CONTEXT_CHARS: usize = 28_000;
const MAX_SUMMARY_CHARS: usize = 1_200;
const MAX_MATCH_CHARS: usize = 700;

const SYSTEM: &str = "You answer questions about the user's own meeting notes. \
Use only the context below. Quote timestamps when you use a transcript line. \
If the answer is not in the notes, say that plainly. Do not invent names, dates, or facts. \
Answer in the language of the question.";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSource {
    pub meeting_id: String,
    pub title: String,
    pub start_ms: Option<i64>,
}

pub struct Context {
    pub system: String,
    pub sources: Vec<ChatSource>,
}

fn speaker(speakers: &std::collections::BTreeMap<String, String>, label: &str) -> String {
    speakers
        .get(label)
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| label.to_string())
}

/// Everything the model needs to answer about one meeting.
pub fn meeting_context(detail: &MeetingDetail) -> Context {
    let mut body = String::new();
    body.push_str(&format!(
        "# {}\nDate: {}\n\n",
        detail.title, detail.started_at
    ));
    if let Some(summary) = &detail.summary {
        if !summary.trim().is_empty() {
            body.push_str("Summary:\n");
            body.push_str(summary.trim());
            body.push_str("\n\n");
        }
    }
    if !detail.items.is_empty() {
        body.push_str("Items:\n");
        for item in &detail.items {
            let owner = item
                .owner
                .as_deref()
                .map(|value| speaker(&detail.speakers, value))
                .map(|value| format!(" ({value})"))
                .unwrap_or_default();
            body.push_str(&format!("- {}{owner}\n", item.text.trim()));
        }
        body.push('\n');
    }
    if !detail.segments.is_empty() {
        body.push_str("Transcript:\n");
        for segment in &detail.segments {
            body.push_str(&format!(
                "[{}] {}: {}\n",
                timestamp(segment.start_ms.max(0) as u64),
                speaker(&detail.speakers, &segment.speaker),
                segment.text.trim()
            ));
        }
    }

    Context {
        system: format!("{SYSTEM}\n\nContext:\n{}", cap(body)),
        sources: vec![ChatSource {
            meeting_id: detail.id.clone(),
            title: detail.title.clone(),
            start_ms: None,
        }],
    }
}

/// Recent summaries plus transcript lines that mention the question's terms.
pub fn library_context(summaries: &[SummaryRow], hits: &[SegmentHit]) -> Context {
    let mut body = String::new();
    if !summaries.is_empty() {
        body.push_str("Recent meeting notes:\n");
        for row in summaries {
            body.push_str(&format!(
                "\n## {}\n{}\n",
                row.title,
                truncate(row.summary.trim(), MAX_SUMMARY_CHARS)
            ));
        }
        body.push('\n');
    }
    if !hits.is_empty() {
        body.push_str("Transcript matches:\n");
        for hit in hits {
            body.push_str(&format!(
                "\n## {} [{}]\n{}\n",
                hit.title,
                timestamp(hit.start_ms.max(0) as u64),
                truncate(hit.text.trim(), MAX_MATCH_CHARS)
            ));
        }
    }

    let mut sources: Vec<ChatSource> = Vec::new();
    for row in summaries {
        push_source(
            &mut sources,
            ChatSource {
                meeting_id: row.id.clone(),
                title: row.title.clone(),
                start_ms: None,
            },
        );
    }
    for hit in hits {
        push_source(
            &mut sources,
            ChatSource {
                meeting_id: hit.meeting_id.clone(),
                title: hit.title.clone(),
                start_ms: Some(hit.start_ms),
            },
        );
    }

    Context {
        system: format!("{SYSTEM}\n\nContext:\n{}", cap(body)),
        sources,
    }
}

/// Words from the question worth searching in the transcript.
pub fn keywords(question: &str) -> Vec<String> {
    const STOP: &[&str] = &[
        "what", "when", "where", "which", "who", "whom", "why", "how", "did", "does", "was",
        "were", "the", "and", "for", "from", "with", "about", "this", "that", "these", "those",
        "have", "has", "had", "you", "your", "our", "their", "they", "them", "can", "could",
        "would", "should", "there", "here", "into", "over", "under", "week", "meeting", "meetings",
        "note", "notes", "say", "said", "tell", "asked",
    ];
    let mut words: Vec<String> = Vec::new();
    for raw in question.split(|c: char| !c.is_alphanumeric()) {
        let word = raw.to_lowercase();
        if word.chars().count() < 3 || STOP.contains(&word.as_str()) {
            continue;
        }
        if !words.contains(&word) {
            words.push(word);
        }
        if words.len() == 4 {
            break;
        }
    }
    words
}

/// Fuse keyword and semantic hits with reciprocal rank fusion. A chunk that
/// both retrievers found outranks one that only a single retriever found.
pub fn merge_hits(
    lexical: Vec<SegmentHit>,
    semantic: Vec<SegmentHit>,
    limit: usize,
) -> Vec<SegmentHit> {
    use std::collections::HashMap;
    const K: f32 = 60.0;

    fn fuse(scored: &mut HashMap<String, (f32, SegmentHit)>, hits: Vec<SegmentHit>) {
        for (rank, hit) in hits.into_iter().enumerate() {
            let key = format!(
                "{}:{}:{}",
                hit.meeting_id,
                hit.start_ms,
                hit.text.chars().take(48).collect::<String>()
            );
            let entry = scored.entry(key).or_insert_with(|| (0.0, hit.clone()));
            entry.0 += 1.0 / (K + rank as f32 + 1.0);
        }
    }

    let mut scored: HashMap<String, (f32, SegmentHit)> = HashMap::new();
    fuse(&mut scored, lexical);
    fuse(&mut scored, semantic);

    let mut merged: Vec<(f32, SegmentHit)> = scored.into_values().collect();
    merged.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    merged.into_iter().take(limit).map(|(_, hit)| hit).collect()
}

/// A short, stable title for a conversation from its first question.
pub fn title(question: &str) -> String {
    const FILLER: &[&str] = &["show", "some", "please", "give", "tell"];
    let mut words = keywords(question);
    words.retain(|word| !FILLER.contains(&word.as_str()));
    let text = if words.len() >= 2 {
        words.join(" ")
    } else {
        question
            .split_whitespace()
            .take(6)
            .collect::<Vec<_>>()
            .join(" ")
    };
    let mut text = text
        .trim_matches(|c: char| c.is_ascii_punctuation())
        .to_string();
    if text.chars().count() > 48 {
        text = text.chars().take(48).collect();
    }
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => "New chat".into(),
    }
}

fn push_source(sources: &mut Vec<ChatSource>, source: ChatSource) {
    let exists = sources
        .iter()
        .any(|entry| entry.meeting_id == source.meeting_id && entry.start_ms == source.start_ms);
    if !exists && sources.len() < 12 {
        sources.push(source);
    }
}

fn truncate(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max).collect();
    out.push('…');
    out
}

/// Keep the start and the end; the middle of a long transcript is the least
/// useful part for a question.
fn cap(text: String) -> String {
    if text.chars().count() <= MAX_CONTEXT_CHARS {
        return text;
    }
    let head: String = text.chars().take(MAX_CONTEXT_CHARS / 2).collect();
    let tail: String = text
        .chars()
        .rev()
        .take(MAX_CONTEXT_CHARS / 2)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    format!("{head}\n…\n{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{MeetingItem, TranscriptSegment};
    use std::collections::BTreeMap;

    fn detail() -> MeetingDetail {
        let mut speakers = BTreeMap::new();
        speakers.insert("Speaker 1".to_string(), "Ana".to_string());
        MeetingDetail {
            folder_id: None,
            id: "m1".into(),
            title: "Design review".into(),
            started_at: "2026-01-10T10:00:00Z".into(),
            ended_at: None,
            duration_ms: 600_000,
            language: "en".into(),
            model: None,
            status: "ready".into(),
            summary: Some("The team agreed to ship.".into()),
            enhanced_summary: None,
            error: None,
            app: None,
            user_notes: String::new(),
            speakers,
            audio_present: true,
            can_recover: false,
            segments: vec![TranscriptSegment {
                index: 0,
                start_ms: 65_000,
                end_ms: 70_000,
                speaker: "Speaker 1".into(),
                text: "I will send the spec.".into(),
            }],
            items: vec![MeetingItem {
                id: 1,
                kind: "action".into(),
                text: "Send the spec".into(),
                owner: Some("Speaker 1".into()),
                quote: None,
                done: false,
            }],
        }
    }

    #[test]
    fn merge_prefers_a_hit_found_by_both() {
        let lexical = vec![
            SegmentHit {
                meeting_id: "m1".into(),
                title: "Budget".into(),
                start_ms: 0,
                text: "We agreed on the budget.".into(),
            },
            SegmentHit {
                meeting_id: "m2".into(),
                title: "Hiring".into(),
                start_ms: 0,
                text: "Two open roles.".into(),
            },
        ];
        let semantic = vec![
            SegmentHit {
                meeting_id: "m2".into(),
                title: "Hiring".into(),
                start_ms: 30_000,
                text: "The budget covers one hire.".into(),
            },
            SegmentHit {
                meeting_id: "m1".into(),
                title: "Budget".into(),
                start_ms: 0,
                text: "We agreed on the budget.".into(),
            },
        ];
        let merged = merge_hits(lexical, semantic, 3);
        assert_eq!(merged.len(), 3);
        assert_eq!(merged[0].meeting_id, "m1");
    }

    #[test]
    fn titles_stay_short() {
        assert_eq!(title("Yea"), "Yea");
        assert_eq!(
            title("Can you show us a recent topic here and show some graphs about it"),
            "Recent topic"
        );
        assert_eq!(title("   "), "New chat");
        assert!(
            title("What did we decide about the launch?")
                .chars()
                .count()
                <= 48
        );
    }

    #[test]
    fn meeting_context_uses_names_and_times() {
        let context = meeting_context(&detail());
        assert!(context.system.contains("Ana"));
        assert!(context.system.contains("[1:05] Ana: I will send the spec."));
        assert!(context.system.contains("Send the spec (Ana)"));
        assert_eq!(context.sources.len(), 1);
        assert_eq!(context.sources[0].meeting_id, "m1");
    }

    #[test]
    fn library_context_lists_sources() {
        let summaries = vec![SummaryRow {
            id: "m1".into(),
            title: "Design review".into(),
            summary: "Ship on Friday.".into(),
        }];
        let hits = vec![SegmentHit {
            meeting_id: "m2".into(),
            title: "Budget".into(),
            start_ms: 30_000,
            text: "We cut the tooling budget.".into(),
        }];
        let context = library_context(&summaries, &hits);
        assert!(context.system.contains("Ship on Friday."));
        assert!(context.system.contains("[0:30]"));
        assert_eq!(context.sources.len(), 2);
        assert_eq!(context.sources[1].start_ms, Some(30_000));
    }

    #[test]
    fn long_context_keeps_both_ends() {
        let mut meeting = detail();
        meeting.segments = vec![TranscriptSegment {
            index: 0,
            start_ms: 0,
            end_ms: 1_000,
            speaker: "Speaker 1".into(),
            text: "x".repeat(MAX_CONTEXT_CHARS + 5_000),
        }];
        let context = meeting_context(&meeting);
        assert!(context.system.chars().count() < MAX_CONTEXT_CHARS + 2_000);
        assert!(context.system.contains('…'));
    }

    #[test]
    fn keywords_drop_common_words() {
        assert_eq!(
            keywords("What did we decide about the launch date?"),
            vec!["decide", "launch", "date"]
        );
        assert!(keywords("what did we say").is_empty());
    }
}
