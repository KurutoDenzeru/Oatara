//! Note recipes: named instructions that shape the summary prompt.

use crate::settings::Recipe;

pub struct Builtin {
    pub id: &'static str,
    pub name: &'static str,
    pub instructions: &'static str,
}

pub const BUILTINS: &[Builtin] = &[
    Builtin {
        id: "standard",
        name: "Standard notes",
        instructions: "",
    },
    Builtin {
        id: "actions",
        name: "Commitments and next steps",
        instructions: "Focus on who committed to what, by when, and what unblocks them. \
                      Keep the summary to two or three sentences about the commitments.",
    },
    Builtin {
        id: "decisions",
        name: "Decisions and rationale",
        instructions: "Focus on what the group decided, the reason for each choice, and the \
                      alternatives that were rejected. Keep the summary short.",
    },
    Builtin {
        id: "followup",
        name: "Follow-up email",
        instructions: "Write the summary field as a short, ready-to-send follow-up email to the \
                      participants. Use a neutral greeting, no placeholders, and end with the \
                      next steps. Keep it under 150 words.",
    },
    Builtin {
        id: "one_on_one",
        name: "One-on-one",
        instructions: "Write coaching-style notes: wins, concerns, growth areas, agreements, and \
                      follow-ups for the next one-on-one.",
    },
    Builtin {
        id: "project",
        name: "Project status",
        instructions: "Write a project status note: progress, risks, blockers, decisions, and \
                      next steps. Use short plain sentences.",
    },
    Builtin {
        id: "sales_call",
        name: "Sales call",
        instructions:
            "Write sales notes: the problem, objections, buying signals, and agreed next steps. \
                      Quote the customer words that matter.",
    },
    Builtin {
        id: "interview",
        name: "Interview",
        instructions: "Write interview notes: questions asked, answers in short quotes, and \
                      signals to follow up on.",
    },
    Builtin {
        id: "lecture",
        name: "Lecture notes",
        instructions: "Write study notes from the talk: key concepts, definitions, and examples \
                      in the order presented.",
    },
    Builtin {
        id: "brainstorm",
        name: "Brainstorm",
        instructions: "Collect the ideas as a list, grouped by theme. Mark the ideas the \
                      group picked to explore.",
    },
];

/// Instructions for a recipe id: a builtin or a custom saved recipe.
pub fn instructions(id: &str, custom: &[Recipe]) -> Option<String> {
    if let Some(builtin) = BUILTINS.iter().find(|entry| entry.id == id) {
        return Some(builtin.instructions.to_string());
    }
    custom
        .iter()
        .find(|entry| entry.id == id)
        .map(|entry| entry.instructions.clone())
}

/// Builtin recipes in the shape the UI reads, then the custom ones.
pub fn list(custom: &[Recipe]) -> Vec<Recipe> {
    let mut recipes: Vec<Recipe> = BUILTINS
        .iter()
        .map(|entry| Recipe {
            id: entry.id.to_string(),
            name: entry.name.to_string(),
            instructions: entry.instructions.to_string(),
            builtin: true,
        })
        .collect();
    recipes.extend(custom.iter().cloned());
    recipes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn custom() -> Recipe {
        Recipe {
            id: "abc".into(),
            name: "Sales call".into(),
            instructions: "Summarize objections and buying signals.".into(),
            builtin: false,
        }
    }

    #[test]
    fn lists_builtins_before_custom_recipes() {
        let all = list(&[custom()]);
        assert_eq!(all.first().unwrap().id, "standard");
        assert!(all[0].builtin);
        assert_eq!(all.last().unwrap().name, "Sales call");
        assert!(!all.last().unwrap().builtin);
    }

    #[test]
    fn resolves_builtin_and_custom() {
        assert_eq!(instructions("standard", &[]).as_deref(), Some(""));
        assert!(instructions("followup", &[]).unwrap().contains("email"));
        assert_eq!(
            instructions("abc", &[custom()]).as_deref(),
            Some("Summarize objections and buying signals.")
        );
        assert_eq!(instructions("missing", &[custom()]), None);
    }
}
