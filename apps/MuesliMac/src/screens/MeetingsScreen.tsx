import { useCallback, useEffect, useState } from "react"
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native"

import {
  store,
  storeAvailable,
  type Meeting,
  type MeetingDetail,
} from "../native/store"
import { summarize } from "../native/summary"
import { theme } from "../theme"

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

export function MeetingsScreen() {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [detail, setDetail] = useState<MeetingDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!storeAvailable) {
      setError("MuesliStore is not linked")
      return
    }
    store.listMeetings().then(
      (list) => {
        console.log("[store] meetings", list.length)
        setMeetings(list)
      },
      (reason: Error) => setError(reason.message),
    )
  }, [])

  const open = useCallback((meeting: Meeting) => {
    store.getMeeting(meeting.id).then(
      (next) => setDetail(next),
      (reason: Error) => setError(reason.message),
    )
  }, [])

  const generateSummary = useCallback(() => {
    if (detail === null || busy) {
      return
    }
    const transcript = detail.segments
      .map((segment) => `[${segment.speaker}] ${segment.text}`)
      .join("\n")
    if (transcript.trim() === "") {
      setError("This meeting has no transcript yet.")
      return
    }
    setBusy(true)
    setError(null)
    summarize(transcript, { language: detail.language })
      .then(async (result) => {
        await store.setSummary(detail.id, result.summary)
        await store.replaceItems(detail.id, [
          ...result.actions.map((item) => ({ ...item, kind: "action" })),
          ...result.decisions.map((item) => ({ ...item, kind: "decision" })),
        ])
        const next = await store.getMeeting(detail.id)
        setDetail(next)
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy, detail])

  if (detail !== null) {
    return (
      <View style={styles.screen}>
        <Pressable onPress={() => setDetail(null)} style={styles.back}>
          <Text style={styles.backLabel}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title}>{detail.title}</Text>
        <Text style={styles.meta}>
          {formatDate(detail.started_at)} · {detail.status} ·{" "}
          {Math.round(detail.duration_ms / 60000)} min
        </Text>
        {detail.summary === null ? null : (
          <View style={styles.card}>
            <Text style={styles.body}>{detail.summary}</Text>
          </View>
        )}
        {detail.items.length === 0 ? null : (
          <View style={styles.card}>
            {detail.items.map((item) => (
              <Text key={item.id} style={styles.body}>
                {item.kind === "decision" ? "Decision" : "Action"}
                {item.owner === "" ? "" : ` · ${item.owner}`}: {item.text}
              </Text>
            ))}
          </View>
        )}
        <Pressable onPress={generateSummary} style={styles.action}>
          <Text style={styles.actionLabel}>
            {busy ? "Writing the summary…" : "Generate summary"}
          </Text>
        </Pressable>
        {error === null ? null : <Text style={styles.error}>{error}</Text>}
        <FlatList
          data={detail.segments}
          keyExtractor={(segment) => String(segment.idx)}
          style={styles.list}
          renderItem={({ item }) => (
            <View style={styles.segment}>
              <Text style={styles.speaker}>{item.speaker}</Text>
              <Text style={styles.body}>{item.text}</Text>
            </View>
          )}
          ListEmptyComponent={
            <Text style={styles.muted}>No transcript segments.</Text>
          }
        />
      </View>
    )
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Meetings</Text>
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      <FlatList
        data={meetings}
        keyExtractor={(meeting) => meeting.id}
        style={styles.list}
        renderItem={({ item }) => (
          <Pressable onPress={() => open(item)} style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.muted}>
                {formatDate(item.started_at)} · {item.status}
              </Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          <Text style={styles.muted}>
            No meetings yet. Record one from the Record tab.
          </Text>
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 32,
    gap: 12,
  },
  title: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  meta: {
    color: theme.muted,
    fontSize: 13,
  },
  back: {
    alignSelf: "flex-start",
  },
  backLabel: {
    color: theme.accent,
    fontSize: 13,
  },
  list: {
    marginTop: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: theme.radius,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    color: theme.foreground,
    fontSize: 14,
  },
  muted: {
    color: theme.muted,
    fontSize: 12,
  },
  card: {
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    padding: 14,
  },
  segment: {
    paddingVertical: 8,
    gap: 2,
  },
  speaker: {
    color: theme.accent,
    fontSize: 11,
    fontWeight: "600",
  },
  body: {
    color: theme.foreground,
    fontSize: 13,
    lineHeight: 19,
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
  action: {
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: theme.radius,
    backgroundColor: theme.accent,
  },
  actionLabel: {
    color: theme.background,
    fontSize: 13,
    fontWeight: "600",
  },
})
