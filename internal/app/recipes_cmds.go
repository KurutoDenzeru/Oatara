package app

// Note template commands. Saved chat prompts stay removed.

import (
	"fmt"
	"strings"
)

func (s *AppState) ListRecipesCmd() []Recipe {
	settings := s.currentSettings()
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes)
}

// SaveRecipeCmd stores a custom template. Saving under a builtin id
// stores a local override that shadows the builtin everywhere.
func (s *AppState) SaveRecipeCmd(recipe Recipe) ([]Recipe, error) {
	recipe.Builtin = false
	name := strings.TrimSpace(recipe.Name)
	if name == "" {
		return nil, fmt.Errorf("A template needs a name")
	}
	if strings.TrimSpace(recipe.Instructions) == "" {
		return nil, fmt.Errorf("A template needs instructions")
	}
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	existing := false
	for _, entry := range settings.Recipes {
		if entry.ID == recipe.ID && strings.TrimSpace(recipe.ID) != "" {
			existing = true
			break
		}
	}
	if len(settings.Recipes) >= 20 && !existing {
		return nil, fmt.Errorf("The template list is full")
	}
	recipe.Name = name
	recipe.Favorite = false
	if strings.TrimSpace(recipe.ID) == "" {
		recipe.ID = newUUIDv4()
	}
	replaced := false
	for i := range settings.Recipes {
		if settings.Recipes[i].ID == recipe.ID {
			settings.Recipes[i] = recipe
			replaced = true
			break
		}
	}
	if !replaced {
		settings.Recipes = append(settings.Recipes, recipe)
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes), nil
}

func (s *AppState) DeleteRecipeCmd(id string) ([]Recipe, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	hasOverride := false
	isBuiltin := false
	for _, entry := range builtinRecipes {
		if entry.id == id {
			isBuiltin = true
		}
	}
	for _, entry := range settings.Recipes {
		if entry.ID == id {
			hasOverride = true
		}
	}
	if isBuiltin && !hasOverride {
		return nil, fmt.Errorf("Builtin templates cannot be deleted")
	}
	kept := []Recipe{}
	for _, entry := range settings.Recipes {
		if entry.ID != id {
			kept = append(kept, entry)
		}
	}
	settings.Recipes = kept
	favorites := []string{}
	for _, fav := range settings.FavoriteRecipes {
		if fav != id {
			favorites = append(favorites, fav)
		}
	}
	settings.FavoriteRecipes = favorites
	if settings.DefaultRecipe == id && !isBuiltin {
		settings.DefaultRecipe = ""
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes), nil
}

// SetRecipeFavoriteCmd toggles a template in the favorite list.
func (s *AppState) SetRecipeFavoriteCmd(id string, favorite bool) ([]Recipe, error) {
	s.settingsMu.Lock()
	defer s.settingsMu.Unlock()
	settings := s.settings
	found := false
	for _, fav := range settings.FavoriteRecipes {
		if fav == id {
			found = true
		}
	}
	if favorite && !found {
		settings.FavoriteRecipes = append(settings.FavoriteRecipes, id)
	}
	if !favorite && found {
		kept := []string{}
		for _, fav := range settings.FavoriteRecipes {
			if fav != id {
				kept = append(kept, fav)
			}
		}
		settings.FavoriteRecipes = kept
	}
	if err := saveSettingsFile(s.SettingsPath, settings); err != nil {
		return nil, err
	}
	s.settings = settings
	return ListRecipes(settings.Recipes, settings.FavoriteRecipes), nil
}

// SetMeetingRecipeCmd stores the template picked for one meeting.
func (s *AppState) SetMeetingRecipeCmd(id string, recipeID *string) error {
	return s.withStore(func(st *Store) error {
		return st.SetMeetingRecipe(id, recipeID)
	})
}
