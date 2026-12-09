#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use reqwest::Client;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::Duration,
    io::Read,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::AsyncWriteExt, time::sleep};

const PORT: u16 = 39281;
const API: &str = "http://127.0.0.1:39281/v1/chat/completions";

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
}

const MODELS: [ModelSpec; 2] = [
    ModelSpec {
        id: "qwen-0.5b",
        name: "Qwen2.5 0.5B Instruct",
        filename: "Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
        bytes: 397_807_936,
        repo: "second-state/Qwen2.5-0.5B-Instruct-GGUF",
        revision: "fe598d5622c0990fbe85cfab3d02550fb3e6682d",
        license: "Apache-2.0",
    },
    ModelSpec {
        id: "llama-1b",
        name: "Llama 3.2 1B Instruct",
        filename: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
        bytes: 807_694_464,
        repo: "bartowski/Llama-3.2-1B-Instruct-GGUF",
        revision: "067b946cf014b7c697f3654f621d577a3e3afd1c",
        license: "Llama 3.2 Community License",
    },
];

#[derive(Default)]
struct RuntimeState {
    child: Mutex<Option<Child>>,
    active_model: Mutex<Option<String>>,
}

#[derive(Serialize)]
struct ChatReply {
    text: String,
    model: String,
}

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

fn db(app: &AppHandle) -> Result<Connection, String> {
    let (base, _) = app_dirs(app)?;
    let conn = Connection::open(base.join("abanoubai-local.sqlite3")).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS conversations(
           id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
           updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
         CREATE VIRTUAL TABLE IF NOT EXISTS memory_search USING fts5(content, tokenize='unicode61');"
    ).map_err(|e| e.to_string())?;
    Ok(conn)
}

fn spec(id: &str) -> Result<&'static ModelSpec, String> {
    MODELS.iter().find(|m| m.id == id).ok_or_else(|| "النموذج غير معروف".into())
}

fn model_path(models: &Path, model: &ModelSpec) -> PathBuf { models.join(model.filename) }

#[tauri::command]
fn list_models(app: AppHandle, state: State<'_, RuntimeState>) -> Result<Vec<ModelInfo>, String> {
    let (_, dir) = app_dirs(&app)?;
    let active = state.active_model.lock().map_err(|e| e.to_string())?.clone();
    Ok(MODELS.iter().map(|m| ModelInfo {
        id: m.id, name: m.name, filename: m.filename, bytes: m.bytes, license: m.license,
        downloaded: model_path(&dir, m).metadata().map(|x| x.len() == m.bytes).unwrap_or(false),
        active: active.as_deref() == Some(m.id),
    }).collect())
}

#[tauri::command]
async fn download_model(app: AppHandle, id: String) -> Result<(), String> {
    let model = spec(&id)?;
    let (_, dir) = app_dirs(&app)?;
    let final_path = model_path(&dir, model);
    if final_path.metadata().map(|m| m.len() == model.bytes).unwrap_or(false) { return Ok(()); }
    let temp = dir.join(format!("{}.download", model.filename));
    let url = format!("https://huggingface.co/{}/resolve/{}/{}?download=true", model.repo, model.revision, model.filename);
    let client = Client::builder().timeout(Duration::from_secs(60 * 60)).build().map_err(|e| e.to_string())?;
    let mut response = client.get(url).send().await.map_err(|e| format!("تعذر تنزيل النموذج: {e}"))?;
    if !response.status().is_success() { return Err(format!("خادم النماذج أعاد الحالة {}", response.status())); }
    let mut file = tokio::fs::File::create(&temp).await.map_err(|e| e.to_string())?;
    let mut received: u64 = 0;
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        received += chunk.len() as u64;
        if received > model.bytes { let _ = tokio::fs::remove_file(&temp).await; return Err("حجم الملف أكبر من المتوقع؛ أوقفنا التنزيل".into()); }
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        let pct = ((received as f64 / model.bytes as f64) * 100.0).floor() as u8;
        let _ = app.emit("model-download-progress", serde_json::json!({"id":id,"percent":pct,"received":received,"total":model.bytes}));
    }
    file.flush().await.map_err(|e| e.to_string())?;
    file.sync_all().await.map_err(|e| e.to_string())?;
    drop(file);
    if received != model.bytes {
        let _ = tokio::fs::remove_file(&temp).await;
        return Err(format!("الملف غير مكتمل: {received} من {} بايت", model.bytes));
    }
    if final_path.exists() { tokio::fs::remove_file(&final_path).await.map_err(|e| e.to_string())?; }
    tokio::fs::rename(&temp, &final_path).await.map_err(|e| e.to_string())?;
    let mut source = fs::File::open(&final_path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1024 * 1024];
    loop {
        let n = source.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 { break; }
        hasher.update(&buffer[..n]);
    }
    let digest = hex::encode(hasher.finalize());
    let mut conn = db(&app)?;
    conn.execute("INSERT OR REPLACE INTO model_registry(id,file_name,bytes,sha256,revision) VALUES(?1,?2,?3,?4,?5)",
        params![model.id, model.filename, model.bytes, digest, model.revision]).map_err(|e| e.to_string())?;
    Ok(())
}

fn stop_child(state: &RuntimeState) {
    if let Ok(mut slot) = state.child.lock() {
        if let Some(mut child) = slot.take() { let _ = child.kill(); let _ = child.wait(); }
    }
    if let Ok(mut active) = state.active_model.lock() { *active = None; }
}

fn server_path(app: &AppHandle) -> Result<PathBuf, String> {
    let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
    let candidates = [resource.join("binaries").join("llama-server.exe"), resource.join("llama-server.exe")];
    candidates.into_iter().find(|p| p.exists()).ok_or_else(|| "محرك llama-server غير موجود داخل حزمة التطبيق".into())
}

async fn ensure_server(app: &AppHandle, state: &RuntimeState, id: &str) -> Result<(), String> {
    let model = spec(id)?;
    let (_, dir) = app_dirs(app)?;
    let path = model_path(&dir, model);
    if !path.metadata().map(|m| m.len() == model.bytes).unwrap_or(false) {
        return Err("نزّل النموذج أولًا من مدير النماذج".into());
    }
    let already = state.active_model.lock().map_err(|e| e.to_string())?.as_deref() == Some(id);
    if !already {
        stop_child(state);
        let exe = server_path(app)?;
        let child = Command::new(exe)
            .arg("--model").arg(&path).arg("--host").arg("127.0.0.1").arg("--port").arg(PORT.to_string())
            .arg("--ctx-size").arg("1024").arg("--threads").arg("2").arg("--threads-batch").arg("2")
            .arg("--n-gpu-layers").arg("0").arg("--no-webui")
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|e| format!("تعذر تشغيل المحرك المحلي: {e}"))?;
        *state.child.lock().map_err(|e| e.to_string())? = Some(child);
        *state.active_model.lock().map_err(|e| e.to_string())? = Some(id.to_string());
    }
    let client = Client::new();
    for _ in 0..60 {
        if client.get(format!("http://127.0.0.1:{PORT}/health")).send().await.map(|r| r.status().is_success()).unwrap_or(false) { return Ok(()); }
        sleep(Duration::from_millis(500)).await;
    }
    stop_child(state);
    Err("النموذج لم يبدأ خلال 30 ثانية. جرّب النموذج الأصغر أو أغلق البرامج الأخرى.".into())
}

#[tauri::command]
async fn chat_local(app: AppHandle, state: State<'_, RuntimeState>, model_id: String, message: String) -> Result<ChatReply, String> {
    if message.trim().is_empty() { return Err("اكتب رسالة أولًا".into()); }
    ensure_server(&app, &state, &model_id).await?;
    let conn = db(&app)?;
    let conversation_id = "local-default";
    conn.execute("INSERT OR IGNORE INTO conversations(id,title) VALUES(?1,?2)", params![conversation_id, message.chars().take(60).collect::<String>()]).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'user',?2,?3)", params![conversation_id,message,model_id]).map_err(|e| e.to_string())?;
    let mut history = Vec::<serde_json::Value>::new();
    let mut stmt = conn.prepare("SELECT role,content FROM messages WHERE conversation_id=?1 ORDER BY id DESC LIMIT 12").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([conversation_id], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|e| e.to_string())?;
    for row in rows { let (role,content)=row.map_err(|e| e.to_string())?; history.push(serde_json::json!({"role":role,"content":content})); }
    history.reverse();
    let memories = {
        let mut s=conn.prepare("SELECT content FROM memories ORDER BY id DESC LIMIT 12").map_err(|e|e.to_string())?;
        let rows=s.query_map([],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())?;
        rows.filter_map(Result::ok).collect::<Vec<_>>().join("\n")
    };
    let mut messages = vec![serde_json::json!({"role":"system","content":format!("أنت مساعد AbanoubAI المحلي. أجب بالعربية بوضوح. لا تدّع تنفيذ أدوات أو اتصال بالإنترنت. استخدم الذكريات التالية عند صلتها بالسؤال: {memories}")})];
    messages.extend(history);
    let client=Client::builder().timeout(Duration::from_secs(180)).build().map_err(|e|e.to_string())?;
    let result=client.post(API).json(&serde_json::json!({"model":"local-model","messages":messages,"temperature":0.4,"max_tokens":256,"stream":false})).send().await.map_err(|e|format!("فشل الاتصال بالمحرك المحلي: {e}"))?;
    if !result.status().is_success() { return Err(format!("المحرك المحلي أعاد الحالة {}",result.status())); }
    let body:serde_json::Value=result.json().await.map_err(|e|e.to_string())?;
    let answer=body["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().to_string();
    if answer.is_empty() { return Err("النموذج لم يُنتج ردًا".into()); }
    conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'assistant',?2,?3)",params![conversation_id,answer,model_id]).map_err(|e|e.to_string())?;
    Ok(ChatReply{text:answer,model:model_id})
}

#[tauri::command]
fn save_memory(app: AppHandle, content: String) -> Result<(), String> {
    if content.trim().is_empty() { return Err("الذاكرة فارغة".into()); }
    let conn=db(&app)?;
    conn.execute("INSERT INTO memories(content) VALUES(?1)",[content.trim()]).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO memory_search(content) VALUES(?1)",[content.trim()]).map_err(|e|e.to_string())?;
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
    let active=state.active_model.lock().map_err(|e|e.to_string())?.clone();
    let installed=MODELS.iter().filter(|m|model_path(&dir,m).metadata().map(|x|x.len()==m.bytes).unwrap_or(false)).count();
    Ok(serde_json::json!({"offline_database":"ready","installed_models":installed,"active_model":active,"memories":memories,"feedback_records":feedback,"auto_training":false,"improvement":"local memory + feedback + retrieval; model weights remain unchanged"}))
}

#[tauri::command]
fn stop_local_model(state: State<'_, RuntimeState>) { stop_child(&state); }


#[tauri::command]
async fn check_updates() -> Result<serde_json::Value, String> {
    let client = Client::builder().user_agent("AbanoubAI-Desktop").timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
    let response = client.get("https://api.github.com/repos/aabbanoup-a11y/reflex-nexus/releases/latest")
        .send().await.map_err(|e| format!("تعذر فحص التحديثات: {e}"))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(serde_json::json!({"available":false,"message":"لم يتم نشر إصدار مستقر بعد."}));
    }
    if !response.status().is_success() { return Err(format!("فشل فحص التحديثات: HTTP {}", response.status())); }
    let release: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "available": true,
        "version": release["tag_name"],
        "url": release["html_url"],
        "published_at": release["published_at"],
        "notes": release["body"]
    }))
}

fn main() {
    tauri::Builder::default()
        .manage(RuntimeState::default())
        .invoke_handler(tauri::generate_handler![list_models,download_model,chat_local,save_memory,save_feedback,get_local_status,stop_local_model,check_updates])
        .run(tauri::generate_context!())
        .expect("error while running AbanoubAI Desktop");
}
