import { useCallback, useEffect, useState } from "react"
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"

import { settings, settingsAvailable } from "../native/settings"
import { store } from "../native/store"
import { theme } from "../theme"

type Turn = {
  id: string
  role: "user" | "assistant"
  text: string
}

type OllamaReply = {
  message?: { content?: string }
}

/** One keyword from the question, so answers can quote the library. */
async function ground(question: string): Promise<string> {
  const words = question.toLowerCase().match(/[a-z]{4,}/g) ?? []
  const term = words.sort((a, b) => b.length - a.length)[0]
  if (term === undefined) {
    return ""
  }
  try {
    const hits = await store.searchSegments(term, 4)
    return hits.map((hit) => `[${hit.speaker}] ${hit.text}`).join("\n")
  } catch {
    return ""
  }
}

export function ChatScreen() {
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:11434")
  const [model, setModel] = useState("")

  useEffect(() => {
    if (!settingsAvailable) {
      setError("MuesliSettings is not linked")
      return
    }
    settings.load().then(
      (values) => {
        setBaseUrl(String(values.ollama_url ?? baseUrl))
        setModel(String(values.ai_model ?? values.ollama_model ?? ""))
      },
      (reason: Error) => setError(reason.message),
    )
    // baseUrl is the fallback only; nothing else to watch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const send = useCallback(() => {
    const text = draft.trim()
    if (text === "" || busy) {
      return
    }
    if (model === "") {
      setError("Set an AI model in Settings first.")
      return
    }
    const history = turns.map((turn) => ({ role: turn.role, content: turn.text }))
    const next: Turn[] = [
      ...turns,
      { id: String(Date.now()), role: "user", text },
    ]
    setTurns(next)
    setDraft("")
    setBusy(true)
    setError(null)
    ground(text)
      .then((context) =>
        fetch(`${baseUrl.replace(/\/+$/, "")}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            stream: false,
            messages: [
              ...(context === ""
                ? []
                : [
                    {
                      role: "system",
                      content: `Transcript excerpts from this library:\n${context}`,
                    },
                  ]),
              ...history,
              { role: "user", content: text },
            ],
          }),
        }),
      )
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Ollama answered ${response.status}`)
        }
        const body = (await response.json()) as OllamaReply
        const reply = body.message?.content ?? ""
        if (reply === "") {
          throw new Error("The model returned an empty answer.")
        }
        setTurns((current) => [
          ...current,
          { id: String(Date.now() + 1), role: "assistant", text: reply },
        ])
      })
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [baseUrl, busy, draft, model, turns])

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Chat</Text>
      <Text style={styles.muted}>
        {model === "" ? "No model selected" : model} · {baseUrl}
      </Text>
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      <FlatList
        data={turns}
        keyExtractor={(turn) => turn.id}
        style={styles.list}
        renderItem={({ item }) => (
          <View
            style={[
              styles.bubble,
              item.role === "user" ? styles.userBubble : styles.assistantBubble,
            ]}
          >
            <Text style={styles.bubbleText}>{item.text}</Text>
          </View>
        )}
        ListEmptyComponent={
          <Text style={styles.muted}>Ask a question to start.</Text>
        }
      />
      <View style={styles.composer}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          placeholder={busy ? "Thinking…" : "Ask anything"}
          placeholderTextColor={theme.muted}
          style={styles.input}
          onSubmitEditing={send}
          editable={!busy}
        />
        <Pressable
          onPress={send}
          disabled={busy}
          style={[styles.button, busy && styles.buttonDisabled]}
        >
          <Text style={styles.buttonLabel}>Send</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 32,
    gap: 10,
  },
  title: {
    color: theme.foreground,
    fontSize: 24,
    fontWeight: "600",
  },
  muted: {
    color: theme.muted,
    fontSize: 12,
  },
  list: {
    flex: 1,
    marginTop: 6,
  },
  bubble: {
    borderRadius: theme.radius,
    padding: 12,
    marginBottom: 8,
    maxWidth: "80%",
  },
  userBubble: {
    alignSelf: "flex-end",
    backgroundColor: theme.accent,
  },
  assistantBubble: {
    alignSelf: "flex-start",
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
  },
  bubbleText: {
    color: theme.foreground,
    fontSize: 13,
    lineHeight: 19,
  },
  composer: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  input: {
    flex: 1,
    color: theme.foreground,
    fontSize: 13,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  button: {
    backgroundColor: theme.accent,
    borderRadius: theme.radius,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  buttonDisabled: {
    opacity: 0.5,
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
