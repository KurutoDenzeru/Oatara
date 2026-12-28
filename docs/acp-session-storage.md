# ACP agent sessions and storage

## Problem

Oatara sends internal AI work to the selected ACP agent. That includes note
summaries, enhanced notes, titles, transcript QA, email drafts, and meeting
chat.

Each call opens a new ACP session with `session/new` in
`internal/app/acp.go`. The selected agent owns that session and may persist it
outside Oatara. Pi, for example, stores sessions under
`~/.pi/agent/sessions/` and records mappings in
`~/.pi/pi-acp/session-map.json`.

Oatara passes `AcpWorkdir()` as the session working directory. That function
returns the current process directory, so a development run from the `muesli`
repository groups all Oatara prompts under that project in T3 Code and other
Pi clients.

The result is visible in the T3 Code sidebar: one-off system prompts appear as
chats, titled from the first line of the prompt.

## Why this is not acceptable

- One meeting can create several persistent agent sessions for summary,
  enhance, title, and QA.
- Full transcripts and system prompts are duplicated outside Oatara's SQLite
  database.
- Deleting an Oatara conversation does not delete the agent session.
- Private chat is not private when the agent persists the prompt and context.
- The repository working directory leaks into agent project history.
- Agent session storage grows without an Oatara retention policy.

ACP persistence is normal for an interactive coding client. It is not the
right default for Oatara's background, one-shot AI calls.

## Target design

Oatara's SQLite database remains the source of truth for meetings,
transcripts, notes, chats, and enhanced notes. System prompts stay in code.
Agent sessions are transport for one request, not user data.

### Agent-neutral session policy

1. Add an explicit ACP session policy:
   - `Ephemeral`: the agent must not persist the session.
   - `Scoped`: the agent may persist only inside an Oatara-owned directory.
   - `Unsupported`: do not use this agent for private or background work.
2. Define an `AcpAgentProfile` for each built-in agent:
   - `pi`
   - `omp`
   - `codex`
   - `claude`
   - `deepseek`
   - custom ACP command
3. A profile declares:
   - launch command and fixed arguments
   - environment variables
   - ephemeral launch strategy
   - session directory and cleanup behavior
   - whether session history is safe to reuse
4. Add an adapter layer in `internal/app/acp.go`:
   - `OpenOptions` accepts the profile, working directory, MCP servers, and
     session policy.
   - `session/new` receives the profile's options instead of hardcoded values.
   - The client never assumes Pi-specific flags or environment variables.
5. Probe or configure ephemeral support:
   - Prefer a launch flag or environment variable exposed by the agent.
   - Pi supports `pi --no-session`; `pi-acp` needs a wrapper command or a
     profile-level launch argument because it does not expose the flag.
   - Verify equivalent flags for `omp`, Codex, Claude, and DeepSeek before
     enabling their profiles.
   - Unknown agents default to `Unsupported` for private work and `Scoped` for
     background work.

### Work directory

Replace `AcpWorkdir()` with an Oatara-owned directory such as
`<DataDir>/agent-workdir/<profile>`. Create it on demand and remove temporary
files after the request. Never use the repository or the user's home directory
as an implicit ACP work directory.

### Task routing

- Send internal one-shot work through a direct API provider when one is
  configured.
- When ACP is selected, run summaries, enhanced notes, titles, transcript QA,
  and email drafts as ephemeral sessions.
- Keep Oatara chat history in SQLite and pass the recent turns in the prompt.
  The ACP session does not need to persist conversation history.
- If an agent cannot run ephemerally, keep ACP for explicit interactive chat
  only and disable private mode for that agent.

### Private mode

`ChatPrivateMode` must enforce the session policy. An ACP provider that cannot
guarantee ephemeral sessions must be rejected or clearly marked unavailable in
private mode. Oatara must not write private prompts to a persistent agent
session.

### Existing session cleanup

Do not delete entire agent session directories. Add an explicit cleanup action
that removes only sessions whose first prompt matches Oatara's known internal
prompt templates. Report the count and require confirmation before deletion.

## Implementation plan

1. Add `AcpSessionPolicy` and `AcpAgentProfile` types.
2. Move agent command presets from `internal/app/agents.go` into profiles.
3. Update `internal/app/acp.go` to accept profiles and session policies.
4. Replace `AcpWorkdir()` with an Oatara-owned work directory.
5. Implement ephemeral launch profiles:
   - Pi wrapper using `pi --no-session`.
   - Verify and add `omp`, Codex, Claude, and DeepSeek profiles.
   - Keep custom commands configurable.
6. Route internal tasks through ephemeral sessions and keep Oatara SQLite as the
   only conversation store.
7. Add private-mode enforcement and a clear UI warning for unsupported agents.
8. Add tests:
   - fake ACP agent verifies the profile arguments and environment
   - work directory is inside Oatara data, never the repository
   - private mode refuses persistent agents
   - Pi smoke test verifies no new session file is written
9. Add the cleanup command for existing Oatara-created agent sessions.
10. Update Settings copy and onboarding to explain ephemeral versus persistent
    agent behavior.

## Open questions

- Which ACP agents expose a documented ephemeral mode?
- Does any agent support session deletion through ACP, or only close?
- Should persistent ACP chat be an explicit opt-in setting?
- How should cleanup identify old Oatara sessions across different agent
  session formats?
