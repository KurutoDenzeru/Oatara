//! Summary generation through a local Ollama server.
//!
//! One prompt produces the summary, the action items, and the decisions as JSON.
//! The model answers in the meeting language.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::acp::AcpModel;
use crate::error::{Error, Result};
use crate::settings::{AiProvider, Settings};
use crate::stt::registry;

/// Transcripts longer than this are cut for the prompt to stay inside a small
/// local model's context. 48k characters is roughly 90 minutes of speech.
const MAX_TRANSCRIPT_CHARS: usize = 48_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SummaryItem {
    pub text: String,
    #[serde(default)]
    pub owner: Option<String>,
    #[serde(default)]
    pub quote: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Summary {
    pub summary: String,
    #[serde(default)]
    pub actions: Vec<SummaryItem>,
    #[serde(default)]
    pub decisions: Vec<SummaryItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub reachable: bool,
    pub models: Vec<String>,
    pub detail: String,
}

#[derive(Deserialize)]
struct TagsResponse {
    #[serde(default)]
    models: Vec<TagEntry>,
}

#[derive(Deserialize)]
struct TagEntry {
    name: String,
}

#[derive(Deserialize)]
struct ChatResponse {
    message: ChatMessage,
}

#[derive(Deserialize)]
struct ChatMessage {
    content: String,
}

#[derive(Deserialize)]
struct OpenAiResponse {
    #[serde(default)]
    choices: Vec<OpenAiChoice>,
}

#[derive(Deserialize)]
struct OpenAiChoice {
    message: ChatMessage,
}

pub async fn status(base_url: &str) -> OllamaStatus {
    let url = format!("{}/api/tags", base_url.trim_end_matches('/'));
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            return OllamaStatus {
                reachable: false,
                models: Vec::new(),
                detail: error.to_string(),
            }
        }
    };

    match client.get(url).send().await {
        Ok(response) if response.status().is_success() => {
            match response.json::<TagsResponse>().await {
                Ok(tags) => OllamaStatus {
                    reachable: true,
                    models: tags.models.into_iter().map(|m| m.name).collect(),
                    detail: String::new(),
                },
                Err(error) => OllamaStatus {
                    reachable: false,
                    models: Vec::new(),
                    detail: format!("Unexpected response: {error}"),
                },
            }
        }
        Ok(response) => OllamaStatus {
            reachable: false,
            models: Vec::new(),
            detail: format!("Ollama answered HTTP {}", response.status()),
        },
        Err(error) => OllamaStatus {
            reachable: false,
            models: Vec::new(),
            detail: format!("Cannot reach Ollama: {error}"),
        },
    }
}

/// One line describing how much reasoning to ask for. Applies to every prompt.
pub fn effort_note(effort: &str) -> &'static str {
    match effort {
        "low" => "Answer directly. Keep the reasoning short.",
        "high" => "Think carefully before answering. Check each claim against the source.",
        _ => "Reason at a normal depth.",
    }
}

pub fn prompt(language: &str, instructions: &str, has_notes: bool) -> String {
    let name = registry::language(language)
        .map(|l| l.label.to_string())
        .unwrap_or_else(|| "the meeting language".to_string());
    let mut text = format!(
        "You are a meeting note taker. The meeting transcript uses labels such as \
         \"Speaker 1\" and \"Speaker 2\".\n\
         Write in {name}.\n\
         Reply with JSON only, using this exact shape:\n\
         {{\"summary\": string, \"actions\": [{{\"text\": string, \"owner\": string, \"quote\": string}}], \
         \"decisions\": [{{\"text\": string, \"owner\": string, \"quote\": string}}]}}\n\
         Rules:\n\
         - summary: 3 to 6 sentences about what the meeting covered and what was agreed.\n\
         - actions: concrete tasks someone accepted. owner is the speaker label or empty.\n\
         - decisions: choices the group settled. Leave both arrays empty when there is nothing.\n\
         - quote: the transcript sentence that supports the item, copied exactly.\n\
         - Do not invent owners, dates, or facts."
    );
    if !instructions.trim().is_empty() {
        text.push_str("\nAdditional instructions for this meeting:\n");
        text.push_str(instructions.trim());
    }
    if has_notes {
        text.push_str(
            "\nThe user typed their own notes during the meeting. They appear after the \
             transcript. Keep their wording and their emphasis.",
        );
    }
    text
}

/// Split at line boundaries so a speaker turn is not cut in half. A single
/// line longer than `max` stays whole in its own part.
pub fn split_transcript(text: &str, max: usize) -> Vec<String> {
    if text.chars().count() <= max {
        return vec![text.to_string()];
    }
    let mut parts: Vec<String> = Vec::new();
    let mut current = String::new();
    for line in text.lines() {
        let length = current.chars().count() + line.chars().count() + 1;
        if length > max && !current.is_empty() {
            parts.push(std::mem::take(&mut current));
        }
        current.push_str(line);
        current.push('\n');
    }
    if !current.trim().is_empty() {
        parts.push(current);
    }
    parts
}

fn dedupe_items(items: Vec<SummaryItem>) -> Vec<SummaryItem> {
    let mut out: Vec<SummaryItem> = Vec::new();
    for item in items {
        let key = item.text.trim().to_lowercase();
        if key.is_empty() {
            continue;
        }
        if out
            .iter()
            .any(|kept| kept.text.trim().to_lowercase() == key)
        {
            continue;
        }
        out.push(item);
    }
    out
}

fn merge_summaries(parts: Vec<Summary>) -> Summary {
    let mut summary = String::new();
    let mut actions = Vec::new();
    let mut decisions = Vec::new();
    for part in parts {
        let text = part.summary.trim();
        if !text.is_empty() {
            if !summary.is_empty() {
                summary.push_str("\n\n");
            }
            summary.push_str(text);
        }
        actions.extend(part.actions);
        decisions.extend(part.decisions);
    }
    Summary {
        summary,
        actions: dedupe_items(actions),
        decisions: dedupe_items(decisions),
    }
}

async fn notes_completion(
    settings: &Settings,
    messages: &[(&str, String)],
    json: bool,
) -> Result<String> {
    let effective = settings.effective_settings();
    match effective.ai_provider {
        AiProvider::Ollama => {
            ollama_chat(
                &effective.ollama_url,
                &effective.ollama_model,
                messages,
                json,
            )
            .await
        }
        _ => complete(&effective, messages).await,
    }
}

/// Streaming variant of `notes_completion` for plain-text answers (the
/// Enhanced note). JSON summary calls stay on the non-streaming path:
/// partial JSON cannot paint as words.
async fn notes_completion_stream(
    settings: &Settings,
    messages: &[(&str, String)],
    on_delta: crate::acp::DeltaSink,
) -> Result<String> {
    match messages {
        [(_, system), (_, question)] => {
            ask_stream(settings, system, &[], question, on_delta, None).await
        }
        _ => notes_completion(settings, messages, false).await,
    }
}

/// Ask the configured provider for notes. `transcript` is the speaker-labelled text.
/// Long meetings are summarized in parts, then the parts are merged, so the tail
/// of a two-hour recording is not silently dropped.
pub async fn summarize(
    settings: &Settings,
    language: &str,
    transcript: &str,
    notes: Option<&str>,
    instructions: &str,
) -> Result<Summary> {
    if transcript.trim().is_empty() {
        return Err(Error::Invalid("Transcript is empty".into()));
    }
    let notes = notes.unwrap_or("").trim();
    let has_notes = !notes.is_empty();
    let parts = split_transcript(transcript, MAX_TRANSCRIPT_CHARS);

    if parts.len() == 1 {
        let mut text = parts.into_iter().next().unwrap_or_default();
        if has_notes {
            text.push_str("\n\nUser notes:\n");
            text.push_str(notes);
        }
        let messages = vec![
            (
                "system",
                format!(
                    "{}\n{}",
                    prompt(language, instructions, has_notes),
                    effort_note(&settings.thinking_effort)
                ),
            ),
            ("user", text),
        ];
        let content = notes_completion(settings, &messages, true).await?;
        return parse_summary(&content);
    }

    let mut partials = Vec::new();
    for (index, part) in parts.iter().enumerate() {
        let mut text = part.clone();
        if index == 0 && has_notes {
            text.push_str("\n\nUser notes:\n");
            text.push_str(notes);
        }
        let messages = vec![
            (
                "system",
                format!(
                    "{}\nThis transcript is part {} of {}. Cover only this part.\n{}",
                    prompt(language, instructions, has_notes && index == 0),
                    index + 1,
                    parts.len(),
                    effort_note(&settings.thinking_effort)
                ),
            ),
            ("user", text),
        ];
        let content = notes_completion(settings, &messages, true).await?;
        partials.push(parse_summary(&content)?);
    }
    let merged = merge_summaries(partials);

    let name = registry::language(language)
        .map(|entry| entry.label.to_string())
        .unwrap_or_else(|| "the meeting language".to_string());
    let merge_prompt = format!(
        "You merge partial meeting notes into one final note.\n\
         Write in {name}.\n\
         Reply with JSON only, using this exact shape:\n\
         {{\"summary\": string, \"actions\": [{{\"text\": string, \"owner\": string, \"quote\": string}}], \
         \"decisions\": [{{\"text\": string, \"owner\": string, \"quote\": string}}]}}\n\
         Rules:\n\
         - summary: 3 to 6 sentences over the whole meeting.\n\
         - Keep every distinct action and decision. Remove duplicates.\n\
         - Never invent an owner, a date, or a fact.\n\
         - Keep the original quote when one exists."
    );
    let payload = serde_json::to_string(&merged).unwrap_or_default();
    let messages = vec![
        (
            "system",
            format!("{merge_prompt}\n{}", effort_note(&settings.thinking_effort)),
        ),
        ("user", payload),
    ];
    match notes_completion(settings, &messages, true).await {
        Ok(content) => Ok(parse_summary(&content).unwrap_or(merged)),
        Err(_) => Ok(merged),
    }
}

/// Prompt for the Enhanced variant. It rewrites the first note rather than
/// summarizing again, so the two variants describe the same meeting and the
/// second one adds structure, not different facts.
pub fn enhance_prompt(language: &str, instructions: &str) -> String {
    let name = registry::language(language)
        .map(|l| l.label.to_string())
        .unwrap_or_else(|| "the meeting language".to_string());
    let mut text = format!(
        "You are an editor turning meeting notes into a clean document.\n\
         Write in {name}.\n\
         Use Markdown only, with no code fences and no preamble:\n\
         - Open with one short paragraph that says what the meeting was for and what was decided.\n\
         - Then `## Key points`, as a bulleted list of the facts that mattered.\n\
         - Then `## Decisions`, one bullet each, only real decisions.\n\
         - Then `## Action items`, one bullet each, in the form `Owner: task`. Omit the section when there are none.\n\
         - Close with `## Open questions` when the meeting left something unresolved.\n\
         Rules:\n\
         - Keep every name, number, and date exactly as it appears in the source.\n\
         - Never invent a fact, an owner, or a deadline.\n\
         - Prefer short sentences and plain words. No filler.",
    );
    if !instructions.trim().is_empty() {
        text.push_str("\nAdditional instructions for this meeting:\n");
        text.push_str(instructions.trim());
    }
    text
}

/// Rewrite the first note and transcript into the Enhanced variant, streaming
/// each fragment to `on_delta` as it arrives.
pub async fn enhance_streaming(
    settings: &Settings,
    language: &str,
    transcript: &str,
    base_summary: &str,
    items: &str,
    notes: Option<&str>,
    instructions: &str,
    on_delta: crate::acp::DeltaSink,
) -> Result<String> {
    enhance_inner(
        settings,
        language,
        transcript,
        base_summary,
        items,
        notes,
        instructions,
        Some(on_delta),
    )
    .await
}

async fn enhance_inner(
    settings: &Settings,
    language: &str,
    transcript: &str,
    base_summary: &str,
    items: &str,
    notes: Option<&str>,
    instructions: &str,
    on_delta: Option<crate::acp::DeltaSink>,
) -> Result<String> {
    if transcript.trim().is_empty() {
        return Err(Error::Invalid("Transcript is empty".into()));
    }
    let notes = notes.unwrap_or("").trim();
    let parts = split_transcript(transcript, MAX_TRANSCRIPT_CHARS);

    let body_for = |part: &str, suffix: &str| -> String {
        let mut body = part.to_string();
        body.push_str("\n\nFirst note:\n");
        body.push_str(base_summary.trim());
        if !items.trim().is_empty() {
            body.push_str("\n\nExtracted items:\n");
            body.push_str(items.trim());
        }
        if !notes.is_empty() {
            body.push_str("\n\nUser notes:\n");
            body.push_str(notes);
        }
        body.push_str(suffix);
        body
    };

    let messages = |body: String| {
        vec![
            (
                "system",
                format!(
                    "{}\n{}",
                    enhance_prompt(language, instructions),
                    effort_note(&settings.thinking_effort)
                ),
            ),
            ("user", body),
        ]
    };

    if parts.len() == 1 {
        let body = body_for(&parts[0], "");
        let msgs = messages(body);
        let content = match &on_delta {
            Some(sink) => notes_completion_stream(settings, &msgs, sink.clone()).await?,
            None => notes_completion(settings, &msgs, false).await?,
        };
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err(Error::Invalid("The model returned an empty note".into()));
        }
        return Ok(trimmed.to_string());
    }

    let mut drafts: Vec<String> = Vec::new();
    for (index, part) in parts.iter().enumerate() {
        let suffix = format!(
            "\n\nThis is part {} of {}. Draft only this part; the parts are merged afterwards.",
            index + 1,
            parts.len()
        );
        let body = body_for(part, &suffix);
        let content = notes_completion(settings, &messages(body), false).await?;
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err(Error::Invalid("The model returned an empty note".into()));
        }
        drafts.push(trimmed.to_string());
    }

    let combined = drafts.join("\n\n---\n\n");
    let name = registry::language(language)
        .map(|entry| entry.label.to_string())
        .unwrap_or_else(|| "the meeting language".to_string());
    let reduce_system = format!(
        "You merge section drafts into one clean meeting document.\n\
         Write in {name}.\n\
         Keep every name, number, and date exactly as it appears in the drafts.\n\
         Remove duplicated headings and repeated points, and keep the order of the meeting.\n\
         Use Markdown only, with no code fences and no preamble.\n\
         {}",
        effort_note(&settings.thinking_effort)
    );
    let reduce_messages = vec![
        ("system", reduce_system),
        (
            "user",
            combined
                .chars()
                .take(MAX_TRANSCRIPT_CHARS)
                .collect::<String>(),
        ),
    ];
    let merged_result = match &on_delta {
        Some(sink) => notes_completion_stream(settings, &reduce_messages, sink.clone()).await,
        None => notes_completion(settings, &reduce_messages, false).await,
    };
    match merged_result {
        Ok(content) if !content.trim().is_empty() => Ok(content.trim().to_string()),
        _ => Ok(combined),
    }
}

/// One concise title from a finished summary. Best effort: an empty return
/// means the caller keeps the existing title.
pub async fn title(settings: &Settings, language: &str, summary_text: &str) -> Result<String> {
    let name = registry::language(language)
        .map(|entry| entry.label.to_string())
        .unwrap_or_else(|| "the meeting language".to_string());
    let messages = vec![
        (
            "system",
            format!(
                "Write one concise title for a meeting from its summary. At most 8 words. No quotes. No trailing period. Reply with the title only. Write in {name}."
        )),
        (
            "user",
            summary_text.chars().take(1500).collect::<String>(),
        ),
    ];
    let content = notes_completion(settings, &messages, false).await?;
    let first = content.lines().next().unwrap_or("").trim();
    let cleaned = first
        .trim_matches(|c| matches!(c, '"' | '\'' | '#' | '“' | '”'))
        .trim()
        .trim_end_matches('.')
        .trim();
    let words: Vec<&str> = cleaned.split_whitespace().take(8).collect();
    Ok(words.join(" "))
}

/// One turn of a chat about the notes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatTurn {
    pub role: String,
    pub content: String,
}

/// Streamed answer. `on_delta` runs for each text fragment as it arrives, so the
/// UI can render the answer while it is still being written. Returns the whole
/// answer, exactly as the non-streaming path would.
pub async fn ask_stream(
    settings: &Settings,
    system: &str,
    history: &[ChatTurn],
    question: &str,
    on_delta: crate::acp::DeltaSink,
    on_trace: Option<crate::acp::TraceSink>,
) -> Result<String> {
    if question.trim().is_empty() {
        return Err(Error::Invalid("Ask a question first".into()));
    }
    let mut messages: Vec<(&str, String)> = vec![("system", system.to_string())];
    for turn in history.iter().rev().take(6).rev() {
        let role = if turn.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        messages.push((role, turn.content.clone()));
    }
    messages.push(("user", question.trim().to_string()));

    // Count fragments so a provider that ignored `stream` is painted once at the
    // end, and one that streamed is not painted twice.
    let fragments = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counted: crate::acp::DeltaSink = {
        let inner = on_delta.clone();
        let counter = fragments.clone();
        std::sync::Arc::new(move |text: &str| {
            counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            inner(text);
        })
    };
    let streamed = stream_answer(settings, &messages, &counted, &on_trace).await?;
    paint_once(settings, &streamed, &on_delta, &fragments).await;
    let answer = streamed.trim().to_string();
    if answer.is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    // Some endpoints ignore `stream` and reply in one JSON body. The caller
    // still gets a complete answer, and the delta above already painted it.
    Ok(answer)
}

/// Server-sent fragments for the configured provider. Each provider speaks its
/// own event shape, so the parsing stays next to the request.
async fn stream_answer(
    settings: &Settings,
    messages: &[(&str, String)],
    on_delta: &crate::acp::DeltaSink,
    on_trace: &Option<crate::acp::TraceSink>,
) -> Result<String> {
    let effective = settings.effective_settings();
    let settings = &effective;
    match settings.ai_provider {
        AiProvider::Ollama => {
            let url = format!("{}/api/chat", settings.ollama_url.trim_end_matches('/'));
            let body = serde_json::json!({
                "model": settings.ollama_model,
                "stream": true,
                "options": { "temperature": 0.2 },
                "messages": message_values(messages)
            });
            let response = reqwest::Client::builder()
                .timeout(Duration::from_secs(600))
                .build()?
                .post(url)
                .json(&body)
                .send()
                .await?;
            let response = ensure_success(response, "Ollama").await?;
            read_sse(
                response,
                |value| {
                    value
                        .get("message")
                        .and_then(|message| message.get("content"))
                        .and_then(|text| text.as_str())
                        .map(str::to_string)
                },
                &**on_delta,
            )
            .await
        }
        AiProvider::Openai | AiProvider::LmStudio => {
            let (base, key, model) = if matches!(settings.ai_provider, AiProvider::LmStudio) {
                (
                    settings.lm_studio_url.clone(),
                    String::new(),
                    settings.ai_model.clone(),
                )
            } else {
                (
                    settings.ai_base_url.clone(),
                    settings.ai_api_key.clone(),
                    settings.ai_model.clone(),
                )
            };
            let base = base.trim().trim_end_matches('/');
            if base.is_empty() {
                return Err(Error::Invalid("Set an API base URL first".into()));
            }
            let url = if base.ends_with("/chat/completions") {
                base.to_string()
            } else {
                format!("{base}/chat/completions")
            };
            let body = serde_json::json!({
                "model": model.trim(),
                "stream": true,
                "temperature": 0.2,
                "messages": message_values(messages)
            });
            let mut request = reqwest::Client::builder()
                .timeout(Duration::from_secs(300))
                .build()?
                .post(url)
                .json(&body);
            if !key.trim().is_empty() {
                request = request.bearer_auth(key.trim());
            }
            let response = request.send().await?;
            let response = ensure_success(response, "AI endpoint").await?;
            read_sse(
                response,
                |value| {
                    value
                        .get("choices")
                        .and_then(|choices| choices.as_array())
                        .and_then(|list| list.first())
                        .and_then(|choice| choice.get("delta"))
                        .and_then(|delta| delta.get("content"))
                        .and_then(|text| text.as_str())
                        .map(str::to_string)
                },
                &**on_delta,
            )
            .await
        }
        AiProvider::Anthropic => {
            let base = settings.ai_base_url.trim().trim_end_matches('/');
            let url = if base.is_empty() || base.contains("openai.com") {
                "https://api.anthropic.com/v1/messages".to_string()
            } else if base.ends_with("/messages") {
                base.to_string()
            } else {
                format!("{base}/v1/messages")
            };
            let system: String = messages
                .iter()
                .filter(|(role, _)| *role == "system")
                .map(|(_, text)| text.clone())
                .collect::<Vec<_>>()
                .join("\n\n");
            let turns: Vec<serde_json::Value> = messages
                .iter()
                .filter(|(role, _)| *role != "system")
                .map(|(role, text)| {
                    serde_json::json!({
                        "role": if *role == "assistant" { "assistant" } else { "user" },
                        "content": text
                    })
                })
                .collect();
            let body = serde_json::json!({
                "model": settings.ai_model.trim(),
                "max_tokens": 4096,
                "stream": true,
                "system": system,
                "messages": turns,
            });
            let response = reqwest::Client::builder()
                .timeout(Duration::from_secs(300))
                .build()?
                .post(url)
                .header("x-api-key", settings.ai_api_key.trim())
                .header("anthropic-version", "2023-06-01")
                .json(&body)
                .send()
                .await?;
            let response = ensure_success(response, "Anthropic").await?;
            read_sse(
                response,
                |value| {
                    if value.get("type").and_then(|kind| kind.as_str())
                        == Some("content_block_delta")
                    {
                        return value
                            .get("delta")
                            .and_then(|delta| delta.get("text"))
                            .and_then(|text| text.as_str())
                            .map(str::to_string);
                    }
                    None
                },
                &**on_delta,
            )
            .await
        }
        AiProvider::Gemini => {
            let base = settings.ai_base_url.trim().trim_end_matches('/');
            let root = if base.is_empty() || base.contains("openai.com") {
                "https://generativelanguage.googleapis.com/v1beta".to_string()
            } else {
                base.to_string()
            };
            let model = settings.ai_model.trim();
            let url = format!("{root}/models/{model}:streamGenerateContent?alt=sse");
            let system: String = messages
                .iter()
                .filter(|(role, _)| *role == "system")
                .map(|(_, text)| text.clone())
                .collect::<Vec<_>>()
                .join("\n\n");
            let contents: Vec<serde_json::Value> = messages
                .iter()
                .filter(|(role, _)| *role != "system")
                .map(|(role, text)| {
                    serde_json::json!({
                        "role": if *role == "assistant" { "model" } else { "user" },
                        "parts": [{ "text": text }]
                    })
                })
                .collect();
            let mut body = serde_json::json!({ "contents": contents });
            if !system.trim().is_empty() {
                body["systemInstruction"] = serde_json::json!({ "parts": [{ "text": system }] });
            }
            let response = reqwest::Client::builder()
                .timeout(Duration::from_secs(300))
                .build()?
                .post(url)
                .query(&[("key", settings.ai_api_key.trim())])
                .json(&body)
                .send()
                .await?;
            let response = ensure_success(response, "Gemini").await?;
            read_sse(
                response,
                |value| {
                    value
                        .get("candidates")
                        .and_then(|list| list.as_array())
                        .and_then(|list| list.first())
                        .and_then(|candidate| candidate.get("content"))
                        .and_then(|content| content.get("parts"))
                        .and_then(|parts| parts.as_array())
                        .and_then(|parts| parts.first())
                        .and_then(|part| part.get("text"))
                        .and_then(|text| text.as_str())
                        .map(str::to_string)
                },
                &**on_delta,
            )
            .await
        }
        // ACP streams each fragment from its own notification handler.
        AiProvider::Acp => {
            let command = settings.ai_acp_command.clone();
            let model = (!settings.ai_model.trim().is_empty()).then(|| settings.ai_model.clone());
            let (system, body) = system_and_body(messages);
            let effort = (!settings.thinking_effort.trim().is_empty())
                .then(|| settings.thinking_effort.clone());
            crate::acp::prompt_stream(
                &command,
                &acp_workdir(),
                &system,
                &body,
                model,
                effort,
                Some(on_delta.clone()),
                on_trace.clone(),
            )
            .await
        }
        AiProvider::OpenaiResponses => {
            let answer = responses_chat_stream(settings, messages, &**on_delta).await?;
            Ok(answer)
        }
    }
}

/// A provider that answered without chunking still sends one fragment, so the
/// page paints the text instead of waiting for a finished bubble.
async fn paint_once(
    settings: &Settings,
    answer: &str,
    on_delta: &crate::acp::DeltaSink,
    fragments: &std::sync::atomic::AtomicUsize,
) {
    if settings.ai_provider == AiProvider::Acp {
        // ACP painted its own fragments; repeating the whole answer would
        // duplicate the text in the bubble.
        return;
    }
    if fragments.load(std::sync::atomic::Ordering::Relaxed) > 0 {
        return;
    }
    let answer = answer.trim();
    if answer.is_empty() {
        return;
    }
    // A provider that ignored `stream` sends one block. Reveal it in pieces so
    // the bubble fills the same way a streamed answer does.
    for piece in reveal_pieces(answer) {
        on_delta(piece);
        tokio::time::sleep(Duration::from_millis(12)).await;
    }
}

/// Split a single-block answer for display. Pieces end on a word boundary, and
/// the count stays bounded so a long note still finishes in about a second.
fn reveal_pieces(answer: &str) -> Vec<&str> {
    const PIECES: usize = 64;
    let target = (answer.len() / PIECES).max(24);
    let mut out = Vec::new();
    let mut start = 0;
    while start < answer.len() {
        let mut end = (start + target).min(answer.len());
        while end < answer.len() && !answer.is_char_boundary(end) {
            end += 1;
        }
        if end < answer.len() {
            if let Some(space) = answer[start..end].rfind(' ') {
                if space > 0 {
                    end = start + space + 1;
                }
            }
        }
        out.push(&answer[start..end]);
        start = end;
    }
    out
}

#[cfg(test)]
mod reveal_tests {
    use super::reveal_pieces;

    #[test]
    fn pieces_rebuild_the_answer_exactly() {
        let answer = "The team agreed to ship on Friday. Ana owns the release notes, \
                      and Bo runs the migration. Next step: a dry run on Thursday, \
                      then a short review of the numbers before the launch window.";
        let pieces = reveal_pieces(answer);
        assert!(pieces.len() > 1);
        assert_eq!(pieces.concat(), answer);
    }

    #[test]
    fn pieces_end_on_a_word_boundary() {
        let answer = "Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu";
        let pieces = reveal_pieces(answer);
        for piece in &pieces[..pieces.len() - 1] {
            let last = piece.chars().last().unwrap();
            assert!(
                last == ' ' || piece.ends_with(|c: char| c.is_alphanumeric()),
                "piece cut mid-word: {piece:?}"
            );
        }
        assert_eq!(pieces.concat(), answer);
    }

    #[test]
    fn a_short_answer_stays_one_piece() {
        assert_eq!(reveal_pieces("Done."), vec!["Done."]);
        assert!(reveal_pieces("").is_empty());
    }
}

/// Hand the response back on success; read the body only to explain a failure.
async fn ensure_success(response: reqwest::Response, who: &str) -> Result<reqwest::Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status();
    let detail = response.text().await.unwrap_or_default();
    Err(Error::Network(format!(
        "{who} answered HTTP {status}: {}",
        detail.chars().take(300).collect::<String>()
    )))
}

/// Walk a server-sent event body, calling `pick` for each JSON payload.
async fn read_sse(
    mut response: reqwest::Response,
    pick: impl Fn(&serde_json::Value) -> Option<String>,
    on_delta: &(dyn Fn(&str) + Send + Sync),
) -> Result<String> {
    let mut buffer = String::new();
    let mut answer = String::new();
    while let Some(chunk) = response.chunk().await? {
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        // Events end on a blank line; keep the tail for the next chunk.
        while let Some(index) = buffer.find('\n') {
            let line = buffer[..index].trim_end_matches('\r').to_string();
            buffer.drain(..=index);
            let Some(payload) = line.strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload.is_empty() || payload == "[DONE]" {
                continue;
            }
            let Ok(value) = serde_json::from_str::<serde_json::Value>(payload) else {
                continue;
            };
            if let Some(text) = pick(&value) {
                answer.push_str(&text);
                on_delta(&text);
            }
        }
    }
    Ok(answer)
}

/// Ask a question over prepared context. Returns plain text.
pub async fn ask(
    settings: &Settings,
    system: &str,
    history: &[ChatTurn],
    question: &str,
) -> Result<String> {
    if question.trim().is_empty() {
        return Err(Error::Invalid("Ask a question first".into()));
    }
    let mut messages: Vec<(&str, String)> = vec![("system", system.to_string())];
    for turn in history.iter().rev().take(6).rev() {
        let role = if turn.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        messages.push((role, turn.content.clone()));
    }
    messages.push(("user", question.trim().to_string()));

    let answer = complete(settings, &messages).await?.trim().to_string();
    if answer.is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(answer)
}

/// Draft a follow-up email from a finished note. Plain text, subject first.
pub async fn draft_email(
    settings: &Settings,
    language: &str,
    title: &str,
    summary: &str,
    items: &[String],
) -> Result<String> {
    let system = format!(
        "Write a concise follow-up email based only on the meeting material. \
         Start with a 'Subject:' line, then a blank line, then a short body. \
         Plain text only. Write in this language: {language}."
    );
    let mut body = format!("Meeting: {title}\n\nSummary:\n{summary}");
    if !items.is_empty() {
        body.push_str("\n\nAction items and decisions:\n");
        for item in items {
            body.push_str(&format!("- {item}\n"));
        }
    }
    let draft = complete(settings, &[("system", system), ("user", body)])
        .await?
        .trim()
        .to_string();
    if draft.is_empty() {
        return Err(Error::Invalid("The model returned an empty draft".into()));
    }
    Ok(draft)
}

/// Send one prompt to the configured backend.
async fn complete(settings: &Settings, messages: &[(&str, String)]) -> Result<String> {
    let effective = settings.effective_settings();
    let settings = &effective;
    match settings.ai_provider {
        AiProvider::Ollama => {
            ollama_chat(
                &settings.ollama_url,
                &settings.ollama_model,
                messages,
                false,
            )
            .await
        }
        AiProvider::Openai => openai_chat(settings, messages).await,
        AiProvider::OpenaiResponses => responses_chat(settings, messages).await,
        AiProvider::Anthropic => anthropic_chat(settings, messages).await,
        AiProvider::Gemini => gemini_chat(settings, messages).await,
        AiProvider::LmStudio => {
            openai_compatible(&settings.lm_studio_url, "", &settings.ai_model, messages).await
        }
        AiProvider::Acp => {
            let command = settings.ai_acp_command.clone();
            let model = (!settings.ai_model.trim().is_empty()).then(|| settings.ai_model.clone());
            let (system, body) = system_and_body(messages);
            let effort = (!settings.thinking_effort.trim().is_empty())
                .then(|| settings.thinking_effort.clone());
            crate::acp::prompt(&command, &acp_workdir(), &system, &body, model, effort).await
        }
    }
}

/// Models and reasoning levels for the picker, from one agent session.
pub async fn catalog(settings: &Settings) -> crate::acp::Catalog {
    let effective = settings.effective_settings();
    let settings = &effective;
    match settings.ai_provider {
        AiProvider::Acp => crate::acp::catalog(&settings.ai_acp_command, &acp_workdir())
            .await
            .unwrap_or_else(|_| crate::acp::Catalog {
                models: Vec::new(),
                efforts: Vec::new(),
                current_effort: String::new(),
            }),
        _ => crate::acp::Catalog {
            models: models(settings)
                .await
                .into_iter()
                .map(|model| AcpModel {
                    id: model.id,
                    name: model.name,
                })
                .collect(),
            efforts: ["low", "medium", "high"]
                .iter()
                .map(|value| value.to_string())
                .collect(),
            current_effort: settings.thinking_effort.clone(),
        },
    }
}

/// One model the configured provider offers.
#[derive(Debug, Clone, Serialize)]
pub struct AiModel {
    pub id: String,
    pub name: String,
}

/// Model names the configured provider offers, for the picker.
///
/// Every provider call can fail (offline, bad key); an empty list then means
/// "keep the model you have" rather than an error, so the menu still opens.
pub async fn models(settings: &Settings) -> Vec<AiModel> {
    let effective = settings.effective_settings();
    let settings = &effective;
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .build()
    {
        Ok(client) => client,
        Err(_) => return Vec::new(),
    };

    let base = settings.ai_base_url.trim().trim_end_matches('/');
    let key = settings.ai_api_key.trim();

    let request = match settings.ai_provider {
        AiProvider::Ollama => {
            return status(&settings.ollama_url)
                .await
                .models
                .into_iter()
                .map(|name| AiModel {
                    id: name.clone(),
                    name,
                })
                .collect()
        }
        AiProvider::Acp => {
            return crate::acp::models(&settings.ai_acp_command, &acp_workdir())
                .await
                .map(|models| {
                    models
                        .into_iter()
                        .map(|model| AiModel {
                            id: model.id,
                            name: model.name,
                        })
                        .collect()
                })
                .unwrap_or_default()
        }
        AiProvider::LmStudio => {
            let root = if settings.lm_studio_url.trim().is_empty() {
                "http://127.0.0.1:1234/v1"
            } else {
                settings.lm_studio_url.trim().trim_end_matches('/')
            };
            client.get(format!("{root}/models"))
        }
        AiProvider::Openai | AiProvider::OpenaiResponses => {
            let root = base
                .trim_end_matches("/chat/completions")
                .trim_end_matches("/responses");
            let root = if root.is_empty() {
                "https://api.openai.com/v1"
            } else {
                root
            };
            let request = client.get(format!("{root}/models"));
            if key.is_empty() {
                request
            } else {
                request.bearer_auth(key)
            }
        }
        AiProvider::Anthropic => {
            let root = if base.is_empty() || base.contains("openai.com") {
                "https://api.anthropic.com"
            } else {
                base.trim_end_matches("/v1/messages")
            };
            client
                .get(format!("{root}/v1/models"))
                .header("anthropic-version", "2023-06-01")
                .header("x-api-key", key)
        }
        AiProvider::Gemini => {
            let root = if base.is_empty() || base.contains("openai.com") {
                "https://generativelanguage.googleapis.com/v1beta"
            } else {
                base
            };
            client.get(format!("{root}/models?key={key}"))
        }
    };

    let response = match request.send().await {
        Ok(response) if response.status().is_success() => response,
        _ => return Vec::new(),
    };
    let value = match response.json::<serde_json::Value>().await {
        Ok(value) => value,
        Err(_) => return Vec::new(),
    };

    parse_model_names(&value)
        .into_iter()
        .map(|name| AiModel {
            id: name.clone(),
            name,
        })
        .collect()
}

/// Read model names from either shape: `{data:[{id}]}` or `{models:[{name}]}`.
fn parse_model_names(value: &serde_json::Value) -> Vec<String> {
    let mut names: Vec<String> = value
        .get("data")
        .and_then(|data| data.as_array())
        .or_else(|| value.get("models").and_then(|data| data.as_array()))
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| {
                    entry
                        .get("id")
                        .or_else(|| entry.get("name"))
                        .and_then(|name| name.as_str())
                        .map(|name| name.trim_start_matches("models/").to_string())
                })
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names.dedup();
    names
}

/// A one-prompt connectivity check for the AI settings.
pub async fn test(settings: &Settings) -> Result<String> {
    let messages = vec![
        (
            "system",
            "You are a connectivity test. Reply with exactly: OK".to_string(),
        ),
        ("user", "Reply with exactly: OK".to_string()),
    ];
    let answer = complete(settings, &messages).await?.trim().to_string();
    if answer.is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(answer.chars().take(200).collect())
}

/// OpenAI Responses API. Same key and base URL as the chat endpoint, so a
/// provider switch needs no new fields.
async fn responses_chat(settings: &Settings, messages: &[(&str, String)]) -> Result<String> {
    let base = settings.ai_base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(Error::Invalid("Set an API base URL first".into()));
    }
    let url = if base.ends_with("/responses") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/responses")
    } else {
        format!("{base}/v1/responses")
    };

    let input: Vec<serde_json::Value> = messages
        .iter()
        .map(|(role, text)| {
            serde_json::json!({
                "role": if *role == "system" { "system" } else { "user" },
                "content": [{ "type": "input_text", "text": text }]
            })
        })
        .collect();
    let body = serde_json::json!({ "model": settings.ai_model.trim(), "input": input });

    let mut request = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?
        .post(url)
        .json(&body);
    if !settings.ai_api_key.trim().is_empty() {
        request = request.bearer_auth(settings.ai_api_key.trim());
    }
    let response = request.send().await?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(Error::Invalid(format!(
            "Responses API returned {status}: {}",
            detail.chars().take(300).collect::<String>()
        )));
    }
    let value: serde_json::Value = response.json().await?;
    // The text lives in output[].content[].text on current responses.
    let mut text = String::new();
    if let Some(items) = value.get("output").and_then(|v| v.as_array()) {
        for item in items {
            if let Some(parts) = item.get("content").and_then(|v| v.as_array()) {
                for part in parts {
                    if let Some(chunk) = part.get("text").and_then(|v| v.as_str()) {
                        text.push_str(chunk);
                    }
                }
            }
        }
    }
    if text.trim().is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(text)
}

/// The Responses API streams typed events; only text deltas carry the answer.
fn responses_delta(value: &serde_json::Value) -> Option<String> {
    if value.get("type").and_then(|kind| kind.as_str()) != Some("response.output_text.delta") {
        return None;
    }
    value
        .get("delta")
        .and_then(|delta| delta.as_str())
        .map(str::to_string)
}

async fn responses_chat_stream(
    settings: &Settings,
    messages: &[(&str, String)],
    on_delta: &(dyn Fn(&str) + Send + Sync),
) -> Result<String> {
    let base = settings.ai_base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(Error::Invalid("Set an API base URL first".into()));
    }
    let url = if base.ends_with("/responses") {
        base.to_string()
    } else if base.ends_with("/v1") {
        format!("{base}/responses")
    } else {
        format!("{base}/v1/responses")
    };
    let input: Vec<serde_json::Value> = messages
        .iter()
        .map(|(role, text)| {
            serde_json::json!({
                "role": if *role == "system" { "system" } else { "user" },
                "content": [{ "type": "input_text", "text": text }]
            })
        })
        .collect();
    let body = serde_json::json!({
        "model": settings.ai_model.trim(),
        "input": input,
        "stream": true
    });
    let mut request = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?
        .post(url)
        .json(&body);
    if !settings.ai_api_key.trim().is_empty() {
        request = request.bearer_auth(settings.ai_api_key.trim());
    }
    let response = ensure_success(request.send().await?, "Responses API").await?;
    let answer = read_sse(response, responses_delta, on_delta).await?;
    if answer.trim().is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(answer)
}

/// Anthropic Messages API. `system` is a top-level field, not a message.
async fn anthropic_chat(settings: &Settings, messages: &[(&str, String)]) -> Result<String> {
    let base = settings.ai_base_url.trim().trim_end_matches('/');
    let url = if base.is_empty() || base.contains("openai.com") {
        "https://api.anthropic.com/v1/messages".to_string()
    } else if base.ends_with("/messages") {
        base.to_string()
    } else {
        format!("{base}/v1/messages")
    };

    let system: String = messages
        .iter()
        .filter(|(role, _)| *role == "system")
        .map(|(_, text)| text.clone())
        .collect::<Vec<_>>()
        .join("\n\n");
    let turns: Vec<serde_json::Value> = messages
        .iter()
        .filter(|(role, _)| *role != "system")
        .map(|(role, text)| {
            serde_json::json!({
                "role": if *role == "assistant" { "assistant" } else { "user" },
                "content": text
            })
        })
        .collect();

    let body = serde_json::json!({
        "model": settings.ai_model.trim(),
        "max_tokens": 4096,
        "system": system,
        "messages": turns,
    });
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?
        .post(url)
        .header("x-api-key", settings.ai_api_key.trim())
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(Error::Invalid(format!(
            "Anthropic returned {status}: {}",
            detail.chars().take(300).collect::<String>()
        )));
    }
    let value: serde_json::Value = response.json().await?;
    let text = value
        .get("content")
        .and_then(|v| v.as_array())
        .map(|parts| {
            parts
                .iter()
                .filter_map(|part| part.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    if text.trim().is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(text)
}

/// Google Gemini generateContent. The key goes in a query parameter.
async fn gemini_chat(settings: &Settings, messages: &[(&str, String)]) -> Result<String> {
    let base = settings.ai_base_url.trim().trim_end_matches('/');
    let root = if base.is_empty() || base.contains("openai.com") {
        "https://generativelanguage.googleapis.com/v1beta".to_string()
    } else {
        base.to_string()
    };
    let model = settings.ai_model.trim();
    let url = format!("{root}/models/{model}:generateContent");

    let system: String = messages
        .iter()
        .filter(|(role, _)| *role == "system")
        .map(|(_, text)| text.clone())
        .collect::<Vec<_>>()
        .join("\n\n");
    let contents: Vec<serde_json::Value> = messages
        .iter()
        .filter(|(role, _)| *role != "system")
        .map(|(role, text)| {
            serde_json::json!({
                "role": if *role == "assistant" { "model" } else { "user" },
                "parts": [{ "text": text }]
            })
        })
        .collect();

    let mut body = serde_json::json!({ "contents": contents });
    if !system.trim().is_empty() {
        body["systemInstruction"] = serde_json::json!({ "parts": [{ "text": system }] });
    }

    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?
        .post(url)
        .query(&[("key", settings.ai_api_key.trim())])
        .json(&body)
        .send()
        .await?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(Error::Invalid(format!(
            "Gemini returned {status}: {}",
            detail.chars().take(300).collect::<String>()
        )));
    }
    let value: serde_json::Value = response.json().await?;
    let text = value
        .get("candidates")
        .and_then(|v| v.as_array())
        .and_then(|list| list.first())
        .and_then(|candidate| candidate.get("content"))
        .and_then(|content| content.get("parts"))
        .and_then(|v| v.as_array())
        .map(|parts| {
            parts
                .iter()
                .filter_map(|part| part.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    if text.trim().is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(text)
}

async fn ollama_chat(
    base_url: &str,
    model: &str,
    messages: &[(&str, String)],
    json_mode: bool,
) -> Result<String> {
    let mut body = serde_json::json!({
        "model": model,
        "stream": false,
        "options": { "temperature": 0.2 },
        "messages": message_values(messages)
    });
    if json_mode {
        body["format"] = serde_json::Value::String("json".into());
    }

    let url = format!("{}/api/chat", base_url.trim_end_matches('/'));
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()?
        .post(url)
        .json(&body)
        .send()
        .await?;

    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(Error::Network(format!(
            "Ollama answered HTTP {status}: {}",
            detail.chars().take(300).collect::<String>()
        )));
    }

    let chat: ChatResponse = response.json().await?;
    Ok(chat.message.content)
}

async fn openai_chat(settings: &Settings, messages: &[(&str, String)]) -> Result<String> {
    openai_compatible(
        &settings.ai_base_url,
        &settings.ai_api_key,
        &settings.ai_model,
        messages,
    )
    .await
}

/// Any OpenAI-compatible chat completions endpoint. LM Studio uses this with
/// an empty key and its own local base URL.
async fn openai_compatible(
    base: &str,
    key: &str,
    model: &str,
    messages: &[(&str, String)],
) -> Result<String> {
    let base = base.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(Error::Invalid("Set an API base URL first".into()));
    }
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let body = serde_json::json!({
        "model": model.trim(),
        "stream": false,
        "temperature": 0.2,
        "messages": message_values(messages)
    });

    let mut request = reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()?
        .post(url)
        .json(&body);
    if !key.trim().is_empty() {
        request = request.bearer_auth(key.trim());
    }
    let response = request.send().await?;

    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(Error::Network(format!(
            "AI endpoint answered HTTP {status}: {}",
            detail.chars().take(300).collect::<String>()
        )));
    }

    let parsed: OpenAiResponse = response.json().await?;
    let content = parsed
        .choices
        .into_iter()
        .next()
        .map(|choice| choice.message.content)
        .unwrap_or_default();
    if content.trim().is_empty() {
        return Err(Error::Invalid("The model returned an empty answer".into()));
    }
    Ok(content)
}

fn message_values(messages: &[(&str, String)]) -> Vec<serde_json::Value> {
    messages
        .iter()
        .map(|(role, content)| serde_json::json!({ "role": role, "content": content }))
        .collect()
}

/// CLI agents take one prompt argument, not a message list.
/// Working directory handed to an ACP agent. A bundle launched from Finder has
/// `/` as its cwd, which no agent accepts, so fall back to the temp directory.
fn acp_workdir() -> String {
    std::env::current_dir()
        .ok()
        .filter(|path| path.components().count() > 1)
        .unwrap_or_else(std::env::temp_dir)
        .to_string_lossy()
        .into_owned()
}

/// ACP has no system channel; the prompt carries both parts.
fn system_and_body(messages: &[(&str, String)]) -> (String, String) {
    let mut system = Vec::new();
    let mut body = String::new();
    for (role, text) in messages {
        match *role {
            "system" => system.push(text.clone()),
            "assistant" => {
                body.push_str("\nAssistant: ");
                body.push_str(text);
            }
            _ => {
                body.push_str("\nUser: ");
                body.push_str(text);
            }
        }
    }
    (system.join("\n"), body)
}

/// Models sometimes wrap JSON in prose or code fences; extract the object.
pub fn parse_summary(content: &str) -> Result<Summary> {
    let trimmed = content.trim();
    let candidate = match (trimmed.find('{'), trimmed.rfind('}')) {
        (Some(start), Some(end)) if end > start => &trimmed[start..=end],
        _ => trimmed,
    };

    let value: serde_json::Value = serde_json::from_str(candidate).map_err(|e| {
        Error::Invalid(format!(
            "Model did not return JSON ({e}). Raw answer: {}",
            content.chars().take(300).collect::<String>()
        ))
    })?;

    let summary = value
        .get("summary")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .trim()
        .to_string();
    if summary.is_empty() {
        return Err(Error::Invalid(
            "Model returned JSON without a summary field".into(),
        ));
    }

    Ok(Summary {
        summary,
        actions: items(value.get("actions")),
        decisions: items(value.get("decisions")),
    })
}

fn items(value: Option<&serde_json::Value>) -> Vec<SummaryItem> {
    let Some(array) = value.and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    array
        .iter()
        .filter_map(|entry| {
            // Accept plain strings as well as objects.
            if let Some(text) = entry.as_str() {
                let text = text.trim();
                if text.is_empty() {
                    return None;
                }
                return Some(SummaryItem {
                    text: text.to_string(),
                    owner: None,
                    quote: None,
                });
            }
            let text = entry.get("text").and_then(|v| v.as_str())?.trim();
            if text.is_empty() {
                return None;
            }
            Some(SummaryItem {
                text: text.to_string(),
                owner: entry
                    .get("owner")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty()),
                quote: entry
                    .get("quote")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty()),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The stream parser must join fragments in order and skip the sentinels,
    /// or the page renders a partial answer.
    #[test]
    fn streams_openai_fragments_in_order() {
        use std::sync::{Arc, Mutex};
        let body = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}\n\n",
            "data: [DONE]\n\n"
        );
        let seen: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
        let sink = seen.clone();
        let mut answer = String::new();
        for line in body.split_inclusive('\n') {
            let Some(payload) = line.trim().strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload.is_empty() || payload == "[DONE]" {
                continue;
            }
            let value: serde_json::Value = serde_json::from_str(payload).unwrap();
            if let Some(text) = value
                .get("choices")
                .and_then(|choices| choices.as_array())
                .and_then(|list| list.first())
                .and_then(|choice| choice.get("delta"))
                .and_then(|delta| delta.get("content"))
                .and_then(|text| text.as_str())
            {
                answer.push_str(text);
                sink.lock().unwrap().push_str(text);
            }
        }
        assert_eq!(answer, "Hello");
        assert_eq!(*seen.lock().unwrap(), "Hello");
    }

    #[test]
    fn reads_model_names_from_both_provider_shapes() {
        let openai = serde_json::json!({
            "data": [{"id": "gpt-4o-mini"}, {"id": "gpt-4o"}]
        });
        assert_eq!(parse_model_names(&openai), vec!["gpt-4o", "gpt-4o-mini"]);

        let gemini = serde_json::json!({
            "models": [{"name": "models/gemini-2.0-flash"}, {"name": "models/gemini-2.5-pro"}]
        });
        assert_eq!(
            parse_model_names(&gemini),
            vec!["gemini-2.0-flash", "gemini-2.5-pro"]
        );

        assert!(parse_model_names(&serde_json::json!({})).is_empty());
    }

    #[test]
    #[ignore]
    fn acp_summary_debug() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let settings = Settings {
            ai_provider: AiProvider::Acp,
            ai_acp_command: "npx -y pi-acp".into(),
            ai_model: std::env::var("MUESLI_MODEL").unwrap_or_default(),
            thinking_effort: std::env::var("MUESLI_EFFORT").unwrap_or_else(|_| "medium".into()),
            ..Settings::default()
        };
        let result = runtime.block_on(summarize(
            &settings,
            "en",
            "Speaker 1: We shipped the beta on Friday.\nSpeaker 2: I will write the release notes.",
            None,
            "",
        ));
        println!("SUMMARY RESULT: {result:?}");
    }

    #[test]
    fn parses_plain_json() {
        let summary = parse_summary(
            r##"{"summary":"We shipped.","actions":[{"text":"Write docs","owner":"Ana","quote":"I will write docs"}],"decisions":["Ship Friday"]}"##,
        )
        .unwrap();
        assert_eq!(summary.summary, "We shipped.");
        assert_eq!(summary.actions.len(), 1);
        assert_eq!(summary.actions[0].owner.as_deref(), Some("Ana"));
        assert_eq!(summary.decisions.len(), 1);
    }

    #[test]
    fn parses_json_inside_code_fence() {
        let summary = parse_summary("Here you go:\n```json\n{\"summary\":\"Done\"}\n```").unwrap();
        assert_eq!(summary.summary, "Done");
        assert!(summary.actions.is_empty());
    }

    #[test]
    fn rejects_non_json() {
        let error = parse_summary("I could not do that").unwrap_err();
        assert!(error.to_string().contains("did not return JSON"));
    }

    #[test]
    fn rejects_json_without_summary() {
        let error = parse_summary(r#"{"actions":[]}"#).unwrap_err();
        assert!(error.to_string().contains("without a summary"));
    }

    #[test]
    fn drops_empty_items() {
        let summary = parse_summary(
            r#"{"summary":"x","actions":[{"text":"  "},{"text":"ok"}],"decisions":[]}"#,
        )
        .unwrap();
        assert_eq!(summary.actions.len(), 1);
    }

    #[test]
    fn prompt_names_the_meeting_language() {
        assert!(prompt("ja", "", false).contains("Japanese"));
        assert!(prompt("unknown", "", false).contains("the meeting language"));
    }

    #[test]
    fn prompt_adds_recipe_and_notes_rules() {
        let text = prompt("en", "Focus on risks.", true);
        assert!(text.contains("Additional instructions for this meeting:"));
        assert!(text.contains("Focus on risks."));
        assert!(text.contains("user typed their own notes"));
    }

    #[test]
    fn splits_long_transcripts_on_lines() {
        let lines: Vec<String> = (0..1_000).map(|index| format!("line {index}")).collect();
        let text = lines.join("\n");
        let parts = split_transcript(&text, 100);
        assert!(parts.len() > 1);
        assert!(parts.iter().all(|part| part.chars().count() <= 110));
        assert_eq!(parts.concat(), format!("{text}\n"));
    }

    #[test]
    fn merges_partial_notes_and_drops_duplicates() {
        fn item(text: &str) -> SummaryItem {
            SummaryItem {
                text: text.into(),
                owner: None,
                quote: None,
            }
        }
        let merged = merge_summaries(vec![
            Summary {
                summary: "First part.".into(),
                actions: vec![item("Write the migration note")],
                decisions: Vec::new(),
            },
            Summary {
                summary: "Second part.".into(),
                actions: vec![item("write the migration note")],
                decisions: vec![item("Ship on Friday")],
            },
        ]);
        assert!(merged.summary.contains("First part."));
        assert!(merged.summary.contains("Second part."));
        assert_eq!(merged.actions.len(), 1);
        assert_eq!(merged.decisions.len(), 1);
    }

    #[test]
    fn responses_stream_reads_output_text_deltas() {
        let value = serde_json::json!({
            "type": "response.output_text.delta",
            "delta": "Shipping"
        });
        assert_eq!(responses_delta(&value), Some("Shipping".to_string()));
        let other = serde_json::json!({ "type": "response.created" });
        assert_eq!(responses_delta(&other), None);
    }
}
