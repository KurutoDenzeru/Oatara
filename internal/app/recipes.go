package app

// Note recipes: named instructions that shape the summary prompt.
// Builtins mirror the standard meeting-type catalog users expect from
// Granola-style templates: one emoji-led name per meeting type, with
// instructions that state the purpose, the sections in order, and
// where verbatim quotes matter.
type builtinRecipe struct {
	id           string
	name         string
	instructions string
}

var builtinRecipes = []builtinRecipe{
	{id: "standard", name: "📝 Standard notes", instructions: "Structure the notes as: objective and context; key discussion points; decisions made; action items with one owner and a due date each; open questions; next steps. Keep detail proportional to the meeting length."},
	{id: "actions", name: "✅ Commitments and next steps", instructions: "Focus on who committed to what, by when, and what unblocks them. List each commitment as task, owner, and due date. Keep the summary to two or three sentences about the commitments."},
	{id: "decisions", name: "⚖️ Decisions and rationale", instructions: "Focus on what the group decided, the reason for each choice, and the alternatives that were rejected. Name who owns communicating each decision. Keep the summary short."},
	{id: "followup", name: "✉️ Follow-up email", instructions: "Write the summary field as a short, ready-to-send follow-up email to the participants. Use a neutral greeting, no placeholders, and end with the next steps. Keep it under 150 words."},
	{id: "one_on_one", name: "👥 One-on-one", instructions: "Write coaching-style notes with these sections: wins and progress; concerns and blockers; growth areas; agreements; follow-ups for the next one-on-one. Quote specific feedback in the speaker's words where it matters."},
	{id: "project", name: "📊 Project status", instructions: "Write a project status note with these sections: progress against plan; milestones reached; risks; blockers with an owner each; decisions; next steps with dates. Use short plain sentences."},
	{id: "sales_call", name: "💼 Sales call", instructions: "Write sales notes with these sections: prospect context; the problem and pain points in the customer's words; objections with verbatim quotes; buying signals; budget, authority, and timeline when stated; agreed next steps with owners and dates."},
	{id: "interview", name: "🎯 Interview", instructions: "Write interview notes with these sections: candidate background; questions asked; answers in short quotes; strengths; concerns and signals to follow up on; overall assessment."},
	{id: "lecture", name: "🎓 Lecture notes", instructions: "Write study notes from the talk: key concepts, definitions, and examples in the order presented. Keep terms exact and note questions the talk leaves open."},
	{id: "brainstorm", name: "💡 Brainstorm", instructions: "Collect the ideas as a list, grouped by theme. Mark the ideas the group picked to explore, and park the rest without judging them."},
	{id: "discovery", name: "🔍 Customer discovery", instructions: "Write discovery notes with these sections: participant context (role, company, current use); current situation; goals and pain points in the customer's words; budget, authority, need, and timeline when stated; fit discussion; agreed next steps. Quote the customer verbatim where the problem is described."},
	{id: "sprint_planning", name: "🏃 Sprint planning", instructions: "Write sprint planning notes with these sections: sprint goal; capacity and velocity notes; scope committed for the sprint; risks and dependencies; backlog items deferred with reasons; owners for each commitment."},
	{id: "investor_update", name: "💰 Investor update", instructions: "Write an investor update with these sections: highlights since the last update; key metrics and milestones; risks and how the team responds; specific asks of investors; next milestones with dates."},
	{id: "pipeline_review", name: "🔁 Pipeline review", instructions: "Write pipeline review notes with these sections: deals that moved stage and why; deal status per opportunity; risks per deal; next step with one owner and a date for each deal."},
	{id: "project_kickoff", name: "🚀 Project kick-off", instructions: "Write kick-off notes with these sections: goals and success measures; scope in and out; timeline and milestones; roles and decision owners; risks; first actions with owners and dates."},
	{id: "standup", name: "☕ Stand-up", instructions: "Write stand-up notes with these sections: updates per person; blockers with an owner each; priorities for today. Keep every section to short lines."},
	{id: "weekly_team", name: "📅 Weekly team sync", instructions: "Write weekly sync notes with these sections: updates per area or person; decisions made; action items with owner and due date; items carried into next week."},
	{id: "customer_interview", name: "🎙️ Customer interview", instructions: "Write customer interview notes with these sections: participant context (role and current use); problem statement in one line using the customer's language; key observations with direct quotes; current workarounds; product signals and friction; connection to the roadmap; follow-up needed."},
	{id: "prd_review", name: "🧪 PRD review", instructions: "Write PRD review notes with these sections: problem recap; goals confirmed; non-goals confirmed; key decisions and rationale, including alternatives rejected; open questions with an owner each; gaps and blockers with resolution owners; immediate next steps."},
	{id: "ic_memo", name: "🏦 IC memo", instructions: "Write investment committee notes with these sections: investment thesis; company and market summary; team assessment; financial snapshot; key risks and mitigations; deal terms; due diligence status; recommendation, including conditions with owners and dates."},
	{id: "retrospective", name: "🔄 Retrospective", instructions: "Write retrospective notes with these sections: what went well; what to improve; experiments to try; actions with one owner and a date each. Keep blame out and quotes in where they sharpen a point."},
	{id: "design_crit", name: "🎨 Design critique", instructions: "Write design critique notes with these sections: work presented; feedback themes; decisions; changes requested with owners; approvals given; follow-ups before the next review."},
	{id: "hiring_debrief", name: "🧑‍💼 Interview debrief", instructions: "Write interview debrief notes with these sections: candidate assessment against the role; evidence from the loop in short quotes; strengths; concerns; recommendation with the reasoning in one or two lines."},
	{id: "board_update", name: "🏛️ Board update", instructions: "Write board update notes with these sections: executive summary; financial and operational metrics; strategic priorities; key risks; decisions needed from the board; asks with owners and dates."},
}

// RecipeInstructions resolves a recipe id: custom overrides first,
// then builtins. A saved override shadows its builtin everywhere.
func RecipeInstructions(id string, custom []Recipe) (string, bool) {
	for _, entry := range custom {
		if entry.ID == id {
			return entry.Instructions, true
		}
	}
	for _, entry := range builtinRecipes {
		if entry.id == id {
			return entry.instructions, true
		}
	}
	return "", false
}

// ListRecipes returns builtins in UI shape, with saved overrides in
// their place, then the custom ones. Favorite flags come from both
// the stored recipe and the favorite id list.
func ListRecipes(custom []Recipe, favorites []string) []Recipe {
	favoriteSet := map[string]bool{}
	for _, id := range favorites {
		favoriteSet[id] = true
	}
	overrides := map[string]Recipe{}
	for _, entry := range custom {
		overrides[entry.ID] = entry
	}
	out := []Recipe{}
	for _, entry := range builtinRecipes {
		if override, ok := overrides[entry.id]; ok {
			override.Builtin = false
			override.Favorite = override.Favorite || favoriteSet[entry.id]
			out = append(out, override)
			delete(overrides, entry.id)
			continue
		}
		out = append(out, Recipe{
			ID: entry.id, Name: entry.name, Instructions: entry.instructions, Builtin: true,
			Favorite: favoriteSet[entry.id],
		})
	}
	for _, entry := range custom {
		if _, remaining := overrides[entry.ID]; remaining {
			entry.Favorite = entry.Favorite || favoriteSet[entry.ID]
			out = append(out, entry)
		}
	}
	return out
}
