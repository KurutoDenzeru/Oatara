//! MCP server over stdio, so external agents can read the meeting library.
//!
//! Run the app binary with `--mcp`. The protocol is newline-delimited
//! JSON-RPC 2.0; stdout carries only protocol messages, logs go to stderr.

use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::store::Store;

const PROTOCOL_VERSION: &str = "2024-11-05";

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Entry point for `muesli --mcp`. Returns the process exit code, or
/// `None` when the flag is absent.
pub fn maybe_run() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.iter().any(|arg| arg == "--mcp") {
        return None;
    }
    let db = args
        .windows(2)
        .find(|pair| pair[0] == "--db")
        .map(|pair| PathBuf::from(&pair[1]))
        .or_else(default_db_path);
    let Some(db) = db else {
        eprintln!("muesli mcp: cannot find the database; pass --db <path>");
        return Some(2);
    };
    match serve(&db) {
        Ok(()) => Some(0),
        Err(error) => {
            eprintln!("muesli mcp: {error}");
            Some(1)
        }
    }
}

/// Default app-data location, matching what Tauri hands the app.
pub fn default_db_path() -> Option<PathBuf> {
    let base = if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"))
    } else if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))
            })
    }?;
    Some(base.join("com.muesli.app").join("muesli.db"))
}

pub fn serve(path: &Path) -> std::io::Result<()> {
    let store = Store::open(path).map_err(std::io::Error::other)?;
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();

    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let request: Value = match serde_json::from_str(&line) {
            Ok(value) => value,
            Err(error) => {
                let payload = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Invalid JSON: {error}") }
                });
                writeln!(stdout, "{payload}")?;
                stdout.flush()?;
                continue;
            }
        };

        let id = request.get("id").cloned();
        let method = request
            .get("method")
            .and_then(|value| value.as_str())
            .unwrap_or_default();
        let params = request.get("params").cloned().unwrap_or(Value::Null);

        let payload = match handle(&store, method, &params) {
            Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            Err((code, message)) => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": code, "message": message }
            }),
        };

        // Notifications carry no id and get no response.
        if request.get("id").is_some() {
            writeln!(stdout, "{payload}")?;
            stdout.flush()?;
        }
    }
    Ok(())
}

fn handle(store: &Store, method: &str, params: &Value) -> Result<Value, (i64, String)> {
    match method {
        "initialize" => Ok(json!({
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "muesli", "version": version() }
        })),
        "notifications/initialized" => Ok(Value::Null),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => call_tool(store, params),
        _ => Err((-32601, format!("Method not found: {method}"))),
    }
}

fn tools() -> Value {
    json!([
        {
            "name": "list_meetings",
            "description": "List recent meetings, newest first. Optional query filters by title, summary, or transcript.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100 }
                }
            }
        },
        {
            "name": "search_meetings",
            "description": "Search meeting titles, summaries, and full transcripts for a phrase.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100 }
                },
                "required": ["query"]
            }
        },
        {
            "name": "get_meeting",
            "description": "Read one meeting: summary, action items, decisions, user notes, speaker names, and the full transcript.",
            "inputSchema": {
                "type": "object",
                "properties": { "id": { "type": "string" } },
                "required": ["id"]
            }
        },
        {
            "name": "list_notes",
            "description": "List standalone quick notes, most recently edited first.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "limit": { "type": "integer", "minimum": 1, "maximum": 100 }
                }
            }
        }
    ])
}

fn call_tool(store: &Store, params: &Value) -> Result<Value, (i64, String)> {
    let name = params
        .get("name")
        .and_then(|value| value.as_str())
        .ok_or((-32602, "tools/call needs a tool name".to_string()))?;
    let args = params.get("arguments").cloned().unwrap_or(json!({}));
    let limit = args
        .get("limit")
        .and_then(|value| value.as_u64())
        .unwrap_or(20)
        .clamp(1, 100) as usize;
    let query = args
        .get("query")
        .and_then(|value| value.as_str())
        .unwrap_or("");

    match name {
        "list_meetings" | "search_meetings" => {
            let meetings = match store.list_meetings(query, None) {
                Ok(meetings) => meetings,
                Err(error) => return Ok(error_result(error.to_string())),
            };
            let page = meetings.into_iter().take(limit).collect::<Vec<_>>();
            Ok(text_result(&page))
        }
        "list_notes" => match store.list_notes() {
            Ok(notes) => Ok(text_result(
                &notes.into_iter().take(limit).collect::<Vec<_>>(),
            )),
            Err(error) => Ok(error_result(error.to_string())),
        },
        "get_meeting" => {
            let id = args
                .get("id")
                .and_then(|value| value.as_str())
                .ok_or((-32602, "get_meeting needs an id".to_string()))?;
            match store.detail(id) {
                Ok(detail) => Ok(text_result(&detail)),
                Err(error) => Ok(error_result(error.to_string())),
            }
        }
        other => Ok(error_result(format!("Unknown tool: {other}"))),
    }
}

fn text_result<T: serde::Serialize>(value: &T) -> Value {
    let text = serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn error_result(message: String) -> Value {
    json!({
        "content": [{ "type": "text", "text": message }],
        "isError": true
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{NewMeeting, TranscriptSegment};

    fn seeded() -> Store {
        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                id: "m1".into(),
                title: "Design review".into(),
                started_at: "2026-03-04T09:30:00Z".into(),
                language: "en".into(),
                dir: "/tmp/m1".into(),
                app: Some("Zoom".into()),
            })
            .unwrap();
        store
            .replace_segments(
                "m1",
                &[TranscriptSegment {
                    index: 0,
                    start_ms: 0,
                    end_ms: 4_000,
                    speaker: "Speaker 1".into(),
                    text: "We ship the beta on Friday.".into(),
                }],
            )
            .unwrap();
        store
            .set_summary("m1", "The team ships on Friday.")
            .unwrap();
        store
    }

    #[test]
    fn initialize_reports_capabilities() {
        let result = handle(&seeded(), "initialize", &json!({})).unwrap();
        assert_eq!(result["protocolVersion"], PROTOCOL_VERSION);
        assert!(result["capabilities"]["tools"].is_object());
        assert_eq!(result["serverInfo"]["name"], "muesli");
    }

    #[test]
    fn lists_the_four_tools() {
        let result = handle(&seeded(), "tools/list", &json!({})).unwrap();
        let names: Vec<&str> = result["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        assert_eq!(
            names,
            vec![
                "list_meetings",
                "search_meetings",
                "get_meeting",
                "list_notes"
            ]
        );
    }

    #[test]
    fn lists_and_searches_meetings() {
        let store = seeded();
        let list = handle(
            &store,
            "tools/call",
            &json!({
                "name": "list_meetings",
                "arguments": {}
            }),
        )
        .unwrap();
        assert_eq!(list["isError"], false);
        assert!(list["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Design review"));

        let found = handle(
            &store,
            "tools/call",
            &json!({
                "name": "search_meetings",
                "arguments": { "query": "Friday" }
            }),
        )
        .unwrap();
        assert!(found["content"][0]["text"].as_str().unwrap().contains("m1"));

        let missing = handle(
            &store,
            "tools/call",
            &json!({
                "name": "search_meetings",
                "arguments": { "query": "absent" }
            }),
        )
        .unwrap();
        assert_eq!(missing["content"][0]["text"].as_str().unwrap(), "[]");
    }

    #[test]
    fn reads_one_meeting() {
        let result = handle(
            &seeded(),
            "tools/call",
            &json!({
                "name": "get_meeting",
                "arguments": { "id": "m1" }
            }),
        )
        .unwrap();
        let text = result["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("The team ships on Friday."));
        assert!(text.contains("We ship the beta on Friday."));
    }

    #[test]
    fn missing_meeting_is_a_tool_error() {
        let result = handle(
            &seeded(),
            "tools/call",
            &json!({
                "name": "get_meeting",
                "arguments": { "id": "nope" }
            }),
        )
        .unwrap();
        assert_eq!(result["isError"], true);
    }

    #[test]
    fn unknown_tool_and_method_report_errors() {
        let tool = handle(&seeded(), "tools/call", &json!({ "name": "nope" })).unwrap();
        assert_eq!(tool["isError"], true);

        let error = handle(&seeded(), "nope", &json!({})).unwrap_err();
        assert_eq!(error.0, -32601);
    }
}
