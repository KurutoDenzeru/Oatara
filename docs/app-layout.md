# App package layout

`internal/app` holds the Wails-bound `AppState` and its command methods.
Methods on `AppState` must stay in this package. Go ties a method to the
package that declares its receiver type.

Pure logic belongs in a leaf subpackage. The app package calls it.

| Package                | Holds                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `internal/app`         | AppState, Wails commands (`commands.go`, `flows.go`, `chat_flows.go`), settings, engine wiring, bridges to platform code |
| `internal/icsparse`    | ICS text parsing and recurrence expansion. No network, no settings.                                                      |
| `internal/mcpserver`   | Stdio MCP request loop and read-only meeting tools. Store access only.                                                   |
| `internal/store`       | SQLite persistence. Meetings, segments, notes, chat threads.                                                             |
| `internal/osintegrate` | Platform permissions and calendar access per OS.                                                                         |
| `internal/audio`       | Mic and system-audio capture per OS.                                                                                     |

## Placement rules

- New Wails command: add a method on `AppState` in `internal/app`.
- New pure parser, codec, or calculator: new file in the matching leaf
  package, or a new leaf package when no match exists.
- New platform code: build-tagged file in `osintegrate` or `audio`.
- New persisted type: keep it in `internal/app` while Wails bindings
  reference it. Moving a bound type changes generated frontend paths.

## Future extraction units

These clusters stay in `internal/app` today. Each forms one future leaf
package when its external API gets exported cleanly:

- **Inference:** `embedder.go`, `tokenizer.go`, `ggml.go`, `semantic.go`.
  Semantic search pulls these together. Extract as one unit.
- **Market:** `market*.go`. Bound model types pin paths to `internal/app`.
- **Recipes:** `recipes.go`. The `Recipe` type is a bound model.

## Known limits

- ICS recurrence covers BYDAY, BYMONTHDAY, BYYEARDAY, BYMONTH, BYSETPOS,
  and WKST. BYWEEKNO stays unimplemented; feeds rarely emit it.
- Unknown Windows zone names fall back to local time in `icsparse`.
