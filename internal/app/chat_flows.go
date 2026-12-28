package app

// Chat commands: context build, keyword plus semantic hits, streaming ask
// with cancel tokens, conversations, and the background index pass.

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

// semanticFloor drops neighbors too weak to cite. The floor blends an
// absolute minimum with half the best score, so one strong match keeps
// near matches while pure noise returns empty.
func semanticFloor(hits []VectorHit) []VectorHit {
	if len(hits) == 0 {
		return hits
	}
	best := hits[0].Similarity
	for _, hit := range hits[1:] {
		if hit.Similarity > best {
			best = hit.Similarity
		}
	}
	floor := best * 0.5
	if floor < 0.25 {
		floor = 0.25
	}
	out := hits[:0]
	for _, hit := range hits {
		if hit.Similarity >= floor {
			out = append(out, hit)
		}
	}
	return out
}

func (s *AppState) semanticHits(question string, folder *string, limit int) []SegmentHit {
	if len(ChatKeywords(question)) == 0 {
		return []SegmentHit{}
	}
	if s.Semantic.Size() == 0 {
		return []SegmentHit{}
	}
	fetchCount := limit
	if folder != nil {
		fetchCount = limit * 4
	}
	neighbors, err := s.Semantic.Search(question, fetchCount)
	if err != nil {
		return []SegmentHit{}
	}
	if len(neighbors) == 0 {
		return []SegmentHit{}
	}
	neighbors = semanticFloor(neighbors)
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
	if len(hits) > limit {
		hits = hits[:limit]
	}
	return hits
}

// ChatCmd answers one question over prepared context.
func (s *AppState) ChatCmd(meetingID *string, question string, history []ChatTurn, folderID *string, conversation *string) (ChatAnswer, error) {
	return s.chatImpl(meetingID, question, history, folderID, conversation, nil, nil, nil)
}

// ChatSelectedCmd answers over one explicit set of meetings.
func (s *AppState) ChatSelectedCmd(ids []string, question string, history []ChatTurn, conversation *string) (ChatAnswer, error) {
	return s.chatImpl(nil, question, history, nil, conversation, ids, nil, nil)
}

// ChatSelectedStreamCmd streams one selected-meetings answer.
func (s *AppState) ChatSelectedStreamCmd(ids []string, question string, history []ChatTurn, conversation *string, token *string) (ChatAnswer, error) {
	s.spawnIndex()
	var flag *atomic.Bool
	if token != nil {
		flag = s.chatCancelFlag(*token)
	}
	result, err := s.chatImpl(nil, question, history, nil, conversation, ids, s.Emit, flag)
	if token != nil {
		s.dropChatFlag(*token)
	}
	return result, err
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
	result, err := s.chatImpl(meetingID, question, history, folderID, conversation, nil, s.Emit, flag)
	if token != nil {
		s.dropChatFlag(*token)
	}
	return result, err
}

func (s *AppState) chatImpl(meetingID *string, question string, history []ChatTurn, folderID *string, conversation *string, selected []string, emit func(string, any), cancel *atomic.Bool) (ChatAnswer, error) {
	settings := s.currentSettings()
	scope := threadName(meetingID, folderID)
	if len(selected) > 0 {
		scope = "library"
	}
	privateMode := settings.ChatPrivateMode ||
		(conversation != nil && isPrivateConversation(*conversation))
	if privateMode {
		route := settings.aiRoute()
		if route.shape == "acp" && !AcpSupportsEphemeral(route.agentCommand) {
			return ChatAnswer{}, fmt.Errorf("Private chat needs an ephemeral ACP agent. Choose Pi or omp, or use an API provider.")
		}
	}
	thread := ""
	if privateMode {
		if conversation != nil && isPrivateConversation(*conversation) && s.privateConversationExists(*conversation) {
			thread = *conversation
			s.touchPrivateConversation(thread)
		} else {
			thread = s.createPrivateConversation(scope, ChatTitle(question))
		}
	} else if conversation != nil && strings.TrimSpace(*conversation) != "" {
		thread = *conversation
		_ = s.withStore(func(st *Store) error { return st.TouchConversation(thread) })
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

	var context ChatContext
	if len(selected) > 0 {
		selectedSet := map[string]bool{}
		for _, id := range selected {
			selectedSet[id] = true
		}
		summaries := []SummaryRow{}
		var lexical []SegmentHit
		err := s.withStore(func(st *Store) error {
			capped := selected
			if len(capped) > 24 {
				capped = capped[:24]
			}
			for _, id := range capped {
				detail, err := st.Detail(id)
				if err != nil || detail.Summary == nil {
					continue
				}
				summaries = append(summaries, SummaryRow{
					ID: detail.ID, Title: detail.Title, Summary: *detail.Summary,
				})
			}
			if len(ChatKeywords(question)) > 0 {
				loadedHits, err := st.SegmentMatches(ChatKeywords(question), 48, nil)
				if err != nil {
					return err
				}
				for _, hit := range loadedHits {
					if selectedSet[hit.MeetingID] {
						lexical = append(lexical, hit)
					}
				}
			}
			return nil
		})
		if err != nil {
			return ChatAnswer{}, err
		}
		semanticAll := s.semanticHits(question, nil, 48)
		semantic := []SegmentHit{}
		for _, hit := range semanticAll {
			if selectedSet[hit.MeetingID] {
				semantic = append(semantic, hit)
			}
		}
		context = LibraryChatContext(summaries, MergeChatHits(lexical, semantic, 24))
	} else if meetingID != nil {
		var detail MeetingDetail
		err := s.withStore(func(st *Store) error {
			loaded, err := st.Detail(*meetingID)
			detail = loaded
			return err
		})
		if err != nil {
			return ChatAnswer{}, err
		}
		context = MeetingChatContext(detail, s.meetingSnapshotOCR(*meetingID))
	} else {
		var summaries []SummaryRow
		var lexical []SegmentHit
		err := s.withStore(func(st *Store) error {
			loadedSummaries, err := st.RecentSummaries(60, folderID)
			if err != nil {
				return err
			}
			summaries = loadedSummaries
			if len(ChatKeywords(question)) > 0 {
				loadedHits, err := st.SegmentMatches(ChatKeywords(question), 24, folderID)
				lexical = loadedHits
				if err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return ChatAnswer{}, err
		}
		semantic := s.semanticHits(question, folderID, 24)
		context = LibraryChatContext(summaries, MergeChatHits(lexical, semantic, 24))
	}

	system := fmt.Sprintf("%s\n%s", context.System, EffortNote(settings.ThinkingEffort))
	if memory := withUserMemory(settings.UserMemory, ""); memory != "" {
		system += "\n\nUser memory:\n" + memory
	}
	if earlier := s.conversationMemory(thread); earlier != "" {
		system += "\n\n" + earlier
	}
	if skill, ok := s.ChatHistorySkill(question); ok && strings.TrimSpace(skill.Text) != "" {
		system = system + "\n\n" + skill.Text
	}
	mcpConns := mcpSelectedConnections(settings.MCPConnections, question)
	type outcome struct {
		answer string
		err    error
	}
	done := make(chan outcome, 1)
	go func() {
		if len(mcpConns) > 0 {
			var sink DeltaSink
			if emit != nil {
				sink = func(text string) {
					if cancel != nil && cancel.Load() {
						return
					}
					emit("chat:delta", text)
				}
			}
			answer, err := AskWithMCP(settings, system, history, question, mcpConns, sink)
			done <- outcome{answer, err}
			return
		}
		if emit != nil {
			sink := func(text string) {
				if cancel != nil && cancel.Load() {
					return
				}
				emit("chat:delta", text)
			}
			var trace *TraceSink
			traceFn := TraceSink(func(event json.RawMessage) {
				if cancel != nil && cancel.Load() {
					return
				}
				emit("chat:trace", event)
			})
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
		timer := time.NewTimer(300 * time.Second)
		defer timer.Stop()
		select {
		case res := <-done:
			if res.err != nil {
				return ChatAnswer{}, res.err
			}
			answer = res.answer
		case <-timer.C:
			return ChatAnswer{}, fmt.Errorf("The model did not answer in five minutes. Try another model or agent.")
		}
	}

	if !privateMode {
		_ = s.withStore(func(st *Store) error {
			_, _ = st.AppendChatTurn(thread, "user", strings.TrimSpace(question), nil)
			sourcesJSON, _ := json.Marshal(context.Sources)
			sourcesText := string(sourcesJSON)
			_, _ = st.AppendChatTurn(thread, "assistant", answer, &sourcesText)
			return nil
		})
		s.scheduleSemanticIndex()
	} else {
		s.appendPrivateTurn(thread, "user", strings.TrimSpace(question), nil)
		sourcesJSON, _ := json.Marshal(context.Sources)
		sourcesText := string(sourcesJSON)
		s.appendPrivateTurn(thread, "assistant", answer, &sourcesText)
	}
	if context.Sources == nil {
		context.Sources = []ChatSource{}
	}
	return ChatAnswer{Answer: answer, Sources: context.Sources, Conversation: thread}, nil
}

// conversationMemory compacts turns older than the live follow-up window.
func (s *AppState) conversationMemory(thread string) string {
	if strings.TrimSpace(thread) == "" {
		return ""
	}
	turns, err := s.ChatHistoryCmd(thread)
	if err != nil || len(turns) <= 6 {
		return ""
	}
	older := turns[:len(turns)-6]
	if len(older) > 12 {
		older = older[len(older)-12:]
	}
	var b strings.Builder
	b.WriteString("Earlier conversation summary:\n")
	for _, turn := range older {
		fmt.Fprintf(&b, "- %s: %s\n", turn.Role, truncateRunes(strings.TrimSpace(turn.Content), 240))
	}
	return b.String()
}

// ChatHistoryCmd returns one conversation thread, oldest first.
func (s *AppState) ChatHistoryCmd(conversation string) ([]StoredTurn, error) {
	if isPrivateConversation(conversation) {
		return s.privateHistory(conversation), nil
	}
	var out []StoredTurn
	err := s.withStore(func(st *Store) error {
		turns, err := st.ChatThread(conversation, 200)
		out = turns
		return err
	})
	return out, err
}

func (s *AppState) ChatTruncateCmd(conversation string, keep int) error {
	if isPrivateConversation(conversation) {
		s.truncatePrivateThread(conversation, keep)
		return nil
	}
	if s.currentSettings().ChatPrivateMode {
		return nil
	}
	return s.withStore(func(st *Store) error { return st.TruncateChatThread(conversation, keep) })
}

func (s *AppState) ChatConversationsCmd(meetingID, folderID *string) ([]Conversation, error) {
	scope := threadName(meetingID, folderID)
	if s.currentSettings().ChatPrivateMode {
		return s.privateConversations(scope), nil
	}
	var out []Conversation
	err := s.withStore(func(st *Store) error {
		conversations, err := st.Conversations(scope, 50)
		out = conversations
		return err
	})
	return out, err
}

func (s *AppState) RenameChatConversationCmd(id, title string) error {
	if isPrivateConversation(id) {
		s.mutatePrivateConversation(id, func(c *Conversation) { c.Title = ChatTitle(title) })
		return nil
	}
	if s.currentSettings().ChatPrivateMode {
		return nil
	}
	return s.withStore(func(st *Store) error { return st.RenameConversation(id, title) })
}

func (s *AppState) PinChatConversationCmd(id string, pinned bool) error {
	if isPrivateConversation(id) {
		s.mutatePrivateConversation(id, func(c *Conversation) { c.Pinned = pinned })
		return nil
	}
	if s.currentSettings().ChatPrivateMode {
		return nil
	}
	return s.withStore(func(st *Store) error { return st.SetConversationPinned(id, pinned) })
}

func (s *AppState) SetChatFolderCmd(id string, folderID *string) error {
	if isPrivateConversation(id) {
		s.mutatePrivateConversation(id, func(c *Conversation) { c.FolderID = folderID })
		return nil
	}
	if s.currentSettings().ChatPrivateMode {
		return nil
	}
	return s.withStore(func(st *Store) error { return st.SetConversationFolder(id, folderID) })
}

func (s *AppState) DeleteChatConversationCmd(conversation string) error {
	if isPrivateConversation(conversation) {
		s.deletePrivateConversation(conversation)
		return nil
	}
	if s.currentSettings().ChatPrivateMode {
		return nil
	}
	return s.withStore(func(st *Store) error { return st.DeleteConversation(conversation) })
}

func semanticProgressPayload(progress SemanticProgress, errText *string) map[string]any {
	if errText == nil && progress.Error != "" {
		errText = &progress.Error
	}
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

// scheduleSemanticIndex coalesces edit bursts into one background
// pass a few seconds after the last change.
func (s *AppState) scheduleSemanticIndex() {
	s.indexMu.Lock()
	defer s.indexMu.Unlock()
	if s.indexTimer != nil {
		s.indexTimer.Stop()
	}
	s.indexTimer = time.AfterFunc(3*time.Second, func() { s.spawnIndex() })
}

// StartBackgroundIndex catches Memory up at launch when a model is
// already on disk. A first launch downloads nothing on its own; the
// model arrives through Settings or a library chat.
func (s *AppState) StartBackgroundIndex() {
	if _, found := ResolveE5ModelDir(s.Semantic.dir); !found {
		return
	}
	s.spawnIndex()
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
		s.Semantic.SetError("")
		_ = s.Semantic.EnsureQuantized()
		err := EnsureSemanticIndex(s.Store, s.Semantic, func(progress SemanticProgress) {
			s.emit("semantic:progress", semanticProgressPayload(progress, nil))
		})
		s.Semantic.WatchDownload(nil)
		var errText *string
		if err != nil {
			text := err.Error()
			s.Semantic.SetError(text)
			errText = &text
		}
		progress := s.Semantic.Progress()
		s.emit("semantic:progress", semanticProgressPayload(progress, errText))
	}()
}

// IndexSemanticsCmd starts the background index pass.
func (s *AppState) IndexSemanticsCmd() {
	s.spawnIndex()
}

// ClearSemanticIndexCmd removes every memory chunk and vector.
func (s *AppState) ClearSemanticIndexCmd() error {
	if s.indexRunning.Load() {
		return fmt.Errorf("Memory is rebuilding. Wait for it to finish.")
	}
	if err := s.withStore(func(st *Store) error { return st.ClearSemanticIndex() }); err != nil {
		return err
	}
	s.Semantic.SetProgress(false, 0, 0, "")
	s.Semantic.SetError("")
	s.emit("semantic:progress", semanticProgressPayload(s.Semantic.Progress(), nil))
	return nil
}

// RebuildSemanticIndexCmd clears the index and starts a full background rebuild.
func (s *AppState) RebuildSemanticIndexCmd() error {
	if s.indexRunning.Load() {
		return fmt.Errorf("Memory is rebuilding. Wait for it to finish.")
	}
	if err := s.withStore(func(st *Store) error { return st.ClearSemanticIndex() }); err != nil {
		return err
	}
	s.Semantic.SetError("")
	s.spawnIndex()
	return nil
}

// SemanticProgressNow returns the current index progress.
func (s *AppState) SemanticProgressNow() SemanticProgress {
	return s.Semantic.Progress()
}
