import { useCallback, useEffect, useState } from "react"
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import { app } from "../native/app"
import { audio, type AudioState } from "../native/audio"
import {
  store,
  storeAvailable,
  type Folder,
  type Meeting,
  type MeetingDetail,
} from "../native/store"
import { meetingMarkdown } from "../native/export"
import { listRecipes, recipeInstructions, type Recipe } from "../native/recipes"
import { settings } from "../native/settings"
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

/** The names the user gave the speakers, keyed by their label. */
function speakerNames(detail: MeetingDetail): Record<string, string> {
  try {
    return JSON.parse(detail.speakers) as Record<string, string>
  } catch {
    return {}
  }
}

export function MeetingsScreen() {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [folders, setFolders] = useState<Folder[]>([])
  const [folderId, setFolderId] = useState("")
  const [detail, setDetail] = useState<MeetingDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState("")
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState("")
  const [result, setResult] = useState<string | null>(null)
  const [recipes, setRecipes] = useState<Recipe[]>(listRecipes([]))
  const [recipeId, setRecipeId] = useState("standard")
  const [playing, setPlaying] = useState(false)
  const [audioState, setAudioState] = useState<AudioState>({
    playing: false,
    position: 0,
    duration: 0,
  })

  const load = useCallback(() => {
    if (!storeAvailable) {
      return
    }
    store.listMeetings().then(
      (list) => setMeetings(list),
      (reason: Error) => setError(reason.message)
    )
    store.listFolders().then(
      (list) => setFolders(list),
      () => setFolders([])
    )
    settings.load().then(
      (values) => {
        const custom = (values.recipes as Recipe[] | undefined) ?? []
        setRecipes(listRecipes(custom))
      },
      () => setRecipes(listRecipes([]))
    )
  }, [])

  useEffect(load, [load])

  const open = useCallback((meeting: Meeting) => {
    store.getMeeting(meeting.id).then(
      (next) => {
        if (next == null) {
          return
        }
        setDetail(next)
        setNotes(next.user_notes ?? "")
        setTitle(next.title)
        setRenaming(false)
      },
      (reason: Error) => setError(reason.message)
    )
  }, [])

  const refresh = useCallback((id: string) => {
    store.getMeeting(id).then(
      (next) => setDetail(next),
      (reason: Error) => setError(reason.message)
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
    summarize(transcript, {
      language: detail.language,
      notes,
      instructions: recipeInstructions(
        recipeId,
        recipes.filter((r) => !r.builtin)
      ),
    })
      .then(async (summary) => {
        await store.setSummary(detail.id, summary.summary)
        await store.replaceItems(detail.id, [
          ...summary.actions.map((item) => ({ ...item, kind: "action" })),
          ...summary.decisions.map((item) => ({ ...item, kind: "decision" })),
        ])
        refresh(detail.id)
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [busy, detail, notes, recipeId, recipes, refresh])

  const saveNotes = useCallback(() => {
    if (detail === null) {
      return
    }
    store.setMeetingNotes(detail.id, notes).then(
      () => refresh(detail.id),
      (reason: Error) => setError(reason.message)
    )
  }, [detail, notes, refresh])

  const saveTitle = useCallback(() => {
    if (detail === null) {
      return
    }
    store
      .renameMeeting(
        detail.id,
        title.trim() === "" ? detail.title : title.trim()
      )
      .then(
        () => {
          setRenaming(false)
          refresh(detail.id)
        },
        (reason: Error) => setError(reason.message)
      )
  }, [detail, refresh, title])

  const nameSpeaker = useCallback(
    (label: string, name: string) => {
      if (detail === null) {
        return
      }
      const names = speakerNames(detail)
      if (name.trim() === "") {
        delete names[label]
      } else {
        names[label] = name.trim()
      }
      store.setSpeakers(detail.id, JSON.stringify(names)).then(
        () => refresh(detail.id),
        (reason: Error) => setError(reason.message)
      )
    },
    [detail, refresh]
  )

  const toggleItem = useCallback(
    (itemId: number, done: number) => {
      if (detail === null) {
        return
      }
      store.setItemDone(detail.id, itemId, done === 0).then(
        () => refresh(detail.id),
        (reason: Error) => setError(reason.message)
      )
    },
    [detail, refresh]
  )

  const file = useCallback(
    (id: string) => {
      if (detail === null) {
        return
      }
      store.setMeetingFolder(detail.id, id).then(
        () => refresh(detail.id),
        (reason: Error) => setError(reason.message)
      )
    },
    [detail, refresh]
  )

  const addFolder = useCallback(() => {
    store.createFolder("New tag", "", "").then(
      (folder) => {
        setFolders((current) => [...current, folder])
        load()
      },
      (reason: Error) => setError(reason.message)
    )
  }, [load])

  const exportMeeting = useCallback(() => {
    if (detail === null) {
      return
    }
    app
      .saveText(detail.title, meetingMarkdown(detail), "md")
      .then((path) => {
        if (path !== null) {
          setResult(`Saved to ${path}`)
        }
      })
      .catch((reason: Error) => setError(reason.message))
  }, [detail])

  const toggleAudio = useCallback(() => {
    if (detail === null) {
      return
    }
    if (playing) {
      audio
        .pause()
        .then(setAudioState, (reason: Error) => setError(reason.message))
      return
    }
    store.meetingAudio(detail.id).then(
      (path) => {
        if (path === "") {
          setError("This meeting has no audio.")
          return
        }
        audio
          .play(path)
          .then((state) => {
            setAudioState(state)
            setPlaying(state.playing)
          })
          .catch((reason: Error) => setError(reason.message))
      },
      (reason: Error) => setError(reason.message)
    )
  }, [detail, playing])

  if (detail !== null) {
    const names = speakerNames(detail)
    const speakers = [
      ...new Set(detail.segments.map((segment) => segment.speaker)),
    ]
    return (
      <ScrollView contentContainerStyle={styles.screen}>
        <Pressable onPress={() => setDetail(null)} style={styles.back}>
          <Text style={styles.backLabel}>‹ Back</Text>
        </Pressable>
        {renaming ? (
          <View style={styles.row}>
            <TextInput
              value={title}
              onChangeText={setTitle}
              style={styles.input}
              placeholder="Meeting title"
              placeholderTextColor={theme.muted}
            />
            <Pressable onPress={saveTitle} style={styles.action}>
              <Text style={styles.actionLabel}>Save</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable onPress={() => setRenaming(true)}>
            <Text style={styles.title}>{detail.title}</Text>
          </Pressable>
        )}
        <Text style={styles.meta}>
          {formatDate(detail.started_at)} · {detail.status} ·{" "}
          {Math.round(detail.duration_ms / 60000)} min
        </Text>
        {error === null ? null : <Text style={styles.error}>{error}</Text>}
        {!storeAvailable ? (
          <Text style={styles.error}>MuesliStore is not linked</Text>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.label}>Summary</Text>
          {detail.summary === null || detail.summary.trim() === "" ? (
            <Text style={styles.muted}>Not generated yet.</Text>
          ) : (
            <Text style={styles.body}>{detail.summary}</Text>
          )}
          <View style={styles.tags}>
            {recipes.map((recipe) => (
              <Pressable
                key={recipe.id}
                onPress={() => setRecipeId(recipe.id)}
                style={styles.tag}
              >
                <Text
                  style={
                    recipeId === recipe.id
                      ? styles.tagLabelActive
                      : styles.tagLabel
                  }
                >
                  {recipe.name}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={generateSummary} style={styles.action}>
            <Text style={styles.actionLabel}>
              {busy ? "Writing the summary…" : "Generate summary"}
            </Text>
          </Pressable>
        </View>

        {detail.items.length === 0 ? null : (
          <View style={styles.card}>
            <Text style={styles.label}>Action items and decisions</Text>
            {detail.items.map((item) => (
              <Pressable
                key={item.id}
                style={styles.item}
                onPress={() => toggleItem(item.id, item.done)}
              >
                <Text style={styles.checkbox}>
                  {item.done === 0 ? "☐" : "☑"}
                </Text>
                <Text style={styles.bodyFlex}>
                  {item.kind === "decision" ? "Decision" : "Action"}
                  {item.owner === "" ? "" : ` · ${item.owner}`}: {item.text}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.label}>Your notes</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            onBlur={saveNotes}
            multiline
            style={[styles.input, styles.notes]}
            placeholder="Notes you typed during the meeting"
            placeholderTextColor={theme.muted}
          />
        </View>

        {speakers.length === 0 ? null : (
          <View style={styles.card}>
            <Text style={styles.label}>Speakers</Text>
            {speakers.map((label) => (
              <View key={label} style={styles.row}>
                <Text style={styles.speaker}>{label}</Text>
                <TextInput
                  value={names[label] ?? ""}
                  onChangeText={(value) => nameSpeaker(label, value)}
                  style={styles.input}
                  placeholder="Name"
                  placeholderTextColor={theme.muted}
                />
              </View>
            ))}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.label}>Tag</Text>
          <View style={styles.tags}>
            {folders.map((folder) => (
              <Pressable
                key={folder.id}
                onPress={() => file(folder.id)}
                style={styles.tag}
              >
                <Text
                  style={
                    detail.folder_id === folder.id
                      ? styles.tagLabelActive
                      : styles.tagLabel
                  }
                >
                  {folder.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Recording</Text>
          <View style={styles.row}>
            <Pressable onPress={toggleAudio} style={styles.action}>
              <Text style={styles.actionLabel}>
                {playing ? "Pause" : "Play the recording"}
              </Text>
            </Pressable>
            {audioState.duration === 0 ? null : (
              <Text style={styles.muted}>
                {Math.floor(audioState.position)}s of{" "}
                {Math.floor(audioState.duration)}s
              </Text>
            )}
          </View>
        </View>

        <View style={styles.row}>
          <Pressable onPress={exportMeeting} style={styles.action}>
            <Text style={styles.actionLabel}>Export as Markdown</Text>
          </Pressable>
          {result === null ? null : <Text style={styles.muted}>{result}</Text>}
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Transcript</Text>
          {detail.segments.map((segment) => (
            <View key={segment.idx} style={styles.segment}>
              <Text style={styles.speaker}>
                {names[segment.speaker] ?? segment.speaker}
              </Text>
              <Text style={styles.body}>{segment.text}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    )
  }

  const visible =
    folderId === ""
      ? meetings
      : meetings.filter((meeting) => meeting.folder_id === folderId)

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Meetings</Text>
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      {!storeAvailable ? (
        <Text style={styles.error}>MuesliStore is not linked</Text>
      ) : null}
      <View style={styles.tags}>
        <Pressable onPress={() => setFolderId("")} style={styles.tag}>
          <Text
            style={folderId === "" ? styles.tagLabelActive : styles.tagLabel}
          >
            All
          </Text>
        </Pressable>
        {folders.map((folder) => (
          <Pressable
            key={folder.id}
            onPress={() => setFolderId(folder.id)}
            style={styles.tag}
          >
            <Text
              style={
                folderId === folder.id ? styles.tagLabelActive : styles.tagLabel
              }
            >
              {folder.name} ({folder.count})
            </Text>
          </Pressable>
        ))}
        <Pressable onPress={addFolder} style={styles.tag}>
          <Text style={styles.tagLabel}>+ New tag</Text>
        </Pressable>
      </View>
      <FlatList
        data={visible}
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
    gap: 8,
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
    gap: 8,
  },
  label: {
    color: theme.muted,
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  segment: {
    paddingVertical: 8,
    gap: 2,
  },
  item: {
    flexDirection: "row",
    gap: 8,
    paddingVertical: 4,
  },
  checkbox: {
    color: theme.foreground,
    fontSize: 14,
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
  bodyFlex: {
    flex: 1,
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
    flex: 1,
  },
  notes: {
    minHeight: 80,
    textAlignVertical: "top",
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
