import { useCallback, useEffect, useState } from "react"
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import { app } from "../native/app"
import { backup, type BackupArchive } from "../native/backup"
import { calendar, calendarAvailable } from "../native/calendar"
import {
  installModel,
  modelStatus,
  modelStore,
  modelsAvailable,
  type ModelStatus,
} from "../native/models"
import { ollamaStatus, testModel, type OllamaStatus } from "../native/ollama"
import { LANGUAGES } from "../native/registry"
import {
  settings,
  settingsAvailable,
  type AppSettings,
} from "../native/settings"
import { theme } from "../theme"

type Tab = "general" | "ai" | "models" | "backup" | "permissions"

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"

const tabs: Array<{ id: Tab; label: string }> = [
  { id: "general", label: "General" },
  { id: "ai", label: "AI" },
  { id: "models", label: "Models" },
  { id: "backup", label: "Backup" },
  { id: "permissions", label: "Permissions" },
]

export function SettingsScreen() {
  const [tab, setTab] = useState<Tab>("general")
  const [values, setValues] = useState<AppSettings>({})
  const [model, setModel] = useState("")
  const [url, setUrl] = useState("http://127.0.0.1:11434")
  const [meetingLanguage, setMeetingLanguage] = useState("auto")
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [calendarState, setCalendarState] = useState("unknown")
  const [speakerModels, setSpeakerModels] = useState<boolean | null>(null)
  const [speechModels, setSpeechModels] = useState<ModelStatus[]>([])
  const [backupResult, setBackupResult] = useState<BackupArchive | null>(null)
  const [server, setServer] = useState<OllamaStatus | null>(null)
  const [modelAnswer, setModelAnswer] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!settingsAvailable) {
      return
    }
    settings.load().then(
      (loaded) => {
        setValues(loaded)
        setModel(String(loaded.ai_model ?? loaded.ollama_model ?? ""))
        setUrl(String(loaded.ollama_url ?? DEFAULT_OLLAMA_URL))
        setMeetingLanguage(String(loaded.meeting_language ?? "auto"))
      },
      (reason: Error) => setError(reason.message)
    )
    if (calendarAvailable) {
      calendar.status().then(
        (status) => setCalendarState(status.state),
        () => setCalendarState("unknown")
      )
    }
    if (modelsAvailable) {
      modelStore
        .diarizationInstalled()
        .then(setSpeakerModels)
        .catch(() => setSpeakerModels(false))
      modelStatus()
        .then(setSpeechModels)
        .catch(() => setSpeechModels([]))
    }
  }, [])

  const save = useCallback((patch: Record<string, unknown>) => {
    settings.save(patch).then(
      () => {
        setSaved(true)
        setTimeout(() => setSaved(false), 1500)
      },
      (reason: Error) => setError(reason.message)
    )
  }, [])

  const checkServer = useCallback(() => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    ollamaStatus(url)
      .then((status) => {
        setServer(status)
        if (!status.reachable) {
          setError(status.detail)
        }
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy, url])

  const tryModel = useCallback(() => {
    if (busy) {
      return
    }
    if (model === "") {
      setError("Set an AI model first.")
      return
    }
    setBusy(true)
    setError(null)
    testModel(url, model)
      .then((answer) => setModelAnswer(answer))
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy, model, url])

  const grantCalendar = useCallback(() => {
    if (!calendarAvailable || busy) {
      return
    }
    setBusy(true)
    calendar
      .requestAccess()
      .then((status) => setCalendarState(status.state))
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy])

  const installSpeakerModels = useCallback(() => {
    if (!modelsAvailable || busy) {
      return
    }
    setBusy(true)
    modelStore
      .installDiarizationModels()
      .then(() => setSpeakerModels(true))
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy])

  const downloadSpeechModel = useCallback(
    (family: ModelStatus["family"]) => {
      if (busy) {
        return
      }
      setBusy(true)
      setError(null)
      installModel(family)
        .then(() => modelStatus().then(setSpeechModels))
        .catch((reason: Error) => setError(reason.message))
        .finally(() => setBusy(false))
    },
    [busy]
  )

  const makeBackup = useCallback(() => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    backup
      .createArchive(true)
      .then((result) => setBackupResult(result))
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy])

  const openPane = useCallback((pane: string) => {
    app
      .openSettingsPane(pane)
      .catch((reason: Error) => setError(reason.message))
  }, [])

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Text style={styles.title}>Settings</Text>
      <View style={styles.tabs}>
        {tabs.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => setTab(item.id)}
            style={[styles.tab, tab === item.id && styles.tabActive]}
          >
            <Text
              style={tab === item.id ? styles.tabLabelActive : styles.tabLabel}
            >
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      {!settingsAvailable ? (
        <Text style={styles.error}>MuesliSettings is not linked</Text>
      ) : null}
      {saved ? <Text style={styles.saved}>Saved</Text> : null}

      {tab === "general" ? (
        <View style={styles.card}>
          <Text style={styles.label}>Meeting language</Text>
          <View style={styles.tags}>
            <Pressable
              onPress={() => {
                setMeetingLanguage("auto")
                save({ meeting_language: "auto" })
              }}
              style={styles.tag}
            >
              <Text
                style={
                  meetingLanguage === "auto"
                    ? styles.tagLabelActive
                    : styles.tagLabel
                }
              >
                Auto
              </Text>
            </Pressable>
            {LANGUAGES.map((language) => (
              <Pressable
                key={language.code}
                onPress={() => {
                  setMeetingLanguage(language.code)
                  save({ meeting_language: language.code })
                }}
                style={styles.tag}
              >
                <Text
                  style={
                    meetingLanguage === language.code
                      ? styles.tagLabelActive
                      : styles.tagLabel
                  }
                >
                  {language.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.label}>Interface language</Text>
          <Text style={styles.value}>{String(values.ui_language ?? "en")}</Text>
          <Text style={styles.label}>Appearance</Text>
          <Text style={styles.value}>
            {String(values.appearance ?? "dark")}
          </Text>
        </View>
      ) : null}

      {tab === "ai" ? (
        <View style={styles.card}>
          <Text style={styles.label}>Ollama server</Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            onBlur={() => save({ ollama_url: url })}
            placeholder="http://127.0.0.1:11434"
            placeholderTextColor={theme.muted}
            style={styles.input}
          />
          <Pressable onPress={checkServer} style={styles.button}>
            <Text style={styles.buttonLabel}>
              {busy ? "Checking…" : "Check the server"}
            </Text>
          </Pressable>
          {server === null ? null : (
            <Text style={styles.value}>
              {server.reachable
                ? `${server.models.length} models installed`
                : server.detail}
            </Text>
          )}
          <Text style={styles.label}>AI model</Text>
          <TextInput
            value={model}
            onChangeText={setModel}
            onBlur={() => save({ ai_model: model })}
            placeholder="e.g. qwen3:8b"
            placeholderTextColor={theme.muted}
            style={styles.input}
          />
          <Pressable onPress={tryModel} style={styles.button}>
            <Text style={styles.buttonLabel}>Test the model</Text>
          </Pressable>
          {modelAnswer === null ? null : (
            <Text style={styles.value}>{modelAnswer}</Text>
          )}
        </View>
      ) : null}

      {tab === "models" ? (
        <View style={styles.card}>
          <Text style={styles.label}>Speaker models</Text>
          <Text style={styles.value}>
            {speakerModels === null
              ? "Checking…"
              : speakerModels
                ? "Installed"
                : "Not installed"}
          </Text>
          <Pressable onPress={installSpeakerModels} style={styles.button}>
            <Text style={styles.buttonLabel}>
              {busy ? "Downloading…" : "Install speaker models"}
            </Text>
          </Pressable>
          <Text style={styles.label}>Speech models</Text>
          {speechModels.map((entry) => (
            <View key={entry.id} style={styles.row}>
              <Text style={styles.value} numberOfLines={1}>
                {entry.label} ·{" "}
                {entry.installed ? "Installed" : "Not installed"}
              </Text>
              {entry.installed ? null : (
                <Pressable
                  onPress={() => downloadSpeechModel(entry.family)}
                  style={styles.button}
                >
                  <Text style={styles.buttonLabel}>Download</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      ) : null}

      {tab === "backup" ? (
        <View style={styles.card}>
          <Text style={styles.label}>Backup</Text>
          <Text style={styles.value}>
            {backupResult === null
              ? "No backup yet"
              : `Last backup ${backupResult.createdAt}`}
          </Text>
          <Pressable onPress={makeBackup} style={styles.button}>
            <Text style={styles.buttonLabel}>
              {busy ? "Working…" : "Back up now"}
            </Text>
          </Pressable>
          <Text style={styles.label}>Calendar</Text>
          <Text style={styles.value}>
            {calendarState === "granted"
              ? "Connected"
              : calendarState === "notDetermined"
                ? "Not connected yet"
                : calendarState}
          </Text>
          <Pressable onPress={grantCalendar} style={styles.button}>
            <Text style={styles.buttonLabel}>Connect calendar</Text>
          </Pressable>
        </View>
      ) : null}

      {tab === "permissions" ? (
        <View style={styles.card}>
          <Text style={styles.label}>Permissions</Text>
          <Pressable
            onPress={() => openPane("screen_recording")}
            style={styles.button}
          >
            <Text style={styles.buttonLabel}>
              Open Screen Recording settings
            </Text>
          </Pressable>
          <Pressable
            onPress={() => openPane("microphone")}
            style={styles.button}
          >
            <Text style={styles.buttonLabel}>Open Microphone settings</Text>
          </Pressable>
          <Pressable onPress={() => openPane("calendar")} style={styles.button}>
            <Text style={styles.buttonLabel}>Open Calendar settings</Text>
          </Pressable>
          <Pressable
            onPress={() => openPane("internet_accounts")}
            style={styles.button}
          >
            <Text style={styles.buttonLabel}>
              Open Internet Accounts settings
            </Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 32,
    gap: 14,
  },
  title: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  tabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tab: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: theme.radius,
    backgroundColor: theme.surface,
  },
  tabActive: {
    backgroundColor: theme.accent,
  },
  tabLabel: {
    color: theme.muted,
    fontSize: 12,
  },
  tabLabelActive: {
    color: theme.background,
    fontSize: 12,
    fontWeight: "600",
  },
  card: {
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
    gap: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingVertical: 4,
  },
  label: {
    color: theme.muted,
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  value: {
    color: theme.foreground,
    fontSize: 13,
  },
  input: {
    backgroundColor: theme.background,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    color: theme.foreground,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tags: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius,
    backgroundColor: theme.surfaceHover,
  },
  tagLabel: {
    color: theme.muted,
    fontSize: 12,
  },
  tagLabelActive: {
    color: theme.background,
    fontSize: 12,
    fontWeight: "600",
  },
  button: {
    alignSelf: "flex-start",
    backgroundColor: theme.accent,
    borderRadius: theme.radius,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  buttonLabel: {
    color: theme.background,
    fontSize: 13,
    fontWeight: "600",
  },
  saved: {
    color: theme.success,
    fontSize: 12,
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
})
