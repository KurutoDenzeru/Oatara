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
import { audio, type AudioState } from "../native/audio"
import { backup, type BackupArchive } from "../native/backup"
import { calendar, calendarAvailable } from "../native/calendar"
import {
  installModel,
  modelStatus,
  modelStore,
  modelsAvailable,
  type ModelStatus,
} from "../native/models"
import { settings, settingsAvailable, type AppSettings } from "../native/settings"
import { theme } from "../theme"

export function SettingsScreen() {
  const [values, setValues] = useState<AppSettings>({})
  const [model, setModel] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [calendarState, setCalendarState] = useState("unknown")
  const [speakerModels, setSpeakerModels] = useState<boolean | null>(null)
  const [speechModels, setSpeechModels] = useState<ModelStatus[]>([])
  const [backupResult, setBackupResult] = useState<BackupArchive | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!settingsAvailable) {
      setError("MuesliSettings is not linked")
      return
    }
    settings.load().then(
      (loaded) => {
        console.log("[settings] loaded", Object.keys(loaded).length)
        setValues(loaded)
        setModel(String(loaded.ai_model ?? loaded.ollama_model ?? ""))
      },
      (reason: Error) => setError(reason.message),
    )
    if (calendarAvailable) {
      calendar.status().then(
        (status) => setCalendarState(status.state),
        () => setCalendarState("unknown"),
      )
    }
    if (modelsAvailable) {
      modelStore
        .diarizationInstalled()
        .then(setSpeakerModels)
        .catch(() => setSpeakerModels(false))
      modelStatus().then(setSpeechModels).catch(() => setSpeechModels([]))
    }
  }, [])

  const save = useCallback(() => {
    settings.save({ ai_model: model }).then(
      () => {
        setSaved(true)
        setTimeout(() => setSaved(false), 1500)
      },
      (reason: Error) => setError(reason.message),
    )
  }, [model])

  const rows: Array<[string, string]> = [
    ["Interface language", String(values.ui_language ?? "en")],
    ["Meeting language", String(values.meeting_language ?? "auto")],
    ["AI provider", String(values.ai_provider ?? "ollama")],
    ["Agent", String(values.ai_acp_command ?? "none")],
    ["Ollama", String(values.ollama_url ?? "http://127.0.0.1:11434")],
  ]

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
    [busy],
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
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      <View style={styles.card}>
        {rows.map(([label, value]) => (
          <View key={label} style={styles.row}>
            <Text style={styles.label}>{label}</Text>
            <Text style={styles.value} numberOfLines={1}>
              {value}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>AI model</Text>
        <TextInput
          value={model}
          onChangeText={setModel}
          placeholder="e.g. qwen3:8b"
          placeholderTextColor={theme.muted}
          style={styles.input}
        />
        <Pressable onPress={save} style={styles.button}>
          <Text style={styles.buttonLabel}>{saved ? "Saved" : "Save"}</Text>
        </Pressable>
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>Calendar</Text>
        <Text style={styles.value}>
          {calendarState === "granted"
            ? "Connected"
            : calendarState === "notDetermined"
              ? "Not connected yet"
              : calendarState}
        </Text>
        <Pressable onPress={grantCalendar} style={styles.button}>
          <Text style={styles.buttonLabel}>
            {busy ? "Working…" : "Connect calendar"}
          </Text>
        </Pressable>
      </View>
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
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>Speech models</Text>
        {speechModels.map((entry) => (
          <View key={entry.id} style={styles.row}>
            <Text style={styles.value} numberOfLines={1}>
              {entry.label} · {entry.installed ? "Installed" : "Not installed"}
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
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>Permissions</Text>
        <Pressable
          onPress={() => openPane("screen_recording")}
          style={styles.button}
        >
          <Text style={styles.buttonLabel}>Open Screen Recording settings</Text>
        </Pressable>
        <Pressable onPress={() => openPane("microphone")} style={styles.button}>
          <Text style={styles.buttonLabel}>Open Microphone settings</Text>
        </Pressable>
        <Pressable onPress={() => openPane("calendar")} style={styles.button}>
          <Text style={styles.buttonLabel}>Open Calendar settings</Text>
        </Pressable>
      </View>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: {
    padding: 32,
    gap: 14,
  },
  title: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  card: {
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
    gap: 10,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  label: {
    color: theme.muted,
    fontSize: 12,
    width: 140,
  },
  value: {
    color: theme.foreground,
    fontSize: 13,
    flex: 1,
  },
  input: {
    color: theme.foreground,
    fontSize: 13,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  button: {
    alignSelf: "flex-start",
    backgroundColor: theme.accent,
    borderRadius: theme.radius,
    paddingHorizontal: 20,
    paddingVertical: 9,
  },
  buttonLabel: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "600",
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
})
