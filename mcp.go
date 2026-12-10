package main

// MCP server over stdio, so external agents can read the meeting library.
// Port of src-tauri/src/mcp.rs. Run the app binary with --mcp. Stdout
// carries only protocol messages; logs go to stderr.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

const mcpProtocolVersion = "2024-11-05"
const appVersion = "0.1.0"

// MaybeRunMCP handles --mcp. It returns the exit code, or -1 when the flag
// is absent and the app should start normally.
func MaybeRunMCP(args []string) int {
	hasFlag := false
	for _, arg := range args {
		if arg == "--mcp" {
			hasFlag = true
			break
		}
	}
	if !hasFlag {
		return -1
	}
	dbPath := ""
	for i := 0; i+1 < len(args); i++ {
		if args[i] == "--db" {
			dbPath = args[i+1]
			break
		}
	}
	if dbPath == "" {
		dbPath = defaultMCPDBPath()
	}
	if dbPath == "" {
		fmt.Fprintln(os.Stderr, "muesli mcp: cannot find the database; pass --db <path>")
		return 2
	}
	if err := ServeMCP(dbPath, os.Stdin, os.Stdout); err != nil {
		fmt.Fprintf(os.Stderr, "muesli mcp: %s\n", err)
		return 1
	}
	return 0
}

func defaultMCPDBPath() string {
	var base string
	switch runtime.GOOS {
	case "darwin":
		if home, err := os.UserHomeDir(); err == nil {
			base = filepath.Join(home, "Library", "Application Support")
		}
	case "windows":
		base = os.Getenv("APPDATA")
	default:
		base = os.Getenv("XDG_DATA_HOME")
		if base == "" {
			if home, err := os.UserHomeDir(); err == nil {
				base = filepath.Join(home, ".local", "share")
			}
		}
	}
	if base == "" {
		return ""
	}
	return filepath.Join(base, "com.muesli.app", "muesli.db")
}

// ServeMCP runs the newline-delimited JSON-RPC loop until stdin closes.
func ServeMCP(dbPath string, stdin io.Reader, stdout io.Writer) error {
	store, err := openStore(dbPath)
	if err != nil {
		return err
	}
	defer store.db.Close()
	return serveMCPStore(store, stdin, stdout)
}

func serveMCPStore(store *Store, stdin io.Reader, stdout io.Writer) error {
	scanner := bufio.NewScanner(stdin)
	scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
	out := bufio.NewWriter(stdout)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var request map[string]any
		if err := json.Unmarshal([]byte(line), &request); err != nil {
			payload := map[string]any{
				"jsonrpc": "2.0",
				"id":      nil,
				"error":   map[string]any{"code": -32700, "message": fmt.Sprintf("Invalid JSON: %s", err)},
			}
			data, _ := json.Marshal(payload)
			out.Write(data)
			out.WriteByte('\n')
			out.Flush()
			continue
		}
		id, hasID := request["id"]
		method, _ := request["method"].(string)
		var params any = request["params"]
		if params == nil {
			params = map[string]any{}
		}
		result, rpcErr := mcpHandle(store, method, params)
		var payload map[string]any
		if rpcErr != nil {
			payload = map[string]any{
				"jsonrpc": "2.0",
				"id":      id,
				"error":   map[string]any{"code": rpcErr.Code, "message": rpcErr.Message},
			}
		} else {
			payload = map[string]any{"jsonrpc": "2.0", "id": id, "result": result}
		}
		if hasID {
			data, _ := json.Marshal(payload)
			out.Write(data)
			out.WriteByte('\n')
			out.Flush()
		}
	}
	return scanner.Err()
}

type mcpRPCError struct {
	Code    int64
	Message string
}

func (e *mcpRPCError) Error() string {
	return e.Message
}

func mcpHandle(store *Store, method string, params any) (any, *mcpRPCError) {
	switch method {
	case "initialize":
		return map[string]any{
			"protocolVersion": mcpProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "muesli", "version": appVersion},
		}, nil
	case "notifications/initialized":
		return nil, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": mcpTools()}, nil
	case "tools/call":
		return mcpCallTool(store, params)
	default:
		return nil, &mcpRPCError{Code: -32601, Message: fmt.Sprintf("Method not found: %s", method)}
	}
}

func mcpTools() []map[string]any {
	schema := func(properties map[string]any, required []string) map[string]any {
		out := map[string]any{"type": "object", "properties": properties}
		if len(required) > 0 {
			out["required"] = required
		}
		return out
	}
	limitProp := map[string]any{"type": "integer", "minimum": 1, "maximum": 100}
	return []map[string]any{
		{
			"name":        "list_meetings",
			"description": "List recent meetings, newest first. Optional query filters by title, summary, or transcript.",
			"inputSchema": schema(map[string]any{"query": map[string]any{"type": "string"}, "limit": limitProp}, nil),
		},
		{
			"name":        "search_meetings",
			"description": "Search meeting titles, summaries, and full transcripts for a phrase.",
			"inputSchema": schema(map[string]any{"query": map[string]any{"type": "string"}, "limit": limitProp}, []string{"query"}),
		},
		{
			"name":        "get_meeting",
			"description": "Read one meeting: summary, action items, decisions, user notes, speaker names, and the full transcript.",
			"inputSchema": schema(map[string]any{"id": map[string]any{"type": "string"}}, []string{"id"}),
		},
		{
			"name":        "list_notes",
			"description": "List standalone quick notes, most recently edited first.",
			"inputSchema": schema(map[string]any{"limit": limitProp}, nil),
		},
	}
}

func mcpTextResult(value any) map[string]any {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		data = []byte("{}")
	}
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": string(data)}},
		"isError": false,
	}
}

func mcpErrorResult(message string) map[string]any {
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": message}},
		"isError": true,
	}
}

func mcpArgString(params map[string]any, key string) string {
	if args, ok := params["arguments"].(map[string]any); ok {
		if value, ok := args[key].(string); ok {
			return value
		}
	}
	return ""
}

func mcpArgLimit(params map[string]any) int {
	if args, ok := params["arguments"].(map[string]any); ok {
		if value, ok := args["limit"].(float64); ok {
			limit := int(value)
			if limit < 1 {
				limit = 1
			}
			if limit > 100 {
				limit = 100
			}
			return limit
		}
	}
	return 20
}

func mcpCallTool(store *Store, paramsAny any) (any, *mcpRPCError) {
	params, _ := paramsAny.(map[string]any)
	name, _ := params["name"].(string)
	if name == "" {
		return nil, &mcpRPCError{Code: -32602, Message: "tools/call needs a tool name"}
	}
	limit := mcpArgLimit(params)
	query := mcpArgString(params, "query")

	switch name {
	case "list_meetings", "search_meetings":
		meetings, err := store.ListMeetings(query, nil)
		if err != nil {
			return mcpErrorResult(err.Error()), nil
		}
		if len(meetings) > limit {
			meetings = meetings[:limit]
		}
		return mcpTextResult(meetings), nil
	case "list_notes":
		notes, err := store.ListNotes()
		if err != nil {
			return mcpErrorResult(err.Error()), nil
		}
		if len(notes) > limit {
			notes = notes[:limit]
		}
		return mcpTextResult(notes), nil
	case "get_meeting":
		id := mcpArgString(params, "id")
		if id == "" {
			return nil, &mcpRPCError{Code: -32602, Message: "get_meeting needs an id"}
		}
		detail, err := store.Detail(id)
		if err != nil {
			return mcpErrorResult(err.Error()), nil
		}
		return mcpTextResult(detail), nil
	default:
		return mcpErrorResult(fmt.Sprintf("Unknown tool: %s", name)), nil
	}
}
