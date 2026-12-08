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

import { settings, settingsAvailable } from "../native/settings"
import { store, storeAvailable, type Conversation } from "../native/store"
import { theme } from "../theme"

type Turn = {
  id: string
  role: "user" | "assistant"
  text: string
}

type OllamaReply = {
  message?: { content?: string }
}

const CHAT_SCOPE = "library"
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"

/** One keyword from the question, so answers can quote the library. */
async function ground(question: string): Promise<string> {
  const words = question.toLowerCase().match(/[a-z]{4,}/g) ?? []
  if (words.length === 0) {
    return ""
  }
  try {
    const hits = await store.segmentMatches(words.slice(0, 6), 6, "")
    return hits
      .map((hit) => `[${hit.speaker}] ${hit.text} (${hit.title})`)
      .join("\n")
  } catch {
    return ""
  }
}

export function ChatScreen() {
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [baseUrl, setBaseUrl] = useState(DEFAULT_OLLAMA_URL)
  const [model, setModel] = useState("")
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [thread, setThread] = useState<string | null>(null)

  const loadConversations = useCallback(() => {
    if (!storeAvailable) {
      return
    }
    store
      .conversations(CHAT_SCOPE, 30)
      .then(setConversations, () => setConversations([]))
  }, [])

  useEffect(() => {
    if (!settingsAvailable) {
      return
    }
    settings.load().then(
      (values) => {
        setBaseUrl(String(values.ollama_url ?? DEFAULT_OLLAMA_URL))
        setModel(String(values.ai_model ?? values.ollama_model ?? ""))
      },
      (reason: Error) => setError(reason.message)
    )
  }, [])

  useEffect(loadConversations, [loadConversations])

  const openConversation = useCallback((id: string) => {
    setThread(id)
    store.chatThread(id, 100).then(
      (stored) =>
        setTurns(
          stored.map((turn) => ({
            id: String(turn.id),
            role: turn.role === "user" ? "user" : "assistant",
            text: turn.content,
          }))
        ),
      (reason: Error) => setError(reason.message)
    )
  }, [])

  const newConversation = useCallback(() => {
    setThread(null)
    setTurns([])
    setError(null)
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
    const history = turns.map((turn) => ({
      role: turn.role,
      content: turn.text,
    }))
    setTurns((current) => [
      ...current,
      { id: String(Date.now()), role: "user", text },
    ])
    setDraft("")
    setBusy(true)
    setError(null)

    const run = async () => {
      // The first question opens a conversation, so the history has a name.
      let current = thread
      if (storeAvailable) {
        if (current === null) {
          const conversation = await store.createConversation(CHAT_SCOPE, text)
          current = conversation.id
          setThread(conversation.id)
        }
        await store.appendChatTurn(current, "user", text, "")
      }

      const context = await ground(text)
      const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/chat`, {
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
      })
      if (!response.ok) {
        throw new Error(`Ollama answered ${response.status}`)
      }
      const body = (await response.json()) as OllamaReply
      const reply = body.message?.content ?? ""
      if (reply === "") {
        throw new Error("The model returned an empty answer.")
      }
      setTurns((turnsSoFar) => [
        ...turnsSoFar,
        { id: String(Date.now() + 1), role: "assistant", text: reply },
      ])
      if (storeAvailable && current !== null) {
        await store.appendChatTurn(current, "assistant", reply, "")
      }
      loadConversations()
    }

    run()
      .catch((reason: Error) => setError(reason.message))
      .finally(() => setBusy(false))
  }, [baseUrl, busy, draft, loadConversations, model, thread, turns])

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Chat</Text>
      <Text style={styles.muted}>
        {model === "" ? "No model selected" : model} · {baseUrl}
      </Text>
      {error === null ? null : <Text style={styles.error}>{error}</Text>}
      {!settingsAvailable ? (
        <Text style={styles.error}>MuesliSettings is not linked</Text>
      ) : null}
      {conversations.length === 0 ? null : (
        <ScrollView
          horizontal
          style={styles.history}
          showsHorizontalScrollIndicator={false}
        >
          <Pressable onPress={newConversation} style={styles.historyChip}>
            <Text style={styles.historyLabel}>New</Text>
          </Pressable>
          {conversations.map((conversation) => (
            <Pressable
              key={conversation.id}
              onPress={() => openConversation(conversation.id)}
              style={styles.historyChip}
            >
              <Text
                style={
                  thread === conversation.id
                    ? styles.historyLabelActive
                    : styles.historyLabel
                }
              >
                {conversation.pinned ? "📌 " : ""}
                {conversation.title}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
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
            <Text
              style={[
                styles.bubbleText,
                item.role === "user" && styles.userBubbleText,
              ]}
            >
              {item.text}
            </Text>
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
  history: {
    flexGrow: 0,
    maxHeight: 34,
  },
  historyChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: theme.radius,
    backgroundColor: theme.surfaceHover,
    marginRight: 8,
  },
  historyLabel: {
    color: theme.muted,
    fontSize: 12,
  },
  historyLabelActive: {
    color: theme.onAccent,
    fontSize: 12,
    fontWeight: "600",
  },
  list: {
    flex: 1,
  },
  bubble: {
    maxWidth: "80%",
    borderRadius: theme.radius,
    padding: 10,
    marginBottom: 8,
  },
  userBubble: {
    alignSelf: "flex-end",
    backgroundColor: theme.accent,
  },
  assistantBubble: {
    alignSelf: "flex-start",
    backgroundColor: theme.surface,
  },
  bubbleText: {
    color: theme.foreground,
    fontSize: 13,
    lineHeight: 19,
  },
  userBubbleText: {
    color: theme.onAccent,
  },
  composer: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-end",
  },
  input: {
    flex: 1,
    backgroundColor: theme.surface,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: theme.radius,
    color: theme.foreground,
    fontSize: 13,
    paddingHorizontal: 12,
    paddingVertical: 10,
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
    color: theme.onAccent,
    fontSize: 13,
    fontWeight: "600",
  },
  error: {
    color: theme.danger,
    fontSize: 13,
  },
})
