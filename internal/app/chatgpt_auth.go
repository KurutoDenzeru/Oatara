package app

// ChatGPT OAuth sign-in and token storage for the ChatGPT provider.

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	chatGPTClientID    = "app_EMoamEEZ73f0CkXaXp7hrann"
	chatGPTAuthURL     = "https://auth.openai.com/oauth/authorize"
	chatGPTTokenURL    = "https://auth.openai.com/oauth/token"
	chatGPTRedirectURI = "http://localhost:1455/auth/callback"
	chatGPTScope       = "openid profile email offline_access"
)

// ChatGPTStatus tells the UI whether ChatGPT is signed in.
type ChatGPTStatus struct {
	SignedIn  bool   `json:"signedIn"`
	AccountID string `json:"accountId"`
}

type chatGPTTokens struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresAtMs  int64  `json:"expires_at"`
	AccountID    string `json:"account_id"`
}

func chatGPTTokenPath() string {
	return filepath.Join(DataDir(), "chatgpt-auth.json")
}

func readChatGPTTokens() (chatGPTTokens, bool) {
	var tokens chatGPTTokens
	data, err := os.ReadFile(chatGPTTokenPath())
	if err != nil {
		return tokens, false
	}
	if err := json.Unmarshal(data, &tokens); err != nil {
		return tokens, false
	}
	if strings.TrimSpace(tokens.AccessToken) == "" {
		return tokens, false
	}
	return tokens, true
}

func writeChatGPTTokens(tokens chatGPTTokens) error {
	if err := os.MkdirAll(filepath.Dir(chatGPTTokenPath()), 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(tokens, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(chatGPTTokenPath(), data, 0o600); err != nil {
		return err
	}
	restrictFile(chatGPTTokenPath())
	return nil
}

// ChatGPTStatusCmd reports the saved sign-in state.
func (s *AppState) ChatGPTStatusCmd() ChatGPTStatus {
	tokens, ok := readChatGPTTokens()
	if !ok {
		return ChatGPTStatus{}
	}
	return ChatGPTStatus{SignedIn: true, AccountID: tokens.AccountID}
}

// ChatGPTSignOutCmd removes the saved ChatGPT tokens.
func (s *AppState) ChatGPTSignOutCmd() error {
	err := os.Remove(chatGPTTokenPath())
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func randomPKCE() (string, string, string, error) {
	verifierBytes := make([]byte, 32)
	if _, err := rand.Read(verifierBytes); err != nil {
		return "", "", "", err
	}
	stateBytes := make([]byte, 16)
	if _, err := rand.Read(stateBytes); err != nil {
		return "", "", "", err
	}
	verifier := base64.RawURLEncoding.EncodeToString(verifierBytes)
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	return verifier, challenge, hex.EncodeToString(stateBytes), nil
}

func chatGPTAuthURLFor(challenge, state string) string {
	query := url.Values{}
	query.Set("client_id", chatGPTClientID)
	query.Set("redirect_uri", chatGPTRedirectURI)
	query.Set("response_type", "code")
	query.Set("scope", chatGPTScope)
	query.Set("state", state)
	query.Set("code_challenge", challenge)
	query.Set("code_challenge_method", "S256")
	query.Set("id_token_add_organizations", "true")
	query.Set("codex_cli_simplified_flow", "true")
	query.Set("originator", "oatara")
	return chatGPTAuthURL + "?" + query.Encode()
}

func chatGPTAccountIDFromJWT(token string) string {
	parts := strings.Split(token, ".")
	if len(parts) < 2 {
		return ""
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return ""
	}
	var claims map[string]any
	if json.Unmarshal(payload, &claims) != nil {
		return ""
	}
	if account := jsonStr(claims["chatgpt_account_id"]); account != "" {
		return account
	}
	if auth, ok := claims["https://api.openai.com/auth"].(map[string]any); ok {
		if account := jsonStr(auth["chatgpt_account_id"]); account != "" {
			return account
		}
	}
	if orgs, ok := claims["organizations"].([]any); ok && len(orgs) > 0 {
		if org, ok := orgs[0].(map[string]any); ok {
			if account := jsonStr(org["id"]); account != "" {
				return account
			}
		}
	}
	return ""
}

func (s *AppState) exchangeChatGPTCode(code, verifier string) (chatGPTTokens, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("client_id", chatGPTClientID)
	form.Set("code", code)
	form.Set("redirect_uri", chatGPTRedirectURI)
	form.Set("code_verifier", verifier)
	req, err := http.NewRequest(http.MethodPost, chatGPTTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return chatGPTTokens{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := httpClient(30 * time.Second).Do(req)
	if err != nil {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT sign-in could not reach the token service: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if resp.StatusCode != http.StatusOK {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT sign-in failed: %s", takeRunes(strings.TrimSpace(string(body)), 300))
	}
	var payload struct {
		AccessToken  string  `json:"access_token"`
		RefreshToken string  `json:"refresh_token"`
		ExpiresIn    float64 `json:"expires_in"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return chatGPTTokens{}, err
	}
	if payload.AccessToken == "" {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT sign-in did not return an access token")
	}
	expiresIn := payload.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 3600
	}
	return chatGPTTokens{
		AccessToken:  payload.AccessToken,
		RefreshToken: payload.RefreshToken,
		ExpiresAtMs:  (time.Now().Unix() + int64(expiresIn)) * 1000,
		AccountID:    chatGPTAccountIDFromJWT(payload.AccessToken),
	}, nil
}

func refreshChatGPTTokens(tokens chatGPTTokens) (chatGPTTokens, error) {
	if strings.TrimSpace(tokens.RefreshToken) == "" {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT sign-in expired. Sign in again.")
	}
	form := url.Values{}
	form.Set("grant_type", "refresh_token")
	form.Set("client_id", chatGPTClientID)
	form.Set("refresh_token", tokens.RefreshToken)
	req, err := http.NewRequest(http.MethodPost, chatGPTTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return chatGPTTokens{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := httpClient(30 * time.Second).Do(req)
	if err != nil {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT token refresh failed: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	if resp.StatusCode != http.StatusOK {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT token refresh failed: %s", takeRunes(strings.TrimSpace(string(body)), 300))
	}
	var payload struct {
		AccessToken  string  `json:"access_token"`
		RefreshToken string  `json:"refresh_token"`
		ExpiresIn    float64 `json:"expires_in"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return chatGPTTokens{}, err
	}
	if payload.AccessToken == "" {
		return chatGPTTokens{}, fmt.Errorf("ChatGPT token refresh did not return an access token")
	}
	expiresIn := payload.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 3600
	}
	next := tokens
	next.AccessToken = payload.AccessToken
	if payload.RefreshToken != "" {
		next.RefreshToken = payload.RefreshToken
	}
	next.ExpiresAtMs = (time.Now().Unix() + int64(expiresIn)) * 1000
	if account := chatGPTAccountIDFromJWT(payload.AccessToken); account != "" {
		next.AccountID = account
	}
	if err := writeChatGPTTokens(next); err != nil {
		return next, nil
	}
	return next, nil
}

// chatGPTTokensForCall returns a valid access token and account id.
func chatGPTTokensForCall() (chatGPTTokens, error) {
	tokens, ok := readChatGPTTokens()
	if !ok {
		return chatGPTTokens{}, fmt.Errorf("Sign in to ChatGPT in Settings first.")
	}
	if tokens.ExpiresAtMs > 0 && time.Now().UnixMilli()+30_000 >= tokens.ExpiresAtMs {
		refreshed, err := refreshChatGPTTokens(tokens)
		if err != nil {
			return chatGPTTokens{}, err
		}
		return refreshed, nil
	}
	return tokens, nil
}

// ChatGPTSignInCmd runs the browser sign-in flow and saves the tokens.
func (s *AppState) ChatGPTSignInCmd() (ChatGPTStatus, error) {
	verifier, challenge, state, err := randomPKCE()
	if err != nil {
		return ChatGPTStatus{}, err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:1455")
	if err != nil {
		return ChatGPTStatus{}, fmt.Errorf("ChatGPT sign-in callback port 1455 is in use")
	}
	codeCh := make(chan string, 1)
	errCh := make(chan error, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("/auth/callback", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		if query.Get("state") != state {
			http.Error(w, "Sign-in security check failed.", http.StatusBadRequest)
			select {
			case errCh <- fmt.Errorf("ChatGPT sign-in state check failed"):
			default:
			}
			return
		}
		if errCode := query.Get("error"); errCode != "" {
			http.Error(w, "Sign-in was cancelled.", http.StatusBadRequest)
			select {
			case errCh <- fmt.Errorf("ChatGPT sign-in failed: %s", errCode):
			default:
			}
			return
		}
		code := query.Get("code")
		if code == "" {
			http.Error(w, "Sign-in callback was missing the code.", http.StatusBadRequest)
			select {
			case errCh <- fmt.Errorf("ChatGPT sign-in callback was missing the code"):
			default:
			}
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<!doctype html><title>Oatara</title><p>ChatGPT sign-in complete. You can close this tab.</p>"))
		select {
		case codeCh <- code:
		default:
		}
	})
	server := &http.Server{Handler: mux}
	go func() { _ = server.Serve(listener) }()
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()
	if err := s.OpenURL(chatGPTAuthURLFor(challenge, state)); err != nil {
		return ChatGPTStatus{}, err
	}
	timer := time.NewTimer(5 * time.Minute)
	defer timer.Stop()
	var code string
	select {
	case code = <-codeCh:
	case signInErr := <-errCh:
		return ChatGPTStatus{}, signInErr
	case <-timer.C:
		return ChatGPTStatus{}, fmt.Errorf("ChatGPT sign-in timed out")
	}
	tokens, err := s.exchangeChatGPTCode(code, verifier)
	if err != nil {
		return ChatGPTStatus{}, err
	}
	if err := writeChatGPTTokens(tokens); err != nil {
		return ChatGPTStatus{}, fmt.Errorf("Could not save ChatGPT sign-in: %w", err)
	}
	return ChatGPTStatus{SignedIn: true, AccountID: tokens.AccountID}, nil
}
