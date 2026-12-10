package main

// Chat commands: context build, keyword plus semantic hits, streaming ask
// with cancel tokens, conversations, and the background index pass.
// Port of the chat half of src-tauri/src/commands.rs.

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"time"
)

func threadName(meetingID, folderID *string) string {
	if meetingID != nil {
		return "meeting:" + *meetingID
	}
	if folderID != nil {
		return "folder:" + *folderID
	}
	return "library"
}

func (s *AppState) chatCancelFlag(token string) *atomic.Bool {
	s.chatCancelsMu.Lock()
	defer s.chatCancelsMu.Unlock()
	if flag, ok := s.chatCancels[token]; ok {
		return flag
	}
	flag := &atomic.Bool{}
	s.chatCancels[token] = flag
	return flag
}

func (s *AppState) dropChatFlag(token string) {
	s.chatCancelsMu.Lock()
	defer s.chatCancelsMu.Unlock()
	delete(s.chatCancels, token)
}

// CancelChatCmd stops one in-flight chat stream.
func (s *AppState) CancelChatCmd(token string) {
	s.chatCancelsMu.Lock()
	flag := s.chatCancels[token]
	s.chatCancelsMu.Unlock()
	if flag != nil {
		flag.Store(true)
	}
}

func (s *AppState) semanticHits(question string, folder *string, limit int) []SegmentHit {
	if s.Semantic.Size() == 0 {
		return []SegmentHit{}
	}
	neighbors, err := s.Semantic.Search(question, limit)
	if err != nil {
		return []SegmentHit{}
	}
	if len(neighbors) == 0 {
		return []SegmentHit{}
	}
	ids := make([]int64, len(neighbors))
	for i, hit := range neighbors {
		ids[i] = hit.ID
	}
	var rows []ChunkRow
	_ = s.withStore(func(st *Store) error {
		loaded, err := st.ChunkRows(ids, folder)
		rows = loaded
		return err
	})
	byID := map[int64]ChunkRow{}
	for _, row := range rows {
		byID[row.ID] = row
	}
	hits := []SegmentHit{}
	for _, id := range ids {
		row, ok := byID[id]
		if !ok {
			continue
		}
		var start int64
		if row.StartMs != nil {
			start = *row.StartMs
		}
		hits = append(hits, SegmentHit{
			MeetingID: row.MeetingID, Title: row.Title, StartMs: start, Text: row.Text,
		})
	}
	return hits
}

// ChatCmd answers one question over prepared context.
func (s *AppState) ChatCmd(meetingID *string, question string, history []ChatTurn, folderID *string, conversation *string) (ChatAnswer, error) {
	return s.chatImpl(meetingID, question, history, folderID, conversation, nil, nil)
}

// ChatStreamCmd streams fragments as they arrive.
func (s *AppState) ChatStreamCmd(meetingID *string, question string, history []ChatTurn, folderID *string, conversation *string, token *string) (ChatAnswer, error) {
	if meetingID == nil {
		s.spawnIndex()
	}
	var flag *atomic.Bool
	if token != nil {
		flag = s.chatCancelFlag(*token)
	}
	result, err := s.chatImpl(meetingID, question, history, folderID, conversation, s.Emit, flag)
	if token != nil {
		s.dropChatFlag(*token)
	}
	return result, err
}

func (s *AppState) chatImpl(meetingID *string, question string, history []ChatTurn, folderID *string, conversation *string, emit func(string, any), cancel *atomic.Bool) (ChatAnswer, error) {
	settings := s.currentSettings()
	scope := threadName(meetingID, folderID)
	thread := ""
	if conversation != nil && strings.TrimSpace(*conversation) != "" {
		thread = *conversation
	} else {
		var created Conversation
		err := s.withStore(func(st *Store) error {
			loaded, err := st.CreateConversation(scope, ChatTitle(question))
			created = loaded
			return err
		})
		if err != nil {
			return ChatAnswer{}, err
		}
		thread = created.ID
	}
	_ = s.withStore(func(st *Store) error { return st.TouchConversation(thread) })

	var context ChatContext
	if meetingID != nil {
		var detail MeetingDetail
		err := s.withStore(func(st *Store) error {
			loaded, err := st.Detail(*meetingID)
			detail = loaded
			return err
		})
		if err != nil {
			return ChatAnswer{}, err
		}
		context = MeetingChatContext(detail)
	} else {
		var summaries []SummaryRow
		var lexical []SegmentHit
		err := s.withStore(func(st *Store) error {
			loadedSummaries, err := st.RecentSummaries(20, folderID)
			if err != nil {
				return err
			}
			summaries = loadedSummaries
			loadedHits, err := st.SegmentMatches(ChatKeywords(question), 12, folderID)
			lexical = loadedHits
			return err
		})
		if err != nil {
			return ChatAnswer{}, err
		}
		semantic := s.semanticHits(question, folderID, 12)
		context = LibraryChatContext(summaries, MergeChatHits(lexical, semantic, 12))
	}

	system := fmt.Sprintf("%s\n%s", context.System, EffortNote(settings.ThinkingEffort))
	type outcome struct {
		answer string
		err    error
	}
	done := make(chan outcome, 1)
	go func() {
		if emit != nil {
			sink := func(text string) { emit("chat:delta", text) }
			var trace *TraceSink
			traceFn := TraceSink(func(event json.RawMessage) { emit("chat:trace", event) })
			trace = &traceFn
			answer, err := AskStream(settings, system, history, question, sink, trace)
			done <- outcome{answer, err}
			return
		}
		answer, err := Ask(settings, system, history, question)
		done <- outcome{answer, err}
	}()

	var answer string
	if cancel != nil {
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
	loop:
		for {
			select {
			case res := <-done:
				if res.err != nil {
					return ChatAnswer{}, res.err
				}
				answer = res.answer
				break loop
			case <-ticker.C:
				if cancel.Load() {
					return ChatAnswer{}, fmt.Errorf("Chat stopped by user")
				}
			}
		}
	} else {
		select {
		case res := <-done:
			if res.err != nil {
				return ChatAnswer{}, res.err
			}
			answer = res.answer
		case <-time.After(300 * time.Second):
			return ChatAnswer{}, fmt.Errorf("The model did not answer in five minutes. Try another model or agent.")
		}
	}

	_ = s.withStore(func(st *Store) error {
		_, _ = st.AppendChatTurn(thread, "user", strings.TrimSpace(question), nil)
		sourcesJSON, _ := json.Marshal(context.Sources)
		sourcesText := string(sourcesJSON)
		_, _ = st.AppendChatTurn(thread, "assistant", answer, &sourcesText)
		return nil
	})
	if context.Sources == nil {
		context.Sources = []ChatSource{}
	}
	return ChatAnswer{Answer: answer, Sources: context.Sources, Conversation: thread}, nil
}

// ChatHistoryCmd returns one conversation thread, oldest first.
func (s *AppState) ChatHistoryCmd(conversation string) ([]StoredTurn, error) {
	var out []StoredTurn
	err := s.withStore(func(st *Store) error {
		turns, err := st.ChatThread(conversation, 200)
		out = turns
		return err
	})
	return out, err
}

func (s *AppState) ChatTruncateCmd(conversation string, keep int) error {
	return s.withStore(func(st *Store) error { return st.TruncateChatThread(conversation, keep) })
}

func (s *AppState) ChatConversationsCmd(meetingID, folderID *string) ([]Conversation, error) {
	scope := threadName(meetingID, folderID)
	var out []Conversation
	err := s.withStore(func(st *Store) error {
		conversations, err := st.Conversations(scope, 50)
		out = conversations
		return err
	})
	return out, err
}

func (s *AppState) RenameChatConversationCmd(id, title string) error {
	return s.withStore(func(st *Store) error { return st.RenameConversation(id, title) })
}

func (s *AppState) PinChatConversationCmd(id string, pinned bool) error {
	return s.withStore(func(st *Store) error { return st.SetConversationPinned(id, pinned) })
}

func (s *AppState) SetChatFolderCmd(id string, folderID *string) error {
	return s.withStore(func(st *Store) error { return st.SetConversationFolder(id, folderID) })
}

func (s *AppState) DeleteChatConversationCmd(conversation string) error {
	return s.withStore(func(st *Store) error { return st.DeleteConversation(conversation) })
}

func semanticProgressPayload(progress SemanticProgress, errText *string) map[string]any {
	return map[string]any{
		"running":       progress.Running,
		"done":          progress.Done,
		"total":         progress.Total,
		"detail":        progress.Detail,
		"downloadDone":  progress.DownloadDone,
		"downloadTotal": progress.DownloadTotal,
		"error":         errText,
	}
}

// SpawnIndex kicks off a background index pass. Download byte events
// coalesce to a few updates per second.
func (s *AppState) spawnIndex() {
	if s.Semantic.Progress().Running {
		return
	}
	if !s.indexRunning.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer s.indexRunning.Store(false)
		var lastEmit atomic.Int64
		s.Semantic.WatchDownload(func(done, total uint64) {
			now := time.Now().UnixMilli()
			last := lastEmit.Load()
			if now-last < 200 {
				return
			}
			lastEmit.Store(now)
			s.emit("semantic:progress", map[string]any{
				"running": true, "done": 0, "total": 0,
				"detail":       "Downloading the embedding model",
				"downloadDone": done, "downloadTotal": total, "error": nil,
			})
		})
		err := EnsureSemanticIndex(s.Store, s.Semantic, func(progress SemanticProgress) {
			s.emit("semantic:progress", semanticProgressPayload(progress, nil))
		})
		s.Semantic.WatchDownload(nil)
		progress := s.Semantic.Progress()
		var errText *string
		if err != nil {
			text := err.Error()
			errText = &text
		}
		s.emit("semantic:progress", semanticProgressPayload(progress, errText))
	}()
}

// IndexSemanticsCmd starts the background index pass.
func (s *AppState) IndexSemanticsCmd() {
	s.spawnIndex()
}

// SemanticProgressNow returns the current index progress.
func (s *AppState) SemanticProgressNow() SemanticProgress {
	return s.Semantic.Progress()
}
