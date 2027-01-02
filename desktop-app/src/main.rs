#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use reqwest::Client;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, SystemTime},
    io::{Read, Write},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::AsyncWriteExt, time::sleep};

const LLAMA_PORT: u16 = 39282;
const QWEN3_PORT: u16 = 39283;
fn port_for(id: &str) -> Result<u16, String> {
    match id { "qwen3-0.6b" => Ok(QWEN3_PORT), _ => Err("النموذج غير معروف".into()) }
}

#[derive(Clone, Serialize)]
struct ModelInfo {
    id: &'static str,
    name: &'static str,
    filename: &'static str,
    bytes: u64,
    license: &'static str,
    downloaded: bool,
    active: bool,
}

struct ModelSpec {
    id: &'static str,
    name: &'static str,
    filename: &'static str,
    bytes: u64,
    repo: &'static str,
    revision: &'static str,
    license: &'static str,
    sha256: Option<&'static str>,
}

const MODELS: [ModelSpec; 1] = [
    ModelSpec {
        id: "qwen3-0.6b",
        name: "Unsloth Qwen3 0.6B Instruct",
        filename: "Qwen3-0.6B-Q4_K_M.gguf",
        bytes: 396_704_672,
        repo: "unsloth/Qwen3-0.6B-GGUF",
        revision: "060ae942940c11394cfb1a7313ddcb92c2c4db11",
        license: "Apache-2.0",
        sha256: Some("dd4750858c52f1c040e9ff4f54ba9365e11e8e81021abffd9b9c02646cf334d7"),
    },
];

#[derive(Default)]
struct RuntimeState {
    children: Mutex<HashMap<String, Child>>,
    // Cache integrity checks only while the file's size and modification time stay unchanged.
    verified_models: Mutex<HashMap<String, (u64, SystemTime)>>,
}

#[derive(Clone, Serialize, Deserialize)]
struct ChatSettings {
    temperature: f32,
    max_tokens: u32,
    context_messages: u32,
    threads: u32,
}
impl Default for ChatSettings {
    fn default() -> Self { Self { temperature: 0.7, max_tokens: 384, context_messages: 12, threads: 2 } }
}

#[derive(Serialize, Deserialize)]
struct ConversationBackupItem {
    id: String,
    title: String,
    #[serde(default)]
    pinned: bool,
    messages: Vec<ConversationBackupMessage>,
}
#[derive(Serialize, Deserialize)]
struct ConversationBackupMessage { role: String, content: String }
#[derive(Serialize, Deserialize)]
struct ConversationBackup {
    format: String,
    version: u32,
    conversations: Vec<ConversationBackupItem>,
}

#[derive(Serialize)]
struct ChatReply {
    text: String,
    model: String,
}

#[derive(Serialize)]
struct ConversationInfo {
    id: String,
    title: String,
    updated_at: String,
    message_count: i64,
    archived: bool,
    pinned: bool,
}

#[derive(Serialize)]
struct LocalMessage {
    role: String,
    content: String,
}

#[derive(Serialize)]
struct MemoryItem { id: i64, content: String, source: String, created_at: String }

/// Deterministic guard applied at every memory write boundary. Prompt instructions alone
/// are not a security boundary: auto-extraction, manual edits and imports use this too.
fn is_sensitive_memory(value: &str) -> bool {
    let lower = value.to_lowercase();
    let markers = [
        "password", "passphrase", "api key", "api_key", "secret key", "private key",
        "access token", "refresh token", "bearer ", "client secret", "كلمة المرور",
        "كلمه المرور", "الرقم السري", "مفتاح api", "مفتاح سري", "مفتاح خاص",
        "رمز الدخول", "رمز التحقق", "كود التحقق", "رقم الهاتف", "رقم التليفون",
        "عنوان المنزل", "عنوان البيت", "بطاقة الائتمان", "رقم البطاقة",
        "diagnosis", "medical record", "medical condition", "تشخيص طبي", "سجل طبي",
    ];
    if markers.iter().any(|marker| lower.contains(marker)) {
        return true;
    }
    // Reject recognizable credential prefixes even when the user did not label them.
    let prefixes = ["sk-proj-", "sk-live-", "sk-", "ghp_", "github_pat_", "glpat-", "xoxb-", "xoxp-", "AIza", "-----begin private key-----", "eyj"];
    if prefixes.iter().any(|prefix| lower.contains(prefix)) {
        return true;
    }
    // Avoid persisting likely phone/card/account numbers embedded in a memory.
    let mut consecutive_digits = 0usize;
    for ch in value.chars() {
        if ch.is_ascii_digit() {
            consecutive_digits += 1;
            if consecutive_digits >= 10 { return true; }
        } else if !matches!(ch, ' ' | '-' | '+' | '(' | ')') {
            consecutive_digits = 0;
        }
    }
    false
}

#[derive(Serialize)]
struct ScheduledTask { id: i64, title: String, due_at: i64, repeat_seconds: i64, enabled: bool, last_fired: Option<i64> }

#[derive(Serialize)]
struct TaskNotification { id: i64, task_id: i64, title: String, fired_at: i64 }

#[derive(Serialize)]
struct ActivityEvent { id: i64, kind: String, title: String, detail: String, status: String, created_at: String }

#[derive(Deserialize)]
struct ScheduledTaskInput { title: String, due_at: i64, repeat_seconds: Option<i64>, enabled: Option<bool> }

#[derive(Deserialize)]
struct FeedbackInput {
    conversation_id: String,
    message_id: String,
    rating: i32,
    note: Option<String>,
}

fn app_dirs(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let models = base.join("models");
    fs::create_dir_all(&models).map_err(|e| e.to_string())?;
    Ok((base, models))
}

fn seed_offline_assets(app: &AppHandle) -> Result<(), String> {
    let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
    let (base, _models_dir) = app_dirs(app)?;
    // The chat model is intentionally not bundled. It is downloaded on demand into app data.
    let whisper_source = resource.join("binaries").join("whisper").join("ggml-tiny.bin");
    let whisper_destination = base.join("ggml-tiny.bin");
    let whisper_ready = whisper_destination.metadata().map(|m| m.len() > 50_000_000).unwrap_or(false);
    if !whisper_ready && whisper_source.metadata().map(|m| m.len() > 50_000_000).unwrap_or(false) {
        let temp = base.join("ggml-tiny.bin.seed");
        if whisper_destination.exists() { fs::remove_file(&whisper_destination).map_err(|e| format!("تعذر استبدال نموذج الاستماع المحلي: {e}"))?; }
        fs::copy(&whisper_source, &temp).map_err(|e| format!("تعذر تجهيز نموذج الاستماع المحلي: {e}"))?;
        fs::rename(&temp, &whisper_destination).map_err(|e| format!("تعذر تثبيت نموذج الاستماع المحلي: {e}"))?;
    }
    Ok(())
}

fn ensure_conversation_archive_column(conn: &Connection) -> Result<(), String> {
    let has_column: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('conversations') WHERE name='archived_at'",
        [], |row| row.get(0)
    ).map_err(|e| e.to_string())?;
    if has_column == 0 {
        conn.execute("ALTER TABLE conversations ADD COLUMN archived_at TEXT", [])
            .map_err(|e| format!("تعذر تحديث قاعدة المحادثات للأرشفة: {e}"))?;
    }
    Ok(())
}

fn ensure_conversation_pinned_column(conn: &Connection) -> Result<(), String> {
    let has_column: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('conversations') WHERE name='pinned'",
        [], |row| row.get(0)
    ).map_err(|e| e.to_string())?;
    if has_column == 0 {
        conn.execute("ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0", [])
            .map_err(|e| format!("تعذر تحديث قاعدة المحادثات لتمييز المحادثات: {e}"))?;
    }
    Ok(())
}

fn db(app: &AppHandle) -> Result<Connection, String> {
    let (base, _) = app_dirs(app)?;
    let conn = Connection::open(base.join("abanoubai-local.sqlite3")).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=FULL;\n         PRAGMA busy_timeout=5000;\n         PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS conversations(
           id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
           updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, archived_at TEXT
         );
         CREATE TABLE IF NOT EXISTS messages(
           id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL,
           role TEXT NOT NULL, content TEXT NOT NULL, model_id TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
           FOREIGN KEY(conversation_id) REFERENCES conversations(id)
         );
         CREATE TABLE IF NOT EXISTS memories(
           id INTEGER PRIMARY KEY AUTOINCREMENT, content TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user',
           created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS scheduled_tasks(
           id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, due_at INTEGER NOT NULL,
           repeat_seconds INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
           last_fired INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS task_notifications(
           id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, title TEXT NOT NULL,
           fired_at INTEGER NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0
         );
         CREATE TABLE IF NOT EXISTS activity_events(
           id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL,
           detail TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'info',
           created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS agent_tasks(
           id TEXT PRIMARY KEY, goal TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned',
           current_step INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '',
           created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
           updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS agent_task_steps(
           id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, step_index INTEGER NOT NULL,
           title TEXT NOT NULL, tool TEXT NOT NULL, input_json TEXT NOT NULL DEFAULT '{}',
           status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
           result TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
           started_at TEXT, finished_at TEXT,
           UNIQUE(task_id,step_index),
           FOREIGN KEY(task_id) REFERENCES agent_tasks(id) ON DELETE CASCADE
         );
         CREATE TABLE IF NOT EXISTS feedback(
           id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL, message_id TEXT NOT NULL,
           rating INTEGER NOT NULL, note TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS model_registry(
           id TEXT PRIMARY KEY, file_name TEXT NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT,
           revision TEXT NOT NULL DEFAULT '', installed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS sync_outbox(
           id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
           payload TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, synced_at TEXT
         );
         CREATE TABLE IF NOT EXISTS computer_roots(
           path TEXT PRIMARY KEY, label TEXT NOT NULL, approved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(content, tokenize='unicode61');"
    ).map_err(|e| e.to_string())?;
    ensure_conversation_archive_column(&conn)?;
    ensure_conversation_pinned_column(&conn)?;
    Ok(conn)
}

#[cfg(windows)]
fn sync_os_scheduled_task(id: i64, title: &str, due_at: i64, repeat_seconds: i64, enabled: bool) -> Result<(), String> {
    use std::process::Command;
    let name = format!("AbanoubAI-Local-{id}");
    let _ = Command::new("schtasks.exe").args(["/Delete", "/TN", &name, "/F"]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    if !enabled { return Ok(()); }
    if repeat_seconds != 0 && (repeat_seconds < 60 || repeat_seconds % 60 != 0) {
        return Err("تكرار مهام Windows يجب أن يكون بالدقائق الكاملة".into());
    }
    let output = Command::new("powershell.exe").args([
        "-NoProfile", "-NonInteractive", "-Command",
        &format!("[DateTimeOffset]::FromUnixTimeSeconds({due_at}).LocalDateTime.ToString('MM/dd/yyyy HH:mm')")
    ]).output().map_err(|e| format!("تعذر تجهيز موعد مهمة Windows: {e}"))?;
    if !output.status.success() { return Err("تعذر تحويل موعد المهمة إلى التوقيت المحلي".into()); }
    let date_time = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let mut parts = date_time.splitn(2, ' ');
    let date = parts.next().unwrap_or("");
    let time = parts.next().unwrap_or("");
    if date.is_empty() || time.is_empty() { return Err("صيغة موعد مهمة Windows غير صالحة".into()); }
    let safe_title = title.chars().filter(|c| !c.is_control() && *c != '"').take(120).collect::<String>();
    let action = format!("msg.exe * \"AbanoubAI reminder: {safe_title}\"");
    let mut args = vec!["/Create".to_string(), "/TN".into(), name, "/TR".into(), action, "/SD".into(), date.into(), "/ST".into(), time.into(), "/IT".into(), "/F".into()];
    if repeat_seconds == 0 {
        args.extend(["/SC".into(), "ONCE".into()]);
    } else {
        args.extend(["/SC".into(), "MINUTE".into(), "/MO".into(), (repeat_seconds / 60).to_string()]);
    }
    let result = Command::new("schtasks.exe").args(&args).output().map_err(|e| format!("تعذر تسجيل المهمة في Windows Task Scheduler: {e}"))?;
    if !result.status.success() {
        return Err(format!("رفض Windows Task Scheduler تسجيل المهمة: {}", String::from_utf8_lossy(&result.stderr).trim()));
    }
    Ok(())
}

#[cfg(not(windows))]
fn sync_os_scheduled_task(_id: i64, _title: &str, _due_at: i64, _repeat_seconds: i64, _enabled: bool) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn remove_os_scheduled_task(id: i64) {
    let _ = Command::new("schtasks.exe").args(["/Delete", "/TN", &format!("AbanoubAI-Local-{id}"), "/F"])
        .stdout(Stdio::null()).stderr(Stdio::null()).status();
}

#[cfg(not(windows))]
fn remove_os_scheduled_task(_id: i64) {}

fn spec(id: &str) -> Result<&'static ModelSpec, String> {
    MODELS.iter().find(|m| m.id == id).ok_or_else(|| "النموذج غير معروف".into())
}

fn model_path(models: &Path, model: &ModelSpec) -> PathBuf { models.join(model.filename) }

fn model_size_valid(actual: u64, expected: u64) -> bool {
    actual == expected
}

fn model_content_integrity_valid<R: Read>(mut source: R, expected_size: u64, expected_sha256: &str) -> std::io::Result<bool> {
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1024 * 1024];
    let mut total = 0u64;
    loop {
        let n = source.read(&mut buffer)?;
        if n == 0 { break; }
        total = total.saturating_add(n as u64);
        if total > expected_size { return Ok(false); }
        hasher.update(&buffer[..n]);
    }
    if total != expected_size { return Ok(false); }
    Ok(hex::encode(hasher.finalize()).eq_ignore_ascii_case(expected_sha256))
}

fn model_file_integrity_valid(path: &Path, model: &ModelSpec) -> bool {
    let Some(expected_sha256) = model.sha256 else { return false; };
    let Ok(metadata) = fs::metadata(path) else { return false; };
    if !model_size_valid(metadata.len(), model.bytes) { return false; }
    let Ok(source) = fs::File::open(path) else { return false; };
    model_content_integrity_valid(source, model.bytes, expected_sha256).unwrap_or(false)
}

fn model_file_fingerprint(path: &Path) -> Option<(u64, SystemTime)> {
    let metadata = fs::metadata(path).ok()?;
    Some((metadata.len(), metadata.modified().ok()?))
}

#[tauri::command]
fn list_models(app: AppHandle, state: State<'_, RuntimeState>) -> Result<Vec<ModelInfo>, String> {
    let (_, dir) = app_dirs(&app)?;
    let active = state.children.lock().map_err(|e| e.to_string())?.keys().cloned().collect::<Vec<_>>();
    let mut verified = state.verified_models.lock().map_err(|e| e.to_string())?;
    Ok(MODELS.iter().map(|m| {
        let path = model_path(&dir, m);
        let fingerprint = model_file_fingerprint(&path);
        let downloaded = match fingerprint {
            Some(ref current) if verified.get(m.id) == Some(current) => true,
            Some(current) if model_file_integrity_valid(&path, m) => { verified.insert(m.id.to_string(), current); true },
            _ => { verified.remove(m.id); false },
        };
        ModelInfo {
            id: m.id, name: m.name, filename: m.filename, bytes: m.bytes, license: m.license,
            downloaded,
            active: active.iter().any(|id| id == m.id),
        }
    }).collect())
}

fn content_range_start(value: &str) -> Option<u64> {
    let range = value.strip_prefix("bytes ")?;
    let (start, _) = range.split_once('-')?;
    start.parse().ok()
}

#[tauri::command]
async fn download_model(app: AppHandle, state: State<'_, RuntimeState>, id: String) -> Result<(), String> {
    let model = spec(&id)?;
    let (_, dir) = app_dirs(&app)?;
    let final_path = model_path(&dir, model);
    if model_file_integrity_valid(&final_path, model) {
        if let Some(fingerprint) = model_file_fingerprint(&final_path) {
            state.verified_models.lock().map_err(|e| e.to_string())?.insert(id.clone(), fingerprint);
        }
        return Ok(());
    }
    state.verified_models.lock().map_err(|e| e.to_string())?.remove(&id);

    // Keep a partial file between attempts. The pinned model revision makes Range retries deterministic.
    let temp = dir.join(format!("{}.download", model.filename));
    let mut received = temp.metadata().map(|m| m.len()).unwrap_or(0);
    if received > model.bytes {
        tokio::fs::remove_file(&temp).await.map_err(|e| format!("تعذر حذف تنزيل جزئي غير صالح: {e}"))?;
        received = 0;
    }

    if received < model.bytes {
        let url = format!("https://huggingface.co/{}/resolve/{}/{}?download=true", model.repo, model.revision, model.filename);
        let client = Client::builder().timeout(Duration::from_secs(60 * 60)).build().map_err(|e| e.to_string())?;
        let mut request = client.get(url);
        if received > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={received}-"));
        }
        let mut response = request.send().await.map_err(|e| format!("تعذر تنزيل النموذج: {e}. الجزء الذي تم تنزيله محفوظ ويمكن استكماله بالمحاولة التالية."))?;

        let append = if received > 0 && response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
            let range = response.headers().get(reqwest::header::CONTENT_RANGE)
                .and_then(|value| value.to_str().ok())
                .and_then(content_range_start);
            if range != Some(received) {
                return Err("خادم النماذج أعاد نطاقًا لا يطابق الجزء المحفوظ؛ لم نضم أي بيانات غير متحققة.".into());
            }
            true
        } else if response.status() == reqwest::StatusCode::OK {
            // Server ignored Range; safely restart this attempt from byte zero.
            received = 0;
            false
        } else if received == 0 && response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
            let range = response.headers().get(reqwest::header::CONTENT_RANGE)
                .and_then(|value| value.to_str().ok())
                .and_then(content_range_start);
            if range != Some(0) {
                return Err("خادم النماذج أعاد نطاق تنزيل غير متوقع.".into());
            }
            false
        } else {
            return Err(format!("خادم النماذج رفض استكمال التنزيل وأعاد الحالة {}. أعد المحاولة.", response.status()));
        };

        let mut options = tokio::fs::OpenOptions::new();
        options.create(true).write(true);
        if append { options.append(true); } else { options.truncate(true); }
        let mut file = options.open(&temp).await.map_err(|e| format!("تعذر فتح ملف النموذج المؤقت: {e}"))?;

        while let Some(chunk) = response.chunk().await.map_err(|e| format!("انقطع تنزيل النموذج: {e}. الجزء المكتمل محفوظ للاستكمال."))? {
            received += chunk.len() as u64;
            if received > model.bytes {
                return Err("حجم التنزيل تجاوز الحجم المتوقع؛ أوقفنا العملية ولم نعتمد الملف.".into());
            }
            file.write_all(&chunk).await.map_err(|e| format!("تعذرت كتابة جزء النموذج: {e}. يمكن استكمال التنزيل بالمحاولة التالية."))?;
            let pct = ((received as f64 / model.bytes as f64) * 100.0).floor() as u8;
            let _ = app.emit("model-download-progress", serde_json::json!({"id":id,"percent":pct,"received":received,"total":model.bytes}));
        }
        file.flush().await.map_err(|e| e.to_string())?;
        file.sync_all().await.map_err(|e| e.to_string())?;
    }

    let actual = temp.metadata().map_err(|e| format!("ملف التنزيل غير موجود: {e}"))?.len();
    if actual != model.bytes {
        return Err(format!("التنزيل غير مكتمل: {actual} من {} بايت. الجزء الحالي محفوظ؛ اضغط إعادة المحاولة لاستكماله.", model.bytes));
    }

    // Verify the complete temporary file before replacing the active model.
    let mut source = fs::File::open(&temp).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1024 * 1024];
    loop {
        let n = source.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        hasher.update(&buffer[..n]);
    }
    let digest = hex::encode(hasher.finalize());
    drop(source);
    if let Some(expected) = model.sha256 {
        if digest != expected {
            let _ = fs::remove_file(&temp);
            return Err("فشل التحقق من SHA-256 للنموذج؛ حُذف التنزيل غير المطابق. ابدأ تنزيلًا جديدًا.".into());
        }
    }

    if final_path.exists() { tokio::fs::remove_file(&final_path).await.map_err(|e| e.to_string())?; }
    tokio::fs::rename(&temp, &final_path).await.map_err(|e| e.to_string())?;
    let conn = db(&app)?;
    conn.execute("INSERT OR REPLACE INTO model_registry(id,file_name,bytes,sha256,revision) VALUES(?1,?2,?3,?4,?5)",
        params![model.id, model.filename, model.bytes, digest, model.revision]).map_err(|e| e.to_string())?;
    if let Some(fingerprint) = model_file_fingerprint(&final_path) {
        state.verified_models.lock().map_err(|e| e.to_string())?.insert(id, fingerprint);
    }
    Ok(())
}

fn stop_child(state: &RuntimeState) {
    if let Ok(mut children) = state.children.lock() {
        for (_, mut child) in children.drain() { let _ = child.kill(); let _ = child.wait(); }
    }
}

fn server_path(app: &AppHandle) -> Result<PathBuf, String> {
    let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
    let candidates = [resource.join("binaries").join("llama-server.exe"), resource.join("llama-server.exe")];
    candidates.into_iter().find(|p| p.exists()).ok_or_else(|| "محرك llama-server غير موجود داخل حزمة التطبيق".into())
}

async fn ensure_server(app: &AppHandle, state: &RuntimeState, id: &str) -> Result<(), String> {
    let model = spec(id)?;
    let port = port_for(id)?;
    let (_, dir) = app_dirs(app)?;
    let path = model_path(&dir, model);
    let running = {
        let mut children = state.children.lock().map_err(|e| e.to_string())?;
        let exited = children.get_mut(id)
            .map(|child| child.try_wait().map(|status| status.is_some()).unwrap_or(true))
            .unwrap_or(false);
        if exited { children.remove(id); }
        children.contains_key(id)
    };
    if !running {
        if !model_file_integrity_valid(&path, model) {
            if let Ok(mut verified) = state.verified_models.lock() { verified.remove(id); }
            return Err(format!("ملف نموذج {} غير مكتمل أو فشل التحقق من SHA-256. أعد تنزيل النموذج قبل تشغيله.", model.name));
        }
        if let Some(fingerprint) = model_file_fingerprint(&path) {
            state.verified_models.lock().map_err(|e| e.to_string())?.insert(id.to_string(), fingerprint);
        }
        let exe = server_path(app)?;
        let mut command = Command::new(exe);
        command.arg("--model").arg(&path).arg("--host").arg("127.0.0.1").arg("--port").arg(port.to_string())
            .arg("--ctx-size").arg("1024").arg("--threads").arg(get_chat_settings(app.clone())?.threads.to_string()).arg("--threads-batch").arg(get_chat_settings(app.clone())?.threads.to_string())
            .arg("--n-gpu-layers").arg("0").arg("--no-webui");
        if id == "qwen3-0.6b" { command.arg("--jinja"); }
        let child = command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|e| format!("تعذر تشغيل النموذج المحلي {}: {e}", model.name))?;
        {
            let mut children = state.children.lock().map_err(|e| e.to_string())?;
            children.insert(id.to_string(), child);
        }
    }
    let client = Client::new();
    for _ in 0..60 {
        if client.get(format!("http://127.0.0.1:{port}/health")).send().await.map(|r| r.status().is_success()).unwrap_or(false) { return Ok(()); }
        sleep(Duration::from_millis(500)).await;
    }
    Err(format!("النموذج {} لم يبدأ خلال 30 ثانية. تحقق من ذاكرة الجهاز.", model.name))
}

async fn ask_local(
    app: &AppHandle,
    port: u16,
    messages: &[serde_json::Value],
    settings: &ChatSettings,
    conversation_id: &str,
) -> Result<String, String> {
    let client = Client::builder().timeout(Duration::from_secs(300)).build().map_err(|e| e.to_string())?;
    let mut response = client.post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
        .json(&serde_json::json!({
            "model":"local-model","messages":messages,"temperature":settings.temperature,
            "max_tokens":settings.max_tokens,"stream":true
        }))
        .send().await.map_err(|e| format!("فشل الاتصال بالنموذج على المنفذ {port}: {e}"))?;
    if !response.status().is_success() { return Err(format!("المحرك المحلي أعاد الحالة {}", response.status())); }
    let mut buffer = String::new();
    let mut answer = String::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("انقطع تدفق النموذج: {e}"))? {
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim().to_string();
            buffer.drain(..=pos);
            let Some(data) = line.strip_prefix("data:") else { continue; };
            let data = data.trim();
            if data == "[DONE]" { break; }
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(data) {
                if let Some(delta) = value["choices"][0]["delta"]["content"].as_str() {
                    if !delta.is_empty() {
                        answer.push_str(delta);
                        let _ = app.emit("chat-token", serde_json::json!({"conversation_id":conversation_id,"delta":delta}));
                    }
                }
            }
        }
    }
    if !buffer.trim().is_empty() {
        for line in buffer.lines() {
            if let Some(data) = line.trim().strip_prefix("data:") {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(data.trim()) {
                    if let Some(delta) = value["choices"][0]["delta"]["content"].as_str() {
                        answer.push_str(delta);
                        let _ = app.emit("chat-token", serde_json::json!({"conversation_id":conversation_id,"delta":delta}));
                    }
                }
            }
        }
    }
    let answer = answer.trim().to_string();
    if answer.is_empty() { return Err("النموذج لم يُنتج ردًا".into()); }
    Ok(answer)
}

fn local_task_roles(message: &str) -> (String, String) {
    let value = message.to_lowercase();
    if ["code", "rust", "typescript", "javascript", "python", "api", "github", "supabase", "cloudflare", "كود", "برمجة", "برمج", "تطبيق", "مستودع"].iter().any(|x| value.contains(x)) {
        ("مهندس برمجيات ومصمم حلول".into(), "مراجع كود مستقل ومدقق للثغرات والاختبارات".into())
    } else if ["study", "lesson", "exam", "homework", "school", "تعلم", "مذاكرة", "درس", "امتحان", "واجب", "شرح"].iter().any(|x| value.contains(x)) {
        ("مدرس متخصص يشرح ويضع خطة تعلم".into(), "مراجع تعليمي يختبر صحة الشرح ويكشف الفجوات".into())
    } else if ["business", "company", "startup", "market", "budget", "شركة", "مشروع", "تسويق", "سوق", "تكلفة", "ميزانية"].iter().any(|x| value.contains(x)) {
        ("مستشار أعمال واستراتيجية".into(), "محلل مستقل للمخاطر والافتراضات والجدوى".into())
    } else if ["research", "compare", "analyze", "analysis", "بحث", "قارن", "حلل", "تحليل", "تقرير"].iter().any(|x| value.contains(x)) {
        ("باحث ومحلل متخصص في موضوع الطلب".into(), "مراجع نقدي يتحقق من الأدلة والتناقضات".into())
    } else {
        ("متخصص يختاره النظام وفق مضمون الرسالة".into(), "مراجع مستقل يبحث عن الأخطاء والاحتمالات البديلة".into())
    }
}

fn local_task_is_complex(message: &str) -> bool {
    message.chars().count() > 500
        || ["خطوة", "مراحل", "معماري", "اختبارات", "اختبر", "تحليل عميق", "خطة كاملة", "مشروع كامل", "تطبيق كامل", "debug", "architecture", "refactor", "research", "security", "multi-step"].iter().any(|x| message.to_lowercase().contains(x))
}

fn local_round_converged(text: &str) -> bool {
    ["لا يوجد تعارض جوهري", "لا يوجد خلاف جوهري", "تم حسم الخلاف", "النقاط متوافقة", "لا حاجة لجولة إضافية", "لا توجد نقطة خلاف جوهرية"].iter().any(|x| text.contains(x))
}

fn save_local_assistant_message(
    app: &AppHandle,
    conversation_id: &str,
    content: &str,
    model_id: &str,
) -> Result<(), String> {
    let conn = db(app)?;
    conn.execute(
        "INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'assistant',?2,?3)",
        params![conversation_id, content, model_id],
    ).map_err(|e| e.to_string())?;
    conn.execute("UPDATE conversations SET updated_at=CURRENT_TIMESTAMP WHERE id=?1", [conversation_id]).map_err(|e| e.to_string())?;
    Ok(())
}

fn persist_auto_memories(app: &AppHandle, items: Vec<String>) -> Result<(), String> {
    let conn = db(app)?;
    for item in items.into_iter().take(3) {
        let value = item.trim();
        if value.chars().count() < 12 || value.chars().count() > 300 || is_sensitive_memory(value) {
            continue;
        }
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM memories WHERE content=?1)",
            [value],
            |r| r.get(0),
        ).unwrap_or(false);
        if !exists {
            conn.execute(
                "INSERT INTO memories(content,source) VALUES(?1,'auto-model')",
                [value],
            ).map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT INTO memory_search(content) VALUES(?1)",
                [value],
            ).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn valid_conversation_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[tauri::command]
fn get_chat_settings(app: AppHandle) -> Result<ChatSettings, String> {
    let conn = db(&app)?;
    let value: Option<String> = conn.query_row("SELECT value FROM app_settings WHERE key='chat'", [], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    match value { Some(json) => serde_json::from_str(&json).map_err(|e| format!("إعدادات المحادثة تالفة: {e}")), None => Ok(ChatSettings::default()) }
}

#[tauri::command]
fn save_chat_settings(app: AppHandle, settings: ChatSettings) -> Result<(), String> {
    if !settings.temperature.is_finite() || !(0.0..=1.5).contains(&settings.temperature) { return Err("درجة الحرارة يجب أن تكون بين 0 و1.5".into()); }
    if !(64..=768).contains(&settings.max_tokens) { return Err("الحد الأقصى للرد يجب أن يكون بين 64 و768".into()); }
    if !(2..=16).contains(&settings.context_messages) { return Err("عدد رسائل السياق يجب أن يكون بين 2 و16".into()); }
    if !(1..=4).contains(&settings.threads) { return Err("عدد خيوط المعالج يجب أن يكون بين 1 و4".into()); }
    let json = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    db(&app)?.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES('chat',?1)", [&json]).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn export_conversations(app: AppHandle) -> Result<String, String> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare("SELECT id,title,pinned FROM conversations ORDER BY created_at,id").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,bool>(2)?))).map_err(|e| e.to_string())?;
    let mut conversations = Vec::new();
    for row in rows {
        let (id,title,pinned)=row.map_err(|e| e.to_string())?;
        let mut messages_stmt=conn.prepare("SELECT role,content FROM messages WHERE conversation_id=?1 ORDER BY id").map_err(|e| e.to_string())?;
        let messages=messages_stmt.query_map([&id],|r|Ok(ConversationBackupMessage{role:r.get(0)?,content:r.get(1)?})).map_err(|e|e.to_string())?
            .collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
        conversations.push(ConversationBackupItem{id,title,pinned,messages});
    }
    serde_json::to_string_pretty(&ConversationBackup{format:"abanoubai-conversation-backup".into(),version:1,conversations}).map_err(|e|e.to_string())
}

#[tauri::command]
fn import_conversations(app: AppHandle, backup_json: String) -> Result<usize, String> {
    if backup_json.len()>50_000_000 { return Err("ملف المحادثات أكبر من الحد المسموح (50MB)".into()); }
    let backup:ConversationBackup=serde_json::from_str(&backup_json).map_err(|e|format!("ملف المحادثات غير صالح: {e}"))?;
    if backup.format!="abanoubai-conversation-backup" || backup.version!=1 { return Err("صيغة النسخة الاحتياطية غير مدعومة".into()); }
    if backup.conversations.len()>10000 { return Err("عدد المحادثات يتجاوز الحد المسموح".into()); }
    for conv in &backup.conversations {
        if conv.title.trim().is_empty() || conv.title.chars().count()>80 || conv.messages.len()>5000 { return Err("تحتوي النسخة على محادثة غير صالحة أو كبيرة جدًا".into()); }
        for msg in &conv.messages {
            if !["user","assistant"].contains(&msg.role.as_str()) || msg.content.len()>1_000_000 { return Err("تحتوي النسخة على رسالة غير صالحة".into()); }
        }
    }
    let mut conn=db(&app)?;
    let tx=conn.transaction().map_err(|e|e.to_string())?;
    for conv in &backup.conversations {
        let safe_id=format!("import-{}",conv.id.chars().filter(|c|c.is_ascii_alphanumeric()||*c=='-'||*c=='_').take(60).collect::<String>());
        tx.execute("INSERT OR IGNORE INTO conversations(id,title,pinned) VALUES(?1,?2,?3)",params![safe_id,conv.title,conv.pinned]).map_err(|e|e.to_string())?;
        let mut exists_stmt=tx.prepare("SELECT COUNT(*) FROM messages WHERE conversation_id=?1").map_err(|e|e.to_string())?;
        let count:i64=exists_stmt.query_row([&safe_id],|r|r.get(0)).map_err(|e|e.to_string())?;
        drop(exists_stmt);
        if count==0 {
            for msg in &conv.messages {
                tx.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,?2,?3,'imported')",params![safe_id,msg.role,msg.content]).map_err(|e|e.to_string())?;
            }
        }
    }
    tx.commit().map_err(|e|e.to_string())?;
    Ok(backup.conversations.len())
}

#[tauri::command]
fn list_conversations(app: AppHandle) -> Result<Vec<ConversationInfo>, String> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare(
        "SELECT c.id,c.title,c.updated_at,(SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id), (c.archived_at IS NOT NULL), c.pinned \
         FROM conversations c ORDER BY (c.archived_at IS NOT NULL),c.pinned DESC,c.updated_at DESC,c.created_at DESC"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| Ok(ConversationInfo {
        id: r.get(0)?, title: r.get(1)?, updated_at: r.get(2)?, message_count: r.get(3)?, archived: r.get(4)?, pinned: r.get(5)?
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
fn create_conversation(app: AppHandle) -> Result<String, String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?.as_nanos();
    let id = format!("chat-{now}");
    let conn = db(&app)?;
    conn.execute("INSERT INTO conversations(id,title) VALUES(?1,'محادثة جديدة')", [&id])
        .map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
fn rename_conversation(app: AppHandle, id: String, title: String) -> Result<(), String> {
    if !valid_conversation_id(&id) { return Err("معرّف المحادثة غير صالح".into()); }
    let value = title.trim();
    if value.is_empty() || value.chars().count() > 80 { return Err("اسم المحادثة يجب أن يكون بين حرف واحد و80 حرفًا".into()); }
    let conn = db(&app)?;
    let changed = conn.execute("UPDATE conversations SET title=?1,updated_at=CURRENT_TIMESTAMP WHERE id=?2", params![value,id])
        .map_err(|e| e.to_string())?;
    if changed == 0 { return Err("المحادثة غير موجودة".into()); }
    Ok(())
}

#[tauri::command]
fn delete_conversation(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_conversation_id(&id) { return Err("معرّف المحادثة غير صالح".into()); }
    let mut conn = db(&app)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM messages WHERE conversation_id=?1", [&id]).map_err(|e| e.to_string())?;
    let changed = tx.execute("DELETE FROM conversations WHERE id=?1", [&id]).map_err(|e| e.to_string())?;
    if changed == 0 { return Err("المحادثة غير موجودة".into()); }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn set_conversation_archived(app: AppHandle, id: String, archived: bool) -> Result<(), String> {
    if !valid_conversation_id(&id) { return Err("معرّف المحادثة غير صالح.".into()); }
    let conn = db(&app)?;
    let changed = if archived {
        conn.execute("UPDATE conversations SET archived_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?1", [&id])
    } else {
        conn.execute("UPDATE conversations SET archived_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?1", [&id])
    }.map_err(|e| e.to_string())?;
    if changed == 0 { return Err("المحادثة غير موجودة.".into()); }
    Ok(())
}

#[tauri::command]
fn set_conversation_pinned(app: AppHandle, id: String, pinned: bool) -> Result<(), String> {
    if !valid_conversation_id(&id) { return Err("معرّف المحادثة غير صالح".into()); }
    let conn = db(&app)?;
    let changed = conn.execute("UPDATE conversations SET pinned=?1 WHERE id=?2", params![pinned,id])
        .map_err(|e| e.to_string())?;
    if changed == 0 { return Err("المحادثة غير موجودة".into()); }
    Ok(())
}

#[tauri::command]
fn load_conversation_messages(app: AppHandle, id: String) -> Result<Vec<LocalMessage>, String> {
    if !valid_conversation_id(&id) { return Err("معرّف المحادثة غير صالح".into()); }
    let conn = db(&app)?;
    let mut stmt = conn.prepare(
        "SELECT role,content FROM messages WHERE conversation_id=?1 ORDER BY id ASC LIMIT 500"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([id], |row| Ok(LocalMessage {
        role: row.get(0)?, content: row.get(1)?
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
fn load_local_messages(app: AppHandle) -> Result<Vec<LocalMessage>, String> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare(
        "SELECT role, content FROM messages WHERE conversation_id='local-default' ORDER BY id ASC LIMIT 500"
    ).map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| Ok(LocalMessage {
        role: row.get(0)?,
        content: row.get(1)?,
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
async fn chat_local(app: AppHandle, state: State<'_, RuntimeState>, message: String, conversation_id: Option<String>) -> Result<ChatReply, String> {
    let message = message.trim().to_string();
    if message.is_empty() { return Err("اكتب رسالة أولًا".into()); }

    ensure_server(&app, &state, "qwen3-0.6b").await?;

    let conversation_id = conversation_id.unwrap_or_else(|| "local-default".to_string());
    if !valid_conversation_id(&conversation_id) { return Err("معرّف المحادثة غير صالح".into()); }
    let settings = get_chat_settings(app.clone())?;
    let history = {
        let conn = db(&app)?;
        conn.execute(
            "INSERT OR IGNORE INTO conversations(id,title) VALUES(?1,?2)",
            params![conversation_id, message.chars().take(60).collect::<String>()],
        ).map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE conversations SET title=CASE WHEN title='محادثة جديدة' THEN ?1 ELSE title END,updated_at=CURRENT_TIMESTAMP WHERE id=?2",
            params![message.chars().take(60).collect::<String>(), conversation_id],
        ).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'user',?2,'qwen3-0.6b')",
            params![conversation_id, message],
        ).map_err(|e| e.to_string())?;

        let mut history = Vec::<serde_json::Value>::new();
        let mut stmt = conn.prepare(
            "SELECT role,content FROM messages WHERE conversation_id=?1 ORDER BY id DESC LIMIT ?2"
        ).map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![&conversation_id, settings.context_messages as i64], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        }).map_err(|e| e.to_string())?;
        for row in rows {
            let (role, content) = row.map_err(|e| e.to_string())?;
            history.push(serde_json::json!({"role": role, "content": content}));
        }
        history.reverse();
        history
    };

    let mut messages = vec![serde_json::json!({
        "role": "system",
        "content": "أنت مساعد محلي مفيد. /no_think أجب بلغة المستخدم نفسها، بالعربية أو الإنجليزية، وبأسلوب واضح ومباشر. لا تدّع الاتصال بالإنترنت أو تنفيذ إجراءات خارج هذا التطبيق."
    })];
    messages.extend(history);
    let answer = ask_local(&app, QWEN3_PORT, &messages, &settings, &conversation_id).await?;
    save_local_assistant_message(&app, &conversation_id, &answer, "qwen3-0.6b")?;
    Ok(ChatReply { text: answer, model: "Qwen المحلي".into() })
}

#[tauri::command]
async fn extract_attachment(app: AppHandle, filename: String, encoded: String) -> Result<String,String> {
    use base64::Engine;
    if encoded.len()>80_000_000 { return Err("الملف أكبر من الحد المحلي الحالي (60MB تقريبًا)".into()); }
    let bytes=base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|_|"بيانات الملف غير صالحة".to_string())?;
    let lower=filename.to_lowercase();
    let extracted=if lower.ends_with(".png") || lower.ends_with(".jpg") || lower.ends_with(".jpeg") || lower.ends_with(".bmp") || lower.ends_with(".tif") || lower.ends_with(".tiff") {
        let resource=app.path().resource_dir().map_err(|e|e.to_string())?;
        let root=resource.join("binaries").join("tesseract");
        let exe=root.join("tesseract.exe");
        if !exe.exists() { return Err("محرك OCR المحلي غير موجود في حزمة التطبيق".into()); }
        let ext=lower.rsplit('.').next().unwrap_or("png");
        let (_,dir)=app_dirs(&app)?;
        let image_path=dir.join(format!("image-{}.{}",std::process::id(),ext));
        tokio::fs::write(&image_path,&bytes).await.map_err(|e|e.to_string())?;
        let image2=image_path.clone(); let root2=root.clone();
        let output=tokio::task::spawn_blocking(move || {
            let result=Command::new(exe).arg(&image2).arg("stdout").arg("-l").arg("ara+eng").arg("--psm").arg("3").env("TESSDATA_PREFIX",root2.join("tessdata")).output().map_err(|e|format!("تعذر تشغيل OCR المحلي: {e}"))?;
            let _=fs::remove_file(&image2);
            if !result.status.success() { return Err(format!("فشل OCR: {}",String::from_utf8_lossy(&result.stderr).chars().take(300).collect::<String>())); }
            Ok(String::from_utf8_lossy(&result.stdout).trim().to_string())
        }).await.map_err(|e|e.to_string())??;
        if output.trim().is_empty() { return Err("لم يتمكن OCR من استخراج نص واضح من الصورة. التحليل البصري الدلالي الكامل غير متاح بعد.".into()); }
        format!("[نص مستخرج محليًا من الصورة {filename} باستخدام OCR؛ ليس وصفًا بصريًا للمشهد]\n{output}")
    } else if lower.ends_with(".pdf") {
        pdf_extract::extract_text_from_mem(&bytes).map_err(|e|format!("تعذر استخراج نص PDF محليًا: {e}"))?
    } else if lower.ends_with(".docx") {
        let mut archive=zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e|format!("ملف Word غير صالح: {e}"))?;
        let mut doc=archive.by_name("word/document.xml").map_err(|e|format!("ملف Word لا يحتوي مستندًا قابلًا للقراءة: {e}"))?;
        let mut xml=String::new();
        doc.read_to_string(&mut xml).map_err(|e|e.to_string())?;
        let mut reader=quick_xml::Reader::from_str(&xml);
        reader.config_mut().trim_text(true);
        let mut output=String::new();
        loop {
            match reader.read_event() {
                Ok(quick_xml::events::Event::Text(t)) => { output.push_str(&t.unescape().map_err(|e|e.to_string())?); output.push(' '); },
                Ok(quick_xml::events::Event::CData(t)) => { output.push_str(&String::from_utf8_lossy(t.as_ref())); output.push(' '); },
                Ok(quick_xml::events::Event::Eof) => break,
                Ok(_) => {},
                Err(e) => return Err(format!("تعذر تحليل مستند Word: {e}")),
            }
        }
        output
    } else if lower.ends_with(".txt") || lower.ends_with(".md") || lower.ends_with(".csv") || lower.ends_with(".json") || lower.ends_with(".log") {
        String::from_utf8(bytes).map_err(|_|"الملف النصي ليس بترميز UTF-8 صالح".to_string())?
    } else if lower.ends_with(".mp4") || lower.ends_with(".mov") || lower.ends_with(".mkv") || lower.ends_with(".webm") || lower.ends_with(".mp3") || lower.ends_with(".m4a") || lower.ends_with(".aac") || lower.ends_with(".ogg") || lower.ends_with(".flac") {
        let resource=app.path().resource_dir().map_err(|e|e.to_string())?;
        let ffmpeg=[resource.join("binaries").join("ffmpeg").join("ffmpeg.exe"),resource.join("binaries").join("ffmpeg.exe"),resource.join("ffmpeg.exe")].into_iter().find(|p|p.exists()).ok_or_else(||"محرك FFmpeg غير موجود في الحزمة".to_string())?;
        let (_,dir)=app_dirs(&app)?;
        let stem=format!("video-{}",std::process::id());
        let input=dir.join(format!("{stem}.video"));
        let wav=dir.join(format!("{stem}.wav"));
        tokio::fs::write(&input,&bytes).await.map_err(|e|e.to_string())?;
        let input2=input.clone(); let wav2=wav.clone();
        let output=tokio::task::spawn_blocking(move || {
            let result=Command::new(ffmpeg).arg("-y").arg("-i").arg(&input2).arg("-vn").arg("-ac").arg("1").arg("-ar").arg("16000").arg("-c:a").arg("pcm_s16le").arg(&wav2).output().map_err(|e|format!("تعذر تشغيل FFmpeg: {e}"))?;
            let _=fs::remove_file(&input2);
            if !result.status.success() { return Err(format!("تعذر استخراج صوت الفيديو: {}",String::from_utf8_lossy(&result.stderr).chars().take(400).collect::<String>())); }
            let audio=fs::read(&wav2).map_err(|e|format!("لا يوجد مسار صوت قابل للقراءة في الفيديو: {e}"))?;
            let _=fs::remove_file(&wav2);
            Ok(audio)
        }).await.map_err(|e|e.to_string())??;
        return transcribe_audio(app,base64::engine::general_purpose::STANDARD.encode(output)).await;
    } else if lower.ends_with(".wav") {
        return transcribe_audio(app, base64::engine::general_purpose::STANDARD.encode(bytes)).await;
    } else {
        return Err("هذا النوع لم يُفعّل له محلل محلي بعد. الأنواع المدعومة حاليًا: PDF وDOCX وTXT وMD وCSV وJSON وLOG وWAV.".into());
    };
    let cleaned=extracted.chars().take(50000).collect::<String>();
    if cleaned.trim().is_empty() { return Err("لم يُعثر على نص قابل للاستخراج. قد يكون الملف صورة ممسوحة تحتاج OCR.".into()); }
    Ok(format!("[محتوى الملف: {filename}]\n{cleaned}"))
}

#[tauri::command]
async fn synthesize_speech(app: AppHandle, text: String) -> Result<String,String> {
    use base64::Engine;
    let value=text.trim();
    if value.is_empty() || value.chars().count()>12000 { return Err("النص الصوتي فارغ أو أطول من الحد المسموح".into()); }
    let resource=app.path().resource_dir().map_err(|e|e.to_string())?;
    let root=resource.join("binaries").join("piper");
    let exe=[root.join("runtime").join("piper.exe"),root.join("runtime").join("piper").join("piper.exe")].into_iter().find(|p|p.exists()).ok_or_else(||"محرك النطق العربي المحلي غير موجود".to_string())?;
    let voices=root.join("voices");
    let model=voices.join("ar_JO-kareem-medium.onnx");
    let config=voices.join("ar_JO-kareem-medium.onnx.json");
    if !model.exists() || !config.exists() { return Err("ملفات الصوت العربي المحلي غير موجودة في الحزمة".into()); }
    let (_,dir)=app_dirs(&app)?;
    let output=dir.join(format!("speech-{}.wav",std::process::id()));
    let text=value.to_string();
    let wav=output.clone();
    let runtime_dir=exe.parent().map(Path::to_path_buf).ok_or_else(||"مسار محرك النطق غير صالح".to_string())?;
    if !runtime_dir.join("espeak-ng-data").exists() {
        return Err("بيانات eSpeak المطلوبة لتكوين النطق العربي غير موجودة داخل الحزمة".into());
    }
    let bytes=tokio::task::spawn_blocking(move || {
        let mut child=Command::new(exe).current_dir(runtime_dir).arg("--model").arg(model).arg("--config").arg(config).arg("--output_file").arg(&wav)
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e|format!("تعذر تشغيل النطق العربي: {e}"))?;
        if let Some(mut stdin)=child.stdin.take() { stdin.write_all(text.as_bytes()).map_err(|e|e.to_string())?; }
        let result=child.wait_with_output().map_err(|e|e.to_string())?;
        if !result.status.success() { return Err(format!("فشل توليد الصوت العربي: {}",String::from_utf8_lossy(&result.stderr).chars().take(400).collect::<String>())); }
        let data=fs::read(&wav).map_err(|e|format!("لم يتم إنشاء ملف صوت: {e}"))?;
        let _=fs::remove_file(&wav);
        if data.len()<44 { return Err("ملف الصوت الناتج غير صالح".into()); }
        Ok(data)
    }).await.map_err(|e|e.to_string())??;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
async fn download_voice_model(app: AppHandle) -> Result<(), String> {
    let (_, dir) = app_dirs(&app)?;
    let final_path = dir.join("ggml-tiny.bin");
    if final_path.metadata().map(|m| m.len() > 50_000_000 && m.len() < 100_000_000).unwrap_or(false) {
        return Ok(());
    }
    let temp = dir.join("ggml-tiny.bin.download");
    let url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/v1.7.6/ggml-tiny.bin?download=true";
    let client = Client::builder().timeout(Duration::from_secs(60 * 30)).build().map_err(|e| e.to_string())?;
    let mut response = client.get(url).send().await.map_err(|e| format!("تعذر تنزيل نموذج الصوت: {e}"))?;
    if !response.status().is_success() { return Err(format!("خادم نموذج الصوت أعاد الحالة {}", response.status())); }
    let mut file = tokio::fs::File::create(&temp).await.map_err(|e| e.to_string())?;
    let mut received: u64 = 0;
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        received += chunk.len() as u64;
        if received > 100_000_000 { let _ = tokio::fs::remove_file(&temp).await; return Err("حجم نموذج الصوت غير متوقع".into()); }
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        let _ = app.emit("voice-model-download-progress", serde_json::json!({"received":received}));
    }
    file.flush().await.map_err(|e| e.to_string())?;
    file.sync_all().await.map_err(|e| e.to_string())?;
    drop(file);
    if received < 50_000_000 { let _ = tokio::fs::remove_file(&temp).await; return Err("نموذج الصوت الذي تم تنزيله غير مكتمل".into()); }
    if final_path.exists() { tokio::fs::remove_file(&final_path).await.map_err(|e| e.to_string())?; }
    tokio::fs::rename(&temp, &final_path).await.map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn transcribe_audio(app: AppHandle, wav_base64: String) -> Result<String, String> {
    use base64::Engine;
    if wav_base64.len() > 35_000_000 { return Err("التسجيل طويل جدًا؛ قلّل مدة التسجيل وحاول مرة أخرى".into()); }
    let bytes = base64::engine::general_purpose::STANDARD.decode(wav_base64).map_err(|_| "صيغة التسجيل غير صالحة".to_string())?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("ملف الصوت يجب أن يكون WAV صالحًا".into());
    }
    let (_, dir) = app_dirs(&app)?;
    let model = dir.join("ggml-tiny.bin");
    if !model.metadata().map(|m| m.len() > 50_000_000).unwrap_or(false) {
        return Err("نزّل نموذج الاستماع المحلي أولًا من إعدادات الصوت".into());
    }
    let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
    let candidates = [resource.join("binaries").join("whisper-cli.exe"), resource.join("whisper-cli.exe")];
    let exe = candidates.into_iter().find(|p| p.exists()).ok_or_else(|| "محرك التعرف الصوتي غير موجود في هذه الحزمة".to_string())?;
    let audio = dir.join(format!("voice-{}.wav", std::process::id()));
    tokio::fs::write(&audio, &bytes).await.map_err(|e| e.to_string())?;
    let result = tokio::task::spawn_blocking(move || {
        let output = Command::new(exe)
            .arg("-m").arg(model).arg("-f").arg(&audio)
            .arg("-l").arg("auto").arg("-nt").arg("-np").arg("-t").arg("2")
            .output().map_err(|e| format!("تعذر تشغيل التعرف الصوتي: {e}"))?;
        let _ = fs::remove_file(&audio);
        if !output.status.success() {
            let error = String::from_utf8_lossy(&output.stderr);
            return Err(format!("فشل التعرف الصوتي المحلي: {}", error.chars().take(500).collect::<String>()));
        }
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() { return Err("لم أتمكن من فهم التسجيل؛ حاول التحدث بوضوح".into()); }
        Ok(text)
    }).await.map_err(|e| e.to_string())??;
    Ok(result)
}

fn record_activity(app: &AppHandle, kind: &str, title: &str, detail: &str, status: &str) {
    if let Ok(conn) = db(app) {
        let _ = conn.execute(
            "INSERT INTO activity_events(kind,title,detail,status) VALUES(?1,?2,?3,?4)",
            params![kind, title.chars().take(140).collect::<String>(), detail.chars().take(1200).collect::<String>(), status],
        );
        let _ = conn.execute("DELETE FROM activity_events WHERE id NOT IN (SELECT id FROM activity_events ORDER BY id DESC LIMIT 500)", []);
    }
}

#[tauri::command]
fn list_activity_events(app: AppHandle, limit: Option<i64>) -> Result<Vec<ActivityEvent>, String> {
    let conn = db(&app)?;
    let count = limit.unwrap_or(100).clamp(1, 500);
    let mut stmt = conn.prepare("SELECT id,kind,title,detail,status,created_at FROM activity_events ORDER BY id DESC LIMIT ?1").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([count], |r| Ok(ActivityEvent {
        id: r.get(0)?, kind: r.get(1)?, title: r.get(2)?, detail: r.get(3)?, status: r.get(4)?, created_at: r.get(5)?
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
fn list_memories(app: AppHandle) -> Result<Vec<MemoryItem>, String> {
    let conn=db(&app)?;
    let mut stmt=conn.prepare("SELECT id,content,source,created_at FROM memories ORDER BY id DESC").map_err(|e|e.to_string())?;
    let rows=stmt.query_map([],|r|Ok(MemoryItem{id:r.get(0)?,content:r.get(1)?,source:r.get(2)?,created_at:r.get(3)?})).map_err(|e|e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())
}

#[tauri::command]
fn update_memory(app: AppHandle, id: i64, content: String) -> Result<(), String> {
    let value=content.trim();
    if value.is_empty() || value.chars().count()>1000 { return Err("الذاكرة يجب أن تكون بين حرف واحد و1000 حرف".into()); }
    if is_sensitive_memory(value) { return Err("لا يمكن حفظ كلمات المرور أو مفاتيح API أو الرموز السرية أو البيانات الشخصية الحساسة في الذاكرة.".into()); }
    let conn=db(&app)?;
    let changed=conn.execute("UPDATE memories SET content=?1 WHERE id=?2",params![value,id]).map_err(|e|e.to_string())?;
    if changed==0 { return Err("الذاكرة غير موجودة".into()); }
    conn.execute("DELETE FROM memory_search",[]).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO memory_search(content) SELECT content FROM memories",[]).map_err(|e|e.to_string())?;
    Ok(())
}

#[tauri::command]
fn delete_memory(app: AppHandle, id: i64) -> Result<(), String> {
    let conn=db(&app)?;
    conn.execute("DELETE FROM memories WHERE id=?1",[id]).map_err(|e|e.to_string())?;
    conn.execute("DELETE FROM memory_search",[]).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO memory_search(content) SELECT content FROM memories",[]).map_err(|e|e.to_string())?;
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct MemoryBackupItem { content: String, source: String }

#[derive(Serialize, Deserialize)]
struct MemoryBackup { format: String, version: u32, memories: Vec<MemoryBackupItem> }

#[tauri::command]
fn export_memories(app: AppHandle) -> Result<String, String> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare("SELECT content,source FROM memories ORDER BY id").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| Ok(MemoryBackupItem { content: r.get(0)?, source: r.get(1)? }))
        .map_err(|e| e.to_string())?;
    let memories = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    serde_json::to_string_pretty(&MemoryBackup { format: "abanoubai-memory-backup".into(), version: 1, memories })
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn import_memories(app: AppHandle, backup_json: String) -> Result<usize, String> {
    if backup_json.len() > 10_000_000 { return Err("ملف الذاكرة أكبر من الحد المسموح (10MB)".into()); }
    let backup: MemoryBackup = serde_json::from_str(&backup_json).map_err(|e| format!("ملف النسخة الاحتياطية غير صالح: {e}"))?;
    if backup.format != "abanoubai-memory-backup" || backup.version != 1 { return Err("صيغة أو إصدار النسخة الاحتياطية غير مدعوم".into()); }
    if backup.memories.len() > 100_000 { return Err("عدد الذكريات يتجاوز الحد المسموح".into()); }
    for item in &backup.memories {
        if item.content.trim().is_empty() || item.content.chars().count() > 1000 { return Err("تحتوي النسخة على ذاكرة فارغة أو أطول من 1000 حرف".into()); }
        if is_sensitive_memory(&item.content) { return Err("تحتوي النسخة الاحتياطية على بيانات حساسة لا يسمح باستيرادها إلى الذاكرة.".into()); }
    }
    let mut conn = db(&app)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for item in &backup.memories {
        tx.execute("INSERT INTO memories(content,source) VALUES(?1,?2)", params![item.content.trim(), item.source]).map_err(|e| e.to_string())?;
    }
    tx.execute("DELETE FROM memory_search", []).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO memory_search(content) SELECT content FROM memories", []).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(backup.memories.len())
}

#[tauri::command]
fn save_memory(app: AppHandle, content: String) -> Result<(), String> {
    let value=content.trim();
    if value.is_empty() || value.chars().count()>1000 { return Err("الذاكرة يجب أن تكون بين حرف واحد و1000 حرف".into()); }
    if is_sensitive_memory(value) { return Err("لا يمكن حفظ كلمات المرور أو مفاتيح API أو الرموز السرية أو البيانات الشخصية الحساسة في الذاكرة.".into()); }
    let conn=db(&app)?;
    conn.execute("INSERT INTO memories(content) VALUES(?1)",[value]).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO memory_search(content) VALUES(?1)",[value]).map_err(|e|e.to_string())?;
    Ok(())
}

#[tauri::command]
fn list_scheduled_tasks(app: AppHandle) -> Result<Vec<ScheduledTask>, String> {
    let conn=db(&app)?;
    let mut stmt=conn.prepare("SELECT id,title,due_at,repeat_seconds,enabled,last_fired FROM scheduled_tasks ORDER BY due_at").map_err(|e|e.to_string())?;
    let rows=stmt.query_map([],|r|Ok(ScheduledTask{id:r.get(0)?,title:r.get(1)?,due_at:r.get(2)?,repeat_seconds:r.get(3)?,enabled:r.get::<_,i64>(4)?!=0,last_fired:r.get(5)?})).map_err(|e|e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())
}

#[tauri::command]
fn list_pending_task_notifications(app: AppHandle) -> Result<Vec<TaskNotification>,String> {
    let conn=db(&app)?;
    let mut stmt=conn.prepare("SELECT id,task_id,title,fired_at FROM task_notifications WHERE acknowledged=0 ORDER BY fired_at").map_err(|e|e.to_string())?;
    let rows=stmt.query_map([],|r|Ok(TaskNotification{id:r.get(0)?,task_id:r.get(1)?,title:r.get(2)?,fired_at:r.get(3)?})).map_err(|e|e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())
}

#[tauri::command]
fn acknowledge_task_notification(app: AppHandle, id: i64) -> Result<(),String> {
    db(&app)?.execute("UPDATE task_notifications SET acknowledged=1 WHERE id=?1",[id]).map_err(|e|e.to_string())?;
    Ok(())
}

#[tauri::command]
fn create_scheduled_task(app: AppHandle, task: ScheduledTaskInput) -> Result<i64,String> {
    let title=task.title.trim();
    if title.is_empty() || title.chars().count()>160 { return Err("اسم المهمة يجب أن يكون بين 1 و160 حرفًا".into()); }
    let repeat=task.repeat_seconds.unwrap_or(0);
    if repeat!=0 && repeat<60 { return Err("أقل تكرار مسموح به دقيقة واحدة".into()); }
    let conn=db(&app)?;
    conn.execute("INSERT INTO scheduled_tasks(title,due_at,repeat_seconds,enabled) VALUES(?1,?2,?3,?4)",params![title,task.due_at,repeat,task.enabled.unwrap_or(true) as i64]).map_err(|e|e.to_string())?;
    let id = conn.last_insert_rowid();
    if let Err(error) = sync_os_scheduled_task(id, title, task.due_at, repeat, task.enabled.unwrap_or(true)) {
        let _ = conn.execute("DELETE FROM scheduled_tasks WHERE id=?1", [id]);
        return Err(error);
    }
    record_activity(&app, "task", "تم إنشاء تذكير", title, "success");
    Ok(id)
}

#[tauri::command]
fn update_scheduled_task(app: AppHandle, id: i64, task: ScheduledTaskInput) -> Result<(),String> {
    let title=task.title.trim();
    if title.is_empty() || title.chars().count()>160 { return Err("اسم المهمة يجب أن يكون بين 1 و160 حرفًا".into()); }
    let repeat=task.repeat_seconds.unwrap_or(0);
    if repeat!=0 && repeat<60 { return Err("أقل تكرار مسموح به دقيقة واحدة".into()); }
    let conn=db(&app)?;
    let previous: (String, i64, i64, i64) = conn.query_row(
        "SELECT title,due_at,repeat_seconds,enabled FROM scheduled_tasks WHERE id=?1",
        [id],
        |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?)),
    ).map_err(|_| "المهمة غير موجودة".to_string())?;
    let enabled=task.enabled.unwrap_or(true);
    // Keep the operating-system schedule and SQLite row in sync. Register the new
    // task first, and restore the previous OS schedule if the database write fails.
    sync_os_scheduled_task(id, title, task.due_at, repeat, enabled)?;
    let changed=match conn.execute(
        "UPDATE scheduled_tasks SET title=?1,due_at=?2,repeat_seconds=?3,enabled=?4 WHERE id=?5",
        params![title,task.due_at,repeat,enabled as i64,id],
    ) {
        Ok(count) => count,
        Err(error) => {
            let _=sync_os_scheduled_task(id,&previous.0,previous.1,previous.2,previous.3!=0);
            return Err(error.to_string());
        }
    };
    if changed==0 {
        let _=sync_os_scheduled_task(id,&previous.0,previous.1,previous.2,previous.3!=0);
        return Err("المهمة غير موجودة".into());
    }
    record_activity(&app, "task", "تم تحديث تذكير", title, "success");
    Ok(())
}

#[tauri::command]
fn delete_scheduled_task(app: AppHandle, id: i64) -> Result<(),String> {
    db(&app)?.execute("DELETE FROM scheduled_tasks WHERE id=?1",[id]).map_err(|e|e.to_string())?;
    remove_os_scheduled_task(id);
    record_activity(&app, "task", "تم حذف تذكير", &format!("معرّف المهمة: {id}"), "success");
    Ok(())
}

#[tauri::command]
fn save_feedback(app: AppHandle, feedback: FeedbackInput) -> Result<(), String> {
    let conn=db(&app)?;
    conn.execute("INSERT INTO feedback(conversation_id,message_id,rating,note) VALUES(?1,?2,?3,?4)",
        params![feedback.conversation_id,feedback.message_id,feedback.rating,feedback.note]).map_err(|e|e.to_string())?;
    Ok(())
}

#[tauri::command]
fn get_local_status(app: AppHandle, state: State<'_, RuntimeState>) -> Result<serde_json::Value,String> {
    let (_,dir)=app_dirs(&app)?;
    let conn=db(&app)?;
    let memories:i64=conn.query_row("SELECT COUNT(*) FROM memories",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    let feedback:i64=conn.query_row("SELECT COUNT(*) FROM feedback",[],|r|r.get(0)).map_err(|e|e.to_string())?;
    let active=state.children.lock().map_err(|e|e.to_string())?.keys().cloned().collect::<Vec<_>>();
    let installed=MODELS.iter().filter(|m|model_path(&dir,m).metadata().map(|x|model_size_valid(x.len(), m.bytes)).unwrap_or(false)).count();
    let whisper_model_installed=dir.join("ggml-tiny.bin").metadata().map(|m|m.len()>50_000_000).unwrap_or(false);
    Ok(serde_json::json!({"offline_database":"ready","installed_models":installed,"available_models":MODELS.len(),"active_models":active,"whisper_model_installed":whisper_model_installed,"memories":memories,"feedback_records":feedback,"auto_memory":true,"auto_training":false,"improvement":"local memory extraction + feedback + retrieval; model weights remain unchanged"}))
}

#[tauri::command]
fn stop_local_model(state: State<'_, RuntimeState>) { stop_child(&state); }


#[tauri::command]
async fn check_updates(app: AppHandle) -> Result<serde_json::Value, String> {
    let client = Client::builder().user_agent("AbanoubAI-Desktop").timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
    let response = client.get("https://api.github.com/repos/aabbanoup-a11y/reflex-nexus/releases/latest")
        .send().await.map_err(|e| format!("تعذر فحص التحديثات: {e}"))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        record_activity(&app, "update", "فحص التحديثات", "لم يتم العثور على إصدار مستقر منشور.", "info");
        return Ok(serde_json::json!({"available":false,"message":"لم يتم نشر إصدار مستقر بعد."}));
    }
    if !response.status().is_success() { return Err(format!("فشل فحص التحديثات: HTTP {}", response.status())); }
    let release: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    record_activity(&app, "update", "تم فحص التحديثات", &format!("الإصدار المنشور: {}", release["tag_name"]), "success");
    Ok(serde_json::json!({
        "available": true,
        "version": release["tag_name"],
        "url": release["html_url"],
        "published_at": release["published_at"],
        "notes": release["body"]
    }))
}



#[derive(Serialize, Clone)]
struct ComputerFolder {
    name: String,
    path: String,
    is_default: bool,
}

#[derive(Serialize)]
struct ComputerFileEntry {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
    modified_unix: Option<u64>,
}

fn default_computer_folders() -> Vec<ComputerFolder> {
    let Some(profile) = std::env::var_os("USERPROFILE").map(PathBuf::from) else {
        return Vec::new();
    };
    [
        ("Desktop", "سطح المكتب"),
        ("Documents", "المستندات"),
        ("Downloads", "التنزيلات"),
        ("Pictures", "الصور"),
        ("Music", "الموسيقى"),
        ("Videos", "الفيديوهات"),
    ]
    .into_iter()
    .filter_map(|(dir, label)| {
        let path = profile.join(dir);
        if path.is_dir() {
            Some(ComputerFolder {
                name: label.to_string(),
                path: path.to_string_lossy().to_string(),
                is_default: true,
            })
        } else {
            None
        }
    })
    .collect()
}

fn approved_computer_roots(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
    let mut roots = default_computer_folders()
        .into_iter()
        .filter_map(|f| PathBuf::from(f.path).canonicalize().ok())
        .collect::<Vec<_>>();
    let conn = db(app)?;
    let mut stmt = conn.prepare("SELECT path FROM computer_roots ORDER BY label")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    for row in rows {
        let raw = row.map_err(|e| e.to_string())?;
        if let Ok(path) = PathBuf::from(raw).canonicalize() {
            if path.is_dir() && !roots.contains(&path) {
                roots.push(path);
            }
        }
    }
    Ok(roots)
}

fn path_is_within(candidate: &str, root: &str) -> bool {
    let normalize = |value: &str| {
        value.replace('/', "\\").trim_end_matches('\\').to_lowercase()
    };
    let candidate = normalize(candidate);
    let root = normalize(root);
    candidate == root || candidate.strip_prefix(root.as_str())
        .map(|rest| rest.starts_with('\\'))
        .unwrap_or(false)
}

fn validate_computer_path(app: &AppHandle, raw: &str) -> Result<PathBuf, String> {
    if raw.trim().is_empty() {
        return Err("مسار الملف أو المجلد فارغ.".into());
    }
    let canonical = PathBuf::from(raw).canonicalize()
        .map_err(|_| "تعذر الوصول إلى المسار أو أنه لم يعد موجودًا.".to_string())?;
    let canonical_text = canonical.to_string_lossy().to_string();
    let roots = approved_computer_roots(app)?;
    let allowed = roots.iter().any(|root| {
        path_is_within(
            &canonical_text,
            &root.to_string_lossy(),
        )
    });
    if !allowed {
        return Err("هذا المسار غير مصرح به. اختر مجلدًا افتراضيًا أو أضفه أولًا من لوحة الكمبيوتر.".into());
    }
    Ok(canonical)
}

#[tauri::command]
fn get_computer_overview(app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    let inventory = {
        // Read-only inventory: uninstall registry entries, Start Menu apps and
        // visible application windows. No process is started, stopped or modified.
        let script = r#"
$ErrorActionPreference = 'SilentlyContinue'
$keys = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
$installed = @(
  foreach ($key in $keys) {
    Get-ItemProperty -Path $key -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName } |
      ForEach-Object {
        [PSCustomObject]@{
          name = [string]$_.DisplayName
          version = [string]$_.DisplayVersion
          publisher = [string]$_.Publisher
          source = 'Windows Registry'
        }
      }
  }
)
$startApps = @(
  Get-StartApps | ForEach-Object {
    [PSCustomObject]@{
      name = [string]$_.Name
      app_id = [string]$_.AppID
      source = 'Start Menu'
    }
  }
)
$running = @(
  Get-Process |
    Where-Object { $_.MainWindowTitle -and $_.Id -ne $PID } |
    ForEach-Object {
      [PSCustomObject]@{
        name = [string]$_.ProcessName
        window = [string]$_.MainWindowTitle
        pid = [int]$_.Id
      }
    }
)
$result = [PSCustomObject]@{
  installed_apps = @($installed | Sort-Object name -Unique)
  start_apps = @($startApps | Sort-Object name -Unique)
  running_apps = @($running | Sort-Object name)
  operating_system = [string][Environment]::OSVersion.VersionString
}
$json = ConvertTo-Json -InputObject $result -Depth 5 -Compress
[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
"#;
        let mut command = Command::new("powershell.exe");
        command.args(["-NoProfile", "-NonInteractive", "-Command", script]);
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let output = command.output()
            .map_err(|e| format!("تعذر قراءة قائمة تطبيقات Windows: {e}"))?;
        if !output.status.success() {
            return Err("رفض Windows قراءة قائمة التطبيقات ضمن صلاحيات المستخدم الحالية.".into());
        }
        use base64::Engine;
        let encoded = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let bytes = base64::engine::general_purpose::STANDARD.decode(encoded)
            .map_err(|_| "تعذر فك نتيجة جرد تطبيقات Windows.".to_string())?;
        serde_json::from_slice::<serde_json::Value>(&bytes)
            .map_err(|e| format!("نتيجة جرد التطبيقات غير صالحة: {e}"))?
    };
    #[cfg(not(windows))]
    let inventory = serde_json::json!({
        "installed_apps": [],
        "start_apps": [],
        "running_apps": [],
        "operating_system": std::env::consts::OS
    });

    let conn = db(&app)?;
    let mut stmt = conn.prepare("SELECT label,path FROM computer_roots ORDER BY label")
        .map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }).map_err(|e| e.to_string())?;
    let mut folders = default_computer_folders();
    for row in rows {
        let (name, path) = row.map_err(|e| e.to_string())?;
        if !folders.iter().any(|f| f.path.eq_ignore_ascii_case(&path)) {
            folders.push(ComputerFolder { name, path, is_default: false });
        }
    }
    Ok(serde_json::json!({
        "computer_name": std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows".into()),
        "operating_system": inventory["operating_system"],
        "installed_apps": inventory["installed_apps"],
        "start_apps": inventory["start_apps"],
        "running_apps": inventory["running_apps"],
        "folders": folders,
        "access_mode": "read-only"
    }))
}

#[tauri::command]
fn choose_computer_folder(app: AppHandle) -> Result<Option<ComputerFolder>, String> {
    #[cfg(windows)]
    {
        // The user chooses the extra folder in the normal Windows account.
        // The app does not request elevation and cannot silently broaden this grant.
        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'اختر مجلدًا تسمح لـ AbanoubAI بعرض ملفاته (قراءة فقط)'
$dialog.ShowNewFolderButton = $false
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath)))
}
"#;
        let mut command = Command::new("powershell.exe");
        command.args(["-NoProfile", "-STA", "-Command", script]);
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let output = command.output()
            .map_err(|e| format!("تعذر فتح نافذة اختيار المجلد: {e}"))?;
        if !output.status.success() {
            return Err("تعذر فتح نافذة اختيار المجلد في Windows.".into());
        }
        use base64::Engine;
        let encoded = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if encoded.is_empty() {
            return Ok(None);
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(encoded)
            .map_err(|_| "مسار المجلد المحدد غير صالح.".to_string())?;
        let selected = String::from_utf8(bytes).map_err(|e| e.to_string())?;
        let path = PathBuf::from(selected).canonicalize()
            .map_err(|e| format!("تعذر اعتماد المجلد: {e}"))?;
        if !path.is_dir() {
            return Err("يجب اختيار مجلد وليس ملفًا.".into());
        }
        let path_text = path.to_string_lossy().to_string();
        let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
        let conn = db(&app)?;
        conn.execute(
            "INSERT OR IGNORE INTO computer_roots(path,label) VALUES(?1,?2)",
            params![path_text, name],
        ).map_err(|e| e.to_string())?;
        Ok(Some(ComputerFolder { name, path: path_text, is_default: false }))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("اختيار مجلدات الكمبيوتر مدعوم في نسخة Windows فقط.".into())
    }
}

#[tauri::command]
fn revoke_computer_folder(app: AppHandle, path: String) -> Result<(), String> {
    let canonical = PathBuf::from(&path).canonicalize()
        .map_err(|_| "المجلد لم يعد موجودًا.".to_string())?;
    let canonical_text = canonical.to_string_lossy().to_string();
    let conn = db(&app)?;
    conn.execute("DELETE FROM computer_roots WHERE path=?1", [&canonical_text])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn list_computer_files(app: AppHandle, path: String) -> Result<Vec<ComputerFileEntry>, String> {
    let folder = validate_computer_path(&app, &path)?;
    if !folder.is_dir() {
        return Err("المسار المحدد ليس مجلدًا.".into());
    }
    let mut items = Vec::new();
    for item in fs::read_dir(&folder).map_err(|e| format!("تعذر قراءة المجلد: {e}"))? {
        let item = item.map_err(|e| e.to_string())?;
        let file_type = item.file_type().map_err(|e| e.to_string())?;
        // Do not follow symbolic links or junctions outside the approved directory.
        if file_type.is_symlink() {
            continue;
        }
        let name = item.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let metadata = item.metadata().map_err(|e| e.to_string())?;
        let modified_unix = metadata.modified().ok()
            .and_then(|v| v.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        items.push(ComputerFileEntry {
            name,
            path: item.path().to_string_lossy().to_string(),
            is_dir: file_type.is_dir(),
            size: if file_type.is_file() { metadata.len() } else { 0 },
            modified_unix,
        });
    }
    items.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(items)
}

#[tauri::command]
fn read_computer_text_file(app: AppHandle, path: String) -> Result<String, String> {
    let file = validate_computer_path(&app, &path)?;
    if !file.is_file() {
        return Err("العنصر المحدد ليس ملفًا.".into());
    }
    let metadata = fs::metadata(&file).map_err(|e| e.to_string())?;
    if metadata.len() > 1_000_000 {
        return Err("الملف أكبر من 1 ميجابايت. اختر ملفًا أصغر أو أرفقه يدويًا.".into());
    }
    let extension = file.extension().and_then(|x| x.to_str()).unwrap_or("").to_lowercase();
    let allowed = [
        "txt", "md", "csv", "json", "log", "xml", "yaml", "yml", "toml", "ini",
        "rs", "py", "js", "jsx", "ts", "tsx", "html", "css", "sql", "bat", "cmd", "ps1"
    ];
    if !allowed.contains(&extension.as_str()) {
        return Err("هذا الإصدار يقرأ الملفات النصية الشائعة فقط؛ ملفات PDF وWord والصور تُرفق يدويًا من المحادثة.".into());
    }
    let content = fs::read_to_string(&file)
        .map_err(|_| "تعذر قراءة الملف كنص UTF-8 صالح.".to_string())?;
    Ok(content)
}



#[derive(Serialize)]
struct ComputerSearchResult {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
}

fn log_computer_action(app: &AppHandle, title: &str, detail: &str, status: &str) {
    if let Ok(conn) = db(app) {
        let _ = conn.execute(
            "INSERT INTO activity_events(kind,title,detail,status) VALUES('computer',?1,?2,?3)",
            params![title, detail, status],
        );
    }
}

fn validate_new_computer_path(app: &AppHandle, raw: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(raw);
    let parent = candidate.parent().ok_or_else(|| "المسار الهدف غير صالح.".to_string())?;
    let canonical_parent = parent.canonicalize()
        .map_err(|_| "المجلد الهدف غير موجود أو لا يمكن الوصول إليه.".to_string())?;
    let parent_text = canonical_parent.to_string_lossy().to_string();
    let roots = approved_computer_roots(app)?;
    if !roots.iter().any(|root| path_is_within(&parent_text, &root.to_string_lossy())) {
        return Err("المجلد الهدف خارج المجلدات التي سمحت للتطبيق بالوصول إليها.".into());
    }
    let name = candidate.file_name().ok_or_else(|| "اسم الملف الهدف غير صالح.".to_string())?;
    Ok(canonical_parent.join(name))
}

#[tauri::command]
fn search_computer_files(app: AppHandle, path: String, query: String) -> Result<Vec<ComputerSearchResult>, String> {
    let root = validate_computer_path(&app, &path)?;
    if !root.is_dir() { return Err("مسار البحث ليس مجلدًا.".into()); }
    let needle = query.trim().to_lowercase();
    if needle.is_empty() { return Err("اكتب اسمًا أو جزءًا من اسم الملف للبحث.".into()); }
    if needle.len() > 200 { return Err("عبارة البحث طويلة جدًا.".into()); }
    let mut stack = vec![(root.clone(), 0usize)];
    let mut found = Vec::new();
    let mut visited = 0usize;
    while let Some((folder, depth)) = stack.pop() {
        if depth > 5 || found.len() >= 500 || visited >= 10000 { break; }
        let entries = match fs::read_dir(&folder) { Ok(v) => v, Err(_) => continue };
        for entry in entries.flatten() {
            visited += 1;
            if visited >= 10000 { break; }
            let kind = match entry.file_type() { Ok(v) => v, Err(_) => continue };
            if kind.is_symlink() { continue; }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.to_lowercase().contains(&needle) {
                let metadata = match entry.metadata() { Ok(v) => v, Err(_) => continue };
                found.push(ComputerSearchResult {
                    name: name.clone(),
                    path: entry.path().to_string_lossy().to_string(),
                    is_dir: kind.is_dir(),
                    size: if kind.is_file() { metadata.len() } else { 0 },
                });
                if found.len() >= 500 { break; }
            }
            if kind.is_dir() && depth < 5 && !name.starts_with('.') {
                stack.push((entry.path(), depth + 1));
            }
        }
    }
    log_computer_action(&app, "بحث في ملفات الكمبيوتر", &format!("{} — {} نتيجة", path, found.len()), "success");
    Ok(found)
}

fn copy_directory_tree(source: &Path, destination: &Path, depth: usize, count: &mut usize) -> Result<(), String> {
    if depth > 64 { return Err("عمق المجلدات أكبر من الحد الآمن للنسخ.".into()); }
    fs::create_dir(destination).map_err(|e| format!("تعذر إنشاء المجلد الهدف: {e}"))?;
    for entry in fs::read_dir(source).map_err(|e| format!("تعذر قراءة المجلد المصدر: {e}"))? {
        let entry=entry.map_err(|e|e.to_string())?;
        let kind=entry.file_type().map_err(|e|e.to_string())?;
        if kind.is_symlink() { continue; }
        *count+=1;
        if *count>100_000 { return Err("تجاوزت عملية النسخ 100 ألف عنصر؛ أوقفناها لحماية الجهاز.".into()); }
        let target=destination.join(entry.file_name());
        if kind.is_dir() {
            copy_directory_tree(&entry.path(),&target,depth+1,count)?;
        } else if kind.is_file() {
            fs::copy(entry.path(),target).map_err(|e|format!("فشل نسخ عنصر: {e}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
fn copy_computer_file(app: AppHandle, source: String, destination: String) -> Result<(), String> {
    let from = validate_computer_path(&app, &source)?;
    let to = validate_new_computer_path(&app, &destination)?;
    if to.exists() { return Err("يوجد عنصر بالاسم نفسه في المكان الهدف؛ لم يتم استبداله.".into()); }
    if from.is_dir() {
        let source_text=from.to_string_lossy().to_string();
        let dest_text=to.to_string_lossy().to_string();
        if path_is_within(&dest_text,&source_text) { return Err("لا يمكن نسخ مجلد إلى داخل نفسه.".into()); }
        let mut count=0;
        copy_directory_tree(&from,&to,0,&mut count)?;
    } else if from.is_file() {
        fs::copy(&from, &to).map_err(|e| format!("فشل نسخ الملف: {e}"))?;
    } else { return Err("نوع العنصر غير مدعوم للنسخ.".into()); }
    log_computer_action(&app, "نسخ ملف أو مجلد", &format!("{} → {}", source, destination), "success");
    Ok(())
}

#[tauri::command]
fn move_computer_file(app: AppHandle, source: String, destination: String) -> Result<(), String> {
    let from = validate_computer_path(&app, &source)?;
    if !from.is_file() && !from.is_dir() { return Err("نوع العنصر غير مدعوم للنقل.".into()); }
    let to = validate_new_computer_path(&app, &destination)?;
    if to.exists() { return Err("يوجد عنصر بالاسم نفسه في المكان الهدف؛ لم يتم استبداله.".into()); }
    if from.is_dir() && path_is_within(&to.to_string_lossy(), &from.to_string_lossy()) { return Err("لا يمكن نقل مجلد إلى داخل نفسه.".into()); }
    fs::rename(&from, &to).map_err(|e| format!("فشل نقل الملف أو المجلد: {e}"))?;
    log_computer_action(&app, "نقل ملف أو مجلد", &format!("{} → {}", source, destination), "success");
    Ok(())
}

#[tauri::command]
fn rename_computer_file(app: AppHandle, path: String, new_name: String) -> Result<String, String> {
    let from = validate_computer_path(&app, &path)?;
    if !from.is_file() && !from.is_dir() { return Err("نوع العنصر غير مدعوم لإعادة التسمية.".into()); }
    let name = new_name.trim();
    if name.is_empty() || name.len() > 180 || name.chars().any(|c| matches!(c, '\\' | '/' | ':')) || name.chars().any(|c| c.is_control()) {
        return Err("اسم الملف الجديد غير صالح.".into());
    }
    let parent = from.parent().ok_or_else(|| "تعذر تحديد مجلد الملف.".to_string())?;
    let to = parent.join(name);
    if to.exists() { return Err("يوجد ملف بالاسم الجديد بالفعل.".into()); }
    fs::rename(&from, &to).map_err(|e| format!("فشلت إعادة تسمية الملف: {e}"))?;
    let result = to.to_string_lossy().to_string();
    log_computer_action(&app, "إعادة تسمية ملف أو مجلد", &format!("{} → {}", path, result), "success");
    Ok(result)
}



#[tauri::command]
fn get_system_resources() -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    {
        let script = r#"
$ErrorActionPreference='Stop'
$os=Get-CimInstance Win32_OperatingSystem
$cpu=Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average
$disk=Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object {
  [PSCustomObject]@{drive=$_.DeviceID;size=[double]$_.Size;free=[double]$_.FreeSpace}
}
$result=[PSCustomObject]@{
  cpu_percent=[math]::Round($cpu.Average,1)
  memory_total_mb=[math]::Round($os.TotalVisibleMemorySize/1024,0)
  memory_free_mb=[math]::Round($os.FreePhysicalMemory/1024,0)
  uptime_minutes=[math]::Round(((Get-Date)-$os.LastBootUpTime).TotalMinutes,0)
  disks=@($disk)
}
[Console]::Write((ConvertTo-Json -InputObject $result -Depth 4 -Compress))
"#;
        let mut command=Command::new("powershell.exe");
        command.args(["-NoProfile","-NonInteractive","-Command",script]);
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let output=command.output().map_err(|e|format!("تعذر قراءة موارد النظام: {e}"))?;
        if !output.status.success(){return Err("تعذر قراءة موارد Windows.".into());}
        serde_json::from_slice::<serde_json::Value>(&output.stdout)
            .map_err(|e|format!("نتيجة موارد النظام غير صالحة: {e}"))
    }
    #[cfg(not(windows))]
    { Ok(serde_json::json!({"platform":std::env::consts::OS})) }
}

#[tauri::command]
fn open_computer_app(app: AppHandle, target: String) -> Result<String, String> {
    let value=target.trim();
    if value.is_empty() || value.len()>240 || value.chars().any(|c| c.is_control()) {
        return Err("اسم البرنامج أو مساره غير صالح.".into());
    }
    #[cfg(windows)]
    {
        let mut command=Command::new("powershell.exe");
        command.args(["-NoProfile","-NonInteractive","-Command",
          "$ErrorActionPreference='Stop'; $v=$env:ABANOUBAI_OPEN_TARGET; if($v.Contains('!')){Start-Process -FilePath explorer.exe -ArgumentList ('shell:AppsFolder\\'+$v)}elseif(Test-Path -LiteralPath $v){Start-Process -FilePath $v}else{Start-Process -FilePath $v}; 'تم إرسال طلب التشغيل إلى Windows.'"]);
        command.env("ABANOUBAI_OPEN_TARGET",value);
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let output=command.output().map_err(|e|format!("تعذر تشغيل البرنامج: {e}"))?;
        if !output.status.success(){return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());}
        log_computer_action(&app,"فتح برنامج",value,"success");
        Ok(format!("تم إرسال طلب فتح {value} إلى Windows."))
    }
    #[cfg(not(windows))]
    { let _=(app,value); Err("تشغيل البرامج متاح في نسخة Windows فقط.".into()) }
}

#[tauri::command]
fn close_computer_app(app: AppHandle, process_name: String) -> Result<String, String> {
    let value=process_name.trim().trim_end_matches(".exe").trim();
    if value.is_empty() || value.len()>80 || !value.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c,'_'|'-'|'.')) {
        return Err("اسم العملية غير صالح. استخدم اسم البرنامج فقط دون مسار أو أوامر.".into());
    }
    let normalized=value.to_ascii_lowercase();
    if matches!(normalized.as_str(),"system"|"smss"|"csrss"|"wininit"|"winlogon"|"services"|"lsass"|"svchost"|"explorer") {
        return Err("تم رفض إغلاق عملية Windows حساسة لحماية النظام.".into());
    }
    #[cfg(windows)]
    {
        let script=r#"
$ErrorActionPreference='Stop'
$name=$env:ABANOUBAI_PROCESS_NAME
$items=@(Get-Process -Name $name -ErrorAction SilentlyContinue)
if($items.Count -eq 0){ 'ALREADY_CLOSED'; exit 0 }
$requested=0
foreach($p in $items){ try { if($p.CloseMainWindow()){ $requested++ } } catch {} }
if($requested -gt 0){ "CLOSE_REQUESTED:$requested" } else { 'NO_MAIN_WINDOW' }
"#;
        let mut command=Command::new("powershell.exe");
        command.args(["-NoProfile","-NonInteractive","-Command",script]);
        command.env("ABANOUBAI_PROCESS_NAME",value);
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        let output=command.output().map_err(|e|format!("تعذر إرسال طلب إغلاق آمن: {e}"))?;
        if !output.status.success(){return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());}
        let result=String::from_utf8_lossy(&output.stdout).trim().to_string();
        let message=if result=="ALREADY_CLOSED" {
            format!("التطبيق {value} غير مفتوح بالفعل.")
        } else if result=="NO_MAIN_WINDOW" {
            format!("لم يُرسل Windows طلب إغلاق إلى {value} لأنه لا يملك نافذة رئيسية قابلة للإغلاق.")
        } else if let Some(count)=result.strip_prefix("CLOSE_REQUESTED:") {
            format!("أُرسل طلب إغلاق عادي إلى {count} عملية من {value}. قد يظهر للتطبيق طلب حفظ قبل الإغلاق؛ لم يُستخدم الإنهاء القسري.")
        } else {
            return Err("لم يتمكن التطبيق من التحقق من نتيجة طلب الإغلاق.".into());
        };
        log_computer_action(&app,"طلب إغلاق آمن لتطبيق",&message,"success");
        Ok(message)
    }
    #[cfg(not(windows))]
    { let _=(app,value); Err("إغلاق التطبيقات متاح في نسخة Windows فقط.".into()) }
}

#[cfg(test)]
mod computer_path_tests {
    use super::path_is_within;

    #[test]
    fn approved_paths_are_limited_to_selected_root() {
        assert!(path_is_within(
            "C:\\Users\\Student\\Documents\\notes.txt",
            "C:\\Users\\Student\\Documents"
        ));
        assert!(path_is_within(
            "c:/users/student/documents",
            "C:\\Users\\Student\\Documents\\"
        ));
        assert!(!path_is_within(
            "C:\\Users\\Student\\Documents-old\\secrets.txt",
            "C:\\Users\\Student\\Documents"
        ));
        assert!(!path_is_within(
            "C:\\Windows\\System32",
            "C:\\Users\\Student\\Documents"
        ));
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct AgentTaskStep {
    step_index: i64, title: String, tool: String, input_json: String,
    status: String, attempts: i64, result: String, error: String,
}
#[derive(Serialize, Deserialize)]
struct AgentTask {
    id: String, goal: String, status: String, current_step: i64,
    summary: String, created_at: String, updated_at: String,
    steps: Vec<AgentTaskStep>,
}
#[derive(Deserialize)]
struct AgentStepInput { title: String, tool: String, input: serde_json::Value }
#[derive(Deserialize)]
struct AgentTaskInput { goal: String, steps: Vec<AgentStepInput> }

fn is_non_idempotent_file_tool(tool: &str) -> bool {
    matches!(tool, "copy_computer_file" | "move_computer_file" | "rename_computer_file")
}

fn max_agent_tool_attempts(tool: &str) -> usize {
    if is_non_idempotent_file_tool(tool) { 1 } else { 3 }
}

fn needs_file_recovery_review(status: &str, tool: &str, error: &str) -> bool {
    (status == "running" && is_non_idempotent_file_tool(tool))
        || error.starts_with("RECOVERY_BLOCKED:")
}

fn valid_agent_tool(tool: &str) -> bool {
    matches!(tool, "search_computer_files" | "list_computer_files" | "read_computer_text_file" |
        "copy_computer_file" | "move_computer_file" | "rename_computer_file" |
        "get_system_resources" | "open_computer_app" | "close_computer_app")
}

#[tauri::command]
fn create_agent_task(app: AppHandle, input: AgentTaskInput) -> Result<String, String> {
    let goal=input.goal.trim();
    if goal.is_empty() || goal.chars().count()>4000 { return Err("الهدف فارغ أو أطول من الحد المسموح.".into()); }
    if input.steps.is_empty() || input.steps.len()>40 { return Err("يجب أن تحتوي الخطة على خطوة واحدة إلى 40 خطوة.".into()); }
    for step in &input.steps {
        if step.title.trim().is_empty() || step.title.chars().count()>240 || !valid_agent_tool(&step.tool) {
            return Err("الخطة تحتوي خطوة أو أداة غير مدعومة.".into());
        }
        if serde_json::to_string(&step.input).map_err(|e|e.to_string())?.len()>16000 {
            return Err("مدخلات إحدى الخطوات أكبر من الحد المسموح.".into());
        }
    }
    let id=format!("agent-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e|e.to_string())?.as_nanos());
    let mut conn=db(&app)?;
    let tx=conn.transaction().map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO agent_tasks(id,goal,status) VALUES(?1,?2,'planned')",params![id,goal]).map_err(|e|e.to_string())?;
    for (index,step) in input.steps.iter().enumerate() {
        let json=serde_json::to_string(&step.input).map_err(|e|e.to_string())?;
        tx.execute("INSERT INTO agent_task_steps(task_id,step_index,title,tool,input_json) VALUES(?1,?2,?3,?4,?5)",
            params![id,index as i64,step.title.trim(),step.tool,json]).map_err(|e|e.to_string())?;
    }
    tx.commit().map_err(|e|e.to_string())?;
    log_computer_action(&app,"إنشاء خطة وكيل محلي",&format!("{} — {} خطوات",goal,input.steps.len()),"success");
    Ok(id)
}

#[tauri::command]
fn list_agent_tasks(app: AppHandle) -> Result<Vec<AgentTask>, String> {
    let conn=db(&app)?;
    let mut stmt=conn.prepare("SELECT id,goal,status,current_step,summary,created_at,updated_at FROM agent_tasks ORDER BY updated_at DESC LIMIT 100").map_err(|e|e.to_string())?;
    let rows=stmt.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?))).map_err(|e|e.to_string())?;
    let mut tasks=Vec::new();
    for row in rows {
        let (id,goal,status,current_step,summary,created_at,updated_at)=row.map_err(|e|e.to_string())?;
        let mut steps_stmt=conn.prepare("SELECT step_index,title,tool,input_json,status,attempts,result,error FROM agent_task_steps WHERE task_id=?1 ORDER BY step_index").map_err(|e|e.to_string())?;
        let steps=steps_stmt.query_map([&id],|r|Ok(AgentTaskStep{step_index:r.get(0)?,title:r.get(1)?,tool:r.get(2)?,input_json:r.get(3)?,status:r.get(4)?,attempts:r.get(5)?,result:r.get(6)?,error:r.get(7)?})).map_err(|e|e.to_string())?.collect::<Result<Vec<_>,_>>().map_err(|e|e.to_string())?;
        tasks.push(AgentTask{id,goal,status,current_step,summary,created_at,updated_at,steps});
    }
    Ok(tasks)
}

#[tauri::command]
fn update_agent_step(app: AppHandle, task_id: String, step_index: i64, status: String, result: Option<String>, error: Option<String>) -> Result<(), String> {
    if !matches!(status.as_str(),"running"|"succeeded"|"failed"|"skipped"|"pending") { return Err("حالة الخطوة غير صالحة.".into()); }
    if step_index<0 { return Err("رقم الخطوة غير صالح.".into()); }
    let result=result.unwrap_or_default(); let error=error.unwrap_or_default();
    if result.len()>20000 || error.len()>8000 { return Err("نتيجة الخطوة أطول من الحد المسموح.".into()); }
    let conn=db(&app)?;
    let changed=conn.execute("UPDATE agent_task_steps SET status=?1,attempts=attempts+CASE WHEN ?1='running' THEN 1 ELSE 0 END,result=?2,error=?3,started_at=CASE WHEN ?1='running' THEN CURRENT_TIMESTAMP ELSE started_at END,finished_at=CASE WHEN ?1 IN ('succeeded','failed','skipped') THEN CURRENT_TIMESTAMP ELSE finished_at END WHERE task_id=?4 AND step_index=?5",
        params![status,result,error,task_id,step_index]).map_err(|e|e.to_string())?;
    if changed==0 { return Err("المهمة أو الخطوة غير موجودة.".into()); }
    let next=conn.query_row("SELECT COALESCE(MIN(step_index),0) FROM agent_task_steps WHERE task_id=?1 AND status NOT IN ('succeeded','skipped')",[&task_id],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?;
    let remaining=conn.query_row("SELECT COUNT(*) FROM agent_task_steps WHERE task_id=?1 AND status NOT IN ('succeeded','skipped')",[&task_id],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?;
    let failed=conn.query_row("SELECT COUNT(*) FROM agent_task_steps WHERE task_id=?1 AND status='failed'",[&task_id],|r|r.get::<_,i64>(0)).map_err(|e|e.to_string())?;
    let task_status=if remaining==0 { if failed>0 {"completed_with_errors"} else {"completed"} } else if status=="failed" {"paused"} else {"running"};
    conn.execute("UPDATE agent_tasks SET current_step=?1,status=?2,updated_at=CURRENT_TIMESTAMP WHERE id=?3",params![next,task_status,task_id]).map_err(|e|e.to_string())?;
    log_computer_action(&app,"تحديث تنفيذ مهمة وكيل",&format!("{} — الخطوة {} — {}",task_id,step_index+1,status),if status=="failed" {"error"} else {"success"});
    Ok(())
}

#[tauri::command]
fn set_agent_task_summary(app: AppHandle, task_id: String, summary: String) -> Result<(),String> {
    if summary.len()>12000 { return Err("التقرير أطول من الحد المسموح.".into()); }
    let conn=db(&app)?;
    let changed=conn.execute("UPDATE agent_tasks SET summary=?1,updated_at=CURRENT_TIMESTAMP WHERE id=?2",params![summary,task_id]).map_err(|e|e.to_string())?;
    if changed==0 { return Err("المهمة غير موجودة.".into()); }
    Ok(())
}

#[tauri::command]
fn resume_agent_task(app: AppHandle, task_id: String) -> Result<Option<AgentTaskStep>,String> {
    let conn=db(&app)?;
    let step=conn.query_row("SELECT step_index,title,tool,input_json,status,attempts,result,error FROM agent_task_steps WHERE task_id=?1 AND status IN ('pending','failed','running') ORDER BY step_index LIMIT 1",[&task_id],|r|Ok(AgentTaskStep{step_index:r.get(0)?,title:r.get(1)?,tool:r.get(2)?,input_json:r.get(3)?,status:r.get(4)?,attempts:r.get(5)?,result:r.get(6)?,error:r.get(7)?})).optional().map_err(|e|e.to_string())?;
    if step.is_some() {
        conn.execute("UPDATE agent_tasks SET status='running',current_step=?1,updated_at=CURRENT_TIMESTAMP WHERE id=?2",params![step.as_ref().unwrap().step_index,task_id]).map_err(|e|e.to_string())?;
    }
    Ok(step)
}


fn parse_agent_plan(raw: &str) -> Result<AgentTaskInput, String> {
    let cleaned=raw.trim().trim_start_matches("```json").trim_start_matches("```").trim_end_matches("```").trim();
    let start=cleaned.find('{').ok_or_else(||"لم ينتج Qwen كائن JSON للخطة.".to_string())?;
    let end=cleaned.rfind('}').ok_or_else(||"خطة Qwen غير مكتملة.".to_string())?;
    let plan: AgentTaskInput=serde_json::from_str(&cleaned[start..=end])
        .map_err(|e|format!("صيغة خطة Qwen غير صالحة: {e}"))?;
    if plan.steps.is_empty() || plan.steps.len()>12 { return Err("يجب أن تتضمن الخطة من خطوة إلى 12 خطوة.".into()); }
    for step in &plan.steps {
        if !valid_agent_tool(&step.tool) { return Err(format!("الأداة غير مسموحة في الخطة: {}",step.tool)); }
        if step.title.trim().is_empty() || step.title.chars().count()>180 { return Err("عنوان إحدى الخطوات غير صالح.".into()); }
        let required: &[&str]=match step.tool.as_str() {
            "search_computer_files"=>&["path","query"],
            "list_computer_files"=>&["path"],
            "read_computer_text_file"=>&["path"],
            "copy_computer_file"|"move_computer_file"=>&["source","destination"],
            "rename_computer_file"=>&["path","new_name"],
            "open_computer_app"=>&["target"],
            "close_computer_app"=>&["process_name"],
            "get_system_resources"=>&[],
            _=>return Err("أداة غير مدعومة.".into())
        };
        for key in required {
            if step.input.get(*key).and_then(|v|v.as_str()).map(|v|!v.trim().is_empty())!=Some(true) {
                return Err(format!("الخطوة '{}' تفتقد الحقل المطلوب '{}'.",step.title,key));
            }
        }
        if step.tool=="get_system_resources" && !step.input.is_object() { return Err("مدخلات أداة الموارد يجب أن تكون كائنًا.".into()); }
    }
    Ok(plan)
}

#[tauri::command]
async fn plan_agent_task(app: AppHandle, state: State<'_, RuntimeState>, goal: String) -> Result<AgentTask, String> {
    let goal=goal.trim().to_string();
    if goal.is_empty() || goal.chars().count()>3000 { return Err("اكتب هدفًا من 1 إلى 3000 حرف.".into()); }
    ensure_server(&app,&state,"qwen3-0.6b").await?;
    let overview=get_computer_overview(app.clone())?;
    let folders=overview.get("folders").cloned().unwrap_or(serde_json::json!([]));
    let system=format!(r#"أنت مخطط مهام محلي داخل Windows. أعد JSON صالحًا فقط بلا Markdown ولا شرح.
المخطط المطلوب: {{"goal":"الهدف المختصر","steps":[{{"title":"وصف واضح","tool":"اسم أداة","input":{{}}}}]}}
الأدوات المسموحة ومدخلاتها:
- search_computer_files: path, query
- list_computer_files: path
- read_computer_text_file: path
- copy_computer_file: source, destination
- move_computer_file: source, destination
- rename_computer_file: path, new_name
- get_system_resources: {{}}
- open_computer_app: target
- close_computer_app: process_name
المجلدات المتاحة والمصرح بها فقط: {folders}
قواعد صارمة: 1) استخدم المسارات الموجودة حرفيًا ضمن المجلدات المصرح بها، ولا تخترع مسارات. 2) لا تنفذ حذفًا أو تثبيتًا أو تغيير إعدادات النظام أو أوامر طرفية أو أوامر PowerShell. 3) لا تستخدم إلا الأدوات أعلاه. 4) لا تتجاوز 8 خطوات. 5) إذا كان المطلوب يحتاج معلومات غير موجودة أو مسارًا غير مصرح، أنشئ خطوة قراءة/بحث فقط أو أعد خطة خطوة واحدة توضح النقص في title واستخدم get_system_resources فقط إذا كان ذا صلة. 6) لا تكرر الخطوات. 7) لا تخترع نتائج؛ كل خطوة أداة فعلية."#);
    let settings=ChatSettings{temperature:0.7,max_tokens:768,context_messages:2,threads:2};
    let messages=vec![
        serde_json::json!({"role":"system","content":system}),
        serde_json::json!({"role":"user","content":goal})
    ];
    let mut last_error=String::new();
    let mut previous_raw=String::new();
    for attempt in 0..2 {
        let prompt_messages=if attempt==0 { messages.clone() } else {
            vec![
                serde_json::json!({"role":"system","content":"أصلح JSON السابق ليطابق المخطط. أعد JSON صالحًا فقط. لا تضف أدوات غير مسموحة ولا تغيّر الهدف."}),
                serde_json::json!({"role":"user","content":format!("الهدف: {goal}\\nالخطة السابقة: {previous_raw}\\nخطأ التحقق: {last_error}")})
            ]
        };
        let raw=ask_local(&app,QWEN3_PORT,&prompt_messages,&settings,"agent-plan").await?;
        previous_raw=raw.clone();
        match parse_agent_plan(&raw) {
            Ok(mut plan)=>{
                plan.goal=goal.clone();
                let id=create_agent_task(app.clone(),plan)?;
                let task=list_agent_tasks(app.clone())?.into_iter().find(|t|t.id==id).ok_or_else(||"تم حفظ الخطة لكن تعذر قراءتها.".to_string())?;
                let _=app.emit("agent-task-updated",&task);
                return Ok(task);
            },
            Err(e)=>last_error=e
        }
    }
    Err(format!("تعذر اعتماد خطة قابلة للتحقق من Qwen: {last_error}"))
}

fn execute_agent_tool(app: AppHandle, tool: &str, input: &serde_json::Value) -> Result<serde_json::Value,String> {
    let string=|key:&str| input.get(key).and_then(|v|v.as_str()).map(str::to_string).ok_or_else(||format!("مدخل الأداة يفتقد {key}"));
    match tool {
        "search_computer_files"=>serde_json::to_value(search_computer_files(app,string("path")?,string("query")?)?).map_err(|e|e.to_string()),
        "list_computer_files"=>serde_json::to_value(list_computer_files(app,string("path")?)?).map_err(|e|e.to_string()),
        "read_computer_text_file"=>Ok(serde_json::json!({"content":read_computer_text_file(app,string("path")?)?})),
        "copy_computer_file"=>{
            let source=string("source")?; let destination=string("destination")?;
            copy_computer_file(app.clone(),source.clone(),destination.clone())?;
            let target=PathBuf::from(&destination);
            if !target.exists() || !PathBuf::from(&source).exists() { return Err("فشل التحقق بعد النسخ: لم يظهر الملف الهدف أو اختفى المصدر.".into()); }
            Ok(serde_json::json!({"source":source,"destination":destination,"verified":true}))
        },
        "move_computer_file"=>{
            let source=string("source")?; let destination=string("destination")?;
            move_computer_file(app,source.clone(),destination.clone())?;
            if PathBuf::from(&source).exists() || !PathBuf::from(&destination).exists() { return Err("فشل التحقق بعد النقل.".into()); }
            Ok(serde_json::json!({"source":source,"destination":destination,"verified":true}))
        },
        "rename_computer_file"=>{
            let path=string("path")?; let new_name=string("new_name")?;
            let renamed=rename_computer_file(app,path.clone(),new_name)?;
            if !PathBuf::from(&renamed).exists() { return Err("فشل التحقق بعد إعادة التسمية.".into()); }
            Ok(serde_json::json!({"path":renamed,"verified":true}))
        },
        "get_system_resources"=>get_system_resources(),
        "open_computer_app"=>Ok(serde_json::json!({"message":open_computer_app(app,string("target")?)?})),
        "close_computer_app"=>Ok(serde_json::json!({"message":close_computer_app(app,string("process_name")?)?})),
        _=>Err("الأداة غير مدرجة في قائمة التنفيذ الآمن.".into())
    }
}

#[tauri::command]
async fn run_agent_task(app: AppHandle, task_id: String) -> Result<AgentTask,String> {
    if !task_id.starts_with("agent-") { return Err("معرّف المهمة غير صالح.".into()); }
    let initial=list_agent_tasks(app.clone())?.into_iter().find(|t|t.id==task_id).ok_or_else(||"المهمة غير موجودة.".to_string())?;
    if matches!(initial.status.as_str(),"completed"|"completed_with_errors") { return Ok(initial); }
    let conn=db(&app)?;
    conn.execute("UPDATE agent_tasks SET status='running',updated_at=CURRENT_TIMESTAMP WHERE id=?1",[&task_id]).map_err(|e|e.to_string())?;
    let _=app.emit("agent-task-progress",serde_json::json!({"task_id":task_id,"status":"running"}));
    let total_steps=initial.steps.len();
    let pending=initial.steps.into_iter().filter(|s|!matches!(s.status.as_str(),"succeeded"|"skipped")).collect::<Vec<_>>();
    for step in pending {
        if needs_file_recovery_review(&step.status, &step.tool, &step.error) {
            let reason = if step.status == "running" {
                "توقفت العملية أثناء تنفيذ سابق، ولا يمكن إثبات هل اكتمل أثرها أم لا."
            } else {
                "هذه الخطوة متوقفة بالفعل بانتظار مراجعة نتيجة العملية السابقة."
            };
            if step.status == "running" {
                update_agent_step(
                    app.clone(),
                    task_id.clone(),
                    step.step_index,
                    "failed".into(),
                    None,
                    Some(format!("RECOVERY_BLOCKED: {reason}")),
                )?;
            }
            let report = format!(
                "توقفت المهمة بأمان عند الخطوة {} من {}.\nالخطوة: {}\nالأداة: {}\nالسبب: {}\nلم أُعِد تنفيذ عملية الملفات تلقائيًا حتى لا أكرر نسخًا أو نقلًا أو إعادة تسمية قد تكون نُفذت بالفعل. افحص المصدر والوجهة ثم أعد التخطيط أو عالج الخطوة يدويًا.",
                step.step_index + 1,
                total_steps,
                step.title,
                step.tool,
                reason
            );
            set_agent_task_summary(app.clone(), task_id.clone(), report)?;
            return list_agent_tasks(app.clone())?
                .into_iter()
                .find(|t| t.id == task_id)
                .ok_or_else(|| "تعذر تحميل حالة المهمة بعد إيقاف الاستئناف الآمن.".into());
        }
        let mut succeeded=false;
        let mut last_error=String::new();
        let max_attempts = max_agent_tool_attempts(&step.tool);
        for _ in 0..max_attempts {
            update_agent_step(app.clone(),task_id.clone(),step.step_index,"running".into(),None,None)?;
            let parsed:serde_json::Value=serde_json::from_str(&step.input_json).map_err(|e|format!("مدخلات الخطوة تالفة: {e}"))?;
            let app_for_tool=app.clone(); let tool=step.tool.clone();
            let outcome=tokio::task::spawn_blocking(move||execute_agent_tool(app_for_tool,&tool,&parsed)).await.map_err(|e|format!("تعذر تشغيل أداة Windows: {e}"))?;
            match outcome {
                Ok(value)=>{
                    let serialized=serde_json::to_string(&value).unwrap_or_else(|_|"{}".into());
                    update_agent_step(app.clone(),task_id.clone(),step.step_index,"succeeded".into(),Some(serialized),None)?;
                    let _=app.emit("agent-task-progress",serde_json::json!({"task_id":task_id,"step_index":step.step_index,"status":"succeeded","title":step.title}));
                    succeeded=true; break;
                },
                Err(error)=>{
                    last_error = if is_non_idempotent_file_tool(&step.tool) {
                        format!("RECOVERY_BLOCKED: نتيجة عملية الملفات غير مؤكدة؛ أوقفت إعادة المحاولة التلقائية. السبب الأصلي: {error}")
                    } else {
                        error
                    };
                    update_agent_step(app.clone(),task_id.clone(),step.step_index,"failed".into(),None,Some(last_error.clone()))?;
                    let progress_status = if is_non_idempotent_file_tool(&step.tool) { "recovery_blocked" } else { "retrying" };
                    let _=app.emit("agent-task-progress",serde_json::json!({"task_id":task_id,"step_index":step.step_index,"status":progress_status,"error":last_error}));
                    if !is_non_idempotent_file_tool(&step.tool) {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                    }
                }
            }
        }
        if !succeeded {
            let report = if is_non_idempotent_file_tool(&step.tool) {
                format!("توقفت المهمة بأمان عند الخطوة {} من {}.\nالخطوة: {}\nالأداة: {}\nالسبب: {}\nلم تتم إعادة المحاولة تلقائيًا لأن نتيجة عملية الملفات قد تكون غير مؤكدة. افحص المصدر والوجهة قبل إعادة التخطيط.", step.step_index + 1, total_steps, step.title, step.tool, last_error)
            } else {
                format!("توقفت المهمة عند الخطوة {} من {}.\nالخطوة: {}\nالأداة: {}\nالسبب بعد {} محاولات: {}\nيمكن استئناف المهمة لاحقًا بعد معالجة السبب.", step.step_index + 1, total_steps, step.title, step.tool, max_attempts, last_error)
            };
            set_agent_task_summary(app.clone(),task_id.clone(),report)?;
            let tasks=list_agent_tasks(app.clone())?;
            return tasks.into_iter().find(|t|t.id==task_id).ok_or_else(||"تعذر تحميل حالة المهمة بعد التوقف.".into());
        }
    }
    let final_task=list_agent_tasks(app.clone())?.into_iter().find(|t|t.id==task_id).ok_or_else(||"تعذر تحميل المهمة بعد التنفيذ.".to_string())?;
    let succeeded=final_task.steps.iter().filter(|s|s.status=="succeeded").count();
    let failed=final_task.steps.iter().filter(|s|s.status=="failed").count();
    let report=format!("تقرير التنفيذ\nالهدف: {}\nالخطوات الناجحة: {} من {}\nالخطوات الفاشلة: {}\nالحالة: {}",final_task.goal,succeeded,final_task.steps.len(),failed,if failed==0 {"اكتملت"} else {"اكتملت مع أخطاء"});
    set_agent_task_summary(app.clone(),task_id.clone(),report)?;
    let updated=list_agent_tasks(app.clone())?.into_iter().find(|t|t.id==task_id).ok_or_else(||"تعذر قراءة التقرير النهائي.".to_string())?;
    let _=app.emit("agent-task-updated",&updated);
    Ok(updated)
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let handle=app.handle().clone();
            if let Err(error)=seed_offline_assets(&handle) { eprintln!("Offline asset staging warning: {error}"); }
            #[cfg(not(windows))]
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(5));
                let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d|d.as_secs() as i64).unwrap_or(0);
                if let Ok(conn)=db(&handle) {
                    let due={ let mut stmt=match conn.prepare("SELECT id,title,repeat_seconds FROM scheduled_tasks WHERE enabled=1 AND due_at<=?1") { Ok(s)=>s,Err(_)=>continue };
                        let rows=match stmt.query_map([now],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get::<_,i64>(2)?))) { Ok(r)=>r,Err(_)=>continue }; rows.filter_map(Result::ok).collect::<Vec<_>>() };
                    for (id,title,repeat) in due {
                        if conn.execute("INSERT INTO task_notifications(task_id,title,fired_at) VALUES(?1,?2,?3)",params![id,title,now]).is_ok() {
                            let notification_id=conn.last_insert_rowid();
                            let _=handle.emit("scheduled-task-due",serde_json::json!({"id":notification_id,"task_id":id,"title":title,"fired_at":now}));
                        }
                        if repeat>0 { let _=conn.execute("UPDATE scheduled_tasks SET due_at=?1,last_fired=?2 WHERE id=?3",params![now+repeat,now,id]); } else { let _=conn.execute("UPDATE scheduled_tasks SET enabled=0,last_fired=?1 WHERE id=?2",params![now,id]); }
                    }
                }
            });
            Ok(())
        })
        .manage(RuntimeState::default())
        .invoke_handler(tauri::generate_handler![list_models,download_model,load_local_messages,get_chat_settings,save_chat_settings,export_conversations,import_conversations,list_conversations,create_conversation,rename_conversation,delete_conversation,set_conversation_archived,set_conversation_pinned,load_conversation_messages,chat_local,extract_attachment,synthesize_speech,download_voice_model,transcribe_audio,save_memory,list_memories,update_memory,delete_memory,export_memories,import_memories,list_activity_events,list_scheduled_tasks,create_scheduled_task,update_scheduled_task,delete_scheduled_task,list_pending_task_notifications,acknowledge_task_notification,save_feedback,get_local_status,stop_local_model,check_updates,get_computer_overview,choose_computer_folder,revoke_computer_folder,list_computer_files,read_computer_text_file,search_computer_files,copy_computer_file,move_computer_file,rename_computer_file,get_system_resources,open_computer_app,close_computer_app,create_agent_task,list_agent_tasks,update_agent_step,set_agent_task_summary,resume_agent_task,plan_agent_task,run_agent_task])
        .build(tauri::generate_context!())
        .expect("error while building AbanoubAI Desktop")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                stop_child(&app_handle.state::<RuntimeState>());
            }
        });
}

#[cfg(test)]
mod agent_planning_tests {
    use super::{is_non_idempotent_file_tool, max_agent_tool_attempts, needs_file_recovery_review, parse_agent_plan, valid_agent_tool};

    #[test]
    fn accepts_only_allowlisted_windows_tools() {
        assert!(valid_agent_tool("list_computer_files"));
        assert!(valid_agent_tool("get_system_resources"));
        assert!(valid_agent_tool("close_computer_app"));
        assert!(!valid_agent_tool("run_powershell"));
        assert!(!valid_agent_tool("delete_computer_file"));
        assert!(is_non_idempotent_file_tool("copy_computer_file"));
        assert!(is_non_idempotent_file_tool("move_computer_file"));
        assert!(is_non_idempotent_file_tool("rename_computer_file"));
        assert!(!is_non_idempotent_file_tool("list_computer_files"));
        assert_eq!(max_agent_tool_attempts("copy_computer_file"), 1);
        assert_eq!(max_agent_tool_attempts("move_computer_file"), 1);
        assert_eq!(max_agent_tool_attempts("rename_computer_file"), 1);
        assert_eq!(max_agent_tool_attempts("list_computer_files"), 3);
        assert!(needs_file_recovery_review("running", "move_computer_file", ""));
        assert!(!needs_file_recovery_review("running", "list_computer_files", ""));
        assert!(needs_file_recovery_review("failed", "copy_computer_file", "RECOVERY_BLOCKED: uncertain"));
    }

    #[test]
    fn validates_plan_json_and_required_arguments() {
        let valid=r#"{"goal":"عرض ملفات المستندات","steps":[{"title":"عرض المجلد","tool":"list_computer_files","input":{"path":"C:\\Users\\Student\\Documents"}}]}"#;
        assert!(parse_agent_plan(valid).is_ok());
        let invalid=r#"{"goal":"حذف الملفات","steps":[{"title":"حذف","tool":"delete_computer_file","input":{"path":"C:\\Users\\Student\\Documents"}}]}"#;
        assert!(parse_agent_plan(invalid).is_err());
        let missing=r#"{"goal":"عرض الملفات","steps":[{"title":"بحث","tool":"search_computer_files","input":{"path":"C:\\Users\\Student\\Documents"}}]}"#;
        assert!(parse_agent_plan(missing).is_err());
    }
}


#[cfg(test)]
mod conversation_archive_migration_tests {
    use super::ensure_conversation_archive_column;
    use rusqlite::Connection;

    #[test]
    fn archive_migration_is_idempotent_and_preserves_existing_chats() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations(id TEXT PRIMARY KEY,title TEXT NOT NULL);
             INSERT INTO conversations(id,title) VALUES('chat-existing','محادثة قديمة');"
        ).unwrap();

        ensure_conversation_archive_column(&conn).unwrap();
        ensure_conversation_archive_column(&conn).unwrap();

        let title: String = conn.query_row(
            "SELECT title FROM conversations WHERE id='chat-existing'", [], |row| row.get(0)
        ).unwrap();
        let column_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('conversations') WHERE name='archived_at'",
            [], |row| row.get(0)
        ).unwrap();
        assert_eq!(title, "محادثة قديمة");
        assert_eq!(column_count, 1);
    }
}

#[cfg(test)]
mod conversation_pinning_migration_tests {
    use super::{ensure_conversation_pinned_column, ConversationBackup};
    use rusqlite::Connection;

    #[test]
    fn pin_migration_is_idempotent_and_defaults_existing_chats_to_unpinned() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE conversations(id TEXT PRIMARY KEY,title TEXT NOT NULL);
             INSERT INTO conversations(id,title) VALUES('chat-existing','محادثة قديمة');"
        ).unwrap();

        ensure_conversation_pinned_column(&conn).unwrap();
        ensure_conversation_pinned_column(&conn).unwrap();

        let pinned: bool = conn.query_row(
            "SELECT pinned FROM conversations WHERE id='chat-existing'", [], |row| row.get(0)
        ).unwrap();
        assert!(!pinned);
        conn.execute("UPDATE conversations SET pinned=1 WHERE id='chat-existing'", []).unwrap();
        let persisted: bool = conn.query_row(
            "SELECT pinned FROM conversations WHERE id='chat-existing'", [], |row| row.get(0)
        ).unwrap();
        assert!(persisted);
    }

    #[test]
    fn pinned_state_survives_backup_export_and_import_round_trip() {
        let backup = ConversationBackup {
            format: "abanoubai-conversation-backup".into(),
            version: 1,
            conversations: vec![super::ConversationBackupItem {
                id: "chat-pinned".into(),
                title: "محادثة مميزة".into(),
                pinned: true,
                messages: vec![super::ConversationBackupMessage {
                    role: "user".into(),
                    content: "اختبار".into(),
                }],
            }],
        };

        let exported = serde_json::to_string(&backup).unwrap();
        assert!(exported.contains("\"pinned\":true"));

        let restored: ConversationBackup = serde_json::from_str(&exported).unwrap();
        assert!(restored.conversations[0].pinned);
        assert_eq!(restored.conversations[0].id, "chat-pinned");
        assert_eq!(restored.conversations[0].messages[0].content, "اختبار");
    }

    #[test]
    fn old_backups_default_pinned_to_false() {
        let old_backup = r#"{"format":"abanoubai-conversation-backup","version":1,"conversations":[{"id":"chat-old","title":"قديم","messages":[]}]}"#;
        let parsed: ConversationBackup = serde_json::from_str(old_backup).unwrap();
        assert!(!parsed.conversations[0].pinned);
    }
}

#[cfg(test)]
mod model_artifact_tests {
    use super::model_size_valid;

    #[test]
    fn accepts_only_the_exact_pinned_model_size() {
        assert!(model_size_valid(396_704_672, 396_704_672));
        assert!(!model_size_valid(390_000_000, 396_704_672));
        assert!(!model_size_valid(396_704_671, 396_704_672));
        assert!(!model_size_valid(396_704_673, 396_704_672));
    }
}

#[cfg(test)]
mod memory_safety_tests {
    use super::is_sensitive_memory;

    #[test]
    fn rejects_labeled_credentials_and_secret_prefixes() {
        for value in [
            "API key: sk-proj-example",
            "password = example123",
            "Bearer eyJhbGciOiJIUzI1NiJ9",
            "GitHub token ghp_example123",
            "مفتاح API الخاص بي",
            "كلمة المرور للحساب",
        ] {
            assert!(is_sensitive_memory(value), "should reject: {value}");
        }
    }

    #[test]
    fn rejects_long_digit_sequences_but_keeps_normal_learning_facts() {
        assert!(is_sensitive_memory("phone number 201234567890"));
        assert!(!is_sensitive_memory("I prefer short English lessons every day."));
        assert!(!is_sensitive_memory("The project uses Qwen 0.5B and Llama 1B."));
    }
}

#[cfg(test)]
mod computer_access_tests {
    use super::path_is_within;

    #[test]
    fn approved_paths_are_limited_to_selected_root() {
        assert!(path_is_within(
            "C:\\Users\\Student\\Documents\\notes.txt",
            "C:\\Users\\Student\\Documents"
        ));
        assert!(path_is_within(
            "c:/users/student/documents",
            "C:\\Users\\Student\\Documents\\"
        ));
        assert!(!path_is_within(
            "C:\\Users\\Student\\Documents-old\\secrets.txt",
            "C:\\Users\\Student\\Documents"
        ));
        assert!(!path_is_within(
            "C:\\Windows\\System32",
            "C:\\Users\\Student\\Documents"
        ));
    }
}




#[cfg(test)]
mod model_download_tests {
    use super::{content_range_start, model_content_integrity_valid, model_size_valid};
    use sha2::{Digest, Sha256};
    use std::io::Cursor;

    #[test]
    fn parses_http_content_range_start_offset() {
        assert_eq!(content_range_start("bytes 128-255/1024"), Some(128));
        assert_eq!(content_range_start("bytes 0-255/1024"), Some(0));
        assert_eq!(content_range_start("bytes */1024"), None);
        assert_eq!(content_range_start("items 128-255/1024"), None);
        assert_eq!(content_range_start("bytes invalid/1024"), None);
    }

    #[test]
    fn requires_exact_model_file_size() {
        assert!(model_size_valid(396_704_672, 396_704_672));
        assert!(!model_size_valid(396_704_671, 396_704_672));
        assert!(!model_size_valid(396_704_673, 396_704_672));
    }

    #[test]
    fn rejects_same_size_model_with_wrong_sha256() {
        let expected = hex::encode(Sha256::digest(b"good"));
        assert!(model_content_integrity_valid(Cursor::new(b"good"), 4, &expected).unwrap());
        assert!(!model_content_integrity_valid(Cursor::new(b"evil"), 4, &expected).unwrap());
        assert!(!model_content_integrity_valid(Cursor::new(b"good!"), 4, &expected).unwrap());
    }
}


#[cfg(test)]
mod agent_recovery_guard_tests {
    use super::{is_non_idempotent_file_tool, max_agent_tool_attempts, needs_file_recovery_review};

    #[test]
    fn file_mutations_are_never_automatically_retried() {
        for tool in ["copy_computer_file", "move_computer_file", "rename_computer_file"] {
            assert!(is_non_idempotent_file_tool(tool), "{tool} must be treated as non-idempotent");
            assert_eq!(max_agent_tool_attempts(tool), 1, "{tool} must have one attempt");
        }
    }

    #[test]
    fn interrupted_file_mutations_require_manual_recovery_review() {
        for tool in ["copy_computer_file", "move_computer_file", "rename_computer_file"] {
            assert!(needs_file_recovery_review("running", tool, ""));
        }
    }

    #[test]
    fn ordinary_tools_keep_bounded_retries() {
        for tool in ["search_computer_files", "list_computer_files", "read_computer_text_file", "get_system_resources"] {
            assert!(!is_non_idempotent_file_tool(tool));
            assert_eq!(max_agent_tool_attempts(tool), 3);
            assert!(!needs_file_recovery_review("running", tool, ""));
        }
    }

    #[test]
    fn persisted_recovery_marker_blocks_future_replay() {
        assert!(needs_file_recovery_review(
            "failed",
            "copy_computer_file",
            "RECOVERY_BLOCKED: outcome is uncertain"
        ));
        assert!(needs_file_recovery_review(
            "failed",
            "read_computer_text_file",
            "RECOVERY_BLOCKED: explicit operator review required"
        ));
    }
}
