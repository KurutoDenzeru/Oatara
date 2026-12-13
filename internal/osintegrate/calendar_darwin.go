//go:build darwin

package osintegrate

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework EventKit -framework Foundation
#import <EventKit/EventKit.h>
#import <Foundation/Foundation.h>
#include <stdlib.h>
#include <string.h>
#include <dispatch/dispatch.h>

static char *dupCString(NSString *s) {
	if (s == nil) return strdup("");
	return strdup([s UTF8String]);
}

static NSString *jsonString(id object) {
	NSError *error = nil;
	NSData *data = [NSJSONSerialization dataWithJSONObject:object options:0 error:&error];
	if (data == nil) return @"null";
	return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

static const char *ekSourceTypeName(EKSourceType type) {
	switch (type) {
		case EKSourceTypeExchange: return "exchange";
		case EKSourceTypeCalDAV: return "caldav";
		case EKSourceTypeMobileMe: return "mobileme";
		case EKSourceTypeSubscribed: return "subscribed";
		case EKSourceTypeBirthdays: return "birthdays";
		case EKSourceTypeLocal: return "local";
		default: return "other";
	}
}

static const char *ekAuthState(void) {
	EKAuthorizationStatus status = [EKEventStore authorizationStatusForEntityType:EKEntityTypeEvent];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wswitch-enum"
	switch (status) {
		case EKAuthorizationStatusFullAccess: return "granted";
		case EKAuthorizationStatusDenied: return "denied";
		case EKAuthorizationStatusWriteOnly: return "denied";
		case EKAuthorizationStatusRestricted: return "restricted";
		default: return "notDetermined";
	}
#pragma clang diagnostic pop
}

static void ekRequestAccess(void) {
	EKEventStore *store = [[EKEventStore alloc] init];
	dispatch_semaphore_t semaphore = dispatch_semaphore_create(0);
	void (^handler)(BOOL, NSError *) = ^(BOOL granted, NSError *error) {
		dispatch_semaphore_signal(semaphore);
	};
	if (@available(macOS 14.0, *)) {
		[store requestFullAccessToEventsWithCompletion:handler];
	} else {
		// macOS 12/13 fallback: the entity-type API carries a 14-only
		// deprecation note but is the only path below it.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
		[store requestAccessToEntityType:EKEntityTypeEvent completion:handler];
#pragma clang diagnostic pop
	}
	dispatch_semaphore_wait(semaphore, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(180 * NSEC_PER_SEC)));
}

static int ekInAppBundle(void) {
	return [[[NSBundle mainBundle].bundlePath pathExtension] isEqualToString:@"app"] ? 1 : 0;
}

static const char *ekCalendarsJSON(void) {
	@autoreleasepool {
		EKEventStore *store = [[EKEventStore alloc] init];
		NSMutableArray *out = [NSMutableArray array];
		for (EKCalendar *calendar in [store calendarsForEntityType:EKEntityTypeEvent]) {
			EKSource *source = [calendar source];
			NSDictionary *entry = @{
				@"id": [calendar calendarIdentifier] ?: @"",
				@"title": [calendar title] ?: @"",
				@"source": source ? [source title] ?: @"" : @"",
				@"sourceType": [NSString stringWithUTF8String:source ? ekSourceTypeName([source sourceType]) : "other"],
			};
			[out addObject:entry];
		}
		return dupCString(jsonString(out));
	}
}

static const char *ekUpcomingJSON(double windowDays) {
	@autoreleasepool {
		EKEventStore *store = [[EKEventStore alloc] init];
		NSDate *start = [NSDate date];
		NSDate *end = [NSDate dateWithTimeIntervalSinceNow:windowDays * 86400.0];
		NSPredicate *predicate = [store predicateForEventsWithStartDate:start endDate:end calendars:nil];
		NSArray *events = [store eventsMatchingPredicate:predicate];
		NSMutableArray *out = [NSMutableArray array];
		for (EKEvent *event in events) {
			if ([event isAllDay]) continue;
			NSDate *starts = [event startDate];
			NSDate *ends = [event endDate];
			if (starts == nil || ends == nil) continue;
			if ([ends timeIntervalSince1970] < [start timeIntervalSince1970]) continue;
			NSString *title = [event title] ?: @"";
			if ([[title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]] length] == 0) continue;
			NSMutableArray *attendees = [NSMutableArray array];
			for (EKParticipant *person in [event attendees]) {
				NSString *name = [person name];
				if (name && [[name stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]] length] > 0) {
					[attendees addObject:name];
				}
			}
			NSString *identifier = [event eventIdentifier] ?: @"";
			NSString *idValue = identifier;
			if ([identifier length] == 0) {
				idValue = [NSString stringWithFormat:@"readonly:%lld-%@", (long long)([starts timeIntervalSince1970] * 1000.0), title];
			}
			EKCalendar *calendar = [event calendar];
			NSDictionary *entry = @{
				@"id": idValue,
				@"title": [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]],
				@"startsMs": @((long long)([starts timeIntervalSince1970] * 1000.0)),
				@"endsMs": @((long long)([ends timeIntervalSince1970] * 1000.0)),
				@"allDay": @([event isAllDay]),
				@"calendar": calendar && [calendar title] ? [calendar title] : [NSNull null],
				@"calendarId": calendar && [calendar calendarIdentifier] ? [calendar calendarIdentifier] : [NSNull null],
				@"attendees": attendees,
			};
			[out addObject:entry];
		}
		return dupCString(jsonString(out));
	}
}

static const char *ekCreateEvent(const char *title, long long startMs, long long endMs,
		const char *calendarId, const char *notes, char **errorOut) {
	@autoreleasepool {
		EKEventStore *store = [[EKEventStore alloc] init];
		EKCalendar *calendar = NULL;
		if (calendarId && strlen(calendarId) > 0) {
			for (EKCalendar *candidate in [store calendarsForEntityType:EKEntityTypeEvent]) {
				if ([[candidate calendarIdentifier] isEqualToString:[NSString stringWithUTF8String:calendarId]]) {
					calendar = candidate;
					break;
				}
			}
		} else {
			calendar = [store defaultCalendarForNewEvents];
		}
		if (calendar == nil) {
			*errorOut = strdup("That calendar no longer exists");
			return strdup("");
		}
		EKEvent *event = [EKEvent eventWithEventStore:store];
		[event setCalendar:calendar];
		[event setTitle:[NSString stringWithUTF8String:title]];
		[event setStartDate:[NSDate dateWithTimeIntervalSince1970:startMs / 1000.0]];
		[event setEndDate:[NSDate dateWithTimeIntervalSince1970:endMs / 1000.0]];
		if (notes && strlen(notes) > 0) {
			[event setNotes:[NSString stringWithUTF8String:notes]];
		}
		NSError *error = nil;
		if (![store saveEvent:event span:EKSpanThisEvent commit:YES error:&error]) {
			NSString *message = [NSString stringWithFormat:@"Calendar refused the event: %@", error];
			*errorOut = dupCString(message);
			return strdup("");
		}
		NSString *identifier = [event eventIdentifier] ?: @"";
		NSDictionary *result = @{
			@"id": identifier,
			@"title": [NSString stringWithUTF8String:title],
			@"calendar": [calendar title] ?: @"",
		};
		return dupCString(jsonString(result));
	}
}

static int ekUpdateEvent(const char *eventId, const char *title, long long startMs, long long endMs,
		const char *notes, int hasNotes, char **errorOut) {
	@autoreleasepool {
		EKEventStore *store = [[EKEventStore alloc] init];
		EKEvent *event = [store eventWithIdentifier:[NSString stringWithUTF8String:eventId]];
		if (event == nil) {
			*errorOut = strdup("That event is gone");
			return 0;
		}
		[event setTitle:[NSString stringWithUTF8String:title]];
		[event setStartDate:[NSDate dateWithTimeIntervalSince1970:startMs / 1000.0]];
		[event setEndDate:[NSDate dateWithTimeIntervalSince1970:endMs / 1000.0]];
		if (hasNotes) {
			[event setNotes:[NSString stringWithUTF8String:notes]];
		} else {
			[event setNotes:nil];
		}
		NSError *error = nil;
		if (![store saveEvent:event span:EKSpanThisEvent commit:YES error:&error]) {
			NSString *message = [NSString stringWithFormat:@"Calendar refused the edit: %@", error];
			*errorOut = dupCString(message);
			return 0;
		}
		return 1;
	}
}

static int ekRemoveEvent(const char *eventId, char **errorOut) {
	@autoreleasepool {
		EKEventStore *store = [[EKEventStore alloc] init];
		EKEvent *event = [store eventWithIdentifier:[NSString stringWithUTF8String:eventId]];
		if (event == nil) {
			*errorOut = strdup("That event is gone");
			return 0;
		}
		NSError *error = nil;
		if (![store removeEvent:event span:EKSpanThisEvent commit:YES error:&error]) {
			NSString *message = [NSString stringWithFormat:@"Calendar refused the delete: %@", error];
			*errorOut = dupCString(message);
			return 0;
		}
		return 1;
	}
}
*/
import "C"

import (
	"encoding/json"
	"fmt"
	"strings"
	"unsafe"
)

func ekState() string {
	return C.GoString(C.ekAuthState())
}

// CalendarStatusNow reports the EventKit authorization state.
func CalendarStatusNow() CalendarStatus {
	return CalendarStatus{State: ekState()}
}

// CalendarRequestAccess prompts when the state is not determined.
// A bare binary has no app bundle identity, so EventKit shows no
// prompt and writes no TCC record for it. Skip the doomed request
// and let the caller explain the bundle launch instead.
func CalendarRequestAccess() CalendarStatus {
	if ekState() == "notDetermined" && C.ekInAppBundle() == 1 {
		C.ekRequestAccess()
	}
	return CalendarStatusNow()
}

type ekEventJSON struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	StartsMs   int64    `json:"startsMs"`
	EndsMs     int64    `json:"endsMs"`
	AllDay     bool     `json:"allDay"`
	Calendar   *string  `json:"calendar"`
	CalendarID *string  `json:"calendarId"`
	Attendees  []string `json:"attendees"`
}

// CalendarUpcoming returns the next events, soonest first.
func CalendarUpcoming(limit int, allowed []string) []CalendarEvent {
	if ekState() != "granted" {
		return []CalendarEvent{}
	}
	if allowed != nil && len(allowed) == 0 {
		return []CalendarEvent{}
	}
	raw := C.GoString(C.ekUpcomingJSON(30.0))
	var events []ekEventJSON
	if err := json.Unmarshal([]byte(raw), &events); err != nil {
		return []CalendarEvent{}
	}
	out := []CalendarEvent{}
	for _, event := range events {
		if allowed != nil {
			keep := false
			if event.CalendarID != nil {
				for _, id := range allowed {
					if id == *event.CalendarID {
						keep = true
						break
					}
				}
			}
			if !keep {
				continue
			}
		}
		attendees := event.Attendees
		if attendees == nil {
			attendees = []string{}
		}
		out = append(out, CalendarEvent{
			ID: event.ID, Title: event.Title, StartsAtMs: event.StartsMs, EndsAtMs: event.EndsMs,
			AllDay: event.AllDay, Calendar: event.Calendar, Attendees: attendees,
		})
	}
	// EventKit returns predicate order; sort by start then cap.
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && out[j].StartsAtMs < out[j-1].StartsAtMs; j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	if limit >= 0 && len(out) > limit {
		out = out[:limit]
	}
	return out
}

// CalendarList returns every calendar the system exposes.
func CalendarList() []CalendarInfo {
	if ekState() != "granted" {
		return []CalendarInfo{}
	}
	raw := C.GoString(C.ekCalendarsJSON())
	var out []CalendarInfo
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return []CalendarInfo{}
	}
	for i := 1; i < len(out); i++ {
		for j := i; j > 0 && strings.ToLower(out[j].Title) < strings.ToLower(out[j-1].Title); j-- {
			out[j], out[j-1] = out[j-1], out[j]
		}
	}
	return out
}

func cString(s string) (*C.char, func()) {
	cs := C.CString(s)
	return cs, func() { C.free(unsafe.Pointer(cs)) }
}

// CalendarCreate writes one event through EventKit.
func CalendarCreate(event NewCalendarEvent) (CalendarEvent, error) {
	if ekState() != "granted" {
		return CalendarEvent{}, fmt.Errorf("%s", calendarPermissionError)
	}
	if err := ValidateNewEvent(event.Title, event.StartsAtMs, event.EndsAtMs); err != nil {
		return CalendarEvent{}, err
	}
	cTitle, freeTitle := cString(strings.TrimSpace(event.Title))
	defer freeTitle()
	var calendarID string
	if event.CalendarID != nil {
		calendarID = *event.CalendarID
	}
	cCal, freeCal := cString(calendarID)
	defer freeCal()
	var notes string
	if event.Notes != nil {
		notes = strings.TrimSpace(*event.Notes)
	}
	cNotes, freeNotes := cString(notes)
	defer freeNotes()
	var errorOut *C.char
	raw := C.ekCreateEvent(cTitle, C.longlong(event.StartsAtMs), C.longlong(event.EndsAtMs), cCal, cNotes, &errorOut)
	if errorOut != nil {
		message := C.GoString(errorOut)
		C.free(unsafe.Pointer(errorOut))
		return CalendarEvent{}, fmt.Errorf("%s", message)
	}
	var parsed struct {
		ID       string `json:"id"`
		Title    string `json:"title"`
		Calendar string `json:"calendar"`
	}
	_ = json.Unmarshal([]byte(C.GoString(raw)), &parsed)
	id := parsed.ID
	if id == "" {
		id = fmt.Sprintf("%d-%s", event.StartsAtMs, strings.TrimSpace(event.Title))
	}
	var calendarPtr *string
	if parsed.Calendar != "" {
		calendarPtr = &parsed.Calendar
	}
	return CalendarEvent{
		ID: id, Title: strings.TrimSpace(event.Title),
		StartsAtMs: event.StartsAtMs, EndsAtMs: event.EndsAtMs,
		Calendar: calendarPtr, Attendees: []string{},
	}, nil
}

// CalendarUpdate edits the fields an event form can change.
func CalendarUpdate(id string, edit CalendarEventEdit) (CalendarEvent, error) {
	if err := EnsureCalendarEditable(id); err != nil {
		return CalendarEvent{}, err
	}
	if ekState() != "granted" {
		return CalendarEvent{}, fmt.Errorf("%s", calendarPermissionError)
	}
	if err := ValidateNewEvent(edit.Title, edit.StartsAtMs, edit.EndsAtMs); err != nil {
		return CalendarEvent{}, err
	}
	cID, freeID := cString(id)
	defer freeID()
	cTitle, freeTitle := cString(strings.TrimSpace(edit.Title))
	defer freeTitle()
	var notes string
	hasNotes := 0
	if edit.Notes != nil && strings.TrimSpace(*edit.Notes) != "" {
		notes = strings.TrimSpace(*edit.Notes)
		hasNotes = 1
	}
	cNotes, freeNotes := cString(notes)
	defer freeNotes()
	var errorOut *C.char
	ok := C.ekUpdateEvent(cID, cTitle, C.longlong(edit.StartsAtMs), C.longlong(edit.EndsAtMs), cNotes, C.int(hasNotes), &errorOut)
	if errorOut != nil {
		message := C.GoString(errorOut)
		C.free(unsafe.Pointer(errorOut))
		return CalendarEvent{}, fmt.Errorf("%s", message)
	}
	if ok == 0 {
		return CalendarEvent{}, fmt.Errorf("That event is gone")
	}
	return CalendarEvent{
		ID: id, Title: strings.TrimSpace(edit.Title),
		StartsAtMs: edit.StartsAtMs, EndsAtMs: edit.EndsAtMs,
		Attendees: []string{},
	}, nil
}

// CalendarRemove deletes one event through EventKit.
func CalendarRemove(id string) error {
	if err := EnsureCalendarEditable(id); err != nil {
		return err
	}
	if ekState() != "granted" {
		return fmt.Errorf("%s", calendarPermissionError)
	}
	cID, freeID := cString(id)
	defer freeID()
	var errorOut *C.char
	ok := C.ekRemoveEvent(cID, &errorOut)
	if errorOut != nil {
		message := C.GoString(errorOut)
		C.free(unsafe.Pointer(errorOut))
		return fmt.Errorf("%s", message)
	}
	if ok == 0 {
		return fmt.Errorf("That event is gone")
	}
	return nil
}
