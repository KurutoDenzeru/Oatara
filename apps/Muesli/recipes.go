package main

// Note recipes: named instructions that shape the summary prompt.
// Port of src-tauri/src/recipes.rs.

type builtinRecipe struct {
	id           string
	name         string
	instructions string
}

var builtinRecipes = []builtinRecipe{
	{id: "standard", name: "Standard notes", instructions: ""},
	{id: "actions", name: "Commitments and next steps", instructions: "Focus on who committed to what, by when, and what unblocks them. Keep the summary to two or three sentences about the commitments."},
	{id: "decisions", name: "Decisions and rationale", instructions: "Focus on what the group decided, the reason for each choice, and the alternatives that were rejected. Keep the summary short."},
	{id: "followup", name: "Follow-up email", instructions: "Write the summary field as a short, ready-to-send follow-up email to the participants. Use a neutral greeting, no placeholders, and end with the next steps. Keep it under 150 words."},
	{id: "one_on_one", name: "One-on-one", instructions: "Write coaching-style notes: wins, concerns, growth areas, agreements, and follow-ups for the next one-on-one."},
	{id: "project", name: "Project status", instructions: "Write a project status note: progress, risks, blockers, decisions, and next steps. Use short plain sentences."},
	{id: "sales_call", name: "Sales call", instructions: "Write sales notes: the problem, objections, buying signals, and agreed next steps. Quote the customer words that matter."},
	{id: "interview", name: "Interview", instructions: "Write interview notes: questions asked, answers in short quotes, and signals to follow up on."},
	{id: "lecture", name: "Lecture notes", instructions: "Write study notes from the talk: key concepts, definitions, and examples in the order presented."},
	{id: "brainstorm", name: "Brainstorm", instructions: "Collect the ideas as a list, grouped by theme. Mark the ideas the group picked to explore."},
}

// RecipeInstructions resolves a recipe id: builtin first, then custom.
func RecipeInstructions(id string, custom []Recipe) (string, bool) {
	for _, entry := range builtinRecipes {
		if entry.id == id {
			return entry.instructions, true
		}
	}
	for _, entry := range custom {
		if entry.ID == id {
			return entry.Instructions, true
		}
	}
	return "", false
}

// ListRecipes returns builtins in UI shape, then the custom ones.
func ListRecipes(custom []Recipe) []Recipe {
	out := []Recipe{}
	for _, entry := range builtinRecipes {
		out = append(out, Recipe{ID: entry.id, Name: entry.name, Instructions: entry.instructions, Builtin: true})
	}
	out = append(out, custom...)
	return out
}
