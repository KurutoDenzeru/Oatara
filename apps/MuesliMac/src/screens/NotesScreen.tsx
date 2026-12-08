import { useCallback, useEffect, useState } from "react"
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import { store, storeAvailable, type Note } from "../native/store"
import { theme } from "../theme"

export function NotesScreen() {
  const [notes, setNotes] = useState<Note[]>([])
  const [editing, setEditing] = useState<Note | null>(null)
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!storeAvailable) {
      return
    }
    store.listNotes().then(
      (list) => setNotes(list),
      (reason: Error) => setError(reason.message)
    )
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const open = useCallback((note: Note) => {
    setEditing(note)
    setTitle(note.title)
    setBody(note.body)
  }, [])

  const save = useCallback(() => {
    if (editing === null) {
      return
    }
    const target = editing
    store.saveNote(target.id, title, body).then(
      () => {
        setEditing(null)
        load()
      },
      (reason: Error) => setError(reason.message)
    )
  }, [body, editing, load, title])

  const togglePin = useCallback(
    (note: Note) => {
      store
        .setNotePinned(note.id, note.pinned === 0)
        .then(load, (reason: Error) => setError(reason.message))
    },
    [load]
  )

  const remove = useCallback(
    (note: Note) => {
      store
        .deleteNote(note.id)
        .then(load, (reason: Error) => setError(reason.message))
    },
    [load]
  )

  if (editing !== null) {
    return (
      <View style={styles.screen}>
        <Pressable onPress={() => setEditing(null)} style={styles.back}>
          <Text style={styles.backLabel}>‹ Back</Text>
        </Pressable>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Title"
          placeholderTextColor={theme.muted}
          style={styles.titleInput}
        />
        <TextInput
          value={body}
          onChangeText={setBody}
          multiline
          placeholder="Write…"
          placeholderTextColor={theme.muted}
          style={styles.bodyInput}
        />
        <Pressable onPress={save} style={styles.button}>
          <Text style={styles.buttonLabel}>Save</Text>
        </Pressable>
      </View>
    )
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Notes</Text>
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      {!storeAvailable ? (
        <Text style={styles.error}>MuesliStore is not linked</Text>
      ) : null}
      <FlatList
        data={notes}
        keyExtractor={(note) => note.id}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Pressable onPress={() => open(item)} style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {item.pinned === 1 ? "📌 " : ""}
                {item.title === "" ? "Untitled" : item.title}
              </Text>
              <Text style={styles.muted} numberOfLines={1}>
                {item.body}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => togglePin(item)}
              style={styles.iconButton}
            >
              <Text style={styles.iconLabel}>
                {item.pinned === 1 ? "Unpin" : "Pin"}
              </Text>
            </Pressable>
            <Pressable onPress={() => remove(item)} style={styles.iconButton}>
              <Text style={styles.iconLabel}>Delete</Text>
            </Pressable>
          </View>
        )}
        ListEmptyComponent={<Text style={styles.muted}>No notes yet.</Text>}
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
  titleInput: {
    color: theme.foreground,
    fontSize: 20,
    fontWeight: "600",
    paddingVertical: 6,
  },
  bodyInput: {
    color: theme.foreground,
    fontSize: 14,
    lineHeight: 20,
    flex: 1,
    textAlignVertical: "top",
  },
  back: {
    alignSelf: "flex-start",
  },
  backLabel: {
    color: theme.accent,
    fontSize: 13,
  },
  button: {
    alignSelf: "flex-start",
    backgroundColor: theme.accent,
    borderRadius: theme.radius,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  buttonLabel: {
    color: theme.onAccent,
    fontSize: 13,
    fontWeight: "600",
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
  iconButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  iconLabel: {
    color: theme.accent,
    fontSize: 12,
  },
  rowTitle: {
    color: theme.foreground,
    fontSize: 14,
  },
  muted: {
    color: theme.muted,
    fontSize: 12,
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
})
