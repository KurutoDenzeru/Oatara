package store

import "testing"

func TestMemoryDocumentsAndChunks(t *testing.T) {
	st, err := OpenMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer st.CloseDB()
	note, err := st.UpsertNote(Note{
		ID: "n1", Title: "Pricing", Body: "Use the annual plan for teams.",
		CreatedAt: NowRFC3339(), UpdatedAt: NowRFC3339(),
	})
	if err != nil {
		t.Fatal(err)
	}
	conv, err := st.CreateConversation("library", "Launch plan")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendChatTurn(conv.ID, "user", "When is launch?", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AppendChatTurn(conv.ID, "assistant", "Friday.", nil); err != nil {
		t.Fatal(err)
	}
	docs, err := st.MemoryDocumentsNeedingChunks()
	if err != nil {
		t.Fatal(err)
	}
	if len(docs) != 2 {
		t.Fatalf("docs = %+v, want note and chat", docs)
	}
	oldIDs, newIDs, err := st.ReplaceMemoryChunks("note", note.ID, note.UpdatedAt, []SemanticChunk{{Text: "note chunk"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(oldIDs) != 0 || len(newIDs) != 1 || newIDs[0] >= 0 {
		t.Fatalf("old = %v new = %v", oldIDs, newIDs)
	}
	if err := st.MarkMemoryChunksEmbedded(newIDs); err != nil {
		t.Fatal(err)
	}
	rows, err := st.ChunkRows(newIDs, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Title != "Note: Pricing" || rows[0].Text != "note chunk" {
		t.Fatalf("rows = %+v", rows)
	}
	docs, err = st.MemoryDocumentsNeedingChunks()
	if err != nil {
		t.Fatal(err)
	}
	if len(docs) != 1 || docs[0].Kind != "chat" {
		t.Fatalf("docs after note = %+v", docs)
	}
	if err := st.ClearSemanticIndex(); err != nil {
		t.Fatal(err)
	}
	if count, err := st.EmbeddedChunkCount(); err != nil || count != 0 {
		t.Fatalf("embedded count = %d, err = %v", count, err)
	}
}
