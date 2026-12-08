import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"

import { shell } from "./src/native/shell"
import { ChatScreen } from "./src/screens/ChatScreen"
import { HomeScreen } from "./src/screens/HomeScreen"
import { MeetingsScreen } from "./src/screens/MeetingsScreen"
import { NotesScreen } from "./src/screens/NotesScreen"
import { RecordScreen } from "./src/screens/RecordScreen"
import { theme } from "./src/theme"

type Section = "home" | "record" | "meetings" | "notes" | "chat"

const isSection = (value: string): value is Section =>
  ["home", "record", "meetings", "notes", "chat"].includes(value)

/**
 * The content pane. The window, the sidebar, the toolbar, the splash, the
 * onboarding, and the settings window are native AppKit; this view renders the
 * section the native sidebar selected.
 */
export default function App() {
  const [section, setSection] = useState<Section>("home")

  useEffect(() => {
    let alive = true
    shell
      .currentSection()
      .then((current) => {
        if (alive && isSection(current)) {
          setSection(current)
        }
      })
      .catch(() => {})
    const subscription = shell.listen((next) => {
      if (isSection(next)) {
        setSection(next)
      }
    })
    return () => {
      alive = false
      subscription.remove()
    }
  }, [])

  return (
    <View style={styles.content}>
      {section === "home" ? (
        <HomeScreen />
      ) : section === "meetings" ? (
        <MeetingsScreen />
      ) : section === "notes" ? (
        <NotesScreen />
      ) : section === "chat" ? (
        <ChatScreen />
      ) : (
        <RecordScreen />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    backgroundColor: theme.background,
  },
})
