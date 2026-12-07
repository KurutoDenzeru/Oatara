import { useEffect, useState } from "react"
import { Pressable, StyleSheet, Text, View } from "react-native"

import { core, coreAvailable } from "./src/native/core"
import { ChatScreen } from "./src/screens/ChatScreen"
import { MeetingsScreen } from "./src/screens/MeetingsScreen"
import { NotesScreen } from "./src/screens/NotesScreen"
import { RecordScreen } from "./src/screens/RecordScreen"
import { SettingsScreen } from "./src/screens/SettingsScreen"
import { theme } from "./src/theme"

type Section = "record" | "meetings" | "notes" | "chat" | "settings"

const sections: { id: Section; label: string }[] = [
  { id: "record", label: "Record" },
  { id: "meetings", label: "Meetings" },
  { id: "notes", label: "Notes" },
  { id: "chat", label: "Chat" },
  { id: "settings", label: "Settings" },
]

export default function App() {
  const [section, setSection] = useState<Section>("record")

  useEffect(() => {
    console.log("[app] native core", coreAvailable ? "linked" : "missing")
    if (!coreAvailable) {
      return
    }
    core
      .permissions()
      .then((state) => console.log("[app] permissions", state))
      .catch((reason: Error) => console.log("[app] permissions error", reason.message))
    core
      .inputDevices()
      .then((list) => console.log("[app] devices", list.length))
      .catch((reason: Error) => console.log("[app] devices error", reason.message))
  }, [])

  return (
    <View style={styles.shell}>
      <View style={styles.sidebar}>
        <Text style={styles.brand}>Muesli</Text>
        {sections.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => setSection(item.id)}
            style={[
              styles.item,
              item.id === section && styles.itemActive,
            ]}
          >
            <Text
              style={[
                styles.itemLabel,
                item.id === section && styles.itemLabelActive,
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.content}>
        {section === "record" ? (
          <RecordScreen />
        ) : section === "meetings" ? (
          <MeetingsScreen />
        ) : section === "notes" ? (
          <NotesScreen />
        ) : section === "chat" ? (
          <ChatScreen />
        ) : section === "settings" ? (
          <SettingsScreen />
        ) : (
          <View style={styles.placeholder}>
            <Text style={styles.placeholderTitle}>
              {sections.find((item) => item.id === section)?.label}
            </Text>
            <Text style={styles.placeholderBody}>
              Not ported yet. The record screen is the first one wired to the
              native core.
            </Text>
          </View>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: theme.background,
  },
  sidebar: {
    width: 208,
    backgroundColor: theme.sidebar,
    borderRightWidth: 1,
    borderRightColor: theme.border,
    paddingTop: 18,
    paddingHorizontal: 10,
    gap: 2,
  },
  brand: {
    color: theme.foreground,
    fontSize: 16,
    fontWeight: "700",
    paddingHorizontal: 10,
    paddingBottom: 14,
  },
  item: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  itemActive: {
    backgroundColor: theme.surfaceHover,
  },
  itemLabel: {
    color: theme.muted,
    fontSize: 13,
  },
  itemLabelActive: {
    color: theme.foreground,
  },
  content: {
    flex: 1,
  },
  placeholder: {
    flex: 1,
    padding: 32,
    gap: 8,
  },
  placeholderTitle: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  placeholderBody: {
    color: theme.muted,
    fontSize: 13,
    maxWidth: 420,
  },
})
