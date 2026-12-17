package backup

// Manual backups: a zip archive of the library, uploaded where the user
// says.json
// and, when enabled, audio/<meeting>.wav. Secrets stay on this machine.

import (
	"archive/zip"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"com.oatara.app/internal/store"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/chacha20poly1305"
)

const backupFormat = 1
const backupArchiveJSON = "backup.json"
const backupEncryptedName = "backup.json.enc"
const backupSaltName = "backup.salt"
const backupRequestTimeout = 600 * time.Second

type backupArchiveFile struct {
	Format        int                        `json:"format"`
	App           string                     `json:"app"`
	CreatedAt     string                     `json:"createdAt"`
	Folders       []store.BackupFolder       `json:"folders"`
	Meetings      []store.BackupMeeting      `json:"meetings"`
	Notes         []store.Note               `json:"notes,omitempty"`
	Conversations []store.BackupConversation `json:"conversations,omitempty"`
}

// BackupResult reports one upload.
type BackupResult struct {
	Destination string `json:"destination"`
	Location    string `json:"location"`
	Bytes       uint64 `json:"bytes"`
	CreatedAt   string `json:"createdAt"`
}

// StorageFolder is one known sync folder on this machine.
type StorageFolder struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Path      string `json:"path"`
	Available bool   `json:"available"`
}

// deriveKey derives a 32-byte key from a passphrase with Argon2id.
func deriveBackupKey(passphrase, salt string) []byte {
	return argon2.IDKey([]byte(passphrase), []byte(salt), 3, 65536, 1, 32)
}

// encryptBytes encrypts with ChaCha20-Poly1305. Output is nonce||ciphertext.
func encryptBytes(passphrase, salt string, plaintext []byte) ([]byte, error) {
	cipher, err := chacha20poly1305.New(deriveBackupKey(passphrase, salt))
	if err != nil {
		return nil, fmt.Errorf("Backup encryption failed")
	}
	nonce := make([]byte, 12)
	if _, err := rand.Read(nonce); err != nil {
		return nil, fmt.Errorf("Backup encryption failed")
	}
	ciphertext := cipher.Seal(nil, nonce, plaintext, nil)
	out := make([]byte, 0, 12+len(ciphertext))
	out = append(out, nonce...)
	out = append(out, ciphertext...)
	return out, nil
}

func decryptBytes(passphrase, salt string, data []byte) ([]byte, error) {
	if len(data) < 12 {
		return nil, fmt.Errorf("That backup is not encrypted correctly")
	}
	cipher, err := chacha20poly1305.New(deriveBackupKey(passphrase, salt))
	if err != nil {
		return nil, fmt.Errorf("Wrong backup passphrase")
	}
	plain, err := cipher.Open(nil, data[:12], data[12:], nil)
	if err != nil {
		return nil, fmt.Errorf("Wrong backup passphrase")
	}
	return plain, nil
}

func backupArchiveName() string {
	return "oatara-backup-" + time.Now().UTC().Format("20060102-150405") + ".zip"
}

func zipWriteErr(err error) error {
	return fmt.Errorf("Backup archive: %s", err)
}

// BackupSettings mirrors the settings backup section upload needs.
type BackupSettings struct {
	Destination      string
	Folder           string
	IncludeAudio     bool
	WebDAVURL        string
	WebDAVUsername   string
	WebDAVPassword   string
	WebDAVPath       string
	S3Endpoint       string
	S3Region         string
	S3Bucket         string
	S3AccessKey      string
	S3Secret         string
	S3Prefix         string
	S3PathStyle      bool
	GithubOwner      string
	GithubRepo       string
	GithubBranch     string
	GithubToken      string
	GithubPath       string
	LastBackupAt     *string
	LastBackupDetail *string
	Passphrase       string
	PassphraseHint   string
	Schedule         string
}

// CreateArchive writes the library to a zip in the app data folder.
func CreateArchive(data store.BackupData, includeAudio bool, meetingsRoot, dataDir string, passphrase *string) (string, string, error) {
	backupsDir := filepath.Join(dataDir, "backups")
	if err := os.MkdirAll(backupsDir, 0o755); err != nil {
		return "", "", err
	}
	name := backupArchiveName()
	archivePath := filepath.Join(backupsDir, name)
	createdAt := time.Now().UTC().Format(time.RFC3339)

	file, err := os.Create(archivePath)
	if err != nil {
		return "", "", err
	}
	defer file.Close()
	zw := zip.NewWriter(file)
	raw, err := json.MarshalIndent(backupArchiveFile{
		Format: backupFormat, App: "Oatara", CreatedAt: createdAt,
		Folders: data.Folders, Meetings: data.Meetings,
		Notes: data.Notes, Conversations: data.Conversations,
	}, "", "  ")
	if err != nil {
		return "", "", err
	}
	var secret string
	if passphrase != nil && *passphrase != "" {
		secret = *passphrase
	}
	salt := ""
	if secret != "" {
		saltBytes := make([]byte, 16)
		if _, err := rand.Read(saltBytes); err != nil {
			return "", "", fmt.Errorf("Backup encryption failed")
		}
		salt = hex.EncodeToString(saltBytes)
	}
	if secret != "" {
		encrypted, err := encryptBytes(secret, salt, raw)
		if err != nil {
			return "", "", err
		}
		if err := zipStoreBytes(zw, backupEncryptedName, encrypted); err != nil {
			return "", "", err
		}
		if err := zipStoreBytes(zw, backupSaltName, []byte(salt)); err != nil {
			return "", "", err
		}
	} else {
		if err := zipDeflateBytes(zw, backupArchiveJSON, raw); err != nil {
			return "", "", err
		}
	}

	if includeAudio {
		for _, meeting := range data.Meetings {
			for _, stem := range []string{"mixed", "mic", "system"} {
				audio := filepath.Join(meetingsRoot, meeting.ID, stem+".flac")
				ext := ".flac"
				if !fileExists(audio) {
					audio = filepath.Join(meetingsRoot, meeting.ID, stem+".wav")
					ext = ".wav"
				}
				if !fileExists(audio) {
					continue
				}
				entry := "audio/" + meeting.ID + entrySuffix(stem, ext)
				if secret != "" {
					wav, err := os.ReadFile(audio)
					if err != nil {
						return "", "", err
					}
					encrypted, err := encryptBytes(secret, salt, wav)
					if err != nil {
						return "", "", err
					}
					if err := zipStoreBytes(zw, entry+".enc", encrypted); err != nil {
						return "", "", err
					}
				} else if err := zipStoreFile(zw, entry, audio); err != nil {
					return "", "", err
				}
			}
		}
	}
	for _, name := range noteAssetNames(data) {
		source := filepath.Join(dataDir, "note-assets", name)
		if !fileExists(source) {
			continue
		}
		entry := "note-assets/" + name
		if secret != "" {
			raw, err := os.ReadFile(source)
			if err != nil {
				return "", "", err
			}
			encrypted, err := encryptBytes(secret, salt, raw)
			if err != nil {
				return "", "", err
			}
			if err := zipStoreBytes(zw, entry+".enc", encrypted); err != nil {
				return "", "", err
			}
		} else if err := zipStoreFile(zw, entry, source); err != nil {
			return "", "", err
		}
	}
	if err := zw.Close(); err != nil {
		return "", "", zipWriteErr(err)
	}
	return archivePath, createdAt, nil
}

var noteAssetPattern = regexp.MustCompile(`/note-assets/([A-Za-z0-9._-]+)`)

func noteAssetNames(data store.BackupData) []string {
	seen := map[string]bool{}
	names := []string{}
	scan := func(text string) {
		for _, match := range noteAssetPattern.FindAllStringSubmatch(text, -1) {
			name := match[1]
			if !seen[name] {
				seen[name] = true
				names = append(names, name)
			}
		}
	}
	for _, note := range data.Notes {
		scan(note.Body)
	}
	for _, meeting := range data.Meetings {
		scan(meeting.UserNotes)
	}
	return names
}

func zipStoreBytes(zw *zip.Writer, name string, data []byte) error {
	header := &zip.FileHeader{Name: name, Method: zip.Store}
	w, err := zw.CreateHeader(header)
	if err != nil {
		return zipWriteErr(err)
	}
	_, err = w.Write(data)
	if err != nil {
		return zipWriteErr(err)
	}
	return nil
}

func zipDeflateBytes(zw *zip.Writer, name string, data []byte) error {
	header := &zip.FileHeader{Name: name, Method: zip.Deflate}
	w, err := zw.CreateHeader(header)
	if err != nil {
		return zipWriteErr(err)
	}
	_, err = w.Write(data)
	if err != nil {
		return zipWriteErr(err)
	}
	return nil
}

func zipStoreFile(zw *zip.Writer, name, sourcePath string) error {
	source, err := os.Open(sourcePath)
	if err != nil {
		return err
	}
	defer source.Close()
	header := &zip.FileHeader{Name: name, Method: zip.Store}
	w, err := zw.CreateHeader(header)
	if err != nil {
		return zipWriteErr(err)
	}
	if _, err := io.Copy(w, source); err != nil {
		return zipWriteErr(err)
	}
	return nil
}

const maxBackupMemberBytes = 512 << 20

func zipMemberBytes(zr *zip.ReadCloser, name string) ([]byte, error) {
	for _, file := range zr.File {
		if file.Name != name {
			continue
		}
		rc, err := file.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		data, err := io.ReadAll(io.LimitReader(rc, maxBackupMemberBytes+1))
		if err != nil {
			return nil, err
		}
		if len(data) > maxBackupMemberBytes {
			return nil, fmt.Errorf("backup member %s is too large", name)
		}
		return data, nil
	}
	return nil, fmt.Errorf("That file is not a Oatara backup")
}

func zipHasMember(zr *zip.ReadCloser, name string) bool {
	for _, file := range zr.File {
		if file.Name == name {
			return true
		}
	}
	return false
}

// RestoreArchive reads a backup and adds meetings that do not exist yet.
func RestoreArchive(st *store.Store, meetingsRoot, dataDir, archivePath string, passphrase *string) (store.ImportOutcome, error) {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return store.ImportOutcome{}, zipWriteErr(err)
	}
	defer zr.Close()

	encryptedBackup := zipHasMember(zr, backupEncryptedName)
	var plain []byte
	if encryptedBackup {
		plain, err = zipMemberBytes(zr, backupEncryptedName)
	} else {
		plain, err = zipMemberBytes(zr, backupArchiveJSON)
	}
	if err != nil {
		return store.ImportOutcome{}, fmt.Errorf("That file is not a Oatara backup")
	}
	var secret string
	salt := ""
	if encryptedBackup {
		if passphrase == nil || *passphrase == "" {
			return store.ImportOutcome{}, fmt.Errorf("That backup needs a passphrase")
		}
		secret = *passphrase
		saltBytes, err := zipMemberBytes(zr, backupSaltName)
		if err != nil {
			return store.ImportOutcome{}, fmt.Errorf("That backup is missing its salt")
		}
		salt = strings.TrimSpace(string(saltBytes))
	}
	raw := plain
	if secret != "" {
		raw, err = decryptBytes(secret, salt, plain)
		if err != nil {
			return store.ImportOutcome{}, err
		}
	}
	var archive backupArchiveFile
	if err := json.Unmarshal(raw, &archive); err != nil {
		return store.ImportOutcome{}, err
	}
	if archive.Format > backupFormat {
		return store.ImportOutcome{}, fmt.Errorf("This backup was made by a newer Oatara version")
	}
	data := store.BackupData{Folders: archive.Folders, Meetings: archive.Meetings, Notes: archive.Notes, Conversations: archive.Conversations}
	outcome, err := st.ImportBackup(data, meetingsRoot)
	if err != nil {
		return store.ImportOutcome{}, err
	}
	for _, id := range outcome.ImportedIDs {
		if !isUUID(id) {
			continue
		}
		dir := filepath.Join(meetingsRoot, id)
		for _, stem := range []string{"mixed", "mic", "system"} {
			for _, ext := range []string{".flac", ".wav"} {
				entry := "audio/" + id + entrySuffix(stem, ext)
				member := entry
				if secret != "" {
					member = entry + ".enc"
				}
				if !zipHasMember(zr, member) {
					continue
				}
				if err := os.MkdirAll(dir, 0o755); err != nil {
					return store.ImportOutcome{}, err
				}
				audioBytes, err := zipMemberBytes(zr, member)
				if err != nil {
					return store.ImportOutcome{}, err
				}
				if secret != "" {
					audioBytes, err = decryptBytes(secret, salt, audioBytes)
					if err != nil {
						return store.ImportOutcome{}, err
					}
				}
				if err := os.WriteFile(filepath.Join(dir, stem+ext), audioBytes, 0o644); err != nil {
					return store.ImportOutcome{}, err
				}
				break
			}
		}
	}
	assetsRoot := filepath.Join(dataDir, "note-assets")
	for _, file := range zr.File {
		if !strings.HasPrefix(file.Name, "note-assets/") {
			continue
		}
		name := strings.TrimPrefix(file.Name, "note-assets/")
		encrypted := strings.HasSuffix(name, ".enc")
		name = strings.TrimSuffix(name, ".enc")
		if strings.ContainsAny(name, "/\\") || name == "." || name == ".." {
			continue
		}
		raw, err := zipMemberBytes(zr, file.Name)
		if err != nil {
			return store.ImportOutcome{}, err
		}
		if encrypted {
			if secret == "" {
				continue
			}
			raw, err = decryptBytes(secret, salt, raw)
			if err != nil {
				return store.ImportOutcome{}, err
			}
		}
		if err := os.MkdirAll(assetsRoot, 0o755); err != nil {
			return store.ImportOutcome{}, err
		}
		if err := os.WriteFile(filepath.Join(assetsRoot, name), raw, 0o644); err != nil {
			return store.ImportOutcome{}, err
		}
	}
	return outcome, nil
}

// entrySuffix keeps the mixed stem at its pre-stem archive name.
func entrySuffix(stem, ext string) string {
	if stem == "mixed" {
		return ext
	}
	return "." + stem + ext
}

// RemoveMeetingDir removes a meeting folder only when it resolves inside
// the meetings root. It returns false for missing, root, or outside paths.
func RemoveMeetingDir(root, dir string) (bool, error) {
	if !fileExists(dir) {
		return false, nil
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		realRoot = root
	}
	target, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return false, err
	}
	if target == realRoot || !strings.HasPrefix(target, realRoot+string(os.PathSeparator)) {
		return false, nil
	}
	if err := os.RemoveAll(target); err != nil {
		return false, err
	}
	return true, nil
}

func backupHTTPClient() *http.Client {
	return &http.Client{Timeout: backupRequestTimeout}
}

type statusError struct {
	code    int
	message string
}

func (e *statusError) Error() string { return e.message }

func backupHTTPError(contextName, status, detail string) error {
	code := 0
	if fields := strings.Fields(status); len(fields) > 0 {
		code, _ = strconv.Atoi(fields[0])
	}
	return &statusError{code: code, message: fmt.Sprintf("%s answered HTTP %s: %s", contextName, status, takeRunes(detail, 300))}
}

// uploadPause backs off between attempts. Tests replace it.
var uploadPause = func(attempt int) {
	time.Sleep(time.Duration(1<<attempt) * time.Second)
}

func retryableUpload(err error) bool {
	var statusErr *statusError
	if errors.As(err, &statusErr) {
		return statusErr.code == 429 || statusErr.code >= 500
	}
	var urlErr *url.Error
	return errors.As(err, &urlErr)
}

func withUploadRetry(op func() error) error {
	var err error
	for attempt := range 3 {
		err = op()
		if err == nil {
			return nil
		}
		if attempt == 2 || !retryableUpload(err) {
			break
		}
		uploadPause(attempt)
	}
	return err
}

func verifyRemoteSize(resp *http.Response, want int64, label string) error {
	switch {
	case resp.StatusCode == http.StatusOK:
		if resp.ContentLength >= 0 && resp.ContentLength != want {
			return fmt.Errorf("%s verification failed: remote size %d, want %d", label, resp.ContentLength, want)
		}
		return nil
	case resp.StatusCode == http.StatusNotFound:
		return backupHTTPError(label+" verify", resp.Status, "")
	case resp.StatusCode == http.StatusMethodNotAllowed:
		return nil
	case resp.StatusCode/100 == 2:
		return nil
	default:
		return backupHTTPError(label+" verify", resp.Status, "")
	}
}

func fileExists(path string) bool {
	if _, err := os.Stat(path); err == nil {
		return true
	}
	return false
}

func takeRunes(s string, n int) string {
	runes := []rune(s)
	if len(runes) > n {
		return string(runes[:n])
	}
	return s
}

func isUUID(s string) bool {
	if len(s) != 36 {
		return false
	}
	for i, c := range s {
		switch i {
		case 8, 13, 18, 23:
			if c != 45 {
				return false
			}
		default:
			if !((c >= 48 && c <= 57) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70)) {
				return false
			}
		}
	}
	return true
}

// UploadBackup uploads an archive to the configured destination.
func UploadBackup(settings BackupSettings, archivePath, name, createdAt string) (BackupResult, error) {
	info, err := os.Stat(archivePath)
	if err != nil {
		return BackupResult{}, err
	}
	var destination, location string
	switch settings.Destination {
	case "webdav":
		location, err = PutWebDAV(settings, archivePath, name)
		destination = "webdav"
	case "s3":
		location, err = putS3(settings, archivePath, name)
		destination = "s3"
	case "github":
		location, err = putGitHub(settings, archivePath, name)
		destination = "github"
	default:
		folder := strings.TrimSpace(settings.Folder)
		if folder == "" {
			return BackupResult{}, fmt.Errorf("Choose a backup folder first")
		}
		if err := os.MkdirAll(folder, 0o755); err != nil {
			return BackupResult{}, err
		}
		target := filepath.Join(folder, name)
		if err := copyFile(archivePath, target); err != nil {
			return BackupResult{}, err
		}
		destination = "folder"
		location = target
		err = nil
	}
	if err != nil {
		return BackupResult{}, err
	}
	return BackupResult{Destination: destination, Location: location, Bytes: uint64(info.Size()), CreatedAt: createdAt}, nil
}

func copyFile(src, dst string) error {
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return os.WriteFile(dst, data, 0o644)
}

func webdavParts(p string) []string {
	parts := []string{}
	for _, part := range strings.Split(p, "/") {
		part = strings.TrimSpace(part)
		if part != "" {
			parts = append(parts, part)
		}
	}
	return parts
}

func joinURLPath(base *url.URL, parts []string) string {
	joined := path.Join(append([]string{base.Path}, parts...)...)
	out := *base
	out.Path = joined
	return out.String()
}

func PutWebDAV(settings BackupSettings, archivePath, name string) (string, error) {
	var location string
	err := withUploadRetry(func() error {
		var err error
		location, err = putWebDAVOnce(settings, archivePath, name)
		return err
	})
	return location, err
}

func putWebDAVOnce(settings BackupSettings, archivePath, name string) (string, error) {
	base := strings.TrimSpace(settings.WebDAVURL)
	if base == "" {
		return "", fmt.Errorf("Set a WebDAV server URL first")
	}
	baseURL, err := url.Parse(base)
	if err != nil {
		return "", err
	}
	parts := webdavParts(settings.WebDAVPath)
	client := backupHTTPClient()
	applyAuth := func(req *http.Request) {
		if strings.TrimSpace(settings.WebDAVUsername) != "" {
			req.SetBasicAuth(strings.TrimSpace(settings.WebDAVUsername), settings.WebDAVPassword)
		}
	}
	for depth := 1; depth <= len(parts); depth++ {
		folderURL := joinURLPath(baseURL, parts[:depth])
		req, err := http.NewRequest("MKCOL", folderURL, nil)
		if err != nil {
			return "", err
		}
		applyAuth(req)
		resp, err := client.Do(req)
		if err != nil {
			return "", err
		}
		status := resp.Status
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
		if !(resp.StatusCode/100 == 2 || resp.StatusCode == http.StatusMethodNotAllowed) {
			return "", backupHTTPError("WebDAV folder", status, "")
		}
	}
	target := joinURLPath(baseURL, append(append([]string{}, parts...), name))
	info, err := os.Stat(archivePath)
	if err != nil {
		return "", err
	}
	file, err := os.Open(archivePath)
	if err != nil {
		return "", err
	}
	defer file.Close()
	req, err := http.NewRequest(http.MethodPut, target, file)
	if err != nil {
		return "", err
	}
	req.ContentLength = info.Size()
	req.Header.Set("Content-Type", "application/zip")
	applyAuth(req)
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		detail, _ := io.ReadAll(resp.Body)
		return "", backupHTTPError("WebDAV upload", resp.Status, string(detail))
	}
	headReq, err := http.NewRequest(http.MethodHead, target, nil)
	if err != nil {
		return "", err
	}
	applyAuth(headReq)
	headResp, err := client.Do(headReq)
	if err != nil {
		return "", err
	}
	defer headResp.Body.Close()
	if err := verifyRemoteSize(headResp, info.Size(), "WebDAV"); err != nil {
		return "", err
	}
	return target, nil
}

// --- S3 SigV4 ---

type signedRequest struct {
	canonicalRequest string
	stringToSign     string
	authorization    string
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(data))
	return mac.Sum(nil)
}

func signV4(method, host, canonicalURI string, headers [][2]string, payloadHash, region, accessKey, secret, amzDate string) signedRequest {
	type kv struct{ key, value string }
	canonical := []kv{}
	for _, h := range headers {
		canonical = append(canonical, kv{strings.ToLower(h[0]), strings.TrimSpace(h[1])})
	}
	canonical = append(canonical, kv{"host", host})
	sort.Slice(canonical, func(i, j int) bool { return canonical[i].key < canonical[j].key })
	var canonicalHeaders strings.Builder
	signedNames := []string{}
	for _, h := range canonical {
		canonicalHeaders.WriteString(h.key + ":" + h.value + "\n")
		signedNames = append(signedNames, h.key)
	}
	signedHeaders := strings.Join(signedNames, ";")
	canonicalRequest := method + "\n" + canonicalURI + "\n\n" + canonicalHeaders.String() + "\n" + signedHeaders + "\n" + payloadHash
	date := amzDate[:8]
	scope := date + "/" + region + "/s3/aws4_request"
	requestHashBytes := sha256.Sum256([]byte(canonicalRequest))
	requestHash := hex.EncodeToString(requestHashBytes[:])
	stringToSign := "AWS4-HMAC-SHA256\n" + amzDate + "\n" + scope + "\n" + requestHash

	kDate := hmacSHA256([]byte("AWS4"+secret), date)
	kRegion := hmacSHA256(kDate, region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	signature := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	return signedRequest{
		canonicalRequest: canonicalRequest,
		stringToSign:     stringToSign,
		authorization:    fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s,SignedHeaders=%s,Signature=%s", accessKey, scope, signedHeaders, signature),
	}
}

func s3Endpoint(settings BackupSettings) string {
	configured := strings.TrimSuffix(strings.TrimSpace(settings.S3Endpoint), "/")
	if configured != "" && configured != "https://s3.amazonaws.com" {
		return configured
	}
	if strings.TrimSpace(settings.S3Region) == "us-east-1" {
		return "https://s3.amazonaws.com"
	}
	return "https://s3." + strings.TrimSpace(settings.S3Region) + ".amazonaws.com"
}

func S3URLString(settings BackupSettings, name string) (string, string, error) {
	bucket := strings.TrimSpace(settings.S3Bucket)
	if bucket == "" {
		return "", "", fmt.Errorf("Set an S3 bucket first")
	}
	key := strings.Trim("/"+strings.Trim(strings.TrimSpace(settings.S3Prefix), "/")+"/"+name, "/")
	endpoint := s3Endpoint(settings)
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return "", "", fmt.Errorf("S3 endpoint: %s", err)
	}
	endpointHost := parsed.Hostname()
	localEndpoint := endpointHost == "localhost" || isNumericHost(endpointHost)
	pathStyle := settings.S3PathStyle || strings.Contains(bucket, ".") || localEndpoint
	host := parsed.Host
	if !pathStyle {
		host = bucket + "." + endpointHost
		if port := parsed.Port(); port != "" {
			host += ":" + port
		}
	}
	segments := []string{}
	if pathStyle {
		segments = append(segments, bucket)
	}
	for _, part := range strings.Split(key, "/") {
		if part != "" {
			segments = append(segments, part)
		}
	}
	out := *parsed
	out.Host = host
	out.Path = "/" + path.Join(segments...)
	return out.String(), host, nil
}

func isNumericHost(host string) bool {
	if host == "" {
		return false
	}
	for _, c := range host {
		if (c < '0' || c > '9') && c != '.' {
			return false
		}
	}
	return true
}

func putS3(settings BackupSettings, archivePath, name string) (string, error) {
	var location string
	err := withUploadRetry(func() error {
		var err error
		location, err = putS3Once(settings, archivePath, name)
		return err
	})
	return location, err
}

func putS3Once(settings BackupSettings, archivePath, name string) (string, error) {
	if strings.TrimSpace(settings.S3AccessKey) == "" || settings.S3Secret == "" {
		return "", fmt.Errorf("Set the S3 access key and secret")
	}
	urlString, host, err := S3URLString(settings, name)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(archivePath)
	if err != nil {
		return "", err
	}
	hashFile, err := os.Open(archivePath)
	if err != nil {
		return "", err
	}
	hasher := sha256.New()
	if _, err := io.Copy(hasher, hashFile); err != nil {
		hashFile.Close()
		return "", err
	}
	hashFile.Close()
	payloadHash := hex.EncodeToString(hasher.Sum(nil))
	amzDate := time.Now().UTC().Format("20060102T150405Z")
	parsed, _ := url.Parse(urlString)
	signed := signV4("PUT", host, parsed.EscapedPath(),
		[][2]string{{"x-amz-content-sha256", payloadHash}, {"x-amz-date", amzDate}},
		payloadHash, strings.TrimSpace(settings.S3Region),
		strings.TrimSpace(settings.S3AccessKey), settings.S3Secret, amzDate)
	req, err := http.NewRequest(http.MethodPut, urlString, nil)
	if err == nil {
		var file *os.File
		file, err = os.Open(archivePath)
		if err == nil {
			defer file.Close()
			req.Body = file
			req.ContentLength = info.Size()
			req.GetBody = nil
		}
	}
	if err != nil {
		return "", err
	}
	req.Header.Set("x-amz-content-sha256", payloadHash)
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("Authorization", signed.authorization)
	resp, err := backupHTTPClient().Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		detail, _ := io.ReadAll(resp.Body)
		return "", backupHTTPError("S3 upload", resp.Status, string(detail))
	}
	emptySum := sha256.Sum256(nil)
	emptyHash := hex.EncodeToString(emptySum[:])
	headDate := time.Now().UTC().Format("20060102T150405Z")
	headSigned := signV4("HEAD", host, parsed.EscapedPath(),
		[][2]string{{"x-amz-content-sha256", emptyHash}, {"x-amz-date", headDate}},
		emptyHash, strings.TrimSpace(settings.S3Region),
		strings.TrimSpace(settings.S3AccessKey), settings.S3Secret, headDate)
	headReq, err := http.NewRequest(http.MethodHead, urlString, nil)
	if err != nil {
		return "", err
	}
	headReq.Header.Set("x-amz-content-sha256", emptyHash)
	headReq.Header.Set("x-amz-date", headDate)
	headReq.Header.Set("Authorization", headSigned.authorization)
	headResp, err := backupHTTPClient().Do(headReq)
	if err != nil {
		return "", err
	}
	defer headResp.Body.Close()
	if err := verifyRemoteSize(headResp, info.Size(), "S3"); err != nil {
		return "", err
	}
	return urlString, nil
}

func putGitHub(settings BackupSettings, archivePath, name string) (string, error) {
	var location string
	err := withUploadRetry(func() error {
		var err error
		location, err = putGitHubOnce(settings, archivePath, name)
		return err
	})
	return location, err
}

var githubAPIBaseURL = "https://api.github.com"

func putGitHubOnce(settings BackupSettings, archivePath, name string) (string, error) {
	owner := strings.TrimSpace(settings.GithubOwner)
	repo := strings.TrimSpace(settings.GithubRepo)
	token := strings.TrimSpace(settings.GithubToken)
	if owner == "" || repo == "" || token == "" {
		return "", fmt.Errorf("Set the GitHub owner, repository, and token")
	}
	remote := strings.Trim("/"+strings.Trim(strings.TrimSpace(settings.GithubPath), "/")+"/"+name, "/")
	segments := []string{}
	for _, part := range strings.Split(remote, "/") {
		if part != "" {
			segments = append(segments, url.PathEscape(part))
		}
	}
	apiURL := fmt.Sprintf(githubAPIBaseURL+"/repos/%s/%s/contents/%s", owner, repo, strings.Join(segments, "/"))
	client := backupHTTPClient()
	newReq := func(method, target string, body io.Reader) *http.Request {
		req, _ := http.NewRequest(method, target, body)
		req.Header.Set("User-Agent", "Oatara")
		req.Header.Set("Accept", "application/vnd.github+json")
		req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
		req.Header.Set("Authorization", "Bearer "+token)
		return req
	}
	existing, err := client.Do(newReq(http.MethodGet, apiURL, nil))
	if err != nil {
		return "", err
	}
	var sha string
	switch existing.StatusCode {
	case http.StatusOK:
		var body map[string]any
		if err := json.NewDecoder(existing.Body).Decode(&body); err != nil {
			existing.Body.Close()
			return "", err
		}
		if value, ok := body["sha"].(string); ok {
			sha = value
		}
		existing.Body.Close()
	case http.StatusNotFound:
		existing.Body.Close()
	default:
		detail, _ := io.ReadAll(existing.Body)
		status := existing.Status
		existing.Body.Close()
		return "", backupHTTPError("GitHub", status, string(detail))
	}
	info, err := os.Stat(archivePath)
	if err != nil {
		return "", err
	}
	file, err := os.Open(archivePath)
	if err != nil {
		return "", err
	}
	reader, writer := io.Pipe()
	go func() {
		defer file.Close()
		ok := true
		write := func(data []byte) {
			if !ok {
				return
			}
			if _, err := writer.Write(data); err != nil {
				ok = false
			}
		}
		message, _ := json.Marshal("Oatara backup " + name)
		write([]byte(`{"message":`))
		write(message)
		write([]byte(`,"content":"`))
		encoder := base64.NewEncoder(base64.StdEncoding, writer)
		if _, err := io.Copy(encoder, file); err != nil {
			_ = encoder.Close()
			_ = writer.CloseWithError(err)
			return
		}
		if err := encoder.Close(); err != nil {
			_ = writer.CloseWithError(err)
			return
		}
		write([]byte(`"`))
		if branch := strings.TrimSpace(settings.GithubBranch); branch != "" {
			encoded, _ := json.Marshal(branch)
			write([]byte(`,"branch":`))
			write(encoded)
		}
		if sha != "" {
			encoded, _ := json.Marshal(sha)
			write([]byte(`,"sha":`))
			write(encoded)
		}
		write([]byte(`}`))
		_ = writer.Close()
	}()
	resp, err := client.Do(newReq(http.MethodPut, apiURL, reader))
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		detail, _ := io.ReadAll(resp.Body)
		return "", backupHTTPError("GitHub upload", resp.Status, string(detail))
	}
	var value map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&value); err != nil {
		return "", err
	}
	location := "GitHub backup uploaded"
	if content, ok := value["content"].(map[string]any); ok {
		if htmlURL, ok := content["html_url"].(string); ok {
			location = htmlURL
		}
	}
	verifyResp, err := client.Do(newReq(http.MethodGet, apiURL, nil))
	if err != nil {
		return "", err
	}
	defer verifyResp.Body.Close()
	if verifyResp.StatusCode != http.StatusOK {
		detail, _ := io.ReadAll(verifyResp.Body)
		return "", backupHTTPError("GitHub verify", verifyResp.Status, string(detail))
	}
	var existingAfter map[string]any
	if err := json.NewDecoder(verifyResp.Body).Decode(&existingAfter); err != nil {
		return "", err
	}
	if size, ok := existingAfter["size"].(float64); ok && int64(size) != info.Size() {
		return "", fmt.Errorf("GitHub verification failed: remote size %d, want %d", int64(size), info.Size())
	}
	return location, nil
}

// PruneLocalBackups keeps the newest keep archives in the local
// backups folder and deletes older copies.
func PruneLocalBackups(dataDir string, keep int) error {
	if keep < 0 {
		return nil
	}
	entries, err := filepath.Glob(filepath.Join(dataDir, "backups", "oatara-backup-*.zip"))
	if err != nil {
		return err
	}
	sort.Strings(entries)
	for len(entries) > keep {
		if err := os.Remove(entries[0]); err != nil {
			return err
		}
		entries = entries[1:]
	}
	return nil
}

// StorageFolders lists known sync folders on this machine.
func StorageFolders(home string) []StorageFolder {
	join := func(parts ...string) string {
		all := append([]string{home}, parts...)
		return filepath.Join(all...)
	}
	isDir := func(p string) bool {
		info, err := os.Stat(p)
		return err == nil && info.IsDir()
	}
	var icloud string
	icloudMac := join("Library", "Mobile Documents", "com~apple~CloudDocs")
	if isDir(icloudMac) {
		icloud = icloudMac
	} else if isDir(join("iCloudDrive")) {
		icloud = join("iCloudDrive")
	}
	cloudRoot := func(prefix string) string {
		entries, err := os.ReadDir(join("Library", "CloudStorage"))
		if err != nil {
			return ""
		}
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), prefix) {
				return filepath.Join(join("Library", "CloudStorage"), entry.Name())
			}
		}
		return ""
	}
	existingOr := func(first, fallback string) string {
		if first != "" && isDir(first) {
			return first
		}
		candidate := join(fallback)
		if isDir(candidate) {
			return candidate
		}
		return ""
	}
	folder := func(id, label, root string) StorageFolder {
		p := ""
		if root != "" {
			p = filepath.Join(root, "Oatara")
		}
		return StorageFolder{ID: id, Label: label, Path: p, Available: root != "" && isDir(root)}
	}
	return []StorageFolder{
		folder("icloud", "iCloud Drive", icloud),
		folder("google-drive", "Google Drive", existingOr(cloudRoot("GoogleDrive-"), "Google Drive")),
		folder("dropbox", "Dropbox", existingOr(cloudRoot("Dropbox"), "Dropbox")),
		folder("onedrive", "OneDrive", existingOr(cloudRoot("OneDrive-"), "OneDrive")),
		folder("box", "Box", existingOr(cloudRoot("Box-Box"), "Box")),
		folder("nextcloud", "Nextcloud", existingOr("", "Nextcloud")),
		folder("pcloud", "pCloud", existingOr("", "pCloud Drive")),
	}
}
