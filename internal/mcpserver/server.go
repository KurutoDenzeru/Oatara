package mcpserver

// Stdio MCP server. Other AI tools connect with `oatara --mcp` and read
// this machine's meetings. Read-only tools only.

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strings"

	"com.oatara.app/internal/store"
)

const ProtocolVersion = "2025-06-18"

type RPCErrorOut struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type segmentHit = store.SegmentHit

type mcpToolDef struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"inputSchema"`
}

func mcpLocalTools() []mcpToolDef {
	return []mcpToolDef{
		{
			Name:        "list_meetings",
			Description: "List recent meetings with title, date, and summary snippet.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":50}}}`),
		},
		{
			Name:        "search_meetings",
			Description: "Search meeting titles, summaries, and transcripts by keyword.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"query":{"type":"string"},"limit":{"type":"integer","minimum":1,"maximum":50}},"required":["query"]}`),
		},
		{
			Name:        "get_meeting",
			Description: "Read one meeting with summary and transcript.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}`),
		},
		{
			Name:        "list_notes",
			Description: "List standalone notes with title and body preview.",
			InputSchema: json.RawMessage(`{"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":50}}}`),
		},
	}
}

func mcpToolResult(text string, isError bool) map[string]any {
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": text}},
		"isError": isError,
	}
}

func mcpClampLimit(args map[string]any, fallback int) int {
	raw, ok := args["limit"].(float64)
	if !ok {
		return fallback
	}
	limit := int(raw)
	if limit < 1 {
		return 1
	}
	if limit > 50 {
		return 50
	}
	return limit
}

// Handle answers one JSON-RPC method against the store.
func Handle(store *store.Store, method string, params map[string]any) (any, *RPCErrorOut) {
	switch method {
	case "initialize":
		return map[string]any{
			"protocolVersion": ProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "oatara", "version": "0.1.0"},
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		var tools []map[string]any
		for _, tool := range mcpLocalTools() {
			tools = append(tools, map[string]any{
				"name":        tool.Name,
				"description": tool.Description,
				"inputSchema": tool.InputSchema,
			})
		}
		return map[string]any{"tools": tools}, nil
	case "tools/call":
		name, _ := params["name"].(string)
		if name == "" {
			return nil, &RPCErrorOut{Code: -32602, Message: "Missing tool name"}
		}
		args, _ := params["arguments"].(map[string]any)
		if args == nil {
			args = map[string]any{}
		}
		return callLocalTool(store, name, args), nil
	default:
		return nil, &RPCErrorOut{Code: -32601, Message: "Method not found"}
	}
}

func callLocalTool(store *store.Store, name string, args map[string]any) map[string]any {
	switch name {
	case "list_meetings":
		limit := mcpClampLimit(args, 20)
		rows, err := store.ListMeetings("", nil)
		if err != nil {
			return mcpToolResult(err.Error(), true)
		}
		if len(rows) > limit {
			rows = rows[:limit]
		}
		var lines []string
		for _, row := range rows {
			summary := ""
			if row.Preview != "" {
				summary = row.Preview
			}
			lines = append(lines, fmt.Sprintf("%s | %s | %s", row.ID, row.Title, summary))
		}
		return mcpToolResult(strings.Join(lines, "\n"), false)
	case "search_meetings":
		query, _ := args["query"].(string)
		if strings.TrimSpace(query) == "" {
			return mcpToolResult("[]", false)
		}
		hits, err := store.SegmentMatches([]string{strings.ToLower(query)}, 48, nil)
		if err != nil {
			return mcpToolResult(err.Error(), true)
		}
		limit := mcpClampLimit(args, 20)
		if len(hits) == 0 {
			rows, listErr := store.ListMeetings("", nil)
			if listErr == nil {
				needle := strings.ToLower(query)
				found := map[string]bool{}
				for _, row := range rows {
					if len(found) >= limit {
						break
					}
					if strings.Contains(strings.ToLower(row.Title), needle) || strings.Contains(strings.ToLower(row.Preview), needle) {
						hits = append(hits, segmentHit{MeetingID: row.ID, Title: row.Title, Text: row.Preview})
						found[row.ID] = true
						continue
					}
					detail, detailErr := store.Detail(row.ID)
					if detailErr != nil {
						continue
					}
					for _, segment := range detail.Segments {
						if strings.Contains(strings.ToLower(segment.Text), needle) {
							hits = append(hits, segmentHit{MeetingID: row.ID, Title: row.Title, StartMs: segment.StartMs, Text: segment.Text})
							found[row.ID] = true
							break
						}
					}
				}
			}
		}
		seen := map[string]bool{}
		var lines []string
		for _, hit := range hits {
			if seen[hit.MeetingID] {
				continue
			}
			seen[hit.MeetingID] = true
			lines = append(lines, fmt.Sprintf("%s | %s", hit.MeetingID, hit.Text))
			if len(lines) >= limit {
				break
			}
		}
		if len(lines) == 0 {
			return mcpToolResult("[]", false)
		}
		return mcpToolResult(strings.Join(lines, "\n"), false)
	case "get_meeting":
		id, _ := args["id"].(string)
		detail, err := store.Detail(id)
		if err != nil {
			return mcpToolResult("Meeting not found", true)
		}
		summary := ""
		if detail.Summary != nil {
			summary = *detail.Summary
		}
		var lines []string
		lines = append(lines, detail.Title, summary)
		for _, segment := range detail.Segments {
			lines = append(lines, fmt.Sprintf("%s: %s", segment.Speaker, segment.Text))
		}
		return mcpToolResult(strings.Join(lines, "\n"), false)
	case "list_notes":
		limit := mcpClampLimit(args, 20)
		notes, err := store.ListNotes()
		if err != nil {
			return mcpToolResult(err.Error(), true)
		}
		if len(notes) > limit {
			notes = notes[:limit]
		}
		var lines []string
		for _, note := range notes {
			lines = append(lines, fmt.Sprintf("%s | %s | %s", note.ID, note.Title, note.Body))
		}
		return mcpToolResult(strings.Join(lines, "\n"), false)
	default:
		return mcpToolResult("Unknown tool", true)
	}
}

// Serve runs the stdio request loop until the input ends.
func Serve(store *store.Store, in io.Reader, out io.Writer) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	encoder := json.NewEncoder(out)
	write := func(payload map[string]any) {
		_ = encoder.Encode(payload)
	}
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var req struct {
			ID     json.RawMessage `json:"id"`
			Method string          `json:"method"`
			Params map[string]any  `json:"params"`
		}
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      nil,
				"error":   map[string]any{"code": -32700, "message": "Parse error"},
			})
			continue
		}
		if len(req.ID) == 0 {
			continue
		}
		result, rpcErr := Handle(store, req.Method, req.Params)
		if rpcErr != nil {
			write(map[string]any{
				"jsonrpc": "2.0",
				"id":      json.RawMessage(req.ID),
				"error":   map[string]any{"code": rpcErr.Code, "message": rpcErr.Message},
			})
			continue
		}
		write(map[string]any{
			"jsonrpc": "2.0",
			"id":      json.RawMessage(req.ID),
			"result":  result,
		})
	}
	return scanner.Err()
}
