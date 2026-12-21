package app

// In-memory chat storage for Private chat mode. Nothing here touches SQLite.

import (
	"sort"
	"strings"
)

func isPrivateConversation(id string) bool {
	return strings.HasPrefix(id, "private-")
}

func (s *AppState) createPrivateConversation(scope, title string) string {
	id := "private-" + newUUIDv4()
	now := nowRFC3339()
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	if s.chatPrivateTurns == nil {
		s.chatPrivateTurns = map[string][]StoredTurn{}
	}
	s.chatPrivateConvs = append(s.chatPrivateConvs, Conversation{
		ID: id, Scope: scope, Title: title, UpdatedAt: now,
	})
	s.chatPrivateTurns[id] = []StoredTurn{}
	return id
}

func (s *AppState) privateConversationExists(id string) bool {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	for _, conv := range s.chatPrivateConvs {
		if conv.ID == id {
			return true
		}
	}
	return false
}

func (s *AppState) touchPrivateConversation(id string) {
	now := nowRFC3339()
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	for i := range s.chatPrivateConvs {
		if s.chatPrivateConvs[i].ID == id {
			s.chatPrivateConvs[i].UpdatedAt = now
			return
		}
	}
}

func (s *AppState) appendPrivateTurn(thread, role, content string, sources *string) {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	if s.chatPrivateTurns == nil {
		s.chatPrivateTurns = map[string][]StoredTurn{}
	}
	s.chatPrivateTurnID++
	if len(s.chatPrivateTurns[thread]) >= 200 {
		s.chatPrivateTurns[thread] = s.chatPrivateTurns[thread][1:]
	}
	s.chatPrivateTurns[thread] = append(s.chatPrivateTurns[thread], StoredTurn{
		ID: s.chatPrivateTurnID, Thread: thread, Role: role,
		Content: content, Sources: sources, CreatedAt: nowRFC3339(),
	})
}

func (s *AppState) privateHistory(thread string) []StoredTurn {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	return append([]StoredTurn(nil), s.chatPrivateTurns[thread]...)
}

func (s *AppState) truncatePrivateThread(thread string, keep int) {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	turns := s.chatPrivateTurns[thread]
	if keep < len(turns) {
		s.chatPrivateTurns[thread] = append([]StoredTurn(nil), turns[:keep]...)
	}
}

func (s *AppState) privateConversations(scope string) []Conversation {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	out := []Conversation{}
	for _, conv := range s.chatPrivateConvs {
		if conv.Scope == scope {
			out = append(out, conv)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Pinned != out[j].Pinned {
			return out[i].Pinned
		}
		return out[i].UpdatedAt > out[j].UpdatedAt
	})
	return out
}

func (s *AppState) mutatePrivateConversation(id string, change func(*Conversation)) bool {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	for i := range s.chatPrivateConvs {
		if s.chatPrivateConvs[i].ID == id {
			change(&s.chatPrivateConvs[i])
			return true
		}
	}
	return false
}

func (s *AppState) deletePrivateConversation(id string) bool {
	s.chatPrivateMu.Lock()
	defer s.chatPrivateMu.Unlock()
	for i := range s.chatPrivateConvs {
		if s.chatPrivateConvs[i].ID == id {
			s.chatPrivateConvs = append(s.chatPrivateConvs[:i], s.chatPrivateConvs[i+1:]...)
			delete(s.chatPrivateTurns, id)
			return true
		}
	}
	return false
}
