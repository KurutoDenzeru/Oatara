//! User settings, stored as JSON in the app data folder.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::Result;

const KEYRING_SERVICE: &str = "com.muesli.app";

/// Read one secret from the OS keychain. Missing means empty, never error.
pub fn keychain_get(account: &str) -> String {
    keyring::Entry::new(KEYRING_SERVICE, account)
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .unwrap_or_default()
}

/// Write one secret to the OS keychain. Empty deletes the entry.
pub fn keychain_set(account: &str, secret: &str) -> Result<()> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, account)
        .map_err(|error| crate::error::Error::Invalid(error.to_string()))?;
    if secret.is_empty() {
        let _ = entry.delete_credential();
    } else {
        entry
            .set_password(secret)
            .map_err(|error| crate::error::Error::Invalid(error.to_string()))?;
    }
    Ok(())
}

/// Sentinel written to JSON when a secret lives only in the keychain.
pub const SECRET_PRESERVE: &str = "__muesli_keychain__";

/// Move secret fields to the keychain. A field equal to `SECRET_PRESERVE`
/// keeps the existing keychain entry; the stored copy is cleared.
pub fn extract_secrets(settings: &Settings) -> Settings {
    let mut store = |account: &str, value: &str| {
        if value != SECRET_PRESERVE {
            let _ = keychain_set(account, value);
        }
    };
    store("ai-api-key", &settings.ai_api_key);
    store("backup-webdav-password", &settings.backup.webdav_password);
    store("backup-s3-access-key", &settings.backup.s3_access_key);
    store("backup-s3-secret", &settings.backup.s3_secret);
    store("backup-github-token", &settings.backup.github_token);
    store("backup-passphrase", &settings.backup.passphrase);
    for provider in &settings.custom_providers {
        store(
            &format!("custom-provider-{}", provider.id),
            &provider.api_key,
        );
    }
    let mut cleared = settings.clone();
    cleared.ai_api_key.clear();
    cleared.backup.webdav_password.clear();
    cleared.backup.s3_access_key.clear();
    cleared.backup.s3_secret.clear();
    cleared.backup.github_token.clear();
    cleared.backup.passphrase.clear();
    for provider in &mut cleared.custom_providers {
        provider.api_key.clear();
    }
    cleared
}

/// Save JSON with secrets cleared, then mark each cleared secret field
/// with `SECRET_PRESERVE` so the webview never holds the real value.
pub fn save_preserving_secrets(path: &Path, settings: &Settings) -> Result<Settings> {
    save(path, settings)?;
    let mut masked = settings.clone();
    let mark = |slot: &mut String| {
        *slot = SECRET_PRESERVE.to_string();
    };
    mark(&mut masked.ai_api_key);
    mark(&mut masked.backup.webdav_password);
    mark(&mut masked.backup.s3_access_key);
    mark(&mut masked.backup.s3_secret);
    mark(&mut masked.backup.github_token);
    mark(&mut masked.backup.passphrase);
    for provider in &mut masked.custom_providers {
        mark(&mut provider.api_key);
    }
    Ok(masked)
}

/// Fill cleared secret fields from the keychain. JSON values win only when
/// the keychain holds nothing, for upgrades from older installs.
pub fn hydrate_secrets(settings: &mut Settings) {
    let fill = |slot: &mut String, account: &str| {
        if slot.is_empty() || slot.as_str() == SECRET_PRESERVE {
            *slot = keychain_get(account);
        }
    };
    fill(&mut settings.ai_api_key, "ai-api-key");
    fill(
        &mut settings.backup.webdav_password,
        "backup-webdav-password",
    );
    fill(&mut settings.backup.s3_access_key, "backup-s3-access-key");
    fill(&mut settings.backup.s3_secret, "backup-s3-secret");
    fill(&mut settings.backup.github_token, "backup-github-token");
    fill(&mut settings.backup.passphrase, "backup-passphrase");
    for provider in &mut settings.custom_providers {
        fill(
            &mut provider.api_key,
            &format!("custom-provider-{}", provider.id),
        );
    }
}

/// Copy settings with every secret replaced by the preserve sentinel. The
/// webview holds the sentinel, never the real secret.
pub fn masked(settings: &Settings) -> Settings {
    let mut copy = settings.clone();
    let mark = |slot: &mut String| {
        if slot.is_empty() {
            return;
        }
        *slot = SECRET_PRESERVE.to_string();
    };
    mark(&mut copy.ai_api_key);
    mark(&mut copy.backup.webdav_password);
    mark(&mut copy.backup.s3_access_key);
    mark(&mut copy.backup.s3_secret);
    mark(&mut copy.backup.github_token);
    mark(&mut copy.backup.passphrase);
    for provider in &mut copy.custom_providers {
        mark(&mut provider.api_key);
    }
    copy
}
use crate::stt::registry::Family;

/// A named prompt shape for the notes step. Builtin recipes live in code;
/// custom ones are saved with the other settings.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Recipe {
    pub id: String,
    pub name: String,
    pub instructions: String,
    pub builtin: bool,
}

impl Default for Recipe {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            instructions: String::new(),
            builtin: false,
        }
    }
}

/// Which AI backend writes notes and answers chat questions.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AiProvider {
    /// Local Ollama server.
    #[default]
    Ollama,
    /// Any OpenAI-compatible chat completions endpoint.
    Openai,
    /// OpenAI's newer Responses API.
    #[serde(rename = "openaiResponses")]
    OpenaiResponses,
    /// Anthropic's Messages API.
    Anthropic,
    /// Google Gemini's generateContent API.
    Gemini,
    /// LM Studio's local OpenAI-compatible server.
    LmStudio,
    /// A command-line agent that speaks the Agent Client Protocol.
    Acp,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupDestination {
    /// A local folder, including iCloud Drive or a cloud sync folder.
    #[default]
    Folder,
    Webdav,
    S3,
    Github,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BackupSettings {
    pub destination: BackupDestination,
    /// Destination folder for the folder provider.
    pub folder: String,
    /// Include meeting recordings in the archive.
    pub include_audio: bool,
    pub webdav_url: String,
    pub webdav_username: String,
    pub webdav_password: String,
    pub webdav_path: String,
    pub s3_endpoint: String,
    pub s3_region: String,
    pub s3_bucket: String,
    pub s3_access_key: String,
    pub s3_secret: String,
    pub s3_prefix: String,
    pub s3_path_style: bool,
    pub github_owner: String,
    pub github_repo: String,
    pub github_branch: String,
    pub github_token: String,
    pub github_path: String,
    /// Filled after a successful manual backup.
    pub last_backup_at: Option<String>,
    pub last_backup_detail: Option<String>,
    /// Optional passphrase. When set, backup JSON is encrypted at rest.
    pub passphrase: String,
    /// Keychain account for the passphrase. Empty means no passphrase.
    pub passphrase_hint: String,
}

impl Default for BackupSettings {
    fn default() -> Self {
        Self {
            destination: BackupDestination::Folder,
            folder: String::new(),
            include_audio: false,
            webdav_url: String::new(),
            webdav_username: String::new(),
            webdav_password: String::new(),
            webdav_path: "muesli".into(),
            s3_endpoint: "https://s3.amazonaws.com".into(),
            s3_region: "us-east-1".into(),
            s3_bucket: String::new(),
            s3_access_key: String::new(),
            s3_secret: String::new(),
            s3_prefix: "muesli".into(),
            s3_path_style: false,
            github_owner: String::new(),
            github_repo: String::new(),
            github_branch: "main".into(),
            github_token: String::new(),
            github_path: "muesli/backups".into(),
            last_backup_at: None,
            last_backup_detail: None,
            passphrase: String::new(),
            passphrase_hint: String::new(),
        }
    }
}

/// A starred model. `source` is `p:<provider>` or `a:<command>`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FavoriteModel {
    pub source: String,
    pub id: String,
    pub name: String,
}

/// One user-added API endpoint. `shape` picks the wire format.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CustomProvider {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub api_key: String,
    pub shape: AiProvider,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Language of the interface. Unsupported values fall back to English.
    pub ui_language: String,
    /// Meeting language code, or `auto` to let Whisper detect it.
    pub meeting_language: String,
    /// Forces one model family instead of the per-language default.
    pub force_family: Option<Family>,
    pub ollama_url: String,
    pub ollama_model: String,
    /// Backend for summaries and chat.
    pub ai_provider: AiProvider,
    /// OpenAI-compatible API root, for example `https://api.openai.com/v1`.
    pub ai_base_url: String,
    /// Local OpenAI-compatible server, no API key.
    pub lm_studio_url: String,
    /// Bearer token for the custom endpoint. Stored as plain text.
    pub ai_api_key: String,
    pub ai_model: String,
    /// Binary and arguments of a CLI agent. The prompt is appended as one argument.
    /// Command that launches an ACP agent over stdio.
    pub ai_acp_command: String,
    /// User-added API endpoints. The active one drives the legacy fields.
    pub custom_providers: Vec<CustomProvider>,
    pub active_custom_provider_id: Option<String>,
    /// Agent ids the model picker offers. Empty with `agents_configured` set
    /// means the user turned them all off.
    pub enabled_agents: Vec<String>,
    /// Set once the user touches the agent toggles. Before that the list is
    /// just the shipped top nominees and a later build may replace it.
    pub agents_configured: bool,
    /// Models starred in the picker, kept across restarts.
    pub favorite_models: Vec<FavoriteModel>,
    /// How much reasoning to ask for: `low`, `medium`, or `high`.
    pub thinking_effort: String,
    pub record_mic: bool,
    pub record_system: bool,
    /// Input device name. `None` uses the system default.
    pub mic_device: Option<String>,
    /// Set after the user accepts the consent reminder once.
    pub consent_seen: bool,
    /// Set when the first-run wizard finishes or is skipped.
    pub onboarded: bool,
    /// Transcribe small windows while recording, for a live panel.
    pub live_transcript: bool,
    /// Custom note recipes. Builtin ones come from the code.
    pub recipes: Vec<Recipe>,
    /// Window surface: `glass` for the OS material, `classic` for opaque.
    pub window_style: String,
    /// Accent palette: ink, sage, ocean, amber, or plum.
    pub accent: String,
    /// Interface scale: small, default, large, or xlarge.
    pub font_size: String,
    /// Chat transcript width: `narrow` for readable lines, `wide` for the page.
    pub chat_width: String,
    pub dyslexic_font: bool,
    pub high_contrast: bool,
    pub reduce_motion: bool,
    /// Manual backup configuration.
    pub backup: BackupSettings,
    /// Show calendar events on Home.
    pub calendar_enabled: bool,
    /// Calendar ids to read. `None` means every calendar.
    pub calendar_ids: Option<Vec<String>>,
    /// Minutes before a calendar meeting to send a reminder. 0 is off.
    pub calendar_reminder_minutes: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            ui_language: "en".into(),
            meeting_language: "en".into(),
            force_family: None,
            ollama_url: "http://127.0.0.1:11434".into(),
            ollama_model: "llama3.2".into(),
            ai_provider: AiProvider::Openai,
            ai_base_url: "https://api.openai.com/v1".into(),
            ai_api_key: String::new(),
            ai_model: "gpt-4o-mini".into(),
            lm_studio_url: "http://127.0.0.1:1234/v1".into(),
            ai_acp_command: "npx -y @agentclientprotocol/claude-agent-acp".into(),
            // Top nominees, so a fresh install has a usable picker. An empty
            // list is a real choice: the picker then shows no agents.
            enabled_agents: ["pi", "codex", "claude", "omp", "deepseek"]
                .iter()
                .map(|id| id.to_string())
                .collect(),
            agents_configured: false,
            favorite_models: Vec::new(),
            custom_providers: vec![CustomProvider {
                id: "default".into(),
                name: "Custom provider".into(),
                base_url: "https://api.openai.com/v1".into(),
                api_key: String::new(),
                shape: AiProvider::Openai,
            }],
            active_custom_provider_id: Some("default".into()),
            thinking_effort: "medium".into(),
            record_mic: true,
            record_system: true,
            mic_device: None,
            consent_seen: false,
            onboarded: false,
            live_transcript: true,
            recipes: Vec::new(),
            window_style: "glass".into(),
            accent: "sage".into(),
            font_size: "default".into(),
            chat_width: "narrow".into(),
            dyslexic_font: false,
            high_contrast: false,
            reduce_motion: false,
            backup: BackupSettings::default(),
            calendar_enabled: true,
            calendar_ids: None,
            calendar_reminder_minutes: 5,
        }
    }
}

impl Settings {
    pub fn active_custom(&self) -> Option<&CustomProvider> {
        self.custom_providers
            .iter()
            .find(|entry| Some(&entry.id) == self.active_custom_provider_id.as_ref())
    }

    /// Legacy fields synced from the active custom provider, for routing.
    pub fn effective_settings(&self) -> Settings {
        let mut effective = self.clone();
        // ACP is a deliberate routing choice. A custom provider entry must
        // never rewrite it back to an HTTP shape.
        if self.ai_provider == AiProvider::Acp {
            return effective;
        }
        if let Some(entry) = self.active_custom() {
            effective.ai_provider = entry.shape;
            effective.ai_base_url = entry.base_url.clone();
            effective.ai_api_key = entry.api_key.clone();
        } else if self.ai_provider == AiProvider::LmStudio {
            effective.ai_provider = AiProvider::Openai;
            effective.ai_base_url = self.lm_studio_url.clone();
            effective.ai_api_key = String::new();
        }
        effective
    }

    /// One-time moves: local providers become custom entries, the single
    /// API fields become the default entry, old favorites follow along.
    pub fn normalize_providers(&mut self) {
        if self.custom_providers.is_empty() {
            let migrated = match self.ai_provider {
                AiProvider::Ollama => {
                    let root = self.ollama_url.trim().trim_end_matches('/');
                    let base = if root.ends_with("/v1") {
                        root.to_string()
                    } else {
                        format!("{root}/v1")
                    };
                    self.ai_model = self.ollama_model.clone();
                    CustomProvider {
                        id: "ollama".into(),
                        name: "Ollama".into(),
                        base_url: base,
                        api_key: String::new(),
                        shape: AiProvider::Openai,
                    }
                }
                AiProvider::LmStudio => CustomProvider {
                    id: "lm-studio".into(),
                    name: "LM Studio".into(),
                    base_url: self.lm_studio_url.clone(),
                    api_key: String::new(),
                    shape: AiProvider::Openai,
                },
                AiProvider::Acp => CustomProvider {
                    id: "default".into(),
                    name: "Custom provider".into(),
                    base_url: self.ai_base_url.clone(),
                    api_key: self.ai_api_key.clone(),
                    shape: AiProvider::Openai,
                },
                shape => CustomProvider {
                    id: "default".into(),
                    name: "Custom provider".into(),
                    base_url: self.ai_base_url.clone(),
                    api_key: self.ai_api_key.clone(),
                    shape,
                },
            };
            if self.ai_provider != AiProvider::Acp {
                self.ai_provider = migrated.shape;
            }
            self.ai_base_url = migrated.base_url.clone();
            self.ai_api_key = migrated.api_key.clone();
            self.active_custom_provider_id = Some(migrated.id.clone());
            self.custom_providers.push(migrated);
        }
        if !self
            .custom_providers
            .iter()
            .any(|entry| Some(&entry.id) == self.active_custom_provider_id.as_ref())
        {
            self.active_custom_provider_id =
                self.custom_providers.first().map(|entry| entry.id.clone());
        }
        for favorite in &mut self.favorite_models {
            if favorite.source == "p:lmStudio" {
                favorite.source = "p:lm-studio".into();
            }
        }
    }
}

pub fn load(path: &Path) -> Settings {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Settings::default();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Settings::default();
    };
    // The CLI provider is gone. Rewrite the value first: an unknown enum
    // variant would fail the whole parse and reset every setting.
    let mut value = value;
    if value.get("aiProvider").and_then(|entry| entry.as_str()) == Some("cli") {
        value["aiProvider"] = serde_json::json!("acp");
    }
    let mut settings: Settings = serde_json::from_value(value.clone()).unwrap_or_default();
    // A list the user built is kept, flag or not. An empty list without the
    // flag is the old default, so it becomes the top nominees instead of "none".
    if !settings.agents_configured && settings.enabled_agents.is_empty() {
        settings.enabled_agents = ["pi", "codex", "claude", "omp", "deepseek"]
            .iter()
            .map(|id| id.to_string())
            .collect();
    }
    // Files written before the wizard existed have no `onboarded` key. Anyone
    // who already accepted the consent reminder is treated as set up.
    if value.get("onboarded").is_none() && settings.consent_seen {
        settings.onboarded = true;
    }
    settings.normalize_providers();
    settings
}

/// Restrict a private file to the owner on Unix. Windows keeps ACL defaults.
#[cfg(unix)]
fn restrict_file(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
}

#[cfg(not(unix))]
fn restrict_file(_path: &Path) {}

/// Restrict a private directory to the owner on Unix.
#[cfg(unix)]
fn restrict_dir(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700));
}

#[cfg(not(unix))]
fn restrict_dir(_path: &Path) {}

pub fn save(path: &Path, settings: &Settings) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
        restrict_dir(parent);
    }
    let stored = extract_secrets(settings);
    let text = serde_json::to_string_pretty(&stored)?;
    std::fs::write(path, text)?;
    restrict_file(path);
    Ok(())
}

pub fn load_with_secrets(path: &Path) -> Settings {
    let mut settings = load(path);
    hydrate_secrets(&mut settings);
    settings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_old_cli_setting_loads_as_acp() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(
            &path,
            r#"{"aiProvider":"cli","aiCliCommand":"claude -p","meetingLanguage":"es"}"#,
        )
        .unwrap();

        let settings = load(&path);
        assert_eq!(settings.ai_provider, AiProvider::Acp);
        // The rest of the file still applies; an unknown enum must not reset it.
        assert_eq!(settings.meeting_language, "es");
        assert_eq!(settings.enabled_agents.len(), 5);
        assert!(settings.favorite_models.is_empty());
    }

    #[test]
    fn defaults_are_usable() {
        let settings = Settings::default();
        assert_eq!(settings.meeting_language, "en");
        assert_eq!(settings.ai_provider, AiProvider::Openai);
        assert_eq!(settings.custom_providers.len(), 1);
        assert_eq!(
            settings.active_custom_provider_id.as_deref(),
            Some("default")
        );
        assert!(settings.ai_acp_command.contains("agent-acp"));
        assert!(settings.record_mic);
        assert!(settings.calendar_enabled);
        assert_eq!(settings.window_style, "glass");
        assert_eq!(settings.accent, "sage");
        assert_eq!(settings.font_size, "default");
        assert!(!settings.dyslexic_font);
        assert!(!settings.high_contrast);
        assert!(!settings.reduce_motion);
        assert_eq!(settings.backup.destination, BackupDestination::Folder);
        assert_eq!(settings.backup.s3_region, "us-east-1");
        assert!(settings.calendar_ids.is_none());
        assert_eq!(settings.enabled_agents.len(), 5);
        assert!(settings.favorite_models.is_empty());
    }

    #[test]
    fn absent_agent_list_defaults_and_saved_empty_list_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(&path, r#"{"meetingLanguage":"en"}"#).unwrap();
        assert_eq!(load(&path).enabled_agents.len(), 5);

        std::fs::write(&path, r#"{"enabledAgents":[]}"#).unwrap();
        assert_eq!(load(&path).enabled_agents.len(), 5);

        std::fs::write(&path, r#"{"enabledAgents":["pi","omp"]}"#).unwrap();
        assert_eq!(load(&path).enabled_agents, vec!["pi", "omp"]);

        std::fs::write(&path, r#"{"enabledAgents":[],"agentsConfigured":true}"#).unwrap();
        assert!(load(&path).enabled_agents.is_empty());

        std::fs::write(
            &path,
            r#"{"enabledAgents":["omp"],"agentsConfigured":true}"#,
        )
        .unwrap();
        assert_eq!(load(&path).enabled_agents, vec!["omp"]);
    }

    #[test]
    fn favorites_and_enabled_agents_round_trip() {
        let settings = Settings {
            enabled_agents: vec!["omp".into(), "pi".into()],
            favorite_models: vec![FavoriteModel {
                source: "a:omp acp".into(),
                id: "qwen3.8-max".into(),
                name: "Qwen 3.8 Max".into(),
            }],
            ..Settings::default()
        };
        let json = serde_json::to_string(&settings).unwrap();
        let back: Settings = serde_json::from_str(&json).unwrap();
        assert_eq!(back.enabled_agents, vec!["omp", "pi"]);
        assert_eq!(back.favorite_models[0].source, "a:omp acp");
        assert_eq!(back.favorite_models[0].name, "Qwen 3.8 Max");
    }

    #[test]
    fn round_trip_through_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let settings = Settings {
            meeting_language: "ja".into(),
            ollama_model: "qwen2.5".into(),
            ..Settings::default()
        };
        save(&path, &settings).unwrap();

        let loaded = load(&path);
        assert_eq!(loaded.meeting_language, "ja");
        assert_eq!(loaded.ollama_model, "qwen2.5");
    }

    #[test]
    fn missing_file_gives_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let settings = load(&dir.path().join("absent.json"));
        assert_eq!(settings.ollama_url, "http://127.0.0.1:11434");
    }

    #[test]
    fn corrupt_file_gives_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(load(&path).ui_language, "en");
    }

    #[test]
    fn old_settings_skip_the_wizard_when_consent_was_given() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");

        std::fs::write(&path, r#"{"consentSeen":true}"#).unwrap();
        assert!(load(&path).onboarded);

        std::fs::write(&path, r#"{"consentSeen":false}"#).unwrap();
        assert!(!load(&path).onboarded);

        // An explicit false survives, so "run setup again" sticks across restarts.
        std::fs::write(&path, r#"{"consentSeen":true,"onboarded":false}"#).unwrap();
        assert!(!load(&path).onboarded);
    }

    #[test]
    fn partial_file_keeps_defaults_for_missing_keys() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(&path, r#"{"uiLanguage":"es"}"#).unwrap();
        let settings = load(&path);
        assert_eq!(settings.ui_language, "es");
        assert!(settings.record_system);
    }

    #[test]
    fn acp_wins_over_an_active_custom_provider() {
        let mut settings = Settings::default();
        settings.ai_provider = AiProvider::Acp;
        settings.ai_acp_command = "npx -y pi-acp".into();

        let effective = settings.effective_settings();
        assert_eq!(effective.ai_provider, AiProvider::Acp);
        assert_eq!(effective.ai_acp_command, "npx -y pi-acp");
    }
}
