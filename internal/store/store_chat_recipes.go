package store

// Saved chat prompts (chat recipes): reusable questions for chat,
// scoped to single-meeting chats or multi-meeting chats.

// ChatRecipe is one saved chat prompt.
type ChatRecipe struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Prompt    string `json:"prompt"`
	ScopeMode string `json:"scopeMode"`
	CreatedAt string `json:"createdAt"`
}

// ListChatRecipes returns saved prompts, newest first.
func (s *Store) ListChatRecipes() ([]ChatRecipe, error) {
	rows, err := s.db.Query(`
		SELECT id, name, prompt, scope_mode, created_at
		FROM chat_recipes ORDER BY created_at DESC, name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChatRecipe{}
	for rows.Next() {
		var recipe ChatRecipe
		if err := rows.Scan(&recipe.ID, &recipe.Name, &recipe.Prompt, &recipe.ScopeMode, &recipe.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, recipe)
	}
	return out, rows.Err()
}

// UpsertChatRecipe inserts or replaces one saved prompt by id.
func (s *Store) UpsertChatRecipe(recipe ChatRecipe) error {
	_, err := s.db.Exec(`
		INSERT INTO chat_recipes (id, name, prompt, scope_mode, created_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET name = excluded.name,
			prompt = excluded.prompt, scope_mode = excluded.scope_mode`,
		recipe.ID, recipe.Name, recipe.Prompt, recipe.ScopeMode, recipe.CreatedAt)
	return err
}

// DeleteChatRecipe removes one saved prompt.
func (s *Store) DeleteChatRecipe(id string) error {
	_, err := s.db.Exec("DELETE FROM chat_recipes WHERE id = ?", id)
	return err
}
