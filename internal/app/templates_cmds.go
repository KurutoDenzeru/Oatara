package app

// Note template commands. Saved chat prompts stay removed.

import (
	"fmt"
	"strings"
)

func (s *AppState) ListTemplatesCmd() []Template {
	settings := s.currentSettings()
	return ListTemplates(settings.Templates, settings.FavoriteTemplates)
}

// SaveTemplateCmd stores a custom template. Saving under a builtin id
// stores a local override that shadows the builtin everywhere.
func (s *AppState) SaveTemplateCmd(template Template) ([]Template, error) {
	template.Builtin = false
	name := strings.TrimSpace(template.Name)
	if name == "" {
		return nil, fmt.Errorf("A template needs a name")
	}
	if strings.TrimSpace(template.Instructions) == "" {
		return nil, fmt.Errorf("A template needs instructions")
	}
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	existing := false
	for _, entry := range settings.Templates {
		if entry.ID == template.ID && strings.TrimSpace(template.ID) != "" {
			existing = true
			break
		}
	}
	if len(settings.Templates) >= 20 && !existing {
		return nil, fmt.Errorf("The template list is full")
	}
	template.Name = name
	template.Favorite = false
	if strings.TrimSpace(template.ID) == "" {
		template.ID = newUUIDv4()
	}
	replaced := false
	for i := range settings.Templates {
		if settings.Templates[i].ID == template.ID {
			settings.Templates[i] = template
			replaced = true
			break
		}
	}
	if !replaced {
		settings.Templates = append(settings.Templates, template)
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListTemplates(settings.Templates, settings.FavoriteTemplates), nil
}

func (s *AppState) DeleteTemplateCmd(id string) ([]Template, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	hasOverride := false
	isBuiltin := false
	for _, entry := range builtinTemplates {
		if entry.id == id {
			isBuiltin = true
		}
	}
	for _, entry := range settings.Templates {
		if entry.ID == id {
			hasOverride = true
		}
	}
	if isBuiltin && !hasOverride {
		return nil, fmt.Errorf("Builtin templates cannot be deleted")
	}
	kept := []Template{}
	for _, entry := range settings.Templates {
		if entry.ID != id {
			kept = append(kept, entry)
		}
	}
	settings.Templates = kept
	favorites := []string{}
	for _, fav := range settings.FavoriteTemplates {
		if fav != id {
			favorites = append(favorites, fav)
		}
	}
	settings.FavoriteTemplates = favorites
	if settings.DefaultTemplate == id && !isBuiltin {
		settings.DefaultTemplate = ""
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListTemplates(settings.Templates, settings.FavoriteTemplates), nil
}

// SetTemplateFavoriteCmd toggles a template in the favorite list.
func (s *AppState) SetTemplateFavoriteCmd(id string, favorite bool) ([]Template, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	found := false
	for _, fav := range settings.FavoriteTemplates {
		if fav == id {
			found = true
		}
	}
	if favorite && !found {
		settings.FavoriteTemplates = append(settings.FavoriteTemplates, id)
	}
	if !favorite && found {
		kept := []string{}
		for _, fav := range settings.FavoriteTemplates {
			if fav != id {
				kept = append(kept, fav)
			}
		}
		settings.FavoriteTemplates = kept
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListTemplates(settings.Templates, settings.FavoriteTemplates), nil
}

// SetMeetingTemplateCmd stores the template picked for one meeting.
func (s *AppState) SetMeetingTemplateCmd(id string, templateID *string) error {
	return s.withStore(func(st *Store) error {
		return st.SetMeetingTemplate(id, templateID)
	})
}
