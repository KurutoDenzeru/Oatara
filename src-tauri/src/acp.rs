//! Agent Client Protocol client.
//!
//! A CLI agent that speaks ACP cannot be driven by appending a prompt to its
//! argv. This module runs one: spawn the command, initialize, open a session,
//! then either read the session's model list or send one prompt and collect the
//! answer. The process stops when the future ends.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::schema::{
    ContentBlock, InitializeRequest, NewSessionRequest, PromptRequest, RequestPermissionOutcome,
    RequestPermissionRequest, RequestPermissionResponse, SessionConfigKind, SessionConfigOption,
    SessionConfigOptionCategory, SessionConfigOptionValue, SessionConfigSelectOptions,
    SessionNotification, SessionUpdate, SetSessionConfigOptionRequest, TextContent,
};
use agent_client_protocol::{
    on_receive_notification, on_receive_request, AcpAgent, AcpAgentConfig, Agent, Client,
};

use crate::error::{Error, Result};

/// Discovery is a handshake and a session; it should be quick.
const MODELS_TIMEOUT: Duration = Duration::from_secs(30);

/// A long transcript through a coding agent can take minutes. HTTP summaries
/// allow up to ten, so the protocol path matches.
const PROMPT_TIMEOUT: Duration = Duration::from_secs(600);

/// One model a session offers.
#[derive(Debug, Clone, serde::Serialize)]
pub struct AcpModel {
    /// Value sent back in `session/set_config_option`.
    pub id: String,
    /// Name shown in the picker.
    pub name: String,
}

/// Models offered by the agent, in its own order.
pub async fn models(command: &str, cwd: &str) -> Result<Vec<AcpModel>> {
    let cwd = PathBuf::from(cwd);
    let command = resolve_command(command);
    run(&command, move |connection| async move {
        let session = open(&connection, cwd).await?;
        Ok(model_options(session.config_options.as_deref()))
    })
    .await
}

/// One prompt and the agent's whole answer.
///
/// A saved model can fail upstream (quota, retired id) and the agent then ends
/// the turn without text. Retry once with the agent's own default so a note is
/// never lost to a stale model pick.
/// A callback the ACP client can hold for the life of a turn.
pub type DeltaSink = Arc<dyn Fn(&str) + Send + Sync>;
/// Tool call updates, as JSON: the page draws its own trace from them.
pub type TraceSink = Arc<dyn Fn(serde_json::Value) + Send + Sync>;

pub async fn prompt(
    command: &str,
    cwd: &str,
    system: &str,
    body: &str,
    model: Option<String>,
    effort: Option<String>,
) -> Result<String> {
    prompt_stream(command, cwd, system, body, model, effort, None, None).await
}

/// Same answer as `prompt`, with each fragment handed to `sink` as it lands.
///
/// The retry only exists for an empty first answer, and a retry cannot take
/// back text already painted. So the first attempt streams and the retry does
/// not: a bad model id degrades to a whole answer instead of a doubled one.
pub async fn prompt_stream(
    command: &str,
    cwd: &str,
    system: &str,
    body: &str,
    model: Option<String>,
    effort: Option<String>,
    sink: Option<DeltaSink>,
    trace: Option<TraceSink>,
) -> Result<String> {
    let first = prompt_once(
        command,
        cwd,
        system,
        body,
        model.clone(),
        effort.clone(),
        sink,
        trace,
    )
    .await;
    match first {
        Err(error) if model.is_some() && error.is_empty_answer() => {
            prompt_once(command, cwd, system, body, None, effort, None, None).await
        }
        other => other,
    }
}

async fn prompt_once(
    command: &str,
    cwd: &str,
    system: &str,
    body: &str,
    model: Option<String>,
    effort: Option<String>,
    sink: Option<DeltaSink>,
    trace: Option<TraceSink>,
) -> Result<String> {
    let cwd = PathBuf::from(cwd);
    let command = resolve_command(command);
    let collected: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
    let buffer = collected.clone();
    let clear = collected.clone();
    // Deltas stay silent until the prompt is sent, which keeps the pi-acp
    // skills banner out of the answer.
    let turn_started = Arc::new(AtomicBool::new(false));
    let started = turn_started.clone();
    let message = format!("{system}\n\n{body}");

    let startup = run_with_text(
        &command,
        move |connection| async move {
            let session = open(&connection, cwd).await?;
            let startup = startup_info(&session);
            if let Some(model) = model.filter(|value| !value.trim().is_empty()) {
                if let Some(option) = model_option(session.config_options.as_deref()) {
                    connection
                        .send_request(SetSessionConfigOptionRequest::new(
                            session.session_id.clone(),
                            option.0,
                            SessionConfigOptionValue::value_id(model),
                        ))
                        .block_task()
                        .await?;
                }
            }
            // The agent names its own levels (low, high, max). Send the saved
            // one only when it is offered.
            if let Some(effort) = effort.filter(|value| !value.trim().is_empty()) {
                if let Some((id, values, _)) = effort_option(session.config_options.as_deref()) {
                    if values.iter().any(|value| value == &effort) {
                        connection
                            .send_request(SetSessionConfigOptionRequest::new(
                                session.session_id.clone(),
                                id,
                                SessionConfigOptionValue::value_id(effort),
                            ))
                            .block_task()
                            .await?;
                    }
                }
            }
            // pi-acp sends its skills and extensions banner before the first
            // turn. Only what follows the prompt is the answer.
            if let Ok(mut text) = clear.lock() {
                text.clear();
            }
            // `block_task` resolves when the turn ends, so the gate has to
            // open before the request, not after it.
            started.store(true, Ordering::SeqCst);
            connection
                .send_request(PromptRequest::new(
                    session.session_id,
                    vec![ContentBlock::Text(TextContent::new(message))],
                ))
                .block_task()
                .await?;
            Ok(startup)
        },
        Some(buffer),
        sink,
        trace,
        turn_started,
        PROMPT_TIMEOUT,
    )
    .await?;

    let full = collected
        .lock()
        .map_err(|_| Error::Invalid("The agent's answer was lost".into()))?
        .clone();
    let answer = without_startup(&full, startup.as_deref());
    if answer.is_empty() {
        return Err(Error::Invalid(EMPTY_ANSWER.into()));
    }
    Ok(answer)
}

/// True for the empty-answer failure, which the retry is allowed to fix.
trait EmptyAnswer {
    fn is_empty_answer(&self) -> bool;
}

impl EmptyAnswer for Error {
    fn is_empty_answer(&self) -> bool {
        matches!(self, Error::Invalid(message) if message == EMPTY_ANSWER)
    }
}

const EMPTY_ANSWER: &str = "The agent returned an empty answer";

/// The optional startup text an agent returns with a new session. pi-acp puts
/// its version, skills, and extensions banner here.
fn startup_info(session: &agent_client_protocol::v1::schema::NewSessionResponse) -> Option<String> {
    session
        .meta
        .as_ref()?
        .get("piAcp")?
        .get("startupInfo")?
        .as_str()
        .filter(|text| !text.trim().is_empty())
        .map(str::to_string)
}

/// Drop the startup banner the agent may have sent inside the first turn.
fn without_startup(answer: &str, startup: Option<&str>) -> String {
    let trimmed = answer.trim();
    let body = startup
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .and_then(|text| trimmed.strip_prefix(text))
        .unwrap_or(trimmed);
    body.trim().to_string()
}

async fn open(
    connection: &agent_client_protocol::v1::ConnectionTo<Agent>,
    cwd: PathBuf,
) -> std::result::Result<
    agent_client_protocol::v1::schema::NewSessionResponse,
    agent_client_protocol::Error,
> {
    connection
        .send_request(InitializeRequest::new(ProtocolVersion::V1))
        .block_task()
        .await?;
    connection
        .send_request(NewSessionRequest::new(cwd))
        .block_task()
        .await
}

/// Values the agent offers for thinking effort, in its own order.
fn effort_option(options: Option<&[SessionConfigOption]>) -> Option<(String, Vec<String>, String)> {
    for option in options? {
        if option.category != Some(SessionConfigOptionCategory::ThoughtLevel) {
            continue;
        }
        let SessionConfigKind::Select(select) = &option.kind else {
            continue;
        };
        let values: Vec<String> = match &select.options {
            SessionConfigSelectOptions::Ungrouped(options) => options
                .iter()
                .map(|option| option.value.to_string())
                .collect(),
            SessionConfigSelectOptions::Grouped(groups) => groups
                .iter()
                .flat_map(|group| group.options.iter())
                .map(|option| option.value.to_string())
                .collect(),
            _ => Vec::new(),
        };
        let SessionConfigKind::Select(select) = &option.kind else {
            continue;
        };
        return Some((
            option.id.to_string(),
            values,
            select.current_value.to_string(),
        ));
    }
    None
}

/// Everything the picker needs, from one session: models and reasoning levels.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub models: Vec<AcpModel>,
    pub efforts: Vec<String>,
    pub current_effort: String,
}

pub async fn catalog(command: &str, cwd: &str) -> Result<Catalog> {
    let cwd = PathBuf::from(cwd);
    let command = resolve_command(command);
    run(&command, move |connection| async move {
        let session = open(&connection, cwd).await?;
        let efforts = effort_option(session.config_options.as_deref());
        Ok(Catalog {
            models: model_options(session.config_options.as_deref()),
            efforts: efforts
                .as_ref()
                .map(|(_, values, _)| values.clone())
                .unwrap_or_default(),
            current_effort: efforts.map(|(_, _, current)| current).unwrap_or_default(),
        })
    })
    .await
}

/// The model selector and its choices, if the agent advertises one.
fn model_option(options: Option<&[SessionConfigOption]>) -> Option<(String, Vec<AcpModel>)> {
    for option in options? {
        if option.category != Some(SessionConfigOptionCategory::Model) {
            continue;
        }
        let SessionConfigKind::Select(select) = &option.kind else {
            continue;
        };
        let models: Vec<AcpModel> = match &select.options {
            SessionConfigSelectOptions::Ungrouped(options) => options
                .iter()
                .map(|option| AcpModel {
                    id: option.value.to_string(),
                    name: option.name.clone(),
                })
                .collect(),
            SessionConfigSelectOptions::Grouped(groups) => groups
                .iter()
                .flat_map(|group| {
                    group.options.iter().map(|option| AcpModel {
                        id: option.value.to_string(),
                        name: option.name.clone(),
                    })
                })
                .collect(),
            _ => Vec::new(),
        };
        return Some((option.id.to_string(), models));
    }
    None
}

fn model_options(options: Option<&[SessionConfigOption]>) -> Vec<AcpModel> {
    model_option(options)
        .map(|(_, models)| models)
        .unwrap_or_default()
}

/// A Finder-launched app inherits a bare PATH, so `opencode` and `omp` are not
/// found even though the shell sees them. Look in the places agents install.
pub(crate) fn resolve_command(command: &str) -> String {
    resolve_with(command, &search_dirs())
}

/// Directories that hold agent and Node binaries on a developer machine.
/// A Finder-launched app inherits a bare PATH, so terminal tools vanish.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        let home = PathBuf::from(home);
        for entry in [
            ".local/bin",
            ".opencode/bin",
            ".bun/bin",
            ".cargo/bin",
            ".volta/bin",
            ".asdf/shims",
            ".local/share/fnm/aliases/default/bin",
        ] {
            dirs.push(home.join(entry));
        }
        if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
            for version in versions.flatten() {
                dirs.push(version.path().join("bin"));
            }
        }
    }
    for entry in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
        dirs.push(PathBuf::from(entry));
    }
    if let Ok(path) = std::env::var("PATH") {
        dirs.extend(path.split(':').map(PathBuf::from));
    }
    dirs
}

/// Search dirs plus the inherited PATH, for spawned agents. npx shebangs
/// resolve `node` through this PATH, so the child needs it too.
fn augmented_path() -> String {
    match std::env::join_paths(search_dirs()) {
        Ok(path) => path.to_string_lossy().into_owned(),
        Err(_) => String::new(),
    }
}

/// Build the spawn config for a resolved command string.
fn agent_config(command: &str) -> Result<AcpAgent> {
    let resolved = resolve_command(command);
    let mut parts = resolved.split_whitespace();
    let Some(program) = parts.next().filter(|value| !value.is_empty()) else {
        return Err(Error::Invalid("ACP command is empty".into()));
    };
    Ok(AcpAgent::new(
        AcpAgentConfig::new(program)
            .args(parts)
            .env("PATH", augmented_path()),
    ))
}

/// Whether the first token of `command` resolves to an installed binary.
pub(crate) fn is_installed(command: &str) -> bool {
    let resolved = resolve_command(command);
    let first = resolved.split_whitespace().next().unwrap_or_default();
    first.contains('/') && Path::new(first).is_file()
}

fn resolve_with(command: &str, dirs: &[PathBuf]) -> String {
    let mut parts = command.splitn(2, char::is_whitespace);
    let Some(binary) = parts.next().filter(|value| !value.is_empty()) else {
        return command.to_string();
    };
    if binary.contains('/') {
        return command.to_string();
    }
    let rest = parts.next().unwrap_or("").trim_start();
    match dirs
        .iter()
        .map(|dir| dir.join(binary))
        .find(|path| path.is_file())
    {
        Some(path) if rest.is_empty() => path.to_string_lossy().into_owned(),
        Some(path) => format!("{} {rest}", path.display()),
        None => command.to_string(),
    }
}

async fn run<R>(
    command: &str,
    work: impl AsyncFnOnce(
        agent_client_protocol::v1::ConnectionTo<Agent>,
    ) -> std::result::Result<R, agent_client_protocol::Error>,
) -> Result<R> {
    run_with_text(
        command,
        work,
        None,
        None,
        None,
        Arc::new(AtomicBool::new(true)),
        MODELS_TIMEOUT,
    )
    .await
}

async fn run_with_text<R>(
    command: &str,
    work: impl AsyncFnOnce(
        agent_client_protocol::v1::ConnectionTo<Agent>,
    ) -> std::result::Result<R, agent_client_protocol::Error>,
    text: Option<Arc<Mutex<String>>>,
    sink: Option<DeltaSink>,
    trace: Option<TraceSink>,
    started: Arc<AtomicBool>,
    timeout: Duration,
) -> Result<R> {
    let agent = agent_config(command)?;
    let future = Client
        .v1()
        .on_receive_notification(
            move |notification: SessionNotification, _connection| {
                let buffer = text.clone();
                let live = sink.clone();
                let started = started.clone();
                let trace = trace.clone();
                async move {
                    match notification.update {
                        SessionUpdate::AgentMessageChunk(chunk) => {
                            if let ContentBlock::Text(text) = chunk.content {
                                if let Some(buffer) = &buffer {
                                    if let Ok(mut answer) = buffer.lock() {
                                        answer.push_str(&text.text);
                                    }
                                }
                                // Only text after the prompt is the answer.
                                if started.load(Ordering::SeqCst) {
                                    if let Some(sink) = &live {
                                        sink(&text.text);
                                    }
                                }
                            }
                        }
                        // Tool calls are the agent's own account of its work.
                        SessionUpdate::ToolCall(tool) => {
                            if let Some(trace) = &trace {
                                if let Ok(value) = serde_json::to_value(&tool) {
                                    trace(value);
                                }
                            }
                        }
                        SessionUpdate::ToolCallUpdate(update) => {
                            if let Some(trace) = &trace {
                                if let Ok(value) = serde_json::to_value(&update) {
                                    trace(value);
                                }
                            }
                        }
                        _ => {}
                    }
                    Ok(())
                }
            },
            on_receive_notification!(),
        )
        .on_receive_request(
            async move |_request: RequestPermissionRequest, responder, _connection| {
                // Notes need no tools. Denying keeps an agent from editing
                // files or running commands just because the app asked for a
                // summary.
                responder.respond(RequestPermissionResponse::new(
                    RequestPermissionOutcome::Cancelled,
                ))
            },
            on_receive_request!(),
        )
        .connect_with(agent, work);

    tokio::time::timeout(timeout, future)
        .await
        .map_err(|_| Error::Invalid("The agent did not answer in time".into()))?
        .map_err(|error| Error::Invalid(format!("ACP agent failed: {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(config: serde_json::Value) -> Vec<AcpModel> {
        let response: agent_client_protocol::v1::schema::NewSessionResponse =
            serde_json::from_value(config).unwrap();
        model_options(response.config_options.as_deref())
    }

    #[test]
    fn reads_models_from_the_model_config_option() {
        let models = session(serde_json::json!({
            "sessionId": "s1",
            "configOptions": [
                {
                    "id": "model",
                    "name": "Model",
                    "category": "model",
                    "type": "select",
                    "currentValue": "claude-sonnet-4-5",
                    "options": [
                        {"value": "claude-sonnet-4-5", "name": "Claude Sonnet 4.5"},
                        {"value": "claude-opus-4-1", "name": "Claude Opus 4.1"}
                    ]
                },
                {
                    "id": "mode",
                    "name": "Mode",
                    "category": "mode",
                    "type": "select",
                    "currentValue": "code",
                    "options": [{"value": "code", "name": "Code"}]
                }
            ]
        }));
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "claude-sonnet-4-5");
        assert_eq!(models[1].name, "Claude Opus 4.1");
    }

    /// Runs against the agent installed on this Mac. Not part of the suite.
    #[test]
    #[ignore]
    fn live_agent_round_trip() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let models = runtime.block_on(super::models("omp acp", "/tmp")).unwrap();
        println!("MODELS: {models:?}");
        // The agent's own default model. Picking one sends it through
        // `session/set_config_option`; a provider that rejects the credential
        // for that model fails upstream, not in this client.
        let answer = runtime
            .block_on(super::prompt(
                "omp acp",
                "/tmp",
                "You are a test. Reply with exactly: OK",
                "Reply with exactly: OK",
                None,
                None,
            ))
            .unwrap();
        println!("ANSWER: {answer}");
        assert!(!answer.is_empty());
    }

    /// Proves three things at once: the sink fires, the fragments join to the
    /// returned answer (no double emission), and the startup banner is not one
    /// of them (a leaked banner would make the two disagree).
    #[test]
    #[ignore]
    fn live_agent_streams_fragments() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let fragments: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let sink: super::DeltaSink = {
            let fragments = fragments.clone();
            Arc::new(move |text: &str| {
                if let Ok(mut list) = fragments.lock() {
                    list.push(text.to_string());
                }
            })
        };
        let answer = runtime
            .block_on(super::prompt_stream(
                "omp acp",
                "/tmp",
                "You are a test.",
                "List the numbers 1 through 12 on one line, separated by spaces. Nothing else.",
                None,
                None,
                Some(sink),
                None,
            ))
            .unwrap();
        let list = fragments.lock().unwrap().clone();
        let joined: String = list.concat();
        println!(
            "FRAGMENTS: {} JOINED: {joined:?} ANSWER: {answer:?}",
            list.len()
        );
        assert!(!joined.is_empty());
        assert_eq!(joined.trim(), answer.trim());
        // One block would mean the notification path never streamed.
        assert!(list.len() > 1, "expected several fragments, got {list:?}");
    }

    #[test]
    #[ignore]
    fn live_opencode_models() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let models = runtime
            .block_on(super::models("opencode acp", "/tmp"))
            .unwrap();
        println!("OPENCODE MODELS: {models:?}");
        assert!(!models.is_empty());

        let answer = runtime
            .block_on(super::prompt(
                "opencode acp",
                "/tmp",
                "You are a test. Reply with exactly: OK",
                "Reply with exactly: OK",
                None,
                None,
            ))
            .unwrap();
        println!("OPENCODE ANSWER: {answer}");
    }

    #[test]
    fn resolves_an_agent_from_a_known_directory() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("my-agent"), "").unwrap();
        let dirs = vec![dir.path().to_path_buf()];
        let resolved = resolve_with("my-agent --flag", &dirs);
        assert!(resolved.starts_with(&dir.path().to_string_lossy().to_string()));
        assert!(resolved.ends_with("--flag"));
    }

    #[test]
    #[ignore]
    fn pi_prompt_debug() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let answer = runtime
            .block_on(super::prompt(
                "npx -y pi-acp",
                "/tmp",
                "You are a test. Reply with exactly: OK",
                "Reply with exactly: OK",
                None,
                None,
            ))
            .unwrap();
        println!("PI ANSWER START\n{answer}\nPI ANSWER END");
    }

    #[test]
    fn reads_effort_levels_from_the_thought_option() {
        let options: Vec<SessionConfigOption> = serde_json::from_value(serde_json::json!([
            {
                "id": "thought_level",
                "name": "Thinking",
                "category": "thought_level",
                "type": "select",
                "currentValue": "max",
                "options": [
                    {"value": "low", "name": "Thinking: low"},
                    {"value": "high", "name": "Thinking: high"},
                    {"value": "max", "name": "Thinking: max"}
                ]
            }
        ]))
        .unwrap();
        let (id, values, current) = effort_option(Some(&options)).unwrap();
        assert_eq!(id, "thought_level");
        assert_eq!(values, vec!["low", "high", "max"]);
        assert_eq!(current, "max");
        assert!(effort_option(None).is_none());
    }

    #[test]
    fn drops_the_startup_banner_before_the_answer() {
        let startup = "pi v1.8.0\n---\n## Skills\n- /tmp/SKILL.md";
        let answer = format!("{startup}\nOK");
        assert_eq!(without_startup(&answer, Some(startup)), "OK");
        assert_eq!(without_startup("OK", None), "OK");
        assert_eq!(without_startup("OK", Some(startup)), "OK");
    }

    #[test]
    fn sees_installed_binaries_and_misses_unknown_ones() {
        assert!(is_installed("sh"));
        assert!(!is_installed("muesli-not-a-real-agent"));
    }

    #[test]
    fn no_model_option_means_no_list() {
        assert!(session(serde_json::json!({"sessionId": "s1"})).is_empty());
    }
}
