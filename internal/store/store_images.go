package store

// Meeting snapshot images captured during recording.

import (
	"database/sql"
	"fmt"
)

// MeetingImage is one stored snapshot for a meeting.
type MeetingImage struct {
	ID         string `json:"id"`
	MeetingID  string `json:"meetingId"`
	File       string `json:"file"`
	CapturedAt string `json:"capturedAt"`
}

// AddMeetingImage records one captured snapshot file for a meeting.
func (s *Store) AddMeetingImage(meetingID, file, capturedAt string) (MeetingImage, error) {
	image := MeetingImage{
		ID:         newUUIDv4(),
		MeetingID:  meetingID,
		File:       file,
		CapturedAt: capturedAt,
	}
	if _, err := s.db.Exec(
		"INSERT INTO meeting_images (id, meeting_id, file, captured_at) VALUES (?, ?, ?, ?)",
		image.ID, image.MeetingID, image.File, image.CapturedAt,
	); err != nil {
		return MeetingImage{}, fmt.Errorf("store meeting image: %w", err)
	}
	return image, nil
}

// ListMeetingImages returns one meeting's snapshots, oldest first.
func (s *Store) ListMeetingImages(meetingID string) ([]MeetingImage, error) {
	rows, err := s.db.Query(`
		SELECT id, meeting_id, file, captured_at FROM meeting_images
		WHERE meeting_id = ? ORDER BY captured_at, rowid`, meetingID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MeetingImage{}
	for rows.Next() {
		var image MeetingImage
		if err := rows.Scan(&image.ID, &image.MeetingID, &image.File, &image.CapturedAt); err != nil {
			return nil, err
		}
		out = append(out, image)
	}
	return out, rows.Err()
}

// DeleteMeetingImage removes one snapshot row and returns its file name.
func (s *Store) DeleteMeetingImage(id string) (string, error) {
	var file string
	err := s.db.QueryRow("SELECT file FROM meeting_images WHERE id = ?", id).Scan(&file)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	if _, err := s.db.Exec("DELETE FROM meeting_images WHERE id = ?", id); err != nil {
		return "", err
	}
	return file, nil
}
