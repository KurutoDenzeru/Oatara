//go:build !darwin

package osintegrate

// ParticipantNames has no backend outside macOS yet.
func ParticipantNames(app string) []string {
	return nil
}
