package app

// AI text transforms for dictation and note selections. Only the selected
// text leaves the machine, and only when the user triggers a transform.

import (
	"fmt"
	"strings"
)

// TransformTextCmd applies one AI action to a block of text.
func (s *AppState) TransformTextCmd(text, action, option string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return "", fmt.Errorf("Select or dictate some text first")
	}
	if runeCount(text) > 24000 {
		return "", fmt.Errorf("That text is too long to transform")
	}
	system, err := transformSystemPrompt(action, option)
	if err != nil {
		return "", err
	}
	settings := s.currentSettings()
	question := text
	if strings.EqualFold(strings.TrimSpace(action), "revise") {
		instruction := strings.TrimSpace(option)
		if instruction == "" {
			instruction = "Improve clarity and flow."
		}
		question = fmt.Sprintf("Instruction: %s\n\nText:\n%s", instruction, text)
	}
	answer, err := Ask(settings, system, nil, question)
	if err != nil {
		return "", fmt.Errorf("AI transform failed: %w", err)
	}
	return strings.TrimSpace(answer), nil
}

func transformSystemPrompt(action, option string) (string, error) {
	base := "Return only the transformed text. Do not add a preamble, explanation, quotes, or markdown fences. Keep the original language unless asked to translate. Keep names, numbers, and facts unchanged."
	option = strings.TrimSpace(option)
	switch strings.ToLower(strings.TrimSpace(action)) {
	case "fix_grammar", "grammar", "fix":
		return "Fix grammar, spelling, punctuation, and capitalization. " + base, nil
	case "rewrite":
		return "Rewrite the text for clarity and flow while preserving meaning. " + base, nil
	case "shorten":
		return "Shorten the text and keep its main points. " + base, nil
	case "expand":
		return "Expand the text with useful detail while staying faithful to its meaning. " + base, nil
	case "bullets":
		return "Format the text as concise bullet points. " + base, nil
	case "email":
		return "Format the text as a clear, professional email with a greeting and sign-off. " + base, nil
	case "translate":
		if option == "" {
			option = "English"
		}
		return fmt.Sprintf("Translate the text into %s. %s", option, base), nil
	case "tone":
		if option == "" {
			option = "professional"
		}
		return fmt.Sprintf("Rewrite the text in a %s tone. %s", option, base), nil
	case "summary", "summarize":
		return "Summarize the key points of the text in a short paragraph. " + base, nil
	case "revise":
		return "Revise the provided text according to the user instruction. " + base, nil
	default:
		return "", fmt.Errorf("Unknown text transform")
	}
}
