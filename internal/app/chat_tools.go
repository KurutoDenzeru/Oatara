package app

// Chat depth tools: read-only SQL over the library database and recent
// chat history skills. Commands run before the model sees the question and
// their result becomes model context.

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"
)

const (
	chatSQLTimeout      = 5 * time.Second
	chatSQLMaxRows      = 25
	chatHistorySkillTag = "history"
)

var chatSQLStatement = regexp.MustCompile(`(?i)^SELECT\s.+$`)

// ChatSkillResult is one skill's output fed back into the model context.
type ChatSkillResult struct {
	Text    string
	Sources []ChatSource
}

// ChatSQLGuard rejects anything that is not a single read-only SELECT.
func ChatSQLGuard(query string) error {
	trimmed := strings.TrimSpace(strings.TrimRight(strings.TrimSpace(query), ";"))
	if trimmed == "" {
		return fmt.Errorf("Write a SELECT query first.")
	}
	if strings.Contains(trimmed, ";") {
		return fmt.Errorf("Only one statement is allowed.")
	}
	lower := strings.ToLower(trimmed)
	if !chatSQLStatement.MatchString(lower) || strings.Contains(lower, "pragma") {
		return fmt.Errorf("Only SELECT queries are allowed.")
	}
	for _, word := range []string{"insert", "update", "delete", "drop", "alter", "create", "attach", "rekey", "vacuum"} {
		if strings.Contains(lower, word+" ") || strings.HasSuffix(lower, word) {
			return fmt.Errorf("Only SELECT queries are allowed.")
		}
	}
	return nil
}

// ChatSQLQuery runs one guarded SELECT and formats the rows as text.
func (s *AppState) ChatSQLQuery(query string) (string, error) {
	if err := ChatSQLGuard(query); err != nil {
		return "", err
	}
	var out strings.Builder
	err := s.withStore(func(st *Store) error {
		db := st.DB()
		ctx, cancel := context.WithTimeout(context.Background(), chatSQLTimeout)
		defer cancel()
		rows, err := db.QueryContext(ctx, query)
		if err != nil {
			return err
		}
		defer rows.Close()
		cols, err := rows.Columns()
		if err != nil {
			return err
		}
		out.WriteString(strings.Join(cols, " | "))
		out.WriteString("\n")
		count := 0
		for rows.Next() {
			if count >= chatSQLMaxRows {
				out.WriteString(fmt.Sprintf("\n…showing first %d rows", chatSQLMaxRows))
				break
			}
			values := make([]any, len(cols))
			refs := make([]any, len(cols))
			for i := range values {
				refs[i] = &values[i]
			}
			if err := rows.Scan(refs...); err != nil {
				return err
			}
			cells := make([]string, 0, len(cols))
			for _, value := range values {
				switch typed := value.(type) {
				case nil:
					cells = append(cells, "")
				case []byte:
					cells = append(cells, string(typed))
				default:
					cells = append(cells, fmt.Sprint(typed))
				}
			}
			out.WriteString(strings.Join(cells, " | "))
			out.WriteString("\n")
			count++
		}
		if count == 0 {
			out.WriteString("(no rows)")
		}
		return rows.Err()
	})
	if err != nil {
		return "", fmt.Errorf("Query failed: %w", err)
	}
	return out.String(), nil
}

// ChatSQLQueryCmd is the webview-facing form.
func (s *AppState) ChatSQLQueryCmd(query string) (string, error) {
	return s.ChatSQLQuery(query)
}

// ChatHistorySkill answers "what did we ask before" style questions over the
// saved chat threads. Recent rows win.
func (s *AppState) ChatHistorySkill(question string) (ChatSkillResult, bool) {
	lower := strings.ToLower(question)
	if !strings.Contains(lower, chatHistorySkillTag) {
		return ChatSkillResult{}, false
	}
	threads, err := s.chatThreadList()
	if err != nil {
		return ChatSkillResult{}, true
	}
	if len(threads) == 0 {
		return ChatSkillResult{Text: "No saved chat history yet."}, true
	}
	var body strings.Builder
	body.WriteString("Recent chat history:\n")
	shown := 0
	for _, thread := range threads {
		turns, turnErr := s.ChatHistoryCmd(thread.ID)
		if turnErr != nil || len(turns) == 0 {
			continue
		}
		body.WriteString(fmt.Sprintf("\n## %s (%s)\n", thread.Title, thread.Scope))
		start := 0
		if len(turns) > 6 {
			start = len(turns) - 6
		}
		for _, turn := range turns[start:] {
			body.WriteString(fmt.Sprintf("- %s: %s\n", turn.Role, takeRunes(strings.TrimSpace(turn.Content), 200)))
		}
		shown++
		if shown >= 5 {
			break
		}
	}
	if shown == 0 {
		return ChatSkillResult{Text: "No saved chat history yet."}, true
	}
	return ChatSkillResult{Text: body.String()}, true
}

// chatThreadList returns saved threads, newest first.
func (s *AppState) chatThreadList() ([]Conversation, error) {
	out := []Conversation{}
	err := s.withStore(func(st *Store) error {
		rows, err := st.DB().Query(`
			SELECT id, scope, title, updated_at FROM chat_conversations
			ORDER BY updated_at DESC LIMIT 20`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var thread Conversation
			if err := rows.Scan(&thread.ID, &thread.Scope, &thread.Title, &thread.UpdatedAt); err != nil {
				return err
			}
			out = append(out, thread)
		}
		return rows.Err()
	})
	return out, err
}
