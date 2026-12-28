package app

// ICS publish-link calendars. Cross-platform reads for Windows and Linux,
// where no system calendar store exists. Secret feed URLs live in the OS
// keychain; settings carry only id and name.

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"com.oatara.app/internal/icsparse"
)

type icsCacheEntry struct {
	at      time.Time
	events  []CalendarEvent
	errText string
}

const icsCacheTTL = 5 * time.Minute

func icsAccount(id string) string { return "ics:" + id }

func icsNewID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(buf)
}

func validateICSURL(raw string) error {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("that link is not a valid URL")
	}
	host := parsed.Hostname()
	if parsed.Scheme == "https" && host != "" {
		return nil
	}
	if parsed.Scheme == "http" && (host == "127.0.0.1" || host == "localhost") {
		return nil
	}
	return fmt.Errorf("use the HTTPS link from your calendar settings")
}

// AddICSCalendarCmd validates a publish link and subscribes to it.
func (s *AppState) AddICSCalendarCmd(name, rawURL string) ([]ICSCalendar, error) {
	name = strings.TrimSpace(name)
	rawURL = strings.TrimSpace(rawURL)
	if name == "" {
		return nil, fmt.Errorf("Give this calendar a name")
	}
	if err := validateICSURL(rawURL); err != nil {
		return nil, err
	}
	if _, err := fetchICSEvents(rawURL); err != nil {
		return nil, err
	}
	id := icsNewID()
	if err := keychainSet(icsAccount(id), rawURL); err != nil {
		return nil, fmt.Errorf("could not store the link: %w", err)
	}
	var out []ICSCalendar
	s.mutSettings(func(st *Settings) {
		st.ICSCalendars = append(st.ICSCalendars, ICSCalendar{ID: id, Name: name})
		out = st.ICSCalendars
	})
	return out, nil
}

// RemoveICSCalendarCmd forgets one subscribed feed.
func (s *AppState) RemoveICSCalendarCmd(id string) ([]ICSCalendar, error) {
	_ = keychainSet(icsAccount(id), "")
	s.icsMu.Lock()
	delete(s.icsCache, id)
	s.icsMu.Unlock()
	var out []ICSCalendar
	s.mutSettings(func(st *Settings) {
		kept := st.ICSCalendars[:0]
		for _, cal := range st.ICSCalendars {
			if cal.ID != id {
				kept = append(kept, cal)
			}
		}
		st.ICSCalendars = kept
		out = kept
	})
	return out, nil
}

// icsUpcoming returns expanded events from every subscribed feed inside
// the lookahead window, sorted by start. Failures skip a feed silently:
// one dead link must not blank the whole Coming up list.
func (s *AppState) icsUpcoming(cals []ICSCalendar) []CalendarEvent {
	now := time.Now()
	out := []CalendarEvent{}
	for _, cal := range cals {
		events := s.icsEventsCached(cal)
		for _, event := range events {
			if event.EndsAtMs >= now.Add(-time.Hour).UnixMilli() {
				out = append(out, event)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].StartsAtMs < out[j].StartsAtMs })
	return out
}

func (s *AppState) icsEventsCached(cal ICSCalendar) []CalendarEvent {
	s.icsMu.Lock()
	if s.icsCache == nil {
		s.icsCache = map[string]icsCacheEntry{}
	}
	if entry, ok := s.icsCache[cal.ID]; ok {
		age := time.Since(entry.at)
		if entry.errText == "" && age < icsCacheTTL {
			s.icsMu.Unlock()
			return entry.events
		}
		if entry.errText != "" && age < time.Minute {
			s.icsMu.Unlock()
			return nil
		}
	}
	s.icsMu.Unlock()

	fail := func(err error) []CalendarEvent {
		s.icsMu.Lock()
		s.icsCache[cal.ID] = icsCacheEntry{at: time.Now(), errText: err.Error()}
		s.icsMu.Unlock()
		return nil
	}
	rawURL := keychainGet(icsAccount(cal.ID))
	if rawURL == "" {
		return fail(fmt.Errorf("calendar link missing"))
	}
	events, err := fetchICSEvents(rawURL)
	if err != nil {
		return fail(err)
	}
	for i := range events {
		name := cal.Name
		events[i].Calendar = &name
		events[i].ID = "readonly:ics:" + cal.ID + ":" + strings.TrimPrefix(events[i].ID, "ics:")
	}
	s.icsMu.Lock()
	s.icsCache[cal.ID] = icsCacheEntry{at: time.Now(), events: events}
	s.icsMu.Unlock()
	return events
}

// ICSFeedStatus is one feed health row for Settings.
type ICSFeedStatus struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Error string `json:"error"`
}

// ICSFeedStatusesCmd refreshes stale feeds and reports per-feed health.
func (s *AppState) ICSFeedStatusesCmd() []ICSFeedStatus {
	settings := s.currentSettings()
	out := []ICSFeedStatus{}
	for _, cal := range settings.ICSCalendars {
		_ = s.icsEventsCached(cal)
		s.icsMu.Lock()
		entry := s.icsCache[cal.ID]
		s.icsMu.Unlock()
		out = append(out, ICSFeedStatus{ID: cal.ID, OK: entry.errText == "", Error: entry.errText})
	}
	return out
}

func fetchICSEvents(rawURL string) ([]CalendarEvent, error) {
	client := &http.Client{
		Timeout: 15 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return fmt.Errorf("too many redirects")
			}
			if via[0].URL.Scheme == "https" && req.URL.Scheme == "http" {
				return fmt.Errorf("calendar link downgraded to HTTP")
			}
			return nil
		},
	}
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Oatara/0.1.0")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach that calendar link")
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("that calendar link answered HTTP %s", resp.Status)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, (5<<20)+1))
	if err != nil {
		return nil, fmt.Errorf("could not read that calendar link")
	}
	if len(body) > 5<<20 {
		return nil, fmt.Errorf("that calendar link is too large")
	}
	events, err := icsparse.ParseICS(string(body), time.Now())
	if err != nil {
		return nil, err
	}
	return events, nil
}
