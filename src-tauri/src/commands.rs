//! Tauri commands. Each one is a thin boundary: the logic lives in the modules.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::acp;
use crate::analytics;
use crate::audio::live::{LiveOptions, LiveSegment};
use crate::audio::recorder::{recover, Recorder, RecordingOptions};
use crate::audio::wav;
use crate::audio::TARGET_RATE;
use crate::backup::{self, BackupFolder, BackupResult};
use crate::calendar;
use crate::chat::{self, ChatSource};
use crate::detect::{self, DetectedMeeting};
use crate::error::{Error, Result};
use crate::export;
use crate::permissions::{self, Permissions};
use crate::recipes;
use crate::semantic::{self, Semantic};
use crate::settings::{self, Recipe, Settings};
use crate::store::{
    DashboardStats, ImportOutcome, MeetingDetail, MeetingListItem, NewItem, NewMeeting, Note,
    SegmentHit, Store, TranscriptSegment, STATUS_FAILED, STATUS_RECORDING, STATUS_SUMMARIZING,
    STATUS_TRANSCRIBING,
};
use crate::stt::engine;
use crate::stt::install;
use crate::stt::market;
use crate::stt::registry::{self, Family, FamilyStatus};
use crate::summary::{self, ChatTurn, OllamaStatus};

pub struct ActiveRecording {
    pub id: String,
}

pub struct AppState {
    pub store: Mutex<Store>,
    pub recorder: Mutex<Option<Recorder>>,
    pub active: Mutex<Option<ActiveRecording>>,
    pub settings: Mutex<Settings>,
    pub settings_path: PathBuf,
    pub models_root: PathBuf,
    pub meetings_root: PathBuf,
    pub semantic: Semantic,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub active: bool,
    pub meeting_id: Option<String>,
    pub elapsed_ms: u64,
    pub mic_level: f32,
    pub system_level: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StopResult {
    pub meeting: MeetingDetail,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAnswer {
    pub answer: String,
    pub sources: Vec<ChatSource>,
    /// The conversation this answer belongs to, minted on the first question.
    pub conversation: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOptions {
    pub title: Option<String>,
    pub app: Option<String>,
    pub language: Option<String>,
    pub mic: Option<bool>,
    pub system: Option<bool>,
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    let settings = state.settings.lock().expect("settings lock").clone();
    settings::masked(&settings)
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<Settings> {
    settings::save(&state.settings_path, &settings)?;
    let full = {
        let mut full = settings.clone();
        settings::hydrate_secrets(&mut full);
        full
    };
    let masked = settings::masked(&full);
    *state.settings.lock().expect("settings lock") = full;
    // Open surfaces (the ask dock, the menu panel) follow the saved values.
    let _ = app.emit("settings:changed", masked.clone());
    Ok(masked)
}

#[tauri::command]
pub fn permissions() -> Permissions {
    permissions::status()
}

#[tauri::command]
pub fn open_screen_recording_settings() -> Permissions {
    permissions::open_screen_recording_settings()
}

#[tauri::command]
pub fn open_calendar_settings() {
    permissions::open_calendar_settings();
}

#[tauri::command]
pub fn open_internet_accounts() {
    permissions::open_internet_accounts();
}

#[tauri::command]
pub fn detect_meeting() -> Option<DetectedMeeting> {
    detect::detect()
}

#[tauri::command]
pub fn list_meetings(
    state: State<'_, AppState>,
    query: Option<String>,
    folder: Option<String>,
) -> Result<Vec<MeetingListItem>> {
    let store = state.store.lock().expect("store lock");
    store.list_meetings(query.as_deref().unwrap_or(""), folder.as_deref())
}

/// Collections the user files meetings under.
#[tauri::command]
pub fn list_folders(state: State<'_, AppState>) -> Result<Vec<crate::store::Folder>> {
    let store = state.store.lock().expect("store lock");
    store.list_folders()
}

#[tauri::command]
pub fn create_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    color: Option<String>,
    parent: Option<String>,
) -> Result<crate::store::Folder> {
    let store = state.store.lock().expect("store lock");
    let folder = store.create_folder(&name, color.as_deref().unwrap_or(""), parent.as_deref())?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(folder)
}

#[tauri::command]
pub fn set_folder_color(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    color: String,
) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.set_folder_color(&id, &color)?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(())
}

#[tauri::command]
pub fn move_folder(app: AppHandle, state: State<'_, AppState>, id: String, up: bool) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.move_folder(&id, up)?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(())
}

#[tauri::command]
pub fn reorder_folders(app: AppHandle, state: State<'_, AppState>, ids: Vec<String>) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.reorder_folders(&ids)?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(())
}

#[tauri::command]
pub fn rename_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.rename_folder(&id, &name)?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(())
}

#[tauri::command]
pub fn set_folder_parent(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    parent: Option<String>,
) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.set_folder_parent(&id, parent.as_deref())?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(())
}

#[tauri::command]
pub fn delete_folder(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.delete_folder(&id)?;
    drop(store);
    let _ = app.emit("meetings:changed", ());
    Ok(())
}

#[tauri::command]
pub fn set_meeting_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    folder: Option<String>,
) -> Result<MeetingDetail> {
    let store = state.store.lock().expect("store lock");
    store.set_folder(&id, folder.as_deref())?;
    let detail = store.detail(&id)?;
    drop(store);
    // Folder counts and folder-filtered lists read this.
    let _ = app.emit("meetings:changed", ());
    Ok(detail)
}

#[tauri::command]
pub fn get_meeting(state: State<'_, AppState>, id: String) -> Result<MeetingDetail> {
    let mut detail = {
        let store = state.store.lock().expect("store lock");
        store.detail(&id)?
    };
    // `recording` plus source files reads as "recover me" to the store, but a
    // live recording is not a crashed one. Only the recorder's own owner is
    // allowed to settle it.
    let live = state
        .active
        .lock()
        .map(|active| active.as_ref().map(|entry| entry.id.clone()))
        .unwrap_or(None);
    if live.as_deref() == Some(id.as_str()) {
        detail.can_recover = false;
    }
    Ok(detail)
}

#[tauri::command]
pub fn dashboard_stats(state: State<'_, AppState>) -> Result<DashboardStats> {
    let store = state.store.lock().expect("store lock");
    store.stats()
}

/// Settle a `recording` row that no in-memory recorder owns. A second app
/// process, or a quit that skipped the stop, leaves the row and its sources on
/// disk; mixing them here is what makes Stop reliable.
fn settle_orphan(state: &State<'_, AppState>, id: &str) -> Result<StopResult> {
    let dir = {
        let store = state.store.lock().expect("store lock");
        store
            .meeting_dir(id)?
            .ok_or_else(|| Error::NotFound(format!("Meeting {id} does not exist")))?
    };
    let samples = recover(std::path::Path::new(&dir))?;
    let duration_ms = samples * 1000 / TARGET_RATE as u64;
    let ended_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let store = state.store.lock().expect("store lock");
    store.finish_recording(id, &ended_at, duration_ms as i64)?;
    Ok(StopResult {
        meeting: store.detail(id)?,
        warnings: Vec::new(),
    })
}

/// The newest `recording` row, when no recorder object exists in this process.
fn orphan_recording(state: &State<'_, AppState>) -> Option<String> {
    let store = state.store.lock().ok()?;
    store.unfinished().ok()?.into_iter().next()
}

#[tauri::command]
pub fn recording_status(state: State<'_, AppState>) -> RecordingStatus {
    let recorder = state.recorder.lock().expect("recorder lock");
    match recorder.as_ref() {
        Some(recorder) => {
            let (mic, system) = recorder.levels();
            let active = state.active.lock().expect("active lock");
            RecordingStatus {
                active: true,
                meeting_id: active.as_ref().map(|a| a.id.clone()),
                elapsed_ms: recorder.elapsed_ms(),
                mic_level: mic,
                system_level: system,
            }
        }
        None => RecordingStatus {
            active: false,
            meeting_id: None,
            elapsed_ms: 0,
            mic_level: 0.0,
            system_level: 0.0,
        },
    }
}

#[tauri::command]
pub fn start_recording(
    app: AppHandle,
    state: State<'_, AppState>,
    options: StartOptions,
) -> Result<RecordingStatus> {
    let mut slot = state.recorder.lock().expect("recorder lock");
    if slot.is_some() {
        return Err(Error::Invalid("A recording is already running".into()));
    }

    let (settings_mic, settings_system, language, mic_device, live_transcript, force_family) = {
        let settings = state.settings.lock().expect("settings lock");
        (
            settings.record_mic,
            settings.record_system,
            options
                .language
                .clone()
                .unwrap_or_else(|| settings.meeting_language.clone()),
            settings.mic_device.clone(),
            settings.live_transcript,
            settings.force_family,
        )
    };

    let mic = options.mic.unwrap_or(settings_mic);
    let system = options.system.unwrap_or(settings_system);
    if !mic && !system {
        return Err(Error::Invalid(
            "Enable the microphone or system audio".into(),
        ));
    }

    let id = uuid::Uuid::new_v4().to_string();
    let started_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let dir = state.meetings_root.join(&id);

    {
        let store = state.store.lock().expect("store lock");
        let title = options
            .title
            .as_deref()
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| default_title(&started_at));
        store.insert_meeting(&NewMeeting {
            id: id.clone(),
            title,
            started_at: started_at.clone(),
            language: language.clone(),
            dir: dir.to_string_lossy().into_owned(),
            app: options.app.clone(),
        })?;
    }

    // The live panel needs the installed model before the meeting starts.
    let live_engine = if live_transcript {
        resolve_engine(&state.models_root, &language, force_family).ok()
    } else {
        None
    };
    let (live, on_live): (
        Option<LiveOptions>,
        Option<Arc<dyn Fn(LiveSegment) + Send + Sync>>,
    ) = match live_engine {
        Some((family, engine::EngineFiles::Sherpa(files))) => {
            let handle = app.clone();
            let meeting_id = id.clone();
            (
                Some(LiveOptions {
                    files,
                    family,
                    language: language.clone(),
                }),
                Some(Arc::new(move |segment: LiveSegment| {
                    let _ = handle.emit(
                        "live:segment",
                        serde_json::json!({
                            "meetingId": meeting_id,
                            "startMs": segment.start_ms,
                            "endMs": segment.end_ms,
                            "text": segment.text,
                        }),
                    );
                })),
            )
        }
        _ => (None, None),
    };

    let recorder_started = Recorder::start(RecordingOptions {
        dir: dir.clone(),
        mic,
        system,
        mic_device,
        live,
        on_live,
    });

    let recorder = match recorder_started {
        Ok(recorder) => recorder,
        Err(error) => {
            let store = state.store.lock().expect("store lock");
            let _ = store.delete_meeting(&id);
            let _ = std::fs::remove_dir_all(&dir);
            return Err(error);
        }
    };

    *slot = Some(recorder);
    *state.active.lock().expect("active lock") = Some(ActiveRecording { id: id.clone() });
    drop(slot);
    let _ = crate::menu::refresh_tray(&app, true);
    crate::notify(
        &app,
        "Recording started",
        "Muesli is capturing this meeting. Press ⌘. to stop.",
    );

    Ok(RecordingStatus {
        active: true,
        meeting_id: Some(id),
        elapsed_ms: 0,
        mic_level: 0.0,
        system_level: 0.0,
    })
}

/// Run the note pipeline in the background, unless no speech model is
/// installed. The meeting page hears `summary:done` and reloads.
/// Returns whether a pass actually started. A missing model is the common
/// reason it does not, and the caller says so in the save notice.
pub(crate) fn auto_finish(app: AppHandle, id: String, state: &State<'_, AppState>) -> bool {
    let force = match state.settings.lock() {
        Ok(settings) => settings.force_family,
        Err(_) => return false,
    };
    let language = match state.store.lock() {
        Ok(store) => match store.detail(&id) {
            Ok(detail) => detail.language,
            Err(_) => return false,
        },
        Err(_) => return false,
    };
    if resolve_engine(&state.models_root, &language, force).is_err() {
        return false;
    }
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let outcome = tauri::async_runtime::block_on(run_pipeline(&app, &state, &id));
        match &outcome {
            // The pass outlives the note, so the result has to reach the user
            // even when the window is hidden.
            Ok(detail) => crate::notify(
                &app,
                "Notes ready",
                &format!("{} is transcribed and summarized.", detail.title),
            ),
            Err(error) => {
                if let Ok(store) = state.store.lock() {
                    let _ = store.set_error(&id, &error.to_string());
                }
                crate::notify(&app, "Notes unavailable", &error.to_string());
                let _ = app.emit("summary:done", serde_json::json!({ "meetingId": id }));
            }
        }
        let _ = app.emit("meetings:changed", ());
    });
    true
}

/// The save notice promises only what will actually happen next.
fn saved_body(started: Option<bool>) -> &'static str {
    match started {
        Some(true) => "Notes are being written on this Mac.",
        Some(false) => "Add a speech model in Settings to transcribe this meeting.",
        None => "This meeting is saved.",
    }
}

/// Async so the capture thread join and the mix run off the main thread.
#[tauri::command]
pub async fn stop_recording(app: AppHandle, state: State<'_, AppState>) -> Result<StopResult> {
    let recorder = state.recorder.lock().expect("recorder lock").take();
    let active = state.active.lock().expect("active lock").take();
    let (Some(recorder), Some(active)) = (recorder, active) else {
        // Nothing captured in this process. If a row still says `recording`,
        // mix what reached disk and report it as a normal stop.
        if let Some(id) = orphan_recording(&state) {
            let result = settle_orphan(&state, &id)?;
            let started = auto_finish(app.clone(), id.clone(), &state);
            crate::notify(&app, "Recording saved", saved_body(Some(started)));
            return Ok(result);
        }
        return Err(Error::Invalid("No recording is running".into()));
    };

    let ended_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);

    let outcome = recorder.stop();
    let _ = crate::menu::refresh_tray(&app, false);
    match outcome {
        Ok(recording) => {
            {
                let store = state.store.lock().expect("store lock");
                store.finish_recording(&active.id, &ended_at, recording.duration_ms as i64)?;
            }
            let store = state.store.lock().expect("store lock");
            let meeting = store.detail(&active.id)?;
            drop(store);
            // Stop owns the pipeline, so a stop from the menu panel, a menu
            // command, or a shortcut all finish the same way. Only a clean
            // recording with an installed model runs it.
            let started = if meeting.segments.is_empty() && recording.warnings.is_empty() {
                Some(auto_finish(app.clone(), meeting.id.clone(), &state))
            } else {
                None
            };
            crate::notify(&app, "Recording saved", saved_body(started));
            Ok(StopResult {
                meeting,
                warnings: recording.warnings,
            })
        }
        Err(error) => {
            // Nothing is capturing any more, so the row must not stay "recording".
            // The meeting still exists and its source audio is recoverable, so
            // this returns it instead of leaving the UI on the record screen.
            let message = error.to_string();
            let store = state.store.lock().expect("store lock");
            store.finish_failed(&active.id, &ended_at, &message)?;
            let meeting = store.detail(&active.id)?;
            drop(store);
            crate::notify(&app, "Recording stopped early", &message);
            Ok(StopResult {
                meeting,
                warnings: vec![message],
            })
        }
    }
}

async fn run_pipeline(
    app: &AppHandle,
    state: &State<'_, AppState>,
    id: &str,
) -> Result<MeetingDetail> {
    let mut detail = state.store.lock().expect("store lock").detail(id)?;
    if detail.segments.is_empty() {
        // The meeting's stored language wins over the current setting: a
        // recording made in Spanish must not be transcribed as English.
        let language = detail.language.clone();
        detail = run_transcription(app, state, id, Some(language), None).await?;
    }
    if detail.segments.is_empty() {
        return Err(Error::Invalid(
            "No speech was found in this recording.".into(),
        ));
    }
    if detail
        .summary
        .as_deref()
        .map_or(true, |text| text.trim().is_empty())
    {
        detail = run_summary(app, state, id, None).await?;
    }
    if detail
        .enhanced_summary
        .as_deref()
        .map_or(true, |text| text.trim().is_empty())
    {
        detail = enhance_for(app, state, id, None).await?;
    }
    let _ = app.emit("meetings:changed", ());
    Ok(detail)
}

#[tauri::command]
pub async fn transcribe(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    language: Option<String>,
    family: Option<Family>,
) -> Result<MeetingDetail> {
    let outcome = match run_transcription(&app, &state, &id, language, family).await {
        Ok(_) => run_pipeline(&app, &state, &id).await,
        Err(error) => Err(error),
    };
    if let Err(error) = &outcome {
        if let Ok(store) = state.store.lock() {
            let _ = store.set_error(&id, &error.to_string());
        }
        // A pass that outlived its view still has to tell an open note.
        let _ = app.emit("transcription:done", serde_json::json!({ "meetingId": id }));
    }
    outcome
}

async fn run_transcription(
    app: &AppHandle,
    state: &State<'_, AppState>,
    id: &str,
    language: Option<String>,
    family_override: Option<Family>,
) -> Result<MeetingDetail> {
    let (dir, language, force_family, model_root) = {
        let store = state.store.lock().expect("store lock");
        let dir = store
            .meeting_dir(id)?
            .ok_or_else(|| Error::NotFound(format!("Meeting {id} does not exist")))?;
        drop(store);
        let settings = state.settings.lock().expect("settings lock");
        let language = language
            .clone()
            .unwrap_or_else(|| settings.meeting_language.clone());
        (
            dir,
            language,
            family_override.or(settings.force_family),
            state.models_root.clone(),
        )
    };

    let (family, files) = resolve_engine(&model_root, &language, force_family)?;

    {
        let store = state.store.lock().expect("store lock");
        store.set_language(id, &language)?;
        store.set_model(id, family.id())?;
        store.set_status(id, STATUS_TRANSCRIBING)?;
    }

    let mixed = PathBuf::from(&dir).join("mixed.wav");
    if !mixed.exists() {
        return Err(Error::NotFound("This meeting has no audio file".into()));
    }

    // A one-time download; a failure leaves the source labels in place.
    let diarize_models = crate::diarize::ensure_models(&model_root).await.ok();

    let handle = app.clone();
    let meeting_id = id.to_string();
    let lang = language.clone();
    let base = PathBuf::from(&dir);
    let segments = tauri::async_runtime::spawn_blocking(move || {
        let progress_cb: Arc<dyn Fn(u32, u32) + Send + Sync> = Arc::new(move |done, total| {
            let _ = handle.emit(
                "transcription:progress",
                serde_json::json!({ "meetingId": meeting_id, "done": done, "total": total }),
            );
        });
        let raw = match &files {
            engine::EngineFiles::Sherpa(sherpa) => {
                engine::transcribe(&mixed, sherpa, family, &lang, &*progress_cb)?
            }
            engine::EngineFiles::Ggml(model) => {
                engine::transcribe_ggml(&mixed, model, &lang, &progress_cb)?
            }
        };

        let timeline = speaker_timeline(&base);
        let mut segments: Vec<TranscriptSegment> = raw
            .iter()
            .filter(|segment| is_speech_like(&segment.text))
            .enumerate()
            .map(|(index, segment)| TranscriptSegment {
                index: index as i64,
                start_ms: segment.start_ms as i64,
                end_ms: segment.end_ms as i64,
                speaker: analytics::speaker_in_window(&timeline, segment.start_ms, segment.end_ms)
                    .unwrap_or_else(|| analytics::SPEAKER_MIC.to_string()),
                text: segment.text.clone(),
            })
            .collect();

        if let Some(models) = &diarize_models {
            let mic = base.join("mic.wav");
            let system = base.join("system.wav");
            let mic_turns = if mic.is_file() {
                crate::diarize::run(&mic, models).unwrap_or_default()
            } else {
                Vec::new()
            };
            let system_turns = if system.is_file() {
                crate::diarize::run(&system, models).unwrap_or_default()
            } else {
                Vec::new()
            };
            segments = crate::diarize::assign(segments, &mic_turns, &system_turns);
        }

        Ok::<Vec<TranscriptSegment>, Error>(segments)
    })
    .await
    .map_err(|e| Error::Invalid(format!("Transcription task failed: {e}")))??;

    let detail = {
        let store = state.store.lock().expect("store lock");
        store.replace_segments(id, &segments)?;
        if segments.is_empty() {
            // Settle honestly: silence is not a model failure, but "Transcribed"
            // with nothing shown reads like a bug.
            store.set_error(id, "No speech was found in this recording.")?;
        }
        store.detail(id)?
    };

    refresh_semantics(&state, &id);

    let _ = app.emit("transcription:done", serde_json::json!({ "meetingId": id }));
    Ok(detail)
}

/// Pick the model that will run this meeting.
///
/// The language's own family wins. When it is not installed, any other
/// installed family that covers the language runs instead, so a user with one
/// Whisper download is never blocked by a missing dedicated model.
fn resolve_engine(
    models_root: &std::path::Path,
    language: &str,
    force: Option<Family>,
) -> Result<(Family, engine::EngineFiles)> {
    let preferred = registry::family_for(language, force);
    let load = |family: Family| -> Result<engine::EngineFiles> {
        let dir = models_root.join(family.id());
        if let Ok(files) = engine::resolve(&dir, family) {
            return Ok(engine::EngineFiles::Sherpa(files));
        }
        if let Some(files) = market::family_dirs(models_root, family)
            .iter()
            .find_map(|repo| engine::resolve(repo, family).ok())
        {
            return Ok(engine::EngineFiles::Sherpa(files));
        }
        if family == Family::Whisper {
            if let Some(model) = engine::ggml_in_market(models_root) {
                return Ok(engine::EngineFiles::Ggml(model));
            }
        }
        Err(not_installed(family))
    };

    if let Ok(files) = load(preferred) {
        return Ok((preferred, files));
    }
    if force.is_some() {
        return Err(not_installed(preferred));
    }

    let mut candidates: Vec<Family> = registry::Family::all().to_vec();
    // Dedicated models first, then small Whisper, then medium: the order a
    // user would pick by hand.
    candidates.sort_by_key(|family| match family {
        registry::Family::Whisper => 1,
        registry::Family::WhisperMedium => 2,
        _ => 0,
    });
    for family in candidates {
        if family == preferred || !registry::supports(family, language) {
            continue;
        }
        if let Ok(files) = load(family) {
            return Ok((family, files));
        }
    }
    Err(not_installed(preferred))
}

/// Whisper invents text on silence: one character repeated many times, or a
/// bracketed noise tag. Neither is speech, so neither reaches the transcript.
fn is_speech_like(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.starts_with('(') && trimmed.ends_with(')') {
        return false;
    }
    let letters: Vec<char> = trimmed
        .chars()
        .filter(|letter| letter.is_alphanumeric())
        .collect();
    if letters.len() < 8 {
        return true;
    }
    let mut counts = std::collections::HashMap::new();
    for letter in &letters {
        *counts.entry(*letter).or_insert(0usize) += 1;
    }
    let top = counts.values().copied().max().unwrap_or(0);
    (top as f32 / letters.len() as f32) < 0.45
}

fn not_installed(family: Family) -> Error {
    Error::Model(format!(
        "The {} model is not installed. Install it in Settings.",
        family.label()
    ))
}

fn speaker_timeline(dir: &std::path::Path) -> Vec<analytics::SpeakerSegment> {
    let read = |name: &str| -> Vec<f32> {
        let path = dir.join(name);
        if !path.exists() {
            return Vec::new();
        }
        wav::read_mono(&path)
            .map(|(_, samples)| samples)
            .unwrap_or_default()
    };
    let mic = read("mic.wav");
    let system = read("system.wav");
    if mic.is_empty() && system.is_empty() {
        return Vec::new();
    }
    analytics::speaker_timeline(&mic, &system, TARGET_RATE)
}

#[tauri::command]
pub async fn summarize(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    recipe_id: Option<String>,
) -> Result<MeetingDetail> {
    let outcome = run_summary(&app, &state, &id, recipe_id).await;
    match &outcome {
        // The second variant is part of the note, not a separate chore.
        // Best effort: a failed rewrite leaves the first note intact.
        Ok(detail) if detail.enhanced_summary.is_none() => {
            let _ = enhance_for(&app, &state, &id, None).await;
            let store = state.store.lock().expect("store lock");
            return store.detail(&id);
        }
        Err(error) => {
            if let Ok(store) = state.store.lock() {
                let _ = store.set_error(&id, &error.to_string());
            }
        }
        Ok(_) => {}
    }
    outcome
}

/// Write the Enhanced note: a formatted rewrite of the first note and transcript.
/// Never replaces the first note, so the user can compare both.
#[tauri::command]
pub async fn enhance_notes(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    recipe_id: Option<String>,
) -> Result<MeetingDetail> {
    enhance_for(&app, &state, &id, recipe_id).await
}

async fn enhance_for(
    app: &AppHandle,
    state: &State<'_, AppState>,
    id: &str,
    recipe_id: Option<String>,
) -> Result<MeetingDetail> {
    let (detail, settings, instructions) = {
        let store = state.store.lock().expect("store lock");
        let detail = store.detail(id)?;
        drop(store);
        let settings = state.settings.lock().expect("settings lock").clone();
        let recipe = recipe_id.as_deref().unwrap_or("standard");
        let instructions = recipes::instructions(recipe, &settings.recipes).unwrap_or_default();
        (detail, settings, instructions)
    };

    if detail.segments.is_empty() {
        return Err(Error::Invalid("Transcribe the meeting first".into()));
    }
    let Some(base) = detail
        .summary
        .as_deref()
        .filter(|text| !text.trim().is_empty())
    else {
        return Err(Error::Invalid(
            "Write the first note before you enhance it".into(),
        ));
    };

    let items = detail
        .items
        .iter()
        .map(|item| format!("- ({}) {}", item.kind, item.text))
        .collect::<Vec<_>>()
        .join("\n");
    let transcript = transcript_text(&detail);
    let notes = (!detail.user_notes.trim().is_empty()).then_some(detail.user_notes.as_str());

    let sink: crate::acp::DeltaSink = {
        let app = app.clone();
        let id = id.to_string();
        std::sync::Arc::new(move |text: &str| {
            let _ = app.emit(
                "summary:delta",
                serde_json::json!({ "meetingId": id, "kind": "enhanced", "text": text }),
            );
        })
    };
    let enhanced = summary::enhance_streaming(
        &settings,
        &detail.language,
        &transcript,
        base,
        &items,
        notes,
        &instructions,
        sink,
    )
    .await?;

    let detail = {
        let store = state.store.lock().expect("store lock");
        store.set_enhanced_summary(id, &enhanced)?;
        store.detail(id)?
    };
    refresh_semantics(&state, &id);
    let _ = app.emit("summary:done", serde_json::json!({ "meetingId": id }));
    Ok(detail)
}

async fn run_summary(
    app: &AppHandle,
    state: &State<'_, AppState>,
    id: &str,
    recipe_id: Option<String>,
) -> Result<MeetingDetail> {
    let (detail, settings, instructions) = {
        let store = state.store.lock().expect("store lock");
        let detail = store.detail(id)?;
        drop(store);
        let settings = state.settings.lock().expect("settings lock").clone();
        let id = recipe_id.as_deref().unwrap_or("standard");
        let instructions = recipes::instructions(id, &settings.recipes).unwrap_or_default();
        (detail, settings, instructions)
    };

    if detail.segments.is_empty() {
        return Err(Error::Invalid("Transcribe the meeting first".into()));
    }

    {
        let store = state.store.lock().expect("store lock");
        store.set_status(id, STATUS_SUMMARIZING)?;
    }

    let transcript = transcript_text(&detail);
    let notes = (!detail.user_notes.trim().is_empty()).then_some(detail.user_notes.as_str());
    let summary = summary::summarize(
        &settings,
        &detail.language,
        &transcript,
        notes,
        &instructions,
    )
    .await?;

    let mut items: Vec<NewItem> = Vec::new();
    for action in &summary.actions {
        items.push(NewItem {
            kind: "action".into(),
            text: action.text.clone(),
            owner: action.owner.clone(),
            quote: action.quote.clone(),
        });
    }
    for decision in &summary.decisions {
        items.push(NewItem {
            kind: "decision".into(),
            text: decision.text.clone(),
            owner: decision.owner.clone(),
            quote: decision.quote.clone(),
        });
    }

    let mut detail = {
        let store = state.store.lock().expect("store lock");
        store.replace_items(id, &items)?;
        store.set_summary(id, &summary.summary)?;
        store.detail(id)?
    };

    if detail.title == default_title(&detail.started_at) {
        if let Ok(title) = summary::title(&settings, &detail.language, &summary.summary).await {
            if !title.is_empty() {
                let renamed = {
                    let store = state.store.lock().expect("store lock");
                    store.rename_meeting(id, &title).is_ok()
                };
                if renamed {
                    detail.title = title;
                }
            }
        }
    }

    refresh_semantics(&state, &id);
    let _ = app.emit("summary:done", serde_json::json!({ "meetingId": id }));
    Ok(detail)
}

fn transcript_text(detail: &MeetingDetail) -> String {
    let mut out = String::new();
    for segment in &detail.segments {
        out.push_str(&format!(
            "[{}] {}: {}\n",
            export::timestamp(segment.start_ms.max(0) as u64),
            display_speaker(detail, &segment.speaker),
            segment.text
        ));
    }
    out
}

pub fn display_speaker(detail: &MeetingDetail, label: &str) -> String {
    detail
        .speakers
        .get(label)
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| label.to_string())
}

#[tauri::command]
pub async fn draft_email(state: State<'_, AppState>, meeting_id: String) -> Result<String> {
    let (detail, settings) = {
        let store = state.store.lock().expect("store lock");
        let detail = store.detail(&meeting_id)?;
        drop(store);
        let settings = state.settings.lock().expect("settings lock").clone();
        (detail, settings)
    };
    let summary_text = detail
        .summary
        .as_deref()
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| Error::Invalid("Write the notes first".into()))?;
    let items: Vec<String> = detail
        .items
        .iter()
        .map(|item| format!("{}: {}", item.kind, item.text))
        .collect();
    summary::draft_email(
        &settings,
        &detail.language,
        &detail.title,
        summary_text,
        &items,
    )
    .await
}

#[tauri::command]
pub fn set_meeting_notes(state: State<'_, AppState>, id: String, notes: String) -> Result<()> {
    {
        let store = state.store.lock().expect("store lock");
        store.set_user_notes(&id, &notes)?;
    }
    refresh_semantics(&state, &id);
    Ok(())
}

#[tauri::command]
pub fn set_speakers(
    state: State<'_, AppState>,
    id: String,
    speakers: BTreeMap<String, String>,
) -> Result<MeetingDetail> {
    let detail = {
        let store = state.store.lock().expect("store lock");
        store.set_speakers(&id, &speakers)?;
        store.detail(&id)?
    };
    refresh_semantics(&state, &id);
    Ok(detail)
}

#[tauri::command]
pub fn calendar_status() -> calendar::CalendarStatus {
    calendar::status()
}

/// Shows the macOS calendar prompt. Nothing is read before the user answers.
#[tauri::command]
pub async fn request_calendar_access() -> calendar::CalendarStatus {
    calendar::request_access().await
}

#[tauri::command]
pub async fn upcoming_events(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<calendar::CalendarEvent>> {
    let (enabled, ids) = {
        let settings = state.settings.lock().expect("settings lock");
        (settings.calendar_enabled, settings.calendar_ids.clone())
    };
    if !enabled {
        return Ok(Vec::new());
    }
    Ok(calendar::upcoming(limit.unwrap_or(4).clamp(1, 50), ids).await)
}

#[tauri::command]
pub async fn calendar_calendars() -> Vec<calendar::CalendarInfo> {
    calendar::calendars().await
}

#[tauri::command]
pub async fn update_calendar_event(
    id: String,
    edit: calendar::EventEdit,
) -> Result<calendar::CalendarEvent> {
    calendar::update(&id, edit).await
}

#[tauri::command]
pub async fn delete_calendar_event(id: String) -> Result<()> {
    calendar::remove(&id).await
}

#[tauri::command]
pub async fn create_calendar_event(event: calendar::NewEvent) -> Result<calendar::CalendarEvent> {
    calendar::create(event).await
}

#[tauri::command]
pub fn list_recipes(state: State<'_, AppState>) -> Vec<Recipe> {
    let settings = state.settings.lock().expect("settings lock");
    recipes::list(&settings.recipes)
}

#[tauri::command]
pub fn save_recipe(state: State<'_, AppState>, recipe: Recipe) -> Result<Vec<Recipe>> {
    if recipe.builtin {
        return Err(Error::Invalid("Builtin recipes cannot be edited".into()));
    }
    let name = recipe.name.trim().to_string();
    if name.is_empty() {
        return Err(Error::Invalid("A recipe needs a name".into()));
    }
    if recipe.instructions.trim().is_empty() {
        return Err(Error::Invalid("A recipe needs instructions".into()));
    }

    let mut settings = state.settings.lock().expect("settings lock");
    if settings.recipes.len() >= 20 && !settings.recipes.iter().any(|r| r.id == recipe.id) {
        return Err(Error::Invalid("The recipe list is full".into()));
    }
    let mut next = recipe;
    next.name = name;
    if next.id.trim().is_empty() {
        next.id = uuid::Uuid::new_v4().to_string();
    }
    match settings
        .recipes
        .iter_mut()
        .find(|entry| entry.id == next.id)
    {
        Some(existing) => *existing = next,
        None => settings.recipes.push(next),
    }
    let all = recipes::list(&settings.recipes);
    settings::save(&state.settings_path, &settings)?;
    Ok(all)
}

#[tauri::command]
pub fn delete_recipe(state: State<'_, AppState>, id: String) -> Result<Vec<Recipe>> {
    if recipes::BUILTINS.iter().any(|entry| entry.id == id) {
        return Err(Error::Invalid("Builtin recipes cannot be deleted".into()));
    }
    let mut settings = state.settings.lock().expect("settings lock");
    settings.recipes.retain(|entry| entry.id != id);
    let all = recipes::list(&settings.recipes);
    settings::save(&state.settings_path, &settings)?;
    Ok(all)
}

#[tauri::command]
pub async fn chat(
    state: State<'_, AppState>,
    meeting_id: Option<String>,
    question: String,
    history: Vec<ChatTurn>,
    folder_id: Option<String>,
    conversation: Option<String>,
) -> Result<ChatAnswer> {
    chat_impl(
        &state,
        meeting_id,
        question,
        history,
        folder_id,
        conversation,
        None,
        None,
    )
    .await
}

/// Cancellation flags for in-flight chat streams, by frontend token.
static CHAT_CANCELS: std::sync::LazyLock<
    std::sync::Mutex<
        std::collections::HashMap<String, std::sync::Arc<std::sync::atomic::AtomicBool>>,
    >,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

fn chat_cancel_flag(token: &str) -> std::sync::Arc<std::sync::atomic::AtomicBool> {
    CHAT_CANCELS
        .lock()
        .expect("chat cancel lock")
        .entry(token.to_string())
        .or_insert_with(|| std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)))
        .clone()
}

fn drop_chat_flag(token: &str) {
    if let Ok(mut map) = CHAT_CANCELS.lock() {
        map.remove(token);
    }
}

#[tauri::command]
pub fn cancel_chat(token: String) {
    if let Some(flag) = CHAT_CANCELS.lock().expect("chat cancel lock").get(&token) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

/// Same answer as `chat`, but each text fragment is emitted as it arrives so the
/// page renders the reply while it is still being written.
#[tauri::command]
pub async fn chat_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    meeting_id: Option<String>,
    question: String,
    history: Vec<ChatTurn>,
    folder_id: Option<String>,
    conversation: Option<String>,
    token: Option<String>,
) -> Result<ChatAnswer> {
    // A question is when the index matters, so start the catch-up pass now. It
    // answers from keyword hits while the vectors build.
    if meeting_id.is_none() {
        spawn_index(app.clone());
    }
    let flag = token.as_deref().map(chat_cancel_flag);
    let result = chat_impl(
        &state,
        meeting_id,
        question,
        history,
        folder_id,
        conversation,
        Some(app),
        flag,
    )
    .await;
    if let Some(token) = &token {
        drop_chat_flag(token);
    }
    result
}

/// Kick off a background index pass. The page keeps answering with keyword hits
/// until the vectors are ready, and `semantic_progress` reports how far it got.
fn spawn_index(app: AppHandle) {
    if app.state::<AppState>().semantic.progress().running {
        return;
    }
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        // Bytes arrive many times per second; the UI only needs a few updates
        // per second, so coalesce them here.
        let (tx, rx) = std::sync::mpsc::channel::<(u64, u64)>();
        state.semantic.watch_download(Some(tx));
        let drain_app = app.clone();
        let drain = std::thread::spawn(move || {
            let mut last = std::time::Instant::now();
            for (done, total) in rx {
                if last.elapsed() < std::time::Duration::from_millis(200) {
                    continue;
                }
                last = std::time::Instant::now();
                let _ = drain_app.emit(
                    "semantic:progress",
                    serde_json::json!({
                        "running": true,
                        "done": 0,
                        "total": 0,
                        "detail": "Downloading the embedding model",
                        "downloadDone": done,
                        "downloadTotal": total,
                        "error": null,
                    }),
                );
            }
        });
        let result = ensure_semantic(Some(&app), &state);
        // Dropping the sender ends the drain loop.
        state.semantic.watch_download(None);
        let _ = drain.join();
        let progress = state.semantic.progress();
        let _ = app.emit(
            "semantic:progress",
            serde_json::json!({
                "running": progress.running,
                "done": progress.done,
                "total": progress.total,
                "detail": progress.detail,
                "downloadDone": progress.download_done,
                "downloadTotal": progress.download_total,
                "error": result.err().map(|error| error.to_string()),
            }),
        );
    });
}

/// Write the progress and tell the page at once. A pass over a large library
/// takes minutes, so a value read only at the end would look stuck.
fn set_semantic_progress(
    app: Option<&AppHandle>,
    state: &AppState,
    running: bool,
    done: usize,
    total: usize,
    detail: &str,
) {
    state.semantic.set_progress(running, done, total, detail);
    if let Some(app) = app {
        let progress = state.semantic.progress();
        let _ = app.emit(
            "semantic:progress",
            serde_json::json!({
                "running": running,
                "done": done,
                "total": total,
                "detail": detail,
                "downloadDone": progress.download_done,
                "downloadTotal": progress.download_total,
                "error": null,
            }),
        );
    }
}

#[tauri::command]
pub fn index_semantics(app: AppHandle) -> Result<()> {
    spawn_index(app);
    Ok(())
}

#[tauri::command]
pub fn semantic_progress(state: State<'_, AppState>) -> semantic::Progress {
    state.semantic.progress()
}

fn store_detail(state: &AppState, id: &str) -> Result<MeetingDetail> {
    let store = state.store.lock().expect("store lock");
    store.detail(id)
}

/// Build the local index for meetings that changed since the last question.
/// The embedding model downloads once, then stays in the app data folder.
pub(crate) fn ensure_semantic(app: Option<&AppHandle>, state: &AppState) -> Result<()> {
    let embedded = {
        let store = state.store.lock().expect("store lock");
        store.embedded_chunk_count()?
    };
    if embedded > 0 && state.semantic.size().unwrap_or(0) == 0 {
        let store = state.store.lock().expect("store lock");
        store.reset_embedded()?;
    }

    let pending = {
        let store = state.store.lock().expect("store lock");
        store.meetings_needing_chunks()?
    };
    if pending.is_empty() {
        set_semantic_progress(app, state, false, 0, 0, "");
        return Ok(());
    }

    let total = pending.len();
    set_semantic_progress(app, state, true, 0, total, "Loading the embedding model");
    for (index, id) in pending.iter().enumerate() {
        let (chunks, ids) = {
            let store = state.store.lock().expect("store lock");
            let detail = store.detail(id)?;
            let chunks = semantic::meeting_chunks(&detail);
            let ids = store.replace_chunks(id, &chunks)?;
            (chunks, ids)
        };
        if chunks.is_empty() {
            continue;
        }
        set_semantic_progress(app, state, true, index, total, "Embedding meetings");
        let items: Vec<(i64, semantic::Chunk)> = ids.into_iter().zip(chunks).collect();
        state.semantic.add(&items)?;
        let ids: Vec<i64> = items.iter().map(|(chunk_id, _)| *chunk_id).collect();
        let store = state.store.lock().expect("store lock");
        store.mark_chunks_embedded(&ids)?;
        set_semantic_progress(app, state, true, index + 1, total, "Embedding meetings");
    }
    set_semantic_progress(app, state, false, total, total, "Ready");
    Ok(())
}

/// Vector neighbors as transcript hits. Failures fall back to keyword search.
fn semantic_hits(
    state: &AppState,
    question: &str,
    folder: Option<&str>,
    limit: usize,
) -> Vec<SegmentHit> {
    // The index builds in the background; until it has vectors, keyword hits
    // alone answer and the page shows the progress.
    if state.semantic.size().unwrap_or(0) == 0 {
        return Vec::new();
    }
    let neighbors = match state.semantic.search(question, limit) {
        Ok(rows) => rows,
        Err(error) => {
            eprintln!("semantic search failed: {error}");
            return Vec::new();
        }
    };
    if neighbors.is_empty() {
        return Vec::new();
    }
    let ids: Vec<i64> = neighbors.iter().map(|(id, _)| *id).collect();
    let rows = match state
        .store
        .lock()
        .expect("store lock")
        .chunk_rows(&ids, folder)
    {
        Ok(rows) => rows,
        Err(_) => return Vec::new(),
    };
    let by_id: std::collections::HashMap<i64, crate::store::ChunkRow> =
        rows.into_iter().map(|row| (row.id, row)).collect();
    ids.iter()
        .filter_map(|id| by_id.get(id))
        .map(|row| SegmentHit {
            meeting_id: row.meeting_id.clone(),
            title: row.title.clone(),
            start_ms: row.start_ms.unwrap_or(0),
            text: row.text.clone(),
        })
        .collect()
}

/// A meeting changed; drop its chunks now and rebuild on the next question.
fn refresh_semantics(state: &AppState, meeting_id: &str) {
    let ids = state
        .store
        .lock()
        .ok()
        .and_then(|store| store.invalidate_chunks(meeting_id).ok())
        .unwrap_or_default();
    if !ids.is_empty() {
        let _ = state.semantic.remove(&ids);
    }
}

async fn chat_impl(
    state: &AppState,
    meeting_id: Option<String>,
    question: String,
    history: Vec<ChatTurn>,
    folder_id: Option<String>,
    conversation: Option<String>,
    app: Option<AppHandle>,
    cancel: Option<std::sync::Arc<std::sync::atomic::AtomicBool>>,
) -> Result<ChatAnswer> {
    let settings = state.settings.lock().expect("settings lock").clone();

    let scope = match (meeting_id.as_deref(), folder_id.as_deref()) {
        (Some(id), _) => format!("meeting:{id}"),
        (None, Some(id)) => format!("folder:{id}"),
        (None, None) => "library".to_string(),
    };
    // A conversation is minted on the first question, so a page always has one
    // before it asks and the history list has something to show.
    let thread = match conversation.as_deref() {
        Some(id) if !id.trim().is_empty() => id.to_string(),
        _ => {
            let store = state.store.lock().expect("store lock");
            let created = store.create_conversation(&scope, &chat::title(&question))?;
            drop(store);
            created.id
        }
    };
    {
        let store = state.store.lock().expect("store lock");
        let _ = store.touch_conversation(&thread);
    }

    let context = match meeting_id.as_deref() {
        Some(id) => chat::meeting_context(&store_detail(state, id)?),
        None => {
            let folder = folder_id.as_deref();
            let (summaries, lexical) = {
                let store = state.store.lock().expect("store lock");
                (
                    store.recent_summaries(20, folder)?,
                    store.segment_matches(&chat::keywords(&question), 12, folder)?,
                )
            };
            let semantic = semantic_hits(state, &question, folder, 12);
            chat::library_context(&summaries, &chat::merge_hits(lexical, semantic, 12))
        }
    };

    let system = format!(
        "{}\n{}",
        context.system,
        summary::effort_note(&settings.thinking_effort)
    );
    let answer_fut = async {
        match app {
            Some(app) => {
                let sink: crate::acp::DeltaSink = {
                    let app = app.clone();
                    std::sync::Arc::new(move |text: &str| {
                        let _ = app.emit("chat:delta", text.to_string());
                    })
                };
                let trace: crate::acp::TraceSink = {
                    let app = app.clone();
                    std::sync::Arc::new(move |event: serde_json::Value| {
                        let _ = app.emit("chat:trace", event);
                    })
                };
                summary::ask_stream(&settings, &system, &history, &question, sink, Some(trace))
                    .await
            }
            None => summary::ask(&settings, &system, &history, &question).await,
        }
    };
    let timed = tokio::time::timeout(std::time::Duration::from_secs(300), answer_fut);
    let timeout_error = || {
        Error::Invalid(
            "The model did not answer in five minutes. Try another model or agent.".into(),
        )
    };
    let answer = match cancel {
        Some(flag) => {
            tokio::select! {
                result = timed => result.map_err(|_| timeout_error())??,
                _ = async move {
                    loop {
                        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                        if flag.load(std::sync::atomic::Ordering::Relaxed) {
                            break;
                        }
                    }
                } => {
                    return Err(Error::Invalid("Chat stopped by user".into()));
                }
            }
        }
        None => timed.await.map_err(|_| timeout_error())??,
    };

    // The thread is the page's memory: both sides land in SQLite so a restart
    // replays it. A write failure must not lose an answer already shown.
    {
        let store = state.store.lock().expect("store lock");
        let _ = store.append_chat_turn(&thread, "user", question.trim(), None);
        let sources = serde_json::to_string(&context.sources).ok();
        let _ = store.append_chat_turn(&thread, "assistant", &answer, sources.as_deref());
    }

    Ok(ChatAnswer {
        answer,
        sources: context.sources,
        conversation: thread,
    })
}

/// Thread id rules live here so the page and the command agree.
fn thread_name(meeting_id: Option<&str>, folder_id: Option<&str>) -> String {
    match (meeting_id, folder_id) {
        (Some(id), _) => format!("meeting:{id}"),
        (None, Some(id)) => format!("folder:{id}"),
        (None, None) => "library".to_string(),
    }
}

#[tauri::command]
pub fn chat_history(
    state: State<'_, AppState>,
    conversation: String,
) -> Result<Vec<crate::store::StoredTurn>> {
    let store = state.store.lock().expect("store lock");
    store.chat_thread(&conversation, 200)
}

#[tauri::command]
pub fn chat_truncate(state: State<'_, AppState>, conversation: String, keep: usize) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .truncate_chat_thread(&conversation, keep)
}

#[tauri::command]
pub fn chat_conversations(
    state: State<'_, AppState>,
    meeting_id: Option<String>,
    folder_id: Option<String>,
) -> Result<Vec<crate::store::Conversation>> {
    let scope = thread_name(meeting_id.as_deref(), folder_id.as_deref());
    let store = state.store.lock().expect("store lock");
    store.conversations(&scope, 50)
}

#[tauri::command]
pub fn rename_chat_conversation(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .rename_conversation(&id, &title)
}

#[tauri::command]
pub fn pin_chat_conversation(state: State<'_, AppState>, id: String, pinned: bool) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .set_conversation_pinned(&id, pinned)
}

#[tauri::command]
pub fn set_chat_folder(
    state: State<'_, AppState>,
    id: String,
    folder_id: Option<String>,
) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .set_conversation_folder(&id, folder_id.as_deref())
}

#[tauri::command]
pub fn delete_chat_conversation(state: State<'_, AppState>, conversation: String) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.delete_conversation(&conversation)
}

#[tauri::command]
pub fn list_microphones() -> Vec<String> {
    crate::audio::mic::input_devices()
}

#[tauri::command]
pub fn rename_meeting(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<MeetingDetail> {
    let detail = {
        let store = state.store.lock().expect("store lock");
        store.rename_meeting(&id, &title)?;
        store.detail(&id)?
    };
    refresh_semantics(&state, &id);
    Ok(detail)
}

#[tauri::command]
pub fn set_item_done(
    state: State<'_, AppState>,
    id: String,
    item_id: i64,
    done: bool,
) -> Result<MeetingDetail> {
    let store = state.store.lock().expect("store lock");
    store.set_item_done(&id, item_id, done)?;
    store.detail(&id)
}

/// Mix source audio left behind by a crash, so the meeting can be transcribed.
/// Async so the file work runs off the main thread.
#[tauri::command]
pub async fn recover_meeting(state: State<'_, AppState>, id: String) -> Result<MeetingDetail> {
    let (dir, status) = {
        let store = state.store.lock().expect("store lock");
        let detail = store.detail(&id)?;
        let dir = store
            .meeting_dir(&id)?
            .ok_or_else(|| Error::NotFound(format!("Meeting {id} does not exist")))?;
        (dir, detail.status)
    };

    if status != STATUS_FAILED && status != STATUS_RECORDING {
        return Err(Error::Invalid("This meeting does not need recovery".into()));
    }

    let samples = recover(std::path::Path::new(&dir))?;
    let duration_ms = samples * 1000 / TARGET_RATE as u64;
    let ended_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);

    let store = state.store.lock().expect("store lock");
    store.finish_recording(&id, &ended_at, duration_ms as i64)?;
    store.detail(&id)
}

/// Hide the tray popover. The panel calls this after any action so the app
/// comes forward instead of sitting behind a menu-like window.
#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    crate::menu::hide_panel(&app);
}

/// Run a panel command in the main window. The panel owns no routing, so it
/// names an action and the main window performs it.
#[tauri::command]
pub fn panel_command(app: AppHandle, command: String) {
    crate::menu::dispatch(&app, &command);
}

#[tauri::command]
pub fn delete_meeting(state: State<'_, AppState>, id: String) -> Result<()> {
    let (dir, stale) = {
        let store = state.store.lock().expect("store lock");
        let dir = store.meeting_dir(&id)?;
        let stale = store.invalidate_chunks(&id)?;
        store.delete_meeting(&id)?;
        (dir, stale)
    };
    if !stale.is_empty() {
        let _ = state.semantic.remove(&stale);
    }
    if let Some(dir) = dir {
        backup::remove_meeting_dir(&state.meetings_root, std::path::Path::new(&dir))?;
    }
    Ok(())
}

/// Async so the blocking save panel runs off the main thread.
#[tauri::command]
pub async fn export_meeting(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<String>> {
    let detail = {
        let store = state.store.lock().expect("store lock");
        store.detail(&id)?
    };
    let markdown = export::markdown(&detail);

    let file_name = format!(
        "{}.md",
        detail
            .title
            .chars()
            .map(|c| if c.is_alphanumeric() { c } else { '-' })
            .collect::<String>()
            .trim_matches('-')
            .to_lowercase()
    );

    let Some(target) = app
        .dialog()
        .file()
        .set_file_name(&file_name)
        .add_filter("Markdown", &["md"])
        .blocking_save_file()
    else {
        return Ok(None);
    };

    let path = target.into_path().map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(&path, markdown)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Save text the webview produced, such as a diagram's SVG. The save panel
/// keeps the destination in the user's hands.
#[tauri::command]
pub async fn save_text(
    app: AppHandle,
    file_name: String,
    contents: String,
    extension: String,
) -> Result<Option<String>> {
    let Some(target) = app
        .dialog()
        .file()
        .set_file_name(&file_name)
        .add_filter("File", &[extension.as_str()])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(&path, contents)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Write a standalone HTML document the user can send to anyone. The receiver
/// needs no app: the note is a single file with its own styles.
#[tauri::command]
pub async fn export_note_html(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<String>> {
    let note = {
        let store = state.store.lock().expect("store lock");
        store
            .list_notes()?
            .into_iter()
            .find(|note| note.id == id)
            .ok_or_else(|| Error::NotFound(format!("Note {id} does not exist")))?
    };
    let Some(target) = app
        .dialog()
        .file()
        .set_file_name(format!("{}.html", slugify(&note.title, "note")))
        .add_filter("Web page", &["html"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(&path, export::note_html(&note))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Write the same document for a meeting: notes, items, and transcript.
#[tauri::command]
pub async fn export_meeting_html(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<String>> {
    let detail = {
        let store = state.store.lock().expect("store lock");
        store.detail(&id)?
    };
    let Some(target) = app
        .dialog()
        .file()
        .set_file_name(format!("{}.html", slugify(&detail.title, "meeting")))
        .add_filter("Web page", &["html"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = target.into_path().map_err(|e| Error::Io(e.to_string()))?;
    std::fs::write(&path, export::meeting_html(&detail))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Lowercase words joined by dashes, safe as a file name.
fn slugify(title: &str, fallback: &str) -> String {
    let slug: String = title
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .to_lowercase();
    if slug.is_empty() {
        fallback.to_string()
    } else {
        slug
    }
}

/// Version of the running build, for the About row in Settings.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub current: String,
    pub latest: String,
    pub url: String,
    /// True when the latest release tag is newer than this build.
    pub newer: bool,
}

/// Ask GitHub for the newest published release.
#[tauri::command]
pub async fn check_update() -> Result<UpdateCheck> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|error| Error::Network(error.to_string()))?;
    let response = client
        .get("https://api.github.com/repos/KurutoDenzeru/Muesli/releases/latest")
        .header("User-Agent", format!("Muesli/{current}"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(Error::Network(format!(
            "GitHub answered HTTP {}",
            response.status()
        )));
    }
    let value: serde_json::Value = response.json().await?;
    let latest = value
        .get("tag_name")
        .and_then(|tag| tag.as_str())
        .unwrap_or_default()
        .trim_start_matches('v')
        .to_string();
    let url = value
        .get("html_url")
        .and_then(|url| url.as_str())
        .unwrap_or("https://github.com/KurutoDenzeru/Muesli/releases")
        .to_string();
    Ok(UpdateCheck {
        newer: newer_than(&latest, &current),
        current,
        latest,
        url,
    })
}

#[cfg(test)]
mod update_tests {
    #[test]
    fn compares_dotted_versions() {
        assert!(super::newer_than("0.2.0", "0.1.0"));
        assert!(super::newer_than("0.1.10", "0.1.9"));
        assert!(!super::newer_than("0.1.0", "0.1.0"));
        assert!(!super::newer_than("0.1.0", "0.2.0"));
    }
}

/// Compare dotted numeric versions. A non-numeric part makes it not newer.
fn newer_than(latest: &str, current: &str) -> bool {
    let parse = |text: &str| -> Vec<u64> {
        text.split('.')
            .map(|part| part.parse::<u64>().unwrap_or(0))
            .collect()
    };
    let (a, b) = (parse(latest), parse(current));
    let len = a.len().max(b.len());
    for index in 0..len {
        let left = a.get(index).copied().unwrap_or(0);
        let right = b.get(index).copied().unwrap_or(0);
        if left != right {
            return left > right;
        }
    }
    false
}

/// Open a link in the default browser. Only http(s) reaches the OS handler.
#[tauri::command]
pub fn open_url(url: String) -> Result<()> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err(Error::Invalid("Only http links can be opened".into()));
    }
    let program = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(trimmed)
        .spawn()
        .map_err(|error| Error::Invalid(format!("Could not open the link: {error}")))?;
    Ok(())
}

#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn languages() -> Vec<registry::Language> {
    registry::LANGUAGES.to_vec()
}

#[tauri::command]
pub fn models_status(state: State<'_, AppState>) -> Vec<FamilyStatus> {
    family_status(&state.models_root)
}

fn family_status(models_root: &std::path::Path) -> Vec<FamilyStatus> {
    registry::family_status(&|family| {
        let dir = models_root.join(family.id());
        let mut installed = engine::is_installed(&dir, family);
        let mut bytes = if installed {
            install::dir_size(&dir)
        } else {
            0
        };
        for repo in market::family_dirs(models_root, family) {
            if engine::is_installed(&repo, family) {
                installed = true;
                bytes += install::dir_size(&repo);
            }
        }
        if family == Family::Whisper {
            if let Some(model) = engine::ggml_in_market(models_root) {
                installed = true;
                bytes += std::fs::metadata(&model)
                    .map(|meta| meta.len())
                    .unwrap_or(0);
            }
        }
        (installed, bytes)
    })
}

/// Remove a downloaded model. Refused while a recording runs so the live
/// transcriber never loses files under itself.
#[tauri::command]
pub fn uninstall_model(state: State<'_, AppState>, family: Family) -> Result<Vec<FamilyStatus>> {
    if state.recorder.lock().expect("recorder lock").is_some() {
        return Err(Error::Invalid(
            "Stop the recording before removing a model".into(),
        ));
    }

    let root = &state.models_root;
    let dir = root.join(family.id());
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    for repo in market::family_dirs(root, family) {
        let _ = std::fs::remove_dir_all(&repo);
    }
    let _ = std::fs::remove_file(root.join(format!("{}.tar.bz2", family.id())));
    Ok(family_status(root))
}

/// Mirror download progress onto the OS window bar: Dock tile on macOS,
/// taskbar on Windows, launcher entry on Linux. Total 0 stays indeterminate.
fn window_progress(app: &AppHandle, done: u64, total: u64) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let state = if total == 0 {
        tauri::window::ProgressBarState {
            status: Some(tauri::window::ProgressBarStatus::Indeterminate),
            progress: None,
        }
    } else {
        tauri::window::ProgressBarState {
            status: Some(tauri::window::ProgressBarStatus::Normal),
            progress: Some(((done.saturating_mul(100)) / total).min(100)),
        }
    };
    let _ = window.set_progress_bar(state);
}

fn clear_window_progress(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_progress_bar(tauri::window::ProgressBarState {
            status: Some(tauri::window::ProgressBarStatus::None),
            progress: None,
        });
    }
}
#[tauri::command]
pub async fn install_model(
    app: AppHandle,
    state: State<'_, AppState>,
    family: Family,
) -> Result<Vec<FamilyStatus>> {
    let root = state.models_root.clone();
    let handle = app.clone();
    let result = install::install(family, &root, &move |done, total| {
        window_progress(&handle, done, total);
        let _ = handle.emit(
            "model:progress",
            serde_json::json!({ "family": family.id(), "done": done, "total": total }),
        );
    })
    .await;
    clear_window_progress(&app);
    result?;

    Ok(family_status(&root))
}

/// Open-weight ASR models from the Hugging Face Hub, most downloaded first.
#[tauri::command]
pub async fn asr_market(
    state: State<'_, AppState>,
    query: Option<String>,
) -> Result<Vec<market::AsrMarketModel>> {
    market::fetch_market(query.as_deref(), &state.models_root).await
}

/// Repo ids already downloaded from the market.
#[tauri::command]
pub fn downloaded_market_models(state: State<'_, AppState>) -> Vec<String> {
    market::downloaded_ids(&state.models_root)
}

/// Download one market repo's files into the models folder.
#[tauri::command]
pub async fn download_market_model(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<String>> {
    let root = state.models_root.clone();
    let handle = app.clone();
    let event_id = format!("market:{id}");
    let result = market::download_repo(&root, &id, &move |done, total| {
        window_progress(&handle, done, total);
        let _ = handle.emit(
            "model:progress",
            serde_json::json!({ "family": event_id, "done": done, "total": total }),
        );
    })
    .await;
    clear_window_progress(&app);
    result?;
    Ok(market::downloaded_ids(&root))
}

/// Pause an in-flight market repo download.
#[tauri::command]
pub fn pause_market_download(id: String) {
    market::set_paused(&id, true);
}

/// Resume a paused market repo download.
#[tauri::command]
pub fn resume_market_download(id: String) {
    market::set_paused(&id, false);
}

/// Pause an in-flight family archive download.
#[tauri::command]
pub fn pause_model_install(family: Family) {
    install::set_paused(family, true);
}

/// Resume a paused family archive download.
#[tauri::command]
pub fn resume_model_install(family: Family) {
    install::set_paused(family, false);
}

/// Delete one downloaded market repo folder.
#[tauri::command]
pub fn remove_market_model(state: State<'_, AppState>, id: String) -> Result<Vec<String>> {
    market::remove_repo(&state.models_root, &id)?;
    Ok(market::downloaded_ids(&state.models_root))
}

#[tauri::command]
pub fn list_notes(state: State<'_, AppState>) -> Result<Vec<Note>> {
    let store = state.store.lock().expect("store lock");
    store.list_notes()
}

#[tauri::command]
pub fn save_note(state: State<'_, AppState>, note: Note) -> Result<Note> {
    let store = state.store.lock().expect("store lock");
    store.upsert_note(&note)
}

#[tauri::command]
pub fn rename_note(state: State<'_, AppState>, id: String, title: String) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .set_note_title(&id, &title)
}

#[tauri::command]
pub fn pin_note(state: State<'_, AppState>, id: String, pinned: bool) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .set_note_pinned(&id, pinned)
}

#[tauri::command]
pub fn set_note_folder(
    state: State<'_, AppState>,
    id: String,
    folder_id: Option<String>,
) -> Result<()> {
    state
        .store
        .lock()
        .expect("store lock")
        .set_note_folder(&id, folder_id.as_deref())
}

#[tauri::command]
pub fn delete_note(state: State<'_, AppState>, id: String) -> Result<()> {
    let store = state.store.lock().expect("store lock");
    store.delete_note(&id)
}

/// Absolute path of the meeting audio, or null when no file exists.
#[tauri::command]
pub fn meeting_audio(state: State<'_, AppState>, id: String) -> Result<Option<String>> {
    let store = state.store.lock().expect("store lock");
    let Some(dir) = store.meeting_dir(&id)? else {
        return Ok(None);
    };
    let path = PathBuf::from(dir).join("mixed.wav");
    Ok(path.is_file().then(|| path.to_string_lossy().into_owned()))
}

/// Markdown of one meeting, for copying and sharing.
#[tauri::command]
pub fn meeting_markdown(state: State<'_, AppState>, id: String) -> Result<String> {
    let store = state.store.lock().expect("store lock");
    Ok(export::markdown(&store.detail(&id)?))
}

#[tauri::command]
pub fn note_markdown(state: State<'_, AppState>, id: String) -> Result<String> {
    let store = state.store.lock().expect("store lock");
    let note = store
        .list_notes()?
        .into_iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| Error::NotFound(format!("Note {id} does not exist")))?;
    Ok(export::note_markdown(&note))
}

/// Sync folders the backup tab can offer.
#[tauri::command]
pub fn backup_folders(app: AppHandle) -> Vec<BackupFolder> {
    let home = app.path().home_dir().unwrap_or_default();
    backup::storage_folders(&home)
}

/// Build an archive from the library and upload it manually.
#[tauri::command]
pub async fn backup_now(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Settings,
) -> Result<BackupResult> {
    if state.recorder.lock().expect("recorder lock").is_some() {
        return Err(Error::Invalid(
            "Stop the recording before you back up".into(),
        ));
    }

    let data = {
        let store = state.store.lock().expect("store lock");
        store.export_backup()?
    };
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| Error::Invalid(error.to_string()))?;
    let meetings_root = state.meetings_root.clone();
    let include_audio = settings.backup.include_audio;
    let passphrase = if settings.backup.passphrase.trim().is_empty() {
        None
    } else {
        Some(settings.backup.passphrase.clone())
    };
    let (path, created_at) = tauri::async_runtime::spawn_blocking(move || {
        backup::create_archive(
            &data,
            include_audio,
            &meetings_root,
            &data_dir,
            passphrase.as_deref(),
        )
    })
    .await
    .map_err(|error| Error::Invalid(format!("Backup stopped: {error}")))??;

    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("muesli-backup.zip")
        .to_string();
    let result = backup::upload(&settings.backup, &path, &name, &created_at).await?;

    {
        let mut stored = state.settings.lock().expect("settings lock");
        stored.backup.last_backup_at = Some(result.created_at.clone());
        stored.backup.last_backup_detail = Some(result.location.clone());
        settings::save(&state.settings_path, &stored)?;
    }
    Ok(result)
}

/// Restore a backup file. Existing meetings are left alone.
#[tauri::command]
pub async fn restore_backup(
    state: State<'_, AppState>,
    path: String,
    passphrase: Option<String>,
) -> Result<ImportOutcome> {
    if state.recorder.lock().expect("recorder lock").is_some() {
        return Err(Error::Invalid(
            "Stop the recording before you restore".into(),
        ));
    }
    let archive = PathBuf::from(path);
    if !archive.is_file() {
        return Err(Error::NotFound("That backup file does not exist".into()));
    }
    let stored_passphrase = {
        let current = state.settings.lock().expect("settings lock").clone();
        let candidate = passphrase
            .filter(|value| !value.trim().is_empty())
            .unwrap_or(current.backup.passphrase.clone());
        if candidate.trim().is_empty() {
            None
        } else {
            Some(candidate)
        }
    };
    let store = state.store.lock().expect("store lock");
    backup::restore_archive(
        &store,
        &state.meetings_root,
        &archive,
        stored_passphrase.as_deref(),
    )
}

/// Host OS for appearance and native material decisions.
#[tauri::command]
pub fn platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
pub async fn ollama_status(
    state: State<'_, AppState>,
    url: Option<String>,
) -> Result<OllamaStatus> {
    let saved = {
        let settings = state.settings.lock().expect("settings lock");
        settings.ollama_url.clone()
    };
    let url = url
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(saved);
    Ok(summary::status(&url).await)
}

/// Model names for the picker, from the configured provider.
#[tauri::command]
pub async fn ai_models(state: State<'_, AppState>) -> Result<Vec<summary::AiModel>> {
    let settings = {
        let settings = state.settings.lock().expect("settings lock");
        settings.clone()
    };
    Ok(summary::models(&settings).await)
}

/// Which agent binaries exist on this machine, checked in PATH and app dirs.
#[tauri::command]
pub fn installed_agents(commands: Vec<String>) -> Vec<bool> {
    commands
        .iter()
        .map(|command| acp::is_installed(command))
        .collect()
}

/// Models and reasoning levels in one call, so one agent session serves both.
#[tauri::command]
pub async fn ai_catalog(settings: Settings) -> crate::acp::Catalog {
    summary::catalog(&settings).await
}

/// Model names for an unsaved configuration, used while the user edits it.
#[tauri::command]
pub async fn ai_models_for(settings: Settings) -> Result<Vec<summary::AiModel>> {
    Ok(summary::models(&settings).await)
}

/// Send one short prompt through an AI configuration.
#[tauri::command]
pub async fn test_ai(settings: Settings) -> Result<String> {
    summary::test(&settings).await
}

#[tauri::command]
pub fn models_root_path(state: State<'_, AppState>) -> String {
    state.models_root.to_string_lossy().into_owned()
}

fn default_title(started_at: &str) -> String {
    let stamp = chrono::DateTime::parse_from_rfc3339(started_at)
        .map(|d| d.format("%a %d %b, %H:%M").to_string())
        .unwrap_or_else(|_| started_at.to_string());
    format!("Meeting {stamp}")
}

#[cfg(test)]
mod contract_tests {
    use super::*;
    use crate::store::{MeetingItem, TranscriptSegment};

    fn detail() -> MeetingDetail {
        MeetingDetail {
            folder_id: None,
            id: "m1".into(),
            title: "Design review".into(),
            started_at: "2026-01-10T10:00:00Z".into(),
            ended_at: None,
            duration_ms: 1_800_000,
            language: "en".into(),
            model: None,
            status: "recorded".into(),
            summary: None,
            enhanced_summary: None,
            error: None,
            app: None,
            user_notes: String::new(),
            speakers: BTreeMap::new(),
            audio_present: true,
            can_recover: false,
            segments: vec![TranscriptSegment {
                index: 0,
                start_ms: 0,
                end_ms: 1000,
                speaker: "Speaker 1".into(),
                text: "Hello".into(),
            }],
            items: Vec::new(),
        }
    }

    fn assert_keys(value: &serde_json::Value, keys: &[&str]) {
        for key in keys {
            assert!(value.get(key).is_some(), "missing {key} in {value}");
        }
    }

    #[test]
    fn recording_status_matches_the_webview_contract() {
        let value = serde_json::to_value(RecordingStatus {
            active: true,
            meeting_id: Some("m1".into()),
            elapsed_ms: 1500,
            mic_level: 0.1,
            system_level: 0.2,
        })
        .unwrap();
        assert_keys(
            &value,
            &[
                "active",
                "meetingId",
                "elapsedMs",
                "micLevel",
                "systemLevel",
            ],
        );
    }

    #[test]
    fn meeting_payloads_match_the_webview_contract() {
        let value = serde_json::to_value(detail()).unwrap();
        assert_keys(
            &value,
            &[
                "id",
                "startedAt",
                "endedAt",
                "durationMs",
                "audioPresent",
                "canRecover",
                "segments",
                "items",
            ],
        );
        let segment = &value["segments"][0];
        assert_keys(segment, &["index", "startMs", "endMs", "speaker", "text"]);

        let item = serde_json::to_value(MeetingItem {
            id: 7,
            kind: "action".into(),
            text: "Send the spec".into(),
            owner: None,
            quote: None,
            done: true,
        })
        .unwrap();
        assert_keys(&item, &["id", "kind", "text", "owner", "quote", "done"]);
    }

    #[test]
    fn meeting_list_item_matches_the_webview_contract() {
        let value = serde_json::to_value(MeetingListItem {
            id: "m1".into(),
            title: "Design review".into(),
            started_at: "2026-01-10T10:00:00Z".into(),
            duration_ms: 1000,
            language: "en".into(),
            status: "ready".into(),
            has_summary: true,
            segment_count: 3,
            preview: "Hello".into(),
            app: Some("Zoom".into()),
        })
        .unwrap();
        assert_keys(
            &value,
            &[
                "startedAt",
                "durationMs",
                "hasSummary",
                "segmentCount",
                "preview",
                "app",
            ],
        );
    }

    #[test]
    fn settings_match_the_webview_contract() {
        let value = serde_json::to_value(Settings::default()).unwrap();
        assert_keys(
            &value,
            &[
                "uiLanguage",
                "meetingLanguage",
                "forceFamily",
                "ollamaUrl",
                "ollamaModel",
                "recordMic",
                "recordSystem",
                "micDevice",
                "consentSeen",
                "onboarded",
            ],
        );
    }

    #[test]
    fn model_status_matches_the_webview_contract() {
        let value = serde_json::to_value(registry::family_status(&|_| (true, 0))).unwrap();
        assert_keys(
            &value[0],
            &[
                "id",
                "family",
                "label",
                "license",
                "installed",
                "sizeBytes",
                "diskBytes",
                "languages",
            ],
        );
        let language = serde_json::to_value(registry::LANGUAGES[0]).unwrap();
        assert_keys(
            &language,
            &["code", "label", "nativeLabel", "family", "quality"],
        );
    }

    #[test]
    fn detected_meeting_matches_the_webview_contract() {
        let value = serde_json::to_value(DetectedMeeting {
            app: "Zoom".into(),
            window: "Zoom Meeting".into(),
        })
        .unwrap();
        assert_keys(&value, &["app", "window"]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_silence_hallucinations() {
        assert!(!is_speech_like(""));
        assert!(!is_speech_like("   "));
        assert!(!is_speech_like("(Sounds of the train)"));
        assert!(!is_speech_like(&"\u{10DA}".repeat(60)));
        assert!(!is_speech_like(
            &"\u{0295}\u{1D17}\u{1D17}\u{1D17}\u{1D17}\u{1D17}\u{1D17}\u{1D17}\u{1D17}\u{1D17}"
        ));
    }

    #[test]
    fn falls_back_to_the_installed_family() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join(Family::Whisper.id());
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("tokens.txt"), "a").unwrap();
        std::fs::write(dir.join("small-encoder.onnx"), "").unwrap();
        std::fs::write(dir.join("small-decoder.onnx"), "").unwrap();

        // English prefers Parakeet, which is missing; Whisper is installed.
        let (family, _) = resolve_engine(root.path(), "en", None).unwrap();
        assert_eq!(family, Family::Whisper);

        // A forced family is a deliberate choice, so it never falls back.
        let error = resolve_engine(root.path(), "en", Some(Family::Parakeet)).unwrap_err();
        assert!(error.to_string().contains("Parakeet"));
    }

    #[test]
    fn falls_back_to_a_market_repo_for_the_family() {
        let root = tempfile::tempdir().unwrap();
        let dir = root
            .path()
            .join("market/CohereLabs/cohere-transcribe-2.0-nano-onnx");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("tokens.txt"), "a").unwrap();
        std::fs::write(dir.join("encoder.onnx"), "").unwrap();
        std::fs::write(dir.join("decoder.onnx"), "").unwrap();

        let (family, _) = resolve_engine(root.path(), "en", None).unwrap();
        assert_eq!(family, Family::CohereTranscribe);

        let status = family_status(root.path());
        let cohere = status
            .iter()
            .find(|entry| entry.family == Family::CohereTranscribe)
            .unwrap();
        assert!(cohere.installed);
    }

    #[test]
    fn falls_back_to_a_ggml_whisper_market_repo() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("market/ggerganov/whisper.cpp");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("ggml-tiny.bin"), "").unwrap();

        let (family, files) = resolve_engine(root.path(), "en", None).unwrap();
        assert_eq!(family, Family::Whisper);
        assert!(matches!(files, engine::EngineFiles::Ggml(_)));

        let status = family_status(root.path());
        let whisper = status
            .iter()
            .find(|entry| entry.family == Family::Whisper)
            .unwrap();
        assert!(whisper.installed);
    }

    #[test]
    fn reports_the_preferred_model_when_nothing_is_installed() {
        let root = tempfile::tempdir().unwrap();
        let error = resolve_engine(root.path(), "en", None).unwrap_err();
        assert!(error.to_string().contains("not installed"));
    }

    #[test]
    fn keeps_real_speech() {
        assert!(is_speech_like("Okay."));
        assert!(is_speech_like("We ship the beta on Friday."));
        assert!(is_speech_like("Let's review the numbers tomorrow."));
    }
}
