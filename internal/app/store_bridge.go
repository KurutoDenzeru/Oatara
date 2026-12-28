package app

// Store types used by the app command layer. The canonical
// definitions live in internal/store.

import "com.oatara.app/internal/store"

type Store = store.Store
type Folder = store.Folder
type MeetingListItem = store.MeetingListItem
type TranscriptSegment = store.TranscriptSegment
type MeetingItem = store.MeetingItem
type MeetingDetail = store.MeetingDetail
type NewMeeting = store.NewMeeting
type NewItem = store.NewItem
type Conversation = store.Conversation
type StoredTurn = store.StoredTurn
type SummaryRow = store.SummaryRow
type SegmentHit = store.SegmentHit
type BackupItem = store.BackupItem
type BackupFolder = store.BackupFolder
type BackupMeeting = store.BackupMeeting
type BackupData = store.BackupData
type ImportOutcome = store.ImportOutcome
type Note = store.Note
type DashboardStats = store.DashboardStats
type ChunkRow = store.ChunkRow
type SemanticChunk = store.SemanticChunk
type MemoryDocument = store.MemoryDocument
type TrashedItem = store.TrashedItem

func openStore(path string) (*Store, error) { return store.Open(path) }
func openStoreMemory() (*Store, error)      { return store.OpenMemory() }

const (
	SpeakerMic    = store.SpeakerMic
	SpeakerSystem = store.SpeakerSystem
)

func nowRFC3339() string { return store.NowRFC3339() }

const statusFailed = store.StatusFailed

const (
	statusRecording    = store.StatusRecording
	statusTranscribing = store.StatusTranscribing
	statusSummarizing  = store.StatusSummarizing
	statusReady        = store.StatusReady
	statusRecorded     = store.StatusRecorded
)

type StoreService = store.StoreService

func newStoreService(st *Store) *StoreService { return store.NewStoreService(st) }

func speakerInWindow(segments []SpeakerSegment, startMs, endMs uint64) string {
	return store.SpeakerInWindow(segments, startMs, endMs)
}

func RmsFrames(samples []float32, sampleRate, frameMs uint32) []float32 {
	return store.RmsFrames(samples, sampleRate, frameMs)
}

func SilenceThreshold(frames []float32) float32 { return store.SilenceThreshold(frames) }

func RangesFromFlags(flags []bool, frameMs uint32, gapFrames, minFrames int) [][2]uint64 {
	return store.RangesFromFlags(flags, frameMs, gapFrames, minFrames)
}

func SpeakerTimeline(mic, system []float32, rate uint32) []SpeakerSegment {
	return store.SpeakerTimeline(mic, system, rate)
}

func SpeakerInWindow(segments []SpeakerSegment, startMs, endMs uint64) string {
	return store.SpeakerInWindow(segments, startMs, endMs)
}
