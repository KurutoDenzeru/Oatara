import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"

export interface OataraClientOptions {
  binary?: string
  cwd?: string
}

interface RpcResponse {
  id?: number
  result?: unknown
  error?: { code: number; message: string }
}

interface ToolResult {
  content?: Array<{ type: string; text?: string }>
  isError?: boolean
}

/** Minimal stdio MCP client for `oatara --mcp`. */
export class OataraClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ""
  private nextId = 1
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  private readonly binary: string
  private readonly cwd?: string

  constructor(options: OataraClientOptions = {}) {
    this.binary = options.binary ?? "oatara"
    this.cwd = options.cwd
  }

  private start() {
    if (this.child) {
      return
    }
    this.child = spawn(this.binary, ["--mcp"], {
      cwd: this.cwd,
      stdio: ["pipe", "pipe", "inherit"],
    })
    this.child.stdout.setEncoding("utf8")
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk
      let newline = this.buffer.indexOf("\n")
      while (newline >= 0) {
        const line = this.buffer.slice(0, newline).trim()
        this.buffer = this.buffer.slice(newline + 1)
        if (line) {
          this.handleLine(line)
        }
        newline = this.buffer.indexOf("\n")
      }
    })
    this.child.on("exit", () => {
      for (const waiter of this.pending.values()) {
        waiter.reject(new Error("Oatara MCP process exited"))
      }
      this.pending.clear()
      this.child = null
    })
  }

  private handleLine(line: string) {
    let message: RpcResponse
    try {
      message = JSON.parse(line) as RpcResponse
    } catch {
      return
    }
    if (typeof message.id !== "number") {
      return
    }
    const waiter = this.pending.get(message.id)
    if (!waiter) {
      return
    }
    this.pending.delete(message.id)
    if (message.error) {
      waiter.reject(new Error(message.error.message))
    } else {
      waiter.resolve(message.result)
    }
  }

  private request(method: string, params: unknown = {}): Promise<unknown> {
    this.start()
    const id = this.nextId++
    const child = this.child
    if (!child) {
      return Promise.reject(new Error("Oatara MCP process is unavailable"))
    }
    const { promise, resolve, reject } = Promise.withResolvers<unknown>()
    this.pending.set(id, { resolve, reject })
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`
    )
    return promise
  }

  async initialize() {
    await this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "oatara-sdk", version: "0.1.0" },
    })
  }

  async callTool(name: string, args: Record<string, unknown> = {}) {
    const result = (await this.request("tools/call", {
      name,
      arguments: args,
    })) as ToolResult
    const text = (result.content ?? [])
      .map((item) => item.text ?? "")
      .filter(Boolean)
      .join("\n")
    if (result.isError) {
      throw new Error(text || `MCP tool ${name} failed`)
    }
    return text
  }

  listMeetings(limit = 20) {
    return this.callTool("list_meetings", { limit })
  }

  searchMeetings(query: string, limit = 20) {
    return this.callTool("search_meetings", { query, limit })
  }

  getMeeting(id: string) {
    return this.callTool("get_meeting", { id })
  }

  getTranscript(id: string, speaker?: string) {
    return this.callTool("get_transcript", speaker ? { id, speaker } : { id })
  }

  getMeetingNotes(id: string) {
    return this.callTool("get_meeting_notes", { id })
  }

  getChapters(id: string) {
    return this.callTool("get_chapters", { id })
  }

  close() {
    this.child?.kill()
    this.child = null
  }
}
