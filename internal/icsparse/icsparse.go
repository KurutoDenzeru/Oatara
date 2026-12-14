package icsparse

// ICS (iCalendar) parsing and recurrence expansion. Pure text logic:
// no network, no settings, no app state.

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"

	"com.oatara.app/internal/osintegrate"
)

const windowDays = 60

// --- ICS parsing ---

type icsRawEvent struct {
	uid     string
	summary string
	start   time.Time
	end     time.Time
	allDay  bool
	rrule   string
	exdates map[int64]bool
	rdates  []time.Time
}

// ParseICS expands one ICS document into events inside the lookahead
// window. Feed URLs and recurrence state never leave this package.
func ParseICS(text string, now time.Time) ([]osintegrate.CalendarEvent, error) {
	raws := parseICSRaw(text)
	if len(raws) == 0 {
		return nil, fmt.Errorf("no events found at that link")
	}
	windowEnd := now.AddDate(0, 0, windowDays)
	events := []osintegrate.CalendarEvent{}
	for _, raw := range raws {
		for _, start := range expandRRULE(raw, now.Add(-24*time.Hour), windowEnd) {
			if raw.exdates[start.UnixMilli()] {
				continue
			}
			end := start.Add(raw.end.Sub(raw.start))
			events = append(events, osintegrate.CalendarEvent{
				ID:         "ics:" + raw.uid + ":" + strconv.FormatInt(start.UnixMilli(), 10),
				Title:      raw.summary,
				StartsAtMs: start.UnixMilli(),
				EndsAtMs:   end.UnixMilli(),
				AllDay:     raw.allDay,
			})
		}
	}
	sort.Slice(events, func(i, j int) bool { return events[i].StartsAtMs < events[j].StartsAtMs })
	return events, nil
}

func parseICSRaw(text string) []icsRawEvent {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	lines := []string{}
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, " ") || strings.HasPrefix(line, "\t") {
			if len(lines) > 0 {
				lines[len(lines)-1] += strings.TrimPrefix(line, " ")
			}
			continue
		}
		lines = append(lines, line)
	}
	var out []icsRawEvent
	var cur *icsRawEvent
	for _, line := range lines {
		if line == "BEGIN:VEVENT" {
			cur = &icsRawEvent{exdates: map[int64]bool{}}
			continue
		}
		if line == "END:VEVENT" {
			if cur != nil && !cur.start.IsZero() {
				if cur.summary == "" {
					cur.summary = "(no title)"
				}
				if cur.end.IsZero() {
					if cur.allDay {
						cur.end = cur.start.AddDate(0, 0, 1)
					} else {
						cur.end = cur.start
					}
				}
				out = append(out, *cur)
			}
			cur = nil
			continue
		}
		if cur == nil {
			continue
		}
		name, params, value := splitICSPropFull(line)
		switch name {
		case "UID":
			cur.uid = value
		case "SUMMARY":
			cur.summary = icsUnescape(value)
		case "DTSTART":
			cur.start, cur.allDay = parseICSTimeTZ(value, params["TZID"])
		case "DTEND":
			end, _ := parseICSTimeTZ(value, params["TZID"])
			cur.end = end
		case "DURATION":
			if !cur.start.IsZero() {
				cur.end = cur.start.Add(parseICSDuration(value))
			}
		case "RRULE":
			cur.rrule = value
		case "EXDATE":
			for _, part := range strings.Split(value, ",") {
				if at, _ := parseICSTimeTZ(strings.TrimSpace(part), params["TZID"]); !at.IsZero() {
					cur.exdates[at.UnixMilli()] = true
				}
			}
		case "RDATE":
			for _, part := range strings.Split(value, ",") {
				if at, _ := parseICSTimeTZ(strings.TrimSpace(part), params["TZID"]); !at.IsZero() {
					cur.rdates = append(cur.rdates, at)
				}
			}
		}
	}
	return out
}

func splitICSPropFull(line string) (name string, params map[string]string, value string) {
	params = map[string]string{}
	idx := strings.Index(line, ":")
	if idx < 0 {
		return line, params, ""
	}
	parts := strings.Split(line[:idx], ";")
	name = parts[0]
	for _, part := range parts[1:] {
		if key, val, found := strings.Cut(part, "="); found {
			params[key] = val
		}
	}
	return name, params, line[idx+1:]
}

func icsUnescape(value string) string {
	replacer := strings.NewReplacer("\\n", "\n", "\\N", "\n", "\\,", ",", "\\;", ";", "\\\\", "\\")
	return replacer.Replace(value)
}

// Windows zone names from Outlook feeds, mapped to IANA names.
var windowsZones = map[string]string{
	"UTC": "UTC", "GMT Standard Time": "Europe/London",
	"Greenwich Standard Time":      "Atlantic/Reykjavik",
	"W. Europe Standard Time":      "Europe/Berlin",
	"Central Europe Standard Time": "Europe/Budapest",
	"Romance Standard Time":        "Europe/Paris",
	"E. Europe Standard Time":      "Europe/Chisinau",
	"GTB Standard Time":            "Europe/Bucharest",
	"Russian Standard Time":        "Europe/Moscow",
	"Turkey Standard Time":         "Europe/Istanbul",
	"Arabic Standard Time":         "Asia/Baghdad",
	"Arab Standard Time":           "Asia/Riyadh",
	"Iran Standard Time":           "Asia/Tehran",
	"Pakistan Standard Time":       "Asia/Karachi",
	"India Standard Time":          "Asia/Kolkata",
	"Bangladesh Standard Time":     "Asia/Dhaka",
	"SE Asia Standard Time":        "Asia/Bangkok",
	"China Standard Time":          "Asia/Shanghai",
	"Tokyo Standard Time":          "Asia/Tokyo",
	"Korea Standard Time":          "Asia/Seoul",
	"AUS Eastern Standard Time":    "Australia/Sydney",
	"New Zealand Standard Time":    "Pacific/Auckland",
	"Eastern Standard Time":        "America/New_York",
	"Central Standard Time":        "America/Chicago",
	"Mountain Standard Time":       "America/Denver",
	"Pacific Standard Time":        "America/Los_Angeles",
	"Alaskan Standard Time":        "America/Anchorage",
	"Hawaiian Standard Time":       "Pacific/Honolulu",
	"Atlantic Standard Time":       "America/Puerto_Rico",
	"Argentina Standard Time":      "America/Argentina/Buenos_Aires",
	"SA Pacific Standard Time":     "America/Bogota",
	"South Africa Standard Time":   "Africa/Johannesburg",
}

func icsLocation(tzid string) *time.Location {
	if tzid == "" {
		return time.Local
	}
	if mapped, ok := windowsZones[tzid]; ok {
		tzid = mapped
	}
	if loc, err := time.LoadLocation(tzid); err == nil {
		return loc
	}
	return time.Local
}

func parseICSTimeTZ(value, tzid string) (time.Time, bool) {
	value = strings.TrimSpace(value)
	if len(value) == 8 {
		if at, err := time.ParseInLocation("20060102", value, time.Local); err == nil {
			return at, true
		}
		return time.Time{}, false
	}
	if at, err := time.Parse("20060102T150405Z", value); err == nil {
		return at, false
	}
	if at, err := time.ParseInLocation("20060102T150405", value, icsLocation(tzid)); err == nil {
		return at, false
	}
	return time.Time{}, false
}

func parseICSTime(value string) (time.Time, bool) {
	return parseICSTimeTZ(value, "")
}

func parseICSDuration(value string) time.Duration {
	value = strings.TrimSpace(value)
	if !strings.HasPrefix(value, "P") {
		return 0
	}
	body := value[1:]
	days, timePart := body, ""
	if idx := strings.Index(body, "T"); idx >= 0 {
		days, timePart = body[:idx], body[idx+1:]
	}
	total := time.Duration(0)
	if days != "" {
		if d, err := strconv.Atoi(strings.TrimSuffix(days, "D")); err == nil {
			total += time.Duration(d) * 24 * time.Hour
		}
	}
	units := []struct {
		suffix byte
		unit   time.Duration
	}{
		{'H', time.Hour},
		{'M', time.Minute},
		{'S', time.Second},
	}
	for _, part := range units {
		if idx := strings.IndexByte(timePart, part.suffix); idx > 0 {
			if n, err := strconv.Atoi(timePart[:idx]); err == nil {
				total += time.Duration(n) * part.unit
			}
			timePart = timePart[idx+1:]
		}
	}
	return total
}

var icsWeekdays = map[string]time.Weekday{
	"SU": time.Sunday, "MO": time.Monday, "TU": time.Tuesday, "WE": time.Wednesday,
	"TH": time.Thursday, "FR": time.Friday, "SA": time.Saturday,
}

type icsRRule struct {
	freq       string
	interval   int
	count      int
	until      time.Time
	byday      []string
	bymonthday []int
	byyearday  []int
	bysetpos   []int
	bymonth    []int
	wkst       time.Weekday
}

func parseRRule(rule string) icsRRule {
	parsed := icsRRule{interval: 1, wkst: time.Monday}
	for _, part := range strings.Split(rule, ";") {
		key, value, found := strings.Cut(part, "=")
		if !found {
			continue
		}
		switch key {
		case "FREQ":
			parsed.freq = value
		case "INTERVAL":
			if n, err := strconv.Atoi(value); err == nil && n > 0 {
				parsed.interval = n
			}
		case "COUNT":
			if n, err := strconv.Atoi(value); err == nil {
				parsed.count = n
			}
		case "UNTIL":
			parsed.until, _ = parseICSTime(value)
		case "BYDAY":
			parsed.byday = strings.Split(value, ",")
		case "BYMONTHDAY":
			parsed.bymonthday = appendInts(parsed.bymonthday, value)
		case "BYSETPOS":
			parsed.bysetpos = appendInts(parsed.bysetpos, value)
		case "BYMONTH":
			parsed.bymonth = appendInts(parsed.bymonth, value)
		case "BYYEARDAY":
			parsed.byyearday = appendInts(parsed.byyearday, value)
		// BYWEEKNO stays unimplemented: calendar feeds rarely emit it.
		// Occurrences then follow BYDAY/BYMONTHDAY rules alone.
		case "WKST":
			if day, ok := icsWeekdays[value]; ok {
				parsed.wkst = day
			}
		}
	}
	return parsed
}

func appendInts(dst []int, value string) []int {
	for _, raw := range strings.Split(value, ",") {
		if n, err := strconv.Atoi(raw); err == nil {
			dst = append(dst, n)
		}
	}
	return dst
}

func monthlyCandidates(base time.Time, start time.Time, byday []string, bymonthday []int) []time.Time {
	out := []time.Time{}
	if len(byday) > 0 {
		daysInMonth := base.AddDate(0, 1, -1).Day()
		for _, spec := range byday {
			spec = strings.TrimSpace(spec)
			if weekday, ok := icsWeekdays[spec]; ok {
				for d := 1; d <= daysInMonth; d++ {
					date := time.Date(base.Year(), base.Month(), d, 0, 0, 0, 0, base.Location())
					if date.Weekday() == weekday {
						out = append(out, withTimeOfDay(date, start))
					}
				}
				continue
			}
			if at, ok := monthlyByDay(base, spec, start); ok {
				out = append(out, at)
			}
		}
	} else {
		days := bymonthday
		if len(days) == 0 {
			days = []int{start.Day()}
		}
		for _, day := range days {
			if at := monthlyDay(base, day, start); !at.IsZero() {
				out = append(out, at)
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Before(out[j]) })
	return dedupeTimes(out)
}

func applySetPos(cands []time.Time, pos []int) []time.Time {
	if len(pos) == 0 {
		return cands
	}
	picked := map[int64]bool{}
	for _, p := range pos {
		var idx int
		if p > 0 {
			idx = p - 1
		} else if p < 0 {
			idx = len(cands) + p
		} else {
			continue
		}
		if idx >= 0 && idx < len(cands) {
			picked[cands[idx].UnixMilli()] = true
		}
	}
	out := []time.Time{}
	for _, at := range cands {
		if picked[at.UnixMilli()] {
			out = append(out, at)
		}
	}
	return out
}

func dedupeTimes(in []time.Time) []time.Time {
	sort.Slice(in, func(i, j int) bool { return in[i].Before(in[j]) })
	out := in[:0]
	var last int64
	for i, at := range in {
		if i == 0 || at.UnixMilli() != last {
			out = append(out, at)
			last = at.UnixMilli()
		}
	}
	return out
}

// expandRRULE lists occurrence starts inside [from, to], including RDATE
// additions. Plain events return their single start. Iteration caps keep
// hostile feeds bounded.
func expandRRULE(raw icsRawEvent, from, to time.Time) []time.Time {
	out := expandRRULECore(raw, from, to)
	for _, at := range raw.rdates {
		if !at.Before(from) && !at.After(to) && !raw.exdates[at.UnixMilli()] {
			out = append(out, at)
		}
	}
	if len(out) == 0 {
		return out
	}
	return dedupeTimes(out)
}

func expandRRULECore(raw icsRawEvent, from, to time.Time) []time.Time {
	if raw.rrule == "" {
		if raw.start.IsZero() {
			return nil
		}
		return []time.Time{raw.start}
	}
	rule := parseRRule(raw.rrule)
	endLimit := to
	if !rule.until.IsZero() && rule.until.Before(endLimit) {
		endLimit = rule.until
	}
	out := []time.Time{}
	seen := 0
	emit := func(at time.Time) bool {
		if at.After(endLimit) {
			return false
		}
		seen++
		if rule.count > 0 && seen > rule.count {
			return false
		}
		if !at.Before(from) && !raw.exdates[at.UnixMilli()] {
			out = append(out, at)
		}
		return true
	}
	switch rule.freq {
	case "DAILY":
		for i := range 2000 {
			at := raw.start.AddDate(0, 0, i*rule.interval)
			if !emit(at) {
				return out
			}
		}
	case "WEEKLY":
		days := bydayWeekdays(rule.byday, raw.start.Weekday())
		weekStart := raw.start.AddDate(0, 0, -mod7(int(raw.start.Weekday())-int(rule.wkst)))
		for w := range 200 {
			base := weekStart.AddDate(0, 0, w*rule.interval*7)
			if base.After(endLimit) {
				break
			}
			for _, day := range days {
				at := withTimeOfDay(base.AddDate(0, 0, mod7(int(day)-int(rule.wkst))), raw.start)
				if at.Before(raw.start) {
					continue
				}
				if !emit(at) {
					return out
				}
			}
		}
	case "MONTHLY":
		for m := range 120 {
			base := time.Date(raw.start.Year(), raw.start.Month(), 1, 0, 0, 0, 0, raw.start.Location()).AddDate(0, m*rule.interval, 0)
			if base.After(endLimit) {
				break
			}
			cands := applySetPos(monthlyCandidates(base, raw.start, rule.byday, rule.bymonthday), rule.bysetpos)
			for _, at := range cands {
				if at.Before(raw.start) {
					continue
				}
				if !emit(at) {
					return out
				}
			}
		}
	case "YEARLY":
		months := rule.bymonth
		if len(months) == 0 {
			months = []int{int(raw.start.Month())}
		}
		sort.Ints(months)
		for y := range 20 {
			year := raw.start.Year() + y*rule.interval
			if time.Date(year, 1, 1, 0, 0, 0, 0, raw.start.Location()).After(endLimit) {
				break
			}
			var cands []time.Time
			if len(rule.byyearday) > 0 {
				jan1 := time.Date(year, 1, 1, 0, 0, 0, 0, raw.start.Location())
				dec31 := jan1.AddDate(1, 0, -1)
				monthSet := map[int]bool{}
				for _, month := range months {
					monthSet[month] = true
				}
				for _, yd := range rule.byyearday {
					var date time.Time
					if yd > 0 {
						date = jan1.AddDate(0, 0, yd-1)
					} else if yd < 0 {
						date = dec31.AddDate(0, 0, yd+1)
					} else {
						continue
					}
					if date.Year() != year {
						continue
					}
					if len(rule.bymonth) > 0 && !monthSet[int(date.Month())] {
						continue
					}
					cands = append(cands, withTimeOfDay(date, raw.start))
				}
			} else {
				for _, month := range months {
					if month < 1 || month > 12 {
						continue
					}
					base := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, raw.start.Location())
					cands = append(cands, monthlyCandidates(base, raw.start, rule.byday, rule.bymonthday)...)
				}
				if len(rule.byday) == 0 && len(rule.bymonthday) == 0 {
					cands = []time.Time{}
					for _, month := range months {
						at := time.Date(year, time.Month(month), raw.start.Day(), raw.start.Hour(), raw.start.Minute(), raw.start.Second(), raw.start.Nanosecond(), raw.start.Location())
						if at.Month() == time.Month(month) && at.Day() == raw.start.Day() {
							cands = append(cands, at)
						}
					}
				}
			}
			cands = applySetPos(dedupeTimes(cands), rule.bysetpos)
			for _, at := range cands {
				if at.Before(raw.start) {
					continue
				}
				if !emit(at) {
					return out
				}
			}
		}
	default:
		return []time.Time{raw.start}
	}
	return out
}

func mod7(n int) int {
	n %= 7
	if n < 0 {
		n += 7
	}
	return n
}

func daysSinceMonday(at time.Time) int {
	return mod7(int(at.Weekday()) - int(time.Monday))
}

func withTimeOfDay(date, ref time.Time) time.Time {
	return time.Date(date.Year(), date.Month(), date.Day(), ref.Hour(), ref.Minute(), ref.Second(), ref.Nanosecond(), ref.Location())
}

func bydayWeekdays(specs []string, fallback time.Weekday) []time.Weekday {
	out := []time.Weekday{}
	for _, spec := range specs {
		if day, ok := icsWeekdays[strings.Trim(spec, "0123456789+-")]; ok {
			out = append(out, day)
		}
	}
	if len(out) == 0 {
		out = append(out, fallback)
	}
	sort.Slice(out, func(i, j int) bool { return mod7(int(out[i])-int(time.Monday)) < mod7(int(out[j])-int(time.Monday)) })
	return out
}

func monthlyDay(base time.Time, day int, ref time.Time) time.Time {
	daysInMonth := base.AddDate(0, 1, -1).Day()
	resolved := day
	if resolved < 0 {
		resolved = daysInMonth + resolved + 1
	}
	if resolved < 1 || resolved > daysInMonth {
		return time.Time{}
	}
	return withTimeOfDay(time.Date(base.Year(), base.Month(), resolved, 0, 0, 0, 0, base.Location()), ref)
}

// monthlyByDay resolves specs like "2MO" (second Monday) or "-1FR".
func monthlyByDay(base time.Time, spec string, ref time.Time) (time.Time, bool) {
	spec = strings.TrimSpace(spec)
	weekdayCode := spec
	ordinalText := ""
	for i, r := range spec {
		if r == '+' || r == '-' || (r >= '0' && r <= '9') {
			ordinalText += string(r)
			continue
		}
		weekdayCode = spec[i:]
		break
	}
	weekday, ok := icsWeekdays[weekdayCode]
	if !ok {
		return time.Time{}, false
	}
	ordinal := 1
	if ordinalText != "" && ordinalText != "-" {
		n, err := strconv.Atoi(ordinalText)
		if err != nil {
			return time.Time{}, false
		}
		ordinal = n
	}
	daysInMonth := base.AddDate(0, 1, -1).Day()
	if ordinal > 0 {
		first := time.Date(base.Year(), base.Month(), 1, 0, 0, 0, 0, base.Location())
		offset := mod7(int(weekday) - int(first.Weekday()))
		day := 1 + offset + (ordinal-1)*7
		if day > daysInMonth {
			return time.Time{}, false
		}
		return withTimeOfDay(time.Date(base.Year(), base.Month(), day, 0, 0, 0, 0, base.Location()), ref), true
	}
	last := time.Date(base.Year(), base.Month(), daysInMonth, 0, 0, 0, 0, base.Location())
	offset := mod7(int(last.Weekday()) - int(weekday))
	day := daysInMonth - offset + (ordinal+1)*7
	if day < 1 {
		return time.Time{}, false
	}
	return withTimeOfDay(time.Date(base.Year(), base.Month(), day, 0, 0, 0, 0, base.Location()), ref), true
}
