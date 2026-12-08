import { useCallback, useEffect, useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"

import {
  core,
  coreAvailable,
  type InputDevice,
  type Permissions,
} from "../native/core"
import { detect, detectAvailable, type DetectedMeeting } from "../native/detect"
import { live, liveAvailable, onLiveSegment } from "../native/live"
import { store } from "../native/store"
import { transcribeMeeting } from "../native/transcription"
import { transcriberAvailable } from "../native/transcriber"
import { theme } from "../theme"

type Status = "idle" | "recording" | "saving" | "transcribing"

export function RecordScreen() {
  const [permissions, setPermissions] = useState<Permissions | null>(null)
  const [devices, setDevices] = useState<InputDevice[]>([])
  const [status, setStatus] = useState<Status>("idle")
  const [recordingDir, setRecordingDir] = useState<string | null>(null)
  const [detected, setDetected] = useState<DetectedMeeting | null>(null)
  const [liveText, setLiveText] = useState<string[]>([])
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!coreAvailable) {
      return
    }
    void core
      .permissions()
      .then((next) => {
        console.log("[core] permissions", next)
        setPermissions(next)
      })
      .catch((reason: Error) => setError(reason.message))
    void core
      .inputDevices()
      .then((list) => {
        console.log("[core] devices", list)
        setDevices(list)
      })
      .catch((reason: Error) => setError(reason.message))
    if (detectAvailable) {
      void detect
        .detect()
        // The native module answers with nothing when no meeting is open.
        .then((found) => setDetected(found ?? null))
        .catch(() => setDetected(null))
    }
    if (liveAvailable) {
      return onLiveSegment((segment) => {
        setLiveText((current) => [...current, segment.text])
      })
    }
    return undefined
  }, [])

  const start = useCallback(() => {
    setError(null)
    setStatus("recording")
    setLiveText([])
    core.startRecording().then(
      (started) => {
        setRecordingDir(started.dir)
        // The preview reads the files while they grow, so it starts with the
        // capture. A model that is missing is not an error: the transcript
        // after the meeting still works.
        live
          .startLive(
            `${started.dir}/mic.wav`,
            `${started.dir}/system.wav`,
            "en"
          )
          .catch(() => undefined)
      },
      (reason: Error) => {
        setError(reason.message)
        setStatus("idle")
      }
    )
  }, [])

  const stop = useCallback(() => {
    if (recordingDir === null) {
      return
    }
    setStatus("saving")
    live.stopLive().catch(() => undefined)
    core.stopRecording(recordingDir).then(
      (saved) => {
        const finished = new Date()
        const title = `Meeting ${finished.toLocaleDateString("en-GB", {
          weekday: "short",
          day: "2-digit",
          month: "short",
        })}, ${finished.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })}`
        store.createMeeting(title, saved.dir).then(
          (id) => {
            store.finishMeeting(id, Math.round(saved.seconds * 1000)).then(
              () => {
                if (transcriberAvailable) {
                  setStatus("transcribing")
                  // Transcription can take a while; the meeting row already exists.
                  transcribeMeeting(id, {
                    mixed: saved.mixedPath,
                    mic: saved.micPath,
                    system: saved.systemPath,
                  })
                    .catch((reason: Error) => setError(reason.message))
                    .finally(() => {
                      setResult(`${title} · ${saved.seconds.toFixed(1)}s saved`)
                      setStatus("idle")
                    })
                  return
                }
                setResult(`${title} · ${saved.seconds.toFixed(1)}s saved`)
                setStatus("idle")
              },
              (reason: Error) => {
                setError(reason.message)
                setStatus("idle")
              }
            )
          },
          (reason: Error) => {
            setError(reason.message)
            setStatus("idle")
          }
        )
      },
      (reason: Error) => {
        setError(reason.message)
        setStatus("idle")
      }
    )
  }, [recordingDir])

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>New recording</Text>
      <Text style={styles.subtitle}>
        Mic and system audio, transcribed locally.
      </Text>

      <View style={styles.card}>
        <Row label="Microphone" value={permissions?.microphone ?? "checking"} />
        <Row
          label="Screen recording"
          value={
            permissions === null
              ? "checking"
              : permissions.screen
                ? "granted"
                : "needed"
          }
        />
        <Row label="Inputs" value={`${devices.length} available`} />
        <Row label="Native core" value={coreAvailable ? "linked" : "missing"} />
        {detected === null ? null : (
          <Row label="Meeting detected" value={detected.app} />
        )}
      </View>

      <View style={styles.actions}>
        <Pressable
          onPress={status === "recording" ? stop : start}
          disabled={status !== "idle" && status !== "recording"}
          style={[
            styles.button,
            status === "recording" && styles.buttonDanger,
            (status === "saving" || status === "transcribing") &&
              styles.buttonDisabled,
          ]}
        >
          <Text style={styles.buttonLabel}>
            {status === "recording"
              ? "Stop recording"
              : status === "saving"
                ? "Saving…"
                : status === "transcribing"
                  ? "Transcribing…"
                  : "Start recording"}
          </Text>
        </Pressable>
      </View>

      {liveText.length === 0 ? null : (
        <View style={styles.card}>
          <Text style={styles.label}>Live transcript</Text>
          {liveText.map((line, index) => (
            <Text key={index} style={styles.body}>
              {line}
            </Text>
          ))}
        </View>
      )}

      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      {result === null ? null : (
        <Text style={styles.result}>Saved {result}</Text>
      )}
    </View>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 32,
    gap: 16,
  },
  title: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  subtitle: {
    color: theme.muted,
    fontSize: 13,
  },
  card: {
    backgroundColor: theme.surface,
    borderRadius: theme.radius,
    paddingHorizontal: 16,
    paddingVertical: 6,
    gap: 0,
    borderWidth: 1,
    borderColor: theme.border,
  },
  label: {
    color: theme.muted,
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  body: {
    color: theme.foreground,
    fontSize: 13,
    lineHeight: 19,
    paddingVertical: 2,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
  },
  rowLabel: {
    color: theme.muted,
    fontSize: 13,
  },
  rowValue: {
    color: theme.foreground,
    fontSize: 13,
  },
  actions: {
    flexDirection: "row",
    gap: 12,
  },
  button: {
    backgroundColor: theme.accent,
    borderRadius: theme.radius,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  buttonDanger: {
    backgroundColor: theme.danger,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonLabel: {
    color: theme.onAccent,
    fontSize: 14,
    fontWeight: "600",
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
  result: {
    color: theme.success,
    fontSize: 13,
  },
})
