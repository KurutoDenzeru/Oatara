import { settings } from "./settings"

export type OllamaModel = {
  name: string
}

export type OllamaStatus = {
  reachable: boolean
  models: string[]
  detail: string
}

/** Reads the models the local server has. */
export async function ollamaStatus(url?: string): Promise<OllamaStatus> {
  const values = await settings.load()
  const base = (
    url ?? String(values.ollama_url ?? "http://127.0.0.1:11434")
  ).replace(/\/+$/, "")
  try {
    const response = await fetch(`${base}/api/tags`)
    if (!response.ok) {
      return {
        reachable: false,
        models: [],
        detail: `Ollama answered HTTP ${response.status}`,
      }
    }
    const payload = (await response.json()) as { models?: OllamaModel[] }
    return {
      reachable: true,
      models: (payload.models ?? []).map((model) => model.name),
      detail: "",
    }
  } catch (reason) {
    return {
      reachable: false,
      models: [],
      detail: `Cannot reach Ollama: ${(reason as Error).message}`,
    }
  }
}

/** Sends one short message to check that the model answers. */
export async function testModel(url: string, model: string): Promise<string> {
  const base = url.replace(/\/+$/, "")
  const response = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      options: { temperature: 0 },
      messages: [
        { role: "user", content: "Answer with the single word: ready" },
      ],
    }),
  })
  if (!response.ok) {
    throw new Error(`Ollama answered HTTP ${response.status}`)
  }
  const payload = (await response.json()) as { message?: { content?: string } }
  return payload.message?.content ?? ""
}
