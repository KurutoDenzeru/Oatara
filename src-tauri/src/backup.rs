//! Manual backups: a zip archive of the library, uploaded where the user says.
//!
//! The archive holds `backup.json` and, when enabled, `audio/<meeting>.wav`.
//! Secrets stay on this Mac; they are never written into the archive.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use argon2::password_hash::SaltString;
use argon2::{Argon2, Params, PasswordHasher};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Key, Nonce};
use chrono::Utc;
use hmac::{Hmac, KeyInit as HmacKeyInit, Mac};
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, USER_AGENT};
use reqwest::{Method, StatusCode, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{Error, Result};
use crate::settings::{BackupDestination, BackupSettings};
use crate::store::{BackupData, ImportOutcome, Store};

const BACKUP_FORMAT: u32 = 1;
const ARCHIVE_JSON: &str = "backup.json";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(600);
const ENCRYPTED_NAME: &str = "backup.json.enc";

/// Derive a 32-byte key from a passphrase with Argon2id.
fn derive_key(passphrase: &str, salt: &str) -> Result<Vec<u8>> {
    let params =
        Params::new(65536, 3, 1, Some(32)).map_err(|error| Error::Invalid(error.to_string()))?;
    let argon = Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params);
    let salt = SaltString::b64_encode(salt.as_bytes())
        .map_err(|error| Error::Invalid(error.to_string()))?;
    let hash = argon
        .hash_password(passphrase.as_bytes(), &salt)
        .map_err(|error| Error::Invalid(error.to_string()))?;
    Ok(hash.hash.unwrap().as_bytes().to_vec())
}

/// Encrypt plaintext with ChaCha20-Poly1305. Output is nonce || ciphertext.
/// The nonce is random per archive via the system RNG.
fn encrypt_bytes(passphrase: &str, salt: &str, plaintext: &[u8]) -> Result<Vec<u8>> {
    use rand_core::RngCore;
    let key_bytes = derive_key(passphrase, salt)?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(&key_bytes));
    let mut nonce_bytes = [0u8; 12];
    rand_core::OsRng.fill_bytes(&mut nonce_bytes);
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
        .map_err(|_| Error::Invalid("Backup encryption failed".into()))?;
    let mut out = Vec::with_capacity(12 + ciphertext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// Decrypt bytes from `encrypt_bytes`. Format is nonce || ciphertext.
fn decrypt_bytes(passphrase: &str, salt: &str, data: &[u8]) -> Result<Vec<u8>> {
    if data.len() < 12 {
        return Err(Error::Invalid(
            "That backup is not encrypted correctly".into(),
        ));
    }
    let key_bytes = derive_key(passphrase, salt)?;
    let cipher = ChaCha20Poly1305::new(Key::from_slice(&key_bytes));
    cipher
        .decrypt(Nonce::from_slice(&data[..12]), &data[12..])
        .map_err(|_| Error::Invalid("Wrong backup passphrase".into()))
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveFile {
    format: u32,
    app: String,
    created_at: String,
    #[serde(flatten)]
    data: BackupData,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub destination: String,
    pub location: String,
    pub bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupFolder {
    pub id: String,
    pub label: String,
    pub path: String,
    pub available: bool,
}

fn zip_error(error: impl std::fmt::Display) -> Error {
    Error::Invalid(format!("Backup archive: {error}"))
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .build()?)
}

fn http_error(context: &str, status: StatusCode, detail: String) -> Error {
    Error::Network(format!(
        "{context} answered HTTP {status}: {}",
        detail.chars().take(300).collect::<String>()
    ))
}

fn archive_name() -> String {
    format!("muesli-backup-{}.zip", Utc::now().format("%Y%m%d-%H%M%S"))
}

/// Write the library to a zip in the app data folder.
pub fn create_archive(
    data: &BackupData,
    include_audio: bool,
    meetings_root: &Path,
    data_dir: &Path,
    passphrase: Option<&str>,
) -> Result<(PathBuf, String)> {
    let backups = data_dir.join("backups");
    std::fs::create_dir_all(&backups)?;
    let name = archive_name();
    let path = backups.join(&name);
    let created_at = Utc::now().to_rfc3339();

    let file = File::create(&path)?;
    let mut zip = ZipWriter::new(file);
    let json = serde_json::to_vec_pretty(&ArchiveFile {
        format: BACKUP_FORMAT,
        app: "Muesli".into(),
        created_at: created_at.clone(),
        data: data.clone(),
    })?;
    let secret = passphrase.filter(|value| !value.is_empty());
    let salt = format!("muesli-backup-{}", created_at);
    if let Some(secret) = secret {
        let encrypted = encrypt_bytes(secret, &salt, &json)?;
        zip.start_file(
            ENCRYPTED_NAME,
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )
        .map_err(zip_error)?;
        zip.write_all(&encrypted)?;
        zip.start_file(
            "backup.salt",
            SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
        )
        .map_err(zip_error)?;
        zip.write_all(salt.as_bytes())?;
    } else {
        zip.start_file(
            ARCHIVE_JSON,
            SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
        )
        .map_err(zip_error)?;
        zip.write_all(&json)?;
    }

    if include_audio {
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        for meeting in &data.meetings {
            let audio = meetings_root.join(&meeting.id).join("mixed.wav");
            if !audio.is_file() {
                continue;
            }
            if let Some(secret) = secret {
                let wav = std::fs::read(&audio)?;
                let encrypted = encrypt_bytes(secret, &salt, &wav)?;
                zip.start_file(format!("audio/{}.wav.enc", meeting.id), stored)
                    .map_err(zip_error)?;
                zip.write_all(&encrypted)?;
            } else {
                zip.start_file(format!("audio/{}.wav", meeting.id), stored)
                    .map_err(zip_error)?;
                let mut source = File::open(&audio)?;
                std::io::copy(&mut source, &mut zip)?;
            }
        }
    }

    zip.finish().map_err(zip_error)?;
    Ok((path, created_at))
}

/// Read a backup and add meetings that do not exist yet.
pub fn restore_archive(
    store: &Store,
    meetings_root: &Path,
    path: &Path,
    passphrase: Option<&str>,
) -> Result<ImportOutcome> {
    let file = File::open(path)?;
    let mut zip = ZipArchive::new(file).map_err(zip_error)?;
    let plain: Vec<u8> = if zip.by_name(ENCRYPTED_NAME).is_ok() {
        unzip_member(&mut zip, ENCRYPTED_NAME)
            .map_err(|_| Error::Invalid("That file is not a Muesli backup".into()))?
    } else {
        unzip_member(&mut zip, ARCHIVE_JSON)
            .map_err(|_| Error::Invalid("That file is not a Muesli backup".into()))?
    };
    let encrypted_backup = zip.by_name(ENCRYPTED_NAME).is_ok();
    let secret = if encrypted_backup {
        Some(
            passphrase
                .filter(|value| !value.is_empty())
                .ok_or_else(|| Error::Invalid("That backup needs a passphrase".into()))?,
        )
    } else {
        None
    };
    let salt = if encrypted_backup {
        salt_from_archive(&mut zip)?
    } else {
        String::new()
    };
    let raw = if let Some(secret) = secret {
        decrypt_bytes(secret, &salt, &plain)?
    } else {
        plain
    };
    let archive: ArchiveFile = serde_json::from_slice(&raw)?;
    if archive.format > BACKUP_FORMAT {
        return Err(Error::Invalid(
            "This backup was made by a newer Muesli version".into(),
        ));
    }
    let outcome = store.import_backup(&archive.data, meetings_root)?;
    for id in &outcome.imported_ids {
        if Uuid::parse_str(id).is_err() {
            continue;
        }
        let dir = meetings_root.join(id);
        std::fs::create_dir_all(&dir)?;
        let mut target = File::create(dir.join("mixed.wav"))?;
        if let Some(secret) = secret {
            let enc_name = format!("audio/{id}.wav.enc");
            let Ok(bytes) = unzip_member(&mut zip, &enc_name) else {
                continue;
            };
            let wav = decrypt_bytes(secret, &salt, &bytes)?;
            target.write_all(&wav)?;
        } else {
            let name = format!("audio/{id}.wav");
            let Ok(mut entry) = zip.by_name(&name) else {
                continue;
            };
            std::io::copy(&mut entry, &mut target)?;
        }
    }
    Ok(outcome)
}

const SALT_NAME: &str = "backup.salt";

/// Read the salt stored beside the encrypted payload.
fn salt_from_archive(zip: &mut ZipArchive<File>) -> Result<String> {
    let mut entry = zip
        .by_name(SALT_NAME)
        .map_err(|_| Error::Invalid("That backup is missing its salt".into()))?;
    let mut text = String::new();
    entry.read_to_string(&mut text)?;
    Ok(text.trim().to_string())
}

/// Read one zip member fully. The entry drops before any other borrow.
fn unzip_member(zip: &mut ZipArchive<File>, name: &str) -> Result<Vec<u8>> {
    let mut entry = zip
        .by_name(name)
        .map_err(|_| Error::Invalid("That file is not a Muesli backup".into()))?;
    let mut out = Vec::new();
    entry.read_to_end(&mut out)?;
    Ok(out)
}

/// Remove a meeting folder only when it resolves inside the meetings root.
/// Returns false when the folder is missing, is the root, or points outside.
pub fn remove_meeting_dir(root: &Path, dir: &Path) -> Result<bool> {
    if !dir.exists() {
        return Ok(false);
    }
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let target = dir.canonicalize()?;
    if target == root || !target.starts_with(&root) {
        return Ok(false);
    }
    std::fs::remove_dir_all(&target)?;
    Ok(true)
}

/// Upload an archive to the configured destination.
pub async fn upload(
    settings: &BackupSettings,
    archive: &Path,
    name: &str,
    created_at: &str,
) -> Result<BackupResult> {
    let bytes = std::fs::metadata(archive)?.len();
    let (destination, location) = match settings.destination {
        BackupDestination::Folder => {
            let folder = settings.folder.trim();
            if folder.is_empty() {
                return Err(Error::Invalid("Choose a backup folder first".into()));
            }
            let dir = Path::new(folder);
            std::fs::create_dir_all(dir)?;
            let target = dir.join(name);
            std::fs::copy(archive, &target)?;
            ("folder".to_string(), target.to_string_lossy().into_owned())
        }
        BackupDestination::Webdav => (
            "webdav".to_string(),
            put_webdav(settings, archive, name).await?,
        ),
        BackupDestination::S3 => ("s3".to_string(), put_s3(settings, archive, name).await?),
        BackupDestination::Github => (
            "github".to_string(),
            put_github(settings, archive, name).await?,
        ),
    };

    Ok(BackupResult {
        destination,
        location,
        bytes,
        created_at: created_at.to_string(),
    })
}

fn webdav_parts(path: &str) -> Vec<&str> {
    path.split('/')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect()
}

async fn put_webdav(settings: &BackupSettings, archive: &Path, name: &str) -> Result<String> {
    let base = settings.webdav_url.trim();
    if base.is_empty() {
        return Err(Error::Invalid("Set a WebDAV server URL first".into()));
    }
    let base_url = Url::parse(base).map_err(|error| Error::Invalid(error.to_string()))?;
    let parts = webdav_parts(&settings.webdav_path);
    let http = client()?;
    let auth = |request: reqwest::RequestBuilder| {
        if settings.webdav_username.trim().is_empty() {
            request
        } else {
            request.basic_auth(
                settings.webdav_username.trim(),
                Some(settings.webdav_password.as_str()),
            )
        }
    };

    // Create each folder level. Existing collections answer 405.
    for depth in 1..=parts.len() {
        let mut folder = base_url.clone();
        {
            let mut segments = folder
                .path_segments_mut()
                .map_err(|_| Error::Invalid("WebDAV URL cannot be a base URL".into()))?;
            for part in &parts[..depth] {
                segments.push(part);
            }
        }
        let response =
            auth(http.request(Method::from_bytes(b"MKCOL").expect("valid method"), folder))
                .send()
                .await?;
        if !(response.status().is_success() || response.status() == StatusCode::METHOD_NOT_ALLOWED)
        {
            let status = response.status();
            let detail = response.text().await.unwrap_or_default();
            return Err(http_error("WebDAV folder", status, detail));
        }
    }

    let mut target = base_url;
    {
        let mut segments = target
            .path_segments_mut()
            .map_err(|_| Error::Invalid("WebDAV URL cannot be a base URL".into()))?;
        for part in &parts {
            segments.push(part);
        }
        segments.push(name);
    }

    let body = std::fs::read(archive)?;
    let response = auth(http.put(target.clone()))
        .header(CONTENT_TYPE, "application/zip")
        .body(body)
        .send()
        .await?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(http_error("WebDAV upload", status, detail));
    }
    Ok(target.to_string())
}

// MARK: S3

#[derive(Debug)]
#[allow(dead_code)] // Canonical pieces are asserted by the SigV4 test.
struct SignedRequest {
    canonical_request: String,
    string_to_sign: String,
    authorization: String,
}

/// SigV4 for S3. `headers` excludes host, which this function adds.
#[allow(clippy::too_many_arguments)]
fn sign_v4(
    method: &str,
    host: &str,
    canonical_uri: &str,
    headers: &[(String, String)],
    payload_hash: &str,
    region: &str,
    access_key: &str,
    secret: &str,
    amz_date: &str,
) -> SignedRequest {
    let mut canonical: Vec<(String, String)> = headers
        .iter()
        .map(|(key, value)| (key.to_ascii_lowercase(), value.trim().to_string()))
        .collect();
    canonical.push(("host".into(), host.to_string()));
    canonical.sort_by(|a, b| a.0.cmp(&b.0));

    let canonical_headers: String = canonical
        .iter()
        .map(|(key, value)| format!("{key}:{value}\n"))
        .collect();
    let signed_headers = canonical
        .iter()
        .map(|(key, _)| key.as_str())
        .collect::<Vec<_>>()
        .join(";");
    let canonical_request = format!(
        "{method}\n{canonical_uri}\n\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let date = &amz_date[..8];
    let scope = format!("{date}/{region}/s3/aws4_request");
    let request_hash = hex::encode(Sha256::digest(canonical_request.as_bytes()));
    let string_to_sign = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{request_hash}");

    let mut mac =
        Hmac::<Sha256>::new_from_slice(format!("AWS4{secret}").as_bytes()).expect("HMAC key");
    mac.update(date.as_bytes());
    let date_key = mac.finalize().into_bytes();
    let mut mac = Hmac::<Sha256>::new_from_slice(&date_key).expect("HMAC key");
    mac.update(region.as_bytes());
    let region_key = mac.finalize().into_bytes();
    let mut mac = Hmac::<Sha256>::new_from_slice(&region_key).expect("HMAC key");
    mac.update(b"s3");
    let service_key = mac.finalize().into_bytes();
    let mut mac = Hmac::<Sha256>::new_from_slice(&service_key).expect("HMAC key");
    mac.update(b"aws4_request");
    let signing_key = mac.finalize().into_bytes();
    let mut mac = Hmac::<Sha256>::new_from_slice(&signing_key).expect("HMAC key");
    mac.update(string_to_sign.as_bytes());
    let signature = hex::encode(mac.finalize().into_bytes());

    SignedRequest {
        canonical_request,
        string_to_sign,
        authorization: format!(
            "AWS4-HMAC-SHA256 Credential={access_key}/{scope},SignedHeaders={signed_headers},Signature={signature}"
        ),
    }
}

fn s3_endpoint(settings: &BackupSettings) -> String {
    let configured = settings.s3_endpoint.trim().trim_end_matches('/');
    if !configured.is_empty() && configured != "https://s3.amazonaws.com" {
        return configured.to_string();
    }
    if settings.s3_region.trim() == "us-east-1" {
        "https://s3.amazonaws.com".into()
    } else {
        format!("https://s3.{}.amazonaws.com", settings.s3_region.trim())
    }
}

fn host_header(url: &Url) -> Result<String> {
    let host = url
        .host_str()
        .ok_or_else(|| Error::Invalid("S3 endpoint has no host".into()))?;
    Ok(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    })
}

fn s3_url(settings: &BackupSettings, name: &str) -> Result<Url> {
    let bucket = settings.s3_bucket.trim();
    if bucket.is_empty() {
        return Err(Error::Invalid("Set an S3 bucket first".into()));
    }
    let key = format!("{}/{}", settings.s3_prefix.trim().trim_matches('/'), name);
    let key = key.trim_matches('/');

    let mut url = Url::parse(&s3_endpoint(settings))
        .map_err(|error| Error::Invalid(format!("S3 endpoint: {error}")))?;
    let endpoint_host = url.host_str().unwrap_or_default().to_string();
    let local_endpoint = endpoint_host == "localhost"
        || endpoint_host
            .chars()
            .all(|value| value.is_ascii_digit() || value == '.');
    let path_style = settings.s3_path_style || bucket.contains('.') || local_endpoint;

    if !path_style {
        let virtual_host = format!("{bucket}.{endpoint_host}");
        url.set_host(Some(&virtual_host))
            .map_err(|_| Error::Invalid("S3 bucket name cannot be a host".into()))?;
    }

    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| Error::Invalid("S3 endpoint cannot be a base URL".into()))?;
        segments.clear();
        if path_style {
            segments.push(bucket);
        }
        for part in key.split('/').filter(|part| !part.is_empty()) {
            segments.push(part);
        }
    }
    Ok(url)
}

async fn put_s3(settings: &BackupSettings, archive: &Path, name: &str) -> Result<String> {
    if settings.s3_access_key.trim().is_empty() || settings.s3_secret.is_empty() {
        return Err(Error::Invalid("Set the S3 access key and secret".into()));
    }
    let url = s3_url(settings, name)?;
    let payload = std::fs::read(archive)?;
    let payload_hash = hex::encode(Sha256::digest(&payload));
    let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let host = host_header(&url)?;
    let signed = sign_v4(
        "PUT",
        &host,
        url.path(),
        &[
            ("x-amz-content-sha256".into(), payload_hash.clone()),
            ("x-amz-date".into(), amz_date.clone()),
        ],
        &payload_hash,
        settings.s3_region.trim(),
        settings.s3_access_key.trim(),
        &settings.s3_secret,
        &amz_date,
    );

    let response = client()?
        .put(url.clone())
        .header("x-amz-content-sha256", &payload_hash)
        .header("x-amz-date", &amz_date)
        .header(AUTHORIZATION, signed.authorization)
        .body(payload)
        .send()
        .await?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(http_error("S3 upload", status, detail));
    }
    Ok(url.to_string())
}

// MARK: GitHub

async fn put_github(settings: &BackupSettings, archive: &Path, name: &str) -> Result<String> {
    let owner = settings.github_owner.trim();
    let repo = settings.github_repo.trim();
    let token = settings.github_token.trim();
    if owner.is_empty() || repo.is_empty() || token.is_empty() {
        return Err(Error::Invalid(
            "Set the GitHub owner, repository, and token".into(),
        ));
    }

    let mut url = Url::parse(&format!(
        "https://api.github.com/repos/{owner}/{repo}/contents"
    ))
    .map_err(|error| Error::Invalid(error.to_string()))?;
    let remote = format!("{}/{}", settings.github_path.trim().trim_matches('/'), name);
    {
        let mut segments = url
            .path_segments_mut()
            .map_err(|_| Error::Invalid("GitHub path is invalid".into()))?;
        for part in remote.split('/').filter(|part| !part.is_empty()) {
            segments.push(part);
        }
    }

    let http = client()?;
    let headers = |request: reqwest::RequestBuilder| {
        request
            .header(USER_AGENT, "Muesli")
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .bearer_auth(token)
    };

    let existing = headers(http.get(url.clone())).send().await?;
    let sha = match existing.status() {
        StatusCode::OK => {
            let body: serde_json::Value = existing.json().await?;
            body.get("sha")
                .and_then(|value| value.as_str())
                .map(str::to_string)
        }
        StatusCode::NOT_FOUND => None,
        status => {
            let detail = existing.text().await.unwrap_or_default();
            return Err(http_error("GitHub", status, detail));
        }
    };

    let payload = std::fs::read(archive)?;
    let mut body = serde_json::json!({
        "message": format!("Muesli backup {name}"),
        "content": BASE64.encode(&payload),
    });
    if !settings.github_branch.trim().is_empty() {
        body["branch"] = serde_json::Value::String(settings.github_branch.trim().into());
    }
    if let Some(sha) = sha {
        body["sha"] = serde_json::Value::String(sha);
    }

    let response = headers(http.put(url)).json(&body).send().await?;
    if !response.status().is_success() {
        let status = response.status();
        let detail = response.text().await.unwrap_or_default();
        return Err(http_error("GitHub upload", status, detail));
    }
    let value: serde_json::Value = response.json().await?;
    Ok(value
        .get("content")
        .and_then(|content| content.get("html_url"))
        .and_then(|url| url.as_str())
        .unwrap_or("GitHub backup uploaded")
        .to_string())
}

// MARK: Folders

fn folder(id: &str, label: &str, root: Option<PathBuf>) -> BackupFolder {
    let available = root.as_ref().is_some_and(|path| path.is_dir());
    BackupFolder {
        id: id.to_string(),
        label: label.to_string(),
        path: root
            .map(|path| path.join("Muesli").to_string_lossy().into_owned())
            .unwrap_or_default(),
        available,
    }
}

fn cloud_root(home: &Path, prefix: &str) -> Option<PathBuf> {
    let entries = std::fs::read_dir(home.join("Library/CloudStorage")).ok()?;
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(prefix) {
            return Some(entry.path());
        }
    }
    None
}

fn existing_or(home: &Path, first: Option<PathBuf>, fallback: &str) -> Option<PathBuf> {
    if let Some(path) = first.filter(|path| path.is_dir()) {
        return Some(path);
    }
    let path = home.join(fallback);
    path.is_dir().then_some(path)
}

/// Known sync folders on this machine. Missing services are still listed.
pub fn storage_folders(home: &Path) -> Vec<BackupFolder> {
    let icloud_mac = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    let icloud = if icloud_mac.is_dir() {
        Some(icloud_mac)
    } else {
        let windows = home.join("iCloudDrive");
        windows.is_dir().then_some(windows)
    };
    let google = existing_or(home, cloud_root(home, "GoogleDrive-"), "Google Drive");
    let dropbox = existing_or(home, cloud_root(home, "Dropbox"), "Dropbox");
    let onedrive = existing_or(home, cloud_root(home, "OneDrive-"), "OneDrive");
    let boxed = existing_or(home, cloud_root(home, "Box-Box"), "Box");
    let nextcloud = existing_or(home, None, "Nextcloud");
    let pcloud = existing_or(home, None, "pCloud Drive");

    vec![
        folder("icloud", "iCloud Drive", icloud),
        folder("google-drive", "Google Drive", google),
        folder("dropbox", "Dropbox", dropbox),
        folder("onedrive", "OneDrive", onedrive),
        folder("box", "Box", boxed),
        folder("nextcloud", "Nextcloud", nextcloud),
        folder("pcloud", "pCloud", pcloud),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{
        BackupFolder, BackupItem, BackupMeeting, NewItem, NewMeeting, TranscriptSegment,
    };
    use std::collections::BTreeMap;

    #[test]
    fn matches_the_aws_sigv4_put_example() {
        let body_hash = "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072";
        let signed = sign_v4(
            "PUT",
            "examplebucket.s3.amazonaws.com",
            "/test%24file.text",
            &[
                ("date".into(), "Fri, 24 May 2013 00:00:00 GMT".to_string()),
                ("x-amz-content-sha256".into(), body_hash.into()),
                ("x-amz-date".into(), "20130524T000000Z".into()),
                ("x-amz-storage-class".into(), "REDUCED_REDUNDANCY".into()),
            ],
            body_hash,
            "us-east-1",
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "20130524T000000Z",
        );
        assert!(signed
            .canonical_request
            .starts_with("PUT\n/test%24file.text\n\n"));
        assert!(signed
            .string_to_sign
            .contains("9e0e90d9c76de8fa5b200d8c849cd5b8dc7a3be3951ddb7f6a76b4158342019d"));
        assert!(signed.authorization.ends_with(
            "Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd"
        ));
    }

    fn sample_data() -> BackupData {
        BackupData {
            folders: vec![BackupFolder {
                id: "6f6a0b1e-0000-4000-8000-000000000001".into(),
                name: "Customers".into(),
                color: "#8aa891".into(),
                sort_order: 0,
                parent_id: None,
            }],
            meetings: vec![BackupMeeting {
                id: "6f6a0b1e-0000-4000-8000-000000000002".into(),
                folder_id: Some("6f6a0b1e-0000-4000-8000-000000000001".into()),
                title: "Design review".into(),
                started_at: "2026-01-10T10:00:00Z".into(),
                ended_at: Some("2026-01-10T10:30:00Z".into()),
                duration_ms: 1_800_000,
                language: "en".into(),
                model: Some("parakeet".into()),
                status: "ready".into(),
                summary: Some("We shipped.".into()),
                error: None,
                app: Some("Zoom".into()),
                user_notes: "Ask legal.".into(),
                speakers: BTreeMap::from([("Speaker 1".into(), "Ana".into())]),
                segments: vec![TranscriptSegment {
                    index: 0,
                    start_ms: 0,
                    end_ms: 1_000,
                    speaker: "Speaker 1".into(),
                    text: "Hello".into(),
                }],
                items: vec![BackupItem {
                    kind: "action".into(),
                    text: "Write docs".into(),
                    owner: Some("Ana".into()),
                    quote: None,
                    done: true,
                }],
            }],
        }
    }

    const ID: &str = "6f6a0b1e-7b2c-4d3e-8f90-1a2b3c4d5e6f";

    #[test]
    fn archives_and_restores_a_library() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        store
            .insert_meeting(&NewMeeting {
                id: ID.into(),
                title: "Design review".into(),
                started_at: "2026-01-10T10:00:00Z".into(),
                language: "en".into(),
                dir: dir
                    .path()
                    .join("meetings")
                    .join(ID)
                    .to_string_lossy()
                    .into_owned(),
                app: Some("Zoom".into()),
            })
            .unwrap();
        store
            .replace_segments(
                ID,
                &[TranscriptSegment {
                    index: 0,
                    start_ms: 0,
                    end_ms: 1_000,
                    speaker: "Speaker 1".into(),
                    text: "Hello".into(),
                }],
            )
            .unwrap();
        store
            .replace_items(
                ID,
                &[NewItem {
                    kind: "action".into(),
                    text: "Write docs".into(),
                    owner: Some("Ana".into()),
                    quote: None,
                }],
            )
            .unwrap();
        store.set_summary(ID, "We shipped.").unwrap();
        let folder = store.create_folder("Customers", "", None).unwrap();
        store.set_folder(ID, Some(&folder.id)).unwrap();

        let data = store.export_backup().unwrap();
        assert_eq!(data.folders.len(), 1);
        let (archive, _) = create_archive(&data, false, dir.path(), dir.path(), None).unwrap();
        let restored = Store::in_memory().unwrap();
        let outcome = restore_archive(
            &restored,
            dir.path().join("meetings").as_path(),
            &archive,
            None,
        )
        .unwrap();
        assert_eq!(outcome.imported, 1);
        let detail = restored.detail(ID).unwrap();
        assert_eq!(detail.summary.as_deref(), Some("We shipped."));
        assert_eq!(detail.segments.len(), 1);
        assert_eq!(detail.items.len(), 1);
        assert_eq!(detail.folder_id.as_deref(), Some(folder.id.as_str()));
        assert_eq!(restored.list_folders().unwrap()[0].name, "Customers");

        // A second restore leaves the existing meeting alone.
        let again = restore_archive(
            &restored,
            dir.path().join("meetings").as_path(),
            &archive,
            None,
        )
        .unwrap();
        assert_eq!(again.imported, 0);
        assert_eq!(again.skipped, 1);
    }

    #[test]
    fn rejects_unsafe_meeting_ids_in_restores() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = sample_data();
        data.meetings[0].id = "../../escape".into();
        let (archive, _) = create_archive(&data, false, dir.path(), dir.path(), None).unwrap();

        let store = Store::in_memory().unwrap();
        let error =
            restore_archive(&store, &dir.path().join("meetings"), &archive, None).unwrap_err();
        assert!(error.to_string().contains("invalid meeting id"));
        assert!(store.list_meetings("", None).unwrap().is_empty());
        assert!(!dir.path().join("escape").exists());
    }

    #[test]
    fn rejects_unsafe_folder_ids_in_restores() {
        let dir = tempfile::tempdir().unwrap();
        let mut data = sample_data();
        data.folders[0].id = "../../escape".into();
        let (archive, _) = create_archive(&data, false, dir.path(), dir.path(), None).unwrap();

        let store = Store::in_memory().unwrap();
        let error =
            restore_archive(&store, &dir.path().join("meetings"), &archive, None).unwrap_err();
        assert!(error.to_string().contains("invalid folder id"));
        assert!(store.list_folders().unwrap().is_empty());
        assert!(store.list_meetings("", None).unwrap().is_empty());
    }

    #[test]
    fn removes_only_folders_inside_the_meetings_root() {
        let root = tempfile::tempdir().unwrap();
        let inside = root.path().join("meeting");
        std::fs::create_dir_all(&inside).unwrap();
        std::fs::write(inside.join("mixed.wav"), b"x").unwrap();
        assert!(remove_meeting_dir(root.path(), &inside).unwrap());
        assert!(!inside.exists());

        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("keep"), b"x").unwrap();
        assert!(!remove_meeting_dir(root.path(), outside.path()).unwrap());
        assert!(outside.path().exists());
        assert!(!remove_meeting_dir(root.path(), root.path()).unwrap());
        assert!(root.path().exists());
    }

    #[test]
    fn lists_missing_storage_services() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(home.path().join("Dropbox")).unwrap();
        let folders = storage_folders(home.path());
        assert!(folders
            .iter()
            .any(|entry| entry.id == "dropbox" && entry.available));
        assert!(folders
            .iter()
            .any(|entry| entry.id == "icloud" && !entry.available));
    }

    #[test]
    fn s3_urls_use_path_style_for_local_endpoints() {
        let settings = BackupSettings {
            s3_endpoint: "http://127.0.0.1:9000".into(),
            s3_bucket: "meets".into(),
            s3_region: "us-east-1".into(),
            s3_access_key: "key".into(),
            s3_secret: "secret".into(),
            s3_prefix: "backups".into(),
            ..BackupSettings::default()
        };
        let url = s3_url(&settings, "a.zip").unwrap();
        assert_eq!(url.as_str(), "http://127.0.0.1:9000/meets/backups/a.zip");
    }
}
