#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use reqwest::Client;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::Duration,
    io::{Read, Write},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{io::AsyncWriteExt, time::sleep};

const QWEN_PORT: u16 = 39281;
const LLAMA_PORT: u16 = 39282;
const QWEN3_PORT: u16 = 39283;
fn port_for(id: &str) -> Result<u16, String> { match id { "qwen-0.5b" => Ok(QWEN_PORT), "llama-1b" => Ok(LLAMA_PORT), "qwen3-0.6b" => Ok(QWEN3_PORT), _ => Err("النموذج غير معروف".into()) } }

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

const MODELS: [ModelSpec; 3] = [
    ModelSpec {
        id: "qwen-0.5b",
        name: "Qwen2.5 0.5B Instruct",
        filename: "Qwen2.5-0.5B-Instruct-Q4_K_M.gguf",
        bytes: 397_807_936,
        repo: "second-state/Qwen2.5-0.5B-Instruct-GGUF",
        revision: "fe598d5622c0990fbe85cfab3d02550fb3e6682d",
        license: "Apache-2.0",
        sha256: None,
    },
    ModelSpec {
        id: "llama-1b",
        name: "Llama 3.2 1B Instruct",
        filename: "Llama-3.2-1B-Instruct-Q4_K_M.gguf",
        bytes: 807_694_464,
        repo: "bartowski/Llama-3.2-1B-Instruct-GGUF",
        revision: "067b946cf014b7c697f3654f621d577a3e3afd1c",
        license: "Llama 3.2 Community License",
        sha256: None,
    },
    ModelSpec {
        id: "qwen3-0.6b",
        name: "Qwen3 0.6B Instruct — بديل اختياري",
        filename: "Qwen_Qwen3-0.6B-Q4_K_M.gguf",
        bytes: 484_220_320,
        repo: "bartowski/Qwen_Qwen3-0.6B-GGUF",
        revision: "7bcae0bc7b0606f1e948f8cdb31b98a2c10635db",
        license: "Apache-2.0",
        sha256: None,
    },
];

#[derive(Default)]
struct RuntimeState {
    children: Mutex<HashMap<String, Child>>,
}

#[derive(Serialize)]
struct ChatReply {
    text: String,
    model: String,
}

#[derive(Serialize)]
struct MemoryItem { id: i64, content: String, source: String, created_at: String }

#[derive(Serialize, Deserialize, Clone)]
struct MemoryBackupItem { content: String, source: String, created_at: String }

#[derive(Serialize, Deserialize)]
struct MemoryBackup { format: String, version: u32, exported_at: String, memories: Vec<MemoryBackupItem> }

#[derive(Serialize)]
struct ScheduledTask { id: i64, title: String, due_at: i64, repeat_seconds: i64, enabled: bool, last_fired: Option<i64> }

#[derive(Serialize)]
struct ActivityEvent { id: i64, title: String, status: String, detail: String, created_at: String }

#[derive(Serialize)]
struct TaskNotification { id: i64, task_id: i64, title: String, fired_at: i64 }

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
    let (base, models_dir) = app_dirs(app)?;
    let bundled_models = resource.join("binaries").join("models");
    for model in MODELS.iter() {
        let destination = model_path(&models_dir, model);
        let valid_existing = destination.metadata().map(|m| m.len() == model.bytes).unwrap_or(false);
        if !valid_existing {
            let source = bundled_models.join(model.filename);
            if source.metadata().map(|m| m.len() == model.bytes).unwrap_or(false) {
                let temp = destination.with_extension("gguf.seed");
                if destination.exists() { fs::remove_file(&destination).map_err(|e| format!("تعذر استبدال ملف النموذج المحلي: {e}"))?; }
                fs::copy(&source, &temp).map_err(|e| format!("تعذر تجهيز النموذج المحلي {}: {e}", model.name))?;
                fs::rename(&temp, &destination).map_err(|e| format!("تعذر تثبيت النموذج المحلي {}: {e}", model.name))?;
            }
        }
    }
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
         CREATE TABLE IF NOT EXISTS scheduled_tasks(
           id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, due_at INTEGER NOT NULL,
           repeat_seconds INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
           last_fired INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS activity_events(
           id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
           created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
         );
         CREATE TABLE IF NOT EXISTS task_notifications(
           id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, title TEXT NOT NULL,
           fired_at INTEGER NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0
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
    let active = state.children.lock().map_err(|e| e.to_string())?.keys().cloned().collect::<Vec<_>>();
    Ok(MODELS.iter().map(|m| ModelInfo {
        id: m.id, name: m.name, filename: m.filename, bytes: m.bytes, license: m.license,
        downloaded: model_path(&dir, m).metadata().map(|x| x.len() == m.bytes).unwrap_or(false),
        active: active.iter().any(|id| id == m.id),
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
    if let Some(expected) = model.sha256 {
        if digest != expected {
            let _ = fs::remove_file(&final_path);
            return Err("فشل التحقق من SHA-256 للنموذج؛ تم حذف الملف غير المطابق".into());
        }
    }
    let mut conn = db(&app)?;
    conn.execute("INSERT OR REPLACE INTO model_registry(id,file_name,bytes,sha256,revision) VALUES(?1,?2,?3,?4,?5)",
        params![model.id, model.filename, model.bytes, digest, model.revision]).map_err(|e| e.to_string())?;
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
    if !path.metadata().map(|m| m.len() == model.bytes).unwrap_or(false) {
        return Err(format!("نزّل نموذج {} أولًا من مدير النماذج", model.name));
    }
    let mut children = state.children.lock().map_err(|e| e.to_string())?;
    let exited = children.get_mut(id).map(|child| child.try_wait().map(|status| status.is_some()).unwrap_or(true)).unwrap_or(false);
    if exited { children.remove(id); }
    let running = children.contains_key(id);
    drop(children);
    if !running {
        let exe = server_path(app)?;
        let mut command = Command::new(exe);
        command.arg("--model").arg(&path).arg("--host").arg("127.0.0.1").arg("--port").arg(port.to_string())
            .arg("--ctx-size").arg("1024").arg("--threads").arg("2").arg("--threads-batch").arg("2")
            .arg("--n-gpu-layers").arg("0").arg("--no-webui");
        if id == "qwen3-0.6b" { command.arg("--jinja"); }
        let child = command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|e| format!("تعذر تشغيل النموذج المحلي {}: {e}", model.name))?;
        state.children.lock().map_err(|e| e.to_string())?.insert(id.to_string(), child);
    }
    let client = Client::new();
    for _ in 0..60 {
        if client.get(format!("http://127.0.0.1:{port}/health")).send().await.map(|r| r.status().is_success()).unwrap_or(false) { return Ok(()); }
        sleep(Duration::from_millis(500)).await;
    }
    Err(format!("النموذج {} لم يبدأ خلال 30 ثانية. تحقق من ذاكرة الجهاز.", model.name))
}

async fn ask_local(port: u16, messages: &[serde_json::Value], max_tokens: u32) -> Result<String, String> {
    let client = Client::builder().timeout(Duration::from_secs(240)).build().map_err(|e| e.to_string())?;
    let result = client.post(format!("http://127.0.0.1:{port}/v1/chat/completions"))
        .json(&serde_json::json!({"model":"local-model","messages":messages,"temperature":0.35,"max_tokens":max_tokens,"stream":false}))
        .send().await.map_err(|e| format!("فشل الاتصال بالنموذج على المنفذ {port}: {e}"))?;
    if !result.status().is_success() { return Err(format!("المحرك المحلي أعاد الحالة {}", result.status())); }
    let body: serde_json::Value = result.json().await.map_err(|e| e.to_string())?;
    let answer = body["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().to_string();
    if answer.is_empty() { return Err("النموذج لم يُنتج ردًا".into()); }
    Ok(answer)
}

#[tauri::command]
async fn chat_local(app: AppHandle, state: State<'_, RuntimeState>, message: String) -> Result<ChatReply, String> {
    if message.trim().is_empty() { return Err("اكتب رسالة أولًا".into()); }
    // Probe both engines independently before deciding how to answer.
    let qwen_ready = ensure_server(&app, &state, "qwen-0.5b").await.is_ok();
    let llama_ready = ensure_server(&app, &state, "llama-1b").await.is_ok();
    let qwen3_ready = !qwen_ready && !llama_ready && ensure_server(&app, &state, "qwen3-0.6b").await.is_ok();
    if !qwen_ready && !llama_ready && !qwen3_ready {
        return Err("النماذج المحلية غير جاهزة. نزّل Qwen وLlama الأساسيين أو Qwen3 البديل الاختياري.".into());
    }
    let mut conn = db(&app)?;
    let conversation_id = "local-default";
    conn.execute("INSERT OR IGNORE INTO conversations(id,title) VALUES(?1,?2)", params![conversation_id, message.chars().take(60).collect::<String>()]).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'user',?2,'both-local')", params![conversation_id,message]).map_err(|e| e.to_string())?;
    let mut history = Vec::<serde_json::Value>::new();
    let mut stmt = conn.prepare("SELECT role,content FROM messages WHERE conversation_id=?1 ORDER BY id DESC LIMIT 12").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([conversation_id], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|e| e.to_string())?;
    for row in rows { let (role,content)=row.map_err(|e| e.to_string())?; history.push(serde_json::json!({"role":role,"content":content})); }
    history.reverse();
    let memories = search_memories_conn(&conn, &message, 8)?.join("\n");
    let system = format!("أنت مساعد AbanoubAI المحلي. أجب بالعربية بوضوح. لا تدّع تنفيذ أدوات أو اتصال بالإنترنت. استخدم الذكريات التالية عند صلتها بالسؤال: {memories}");
    let mut messages = vec![serde_json::json!({"role":"system","content":system})];
    messages.extend(history);
    if qwen3_ready && !qwen_ready && !llama_ready {
        let answer = ask_local(QWEN3_PORT, &messages, 420).await?;
        conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'assistant',?2,'qwen3-0.6b-fallback')",params![conversation_id,answer]).map_err(|e|e.to_string())?;
        return Ok(ChatReply{text:answer,model:"Qwen3 0.6B (بديل محلي)".into()});
    }
    let qwen_messages = messages.clone();
    let llama_messages = messages.clone();
    let (qwen_result, llama_result) = match (qwen_ready, llama_ready) {
        (true, true) => tokio::join!(ask_local(QWEN_PORT, &qwen_messages, 220), ask_local(LLAMA_PORT, &llama_messages, 220)),
        (true, false) => (ask_local(QWEN_PORT, &qwen_messages, 420).await, Err("Llama غير متاح مؤقتًا".into())),
        (false, true) => (Err("Qwen غير متاح مؤقتًا".into()), ask_local(LLAMA_PORT, &llama_messages, 420).await),
        (false, false) => unreachable!(),
    };
    let qwen_text = qwen_result.unwrap_or_default();
    let llama_text = llama_result.unwrap_or_default();
    let both_answered = !qwen_text.is_empty() && !llama_text.is_empty();
    if qwen_text.is_empty() && llama_text.is_empty() {
        stop_child(&state);
        if ensure_server(&app, &state, "qwen3-0.6b").await.is_ok() {
            let answer = ask_local(QWEN3_PORT, &messages, 420).await?;
            conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'assistant',?2,'qwen3-0.6b-fallback')",params![conversation_id,answer]).map_err(|e|e.to_string())?;
            return Ok(ChatReply{text:answer,model:"Qwen3 0.6B (بديل محلي)".into()});
        }
        return Err("تعذر على النماذج المحلية إنتاج رد؛ لم ينجح البديل الاحتياطي أيضًا.".into());
    }
    if !both_answered {
        let answer = if !qwen_text.is_empty() { qwen_text.clone() } else { llama_text.clone() };
        conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'assistant',?2,'local-failover')",params![conversation_id,answer]).map_err(|e|e.to_string())?;
        return Ok(ChatReply{text:answer,model:"المحرك المحلي المتاح حاليًا (تحويل تلقائي مؤقت)".into()});
    }
    let synthesis = vec![
      serde_json::json!({"role":"system","content":"أنت مرحلة المراجعة والتوليف داخل فريق AbanoubAI المحلي. لديك مسودتان مستقلتان؛ ادمجهما، افحص التناقضات، صحح الأخطاء، ولا تخترع حقائق. لا تذكر أسماء النماذج أو الأدوار للمستخدم. أجب بالعربية مباشرة."}),
      serde_json::json!({"role":"user","content":format!("سؤال المستخدم: {message}\n\nمسودة Qwen:\n{qwen_text}\n\nمسودة Llama:\n{llama_text}\n\nاكتب إجابة موحدة دقيقة ومختصرة.")})
    ];
    let user_turns: i64 = conn.query_row("SELECT COUNT(*) FROM messages WHERE conversation_id=?1 AND role='user'", [conversation_id], |r| r.get(0)).map_err(|e| e.to_string())?;
    // Both models draft every answer; alternate the synthesis pass so neither is a permanent primary.
    let answer = if user_turns % 2 == 0 {
        ask_local(QWEN_PORT, &synthesis, 420).await
    } else {
        ask_local(LLAMA_PORT, &synthesis, 420).await
    }.unwrap_or_else(|_| format!("المسودتان المتفقتان/المختلفتان من النموذجين:\nQwen:\n{qwen_text}\n\nLlama:\n{llama_text}"));
    conn.execute("INSERT INTO messages(conversation_id,role,content,model_id) VALUES(?1,'assistant',?2,'qwen-0.5b+llama-1b')",params![conversation_id,answer]).map_err(|e|e.to_string())?;

    // Extract only durable, non-sensitive facts explicitly stated by the user.
    // This updates local memory/retrieval; it does not train or modify model weights.
    let memory_request = vec![
        serde_json::json!({"role":"system","content":"استخرج من رسالة المستخدم وحدها حقائق دائمة صرّح بها مباشرة وتفيد في تخصيص المساعدة لاحقًا، مثل تفضيلات التعلم أو أهداف ومعلومات المشروع الجاري. أخرج JSON array من strings فقط. لا تستنتج. لا تحفظ كلمات مرور أو مفاتيح أو بيانات اتصال أو معلومات صحية أو حساسة أو تفاصيل مؤقتة. إذا لا توجد حقيقة مناسبة أخرج []."}),
        serde_json::json!({"role":"user","content":message})
    ];
    if let Ok(raw) = ask_local(LLAMA_PORT, &memory_request, 180).await {
        let cleaned = raw.trim().trim_start_matches("```json").trim_start_matches("```").trim_end_matches("```").trim();
        if let Ok(items) = serde_json::from_str::<Vec<String>>(cleaned) {
            for item in items.into_iter().take(3) {
                let value = item.trim();
                if value.chars().count() < 12 || value.chars().count() > 300 { continue; }
                let lower = value.to_lowercase();
                if ["password","token","api key","كلمة المرور","مفتاح api","رقم الهاتف","عنوان المنزل"].iter().any(|x| lower.contains(x)) { continue; }
                let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM memories WHERE content=?1)",[value],|r|r.get(0)).unwrap_or(false);
                if !exists {
                    conn.execute("INSERT INTO memories(content,source) VALUES(?1,'auto-model')",[value]).map_err(|e|e.to_string())?;
                    conn.execute("INSERT INTO memory_search(content) VALUES(?1)",[value]).map_err(|e|e.to_string())?;
                }
            }
        }
    }
    Ok(ChatReply{text:answer,model:"Qwen + Llama (collaborative)".into()})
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

fn rebuild_memory_index(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM memory_search", []).map_err(|e| e.to_string())?;
    conn.execute("INSERT INTO memory_search(content) SELECT content FROM memories", []).map_err(|e| e.to_string())?;
    Ok(())
}

fn search_memories_conn(conn: &Connection, query: &str, limit: usize) -> Result<Vec<String>, String> {
    let terms = query.split_whitespace()
        .map(|part| part.chars().filter(|c| c.is_alphanumeric()).collect::<String>())
        .filter(|term| term.chars().count() >= 2)
        .take(12)
        .collect::<Vec<_>>();
    if terms.is_empty() {
        let mut stmt = conn.prepare("SELECT content FROM memories ORDER BY id DESC LIMIT ?1").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([limit as i64], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
        return rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string());
    }
    let expression = terms.iter().map(|term| format!("\"{}\"", term.replace('"', ""))).collect::<Vec<_>>().join(" OR ");
    let mut stmt = conn.prepare("SELECT content FROM memory_search WHERE memory_search MATCH ?1 ORDER BY rank LIMIT ?2").map_err(|e| e.to_string())?;
    let rows = stmt.query_map(params![expression, limit as i64], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
fn export_memories(app: AppHandle) -> Result<String, String> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare("SELECT content,source,created_at FROM memories ORDER BY id").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([], |r| Ok(MemoryBackupItem { content: r.get(0)?, source: r.get(1)?, created_at: r.get(2)? })).map_err(|e| e.to_string())?;
    let memories = rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?;
    serde_json::to_string_pretty(&MemoryBackup {
        format: "abanoubai-memory-backup".into(), version: 1,
        exported_at: chrono_free_utc_timestamp(), memories
    }).map_err(|e| e.to_string())
}

fn chrono_free_utc_timestamp() -> String {
    let seconds = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs();
    format!("unix:{seconds}")
}

#[tauri::command]
fn import_memories(app: AppHandle, backup_json: String, replace_existing: bool) -> Result<usize, String> {
    if backup_json.len() > 5_000_000 { return Err("ملف النسخة الاحتياطية أكبر من الحد المسموح (5MB)".into()); }
    let backup: MemoryBackup = serde_json::from_str(&backup_json).map_err(|e| format!("ملف النسخة الاحتياطية غير صالح: {e}"))?;
    if backup.format != "abanoubai-memory-backup" || backup.version != 1 { return Err("صيغة أو إصدار النسخة الاحتياطية غير مدعوم".into()); }
    if backup.memories.len() > 10000 { return Err("عدد الذكريات يتجاوز الحد المسموح".into()); }
    if backup.memories.iter().any(|m| m.content.trim().is_empty() || m.content.chars().count() > 1000) {
        return Err("تحتوي النسخة على ذاكرة فارغة أو أطول من 1000 حرف".into());
    }
    let mut conn = db(&app)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    if replace_existing { tx.execute("DELETE FROM memories", []).map_err(|e| e.to_string())?; }
    for memory in &backup.memories {
        tx.execute("INSERT INTO memories(content,source,created_at) VALUES(?1,?2,?3)",
            params![memory.content.trim(), memory.source.chars().take(40).collect::<String>(), memory.created_at.chars().take(40).collect::<String>()])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    rebuild_memory_index(&conn)?;
    Ok(backup.memories.len())
}

#[tauri::command]
fn search_memories(app: AppHandle, query: String, limit: Option<usize>) -> Result<Vec<String>, String> {
    let conn = db(&app)?;
    search_memories_conn(&conn, &query, limit.unwrap_or(8).clamp(1, 30))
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

#[tauri::command]
fn save_memory(app: AppHandle, content: String) -> Result<(), String> {
    let value=content.trim();
    if value.is_empty() || value.chars().count()>1000 { return Err("الذاكرة يجب أن تكون بين حرف واحد و1000 حرف".into()); }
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
    Ok(conn.last_insert_rowid())
}

#[tauri::command]
fn update_scheduled_task(app: AppHandle, id: i64, task: ScheduledTaskInput) -> Result<(),String> {
    let title=task.title.trim();
    if title.is_empty() || title.chars().count()>160 { return Err("اسم المهمة يجب أن يكون بين 1 و160 حرفًا".into()); }
    let repeat=task.repeat_seconds.unwrap_or(0);
    if repeat!=0 && repeat<60 { return Err("أقل تكرار مسموح به دقيقة واحدة".into()); }
    let conn=db(&app)?;
    let changed=conn.execute("UPDATE scheduled_tasks SET title=?1,due_at=?2,repeat_seconds=?3,enabled=?4 WHERE id=?5",params![title,task.due_at,repeat,task.enabled.unwrap_or(true) as i64,id]).map_err(|e|e.to_string())?;
    if changed==0 { return Err("المهمة غير موجودة".into()); }
    Ok(())
}

#[tauri::command]
fn delete_scheduled_task(app: AppHandle, id: i64) -> Result<(),String> {
    db(&app)?.execute("DELETE FROM scheduled_tasks WHERE id=?1",[id]).map_err(|e|e.to_string())?;
    Ok(())
}


const MAX_ACTIVITY_EVENTS: i64 = 500;

// Bound the local event log so recurring reminders cannot grow the SQLite file forever.
fn prune_activity_events(conn: &Connection) -> Result<usize, String> {
    conn.execute(
        "DELETE FROM activity_events WHERE id NOT IN (SELECT id FROM activity_events ORDER BY id DESC LIMIT ?1)",
        [MAX_ACTIVITY_EVENTS],
    ).map_err(|e| e.to_string())
}

#[tauri::command]
fn record_activity(app: AppHandle, title: String, status: String, detail: Option<String>) -> Result<(), String> {
    let title = title.trim();
    let status = status.trim();
    if title.is_empty() || title.chars().count() > 120 || status.is_empty() || status.chars().count() > 40 {
        return Err("بيانات النشاط غير صالحة".into());
    }
    let detail = detail.unwrap_or_default();
    let conn = db(&app)?;
    conn.execute("INSERT INTO activity_events(title,status,detail) VALUES(?1,?2,?3)",
        params![title,status,detail.chars().take(2000).collect::<String>()]).map_err(|e| e.to_string())?;
    prune_activity_events(&conn)?;
    Ok(())
}

#[tauri::command]
fn list_activity(app: AppHandle, limit: Option<usize>) -> Result<Vec<ActivityEvent>, String> {
    let conn = db(&app)?;
    let mut stmt = conn.prepare("SELECT id,title,status,detail,created_at FROM activity_events ORDER BY id DESC LIMIT ?1").map_err(|e| e.to_string())?;
    let rows = stmt.query_map([limit.unwrap_or(100).clamp(1,500) as i64], |r| Ok(ActivityEvent {
        id:r.get(0)?, title:r.get(1)?, status:r.get(2)?, detail:r.get(3)?, created_at:r.get(4)?
    })).map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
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
    let installed=MODELS.iter().filter(|m|model_path(&dir,m).metadata().map(|x|x.len()==m.bytes).unwrap_or(false)).count();
    let whisper_model_installed=dir.join("ggml-tiny.bin").metadata().map(|m|m.len()>50_000_000).unwrap_or(false);
    Ok(serde_json::json!({"offline_database":"ready","installed_models":installed,"available_models":MODELS.len(),"active_models":active,"whisper_model_installed":whisper_model_installed,"memories":memories,"feedback_records":feedback,"auto_memory":true,"auto_training":false,"improvement":"local memory extraction + feedback + retrieval; model weights remain unchanged"}))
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


#[cfg(target_os = "windows")]
fn dispatch_scheduled_tasks() -> Result<usize, String> {
    let appdata = std::env::var_os("APPDATA").ok_or("APPDATA is unavailable")?;
    let db_path = PathBuf::from(appdata).join("ai.abanoubai.companion").join("abanoubai-local.sqlite3");
    if !db_path.exists() { return Ok(0); }
    let mut conn = Connection::open(db_path).map_err(|e| e.to_string())?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let due = {
        let mut stmt = tx.prepare("SELECT id,title,repeat_seconds FROM scheduled_tasks WHERE enabled=1 AND due_at<=?1 ORDER BY due_at").map_err(|e| e.to_string())?;
        let rows = stmt.query_map([now], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };
    for (id, title, repeat) in &due {
        tx.execute("INSERT INTO task_notifications(task_id,title,fired_at) VALUES(?1,?2,?3)", params![id,title,now]).map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO activity_events(title,status,detail) VALUES(?1,?2,?3)", params!["تنبيه مجدول","مجدولة",title]).map_err(|e| e.to_string())?;
        if *repeat > 0 {
            tx.execute("UPDATE scheduled_tasks SET due_at=?1,last_fired=?2 WHERE id=?3", params![now + *repeat, now, id]).map_err(|e| e.to_string())?;
        } else {
            tx.execute("UPDATE scheduled_tasks SET enabled=0,last_fired=?1 WHERE id=?2", params![now,id]).map_err(|e| e.to_string())?;
        }
    }
    prune_activity_events(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(due.len())
}

#[cfg(target_os = "windows")]
fn install_windows_scheduler(app: &AppHandle) -> Result<(), String> {
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    let task_command = format!("\"{}\" --dispatch-scheduled-tasks", executable.display());
    let output = Command::new("schtasks")
        .args(["/Create", "/SC", "MINUTE", "/MO", "1", "/TN", "AbanoubAI-LocalScheduler", "/TR", &task_command, "/F", "/RL", "LIMITED"])
        .output().map_err(|e| format!("تعذر إعداد مجدول Windows: {e}"))?;
    if !output.status.success() {
        return Err(format!("فشل إعداد مجدول Windows: {}", String::from_utf8_lossy(&output.stderr)));
    }
    let _ = app.emit("activity-event", serde_json::json!({"title":"Windows Task Scheduler","status":"ready","detail":"تم تسجيل مهمة محلية تعمل كل دقيقة حتى عند إغلاق الواجهة."}));
    Ok(())
}

fn main() {
    #[cfg(target_os = "windows")]
    if std::env::args().any(|arg| arg == "--dispatch-scheduled-tasks") {
        if let Err(error) = dispatch_scheduled_tasks() { eprintln!("Scheduled task dispatch failed: {error}"); std::process::exit(1); }
        return;
    }
    tauri::Builder::default()
        .setup(|app| {
            let handle=app.handle().clone();
            if let Err(error)=seed_offline_assets(&handle) { eprintln!("Offline asset staging warning: {error}"); }
            if let Err(error)=db(&handle) { eprintln!("Local database initialization failed: {error}"); }
            #[cfg(target_os = "windows")]
            if let Err(error)=install_windows_scheduler(&handle) { eprintln!("Windows scheduler registration warning: {error}"); }
            if !cfg!(target_os = "windows") { std::thread::spawn(move || loop {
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
            }); }
            Ok(())
        })
        .manage(RuntimeState::default())
        .invoke_handler(tauri::generate_handler![list_models,download_model,chat_local,extract_attachment,synthesize_speech,download_voice_model,transcribe_audio,save_memory,list_memories,update_memory,delete_memory,export_memories,import_memories,search_memories,list_scheduled_tasks,create_scheduled_task,update_scheduled_task,delete_scheduled_task,list_pending_task_notifications,acknowledge_task_notification,record_activity,list_activity,save_feedback,get_local_status,stop_local_model,check_updates])
        .build(tauri::generate_context!())
        .expect("error while building AbanoubAI Desktop")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                stop_child(&app_handle.state::<RuntimeState>());
            }
        });
}


#[cfg(test)]
mod activity_retention_tests {
    use super::*;

    #[test]
    fn activity_log_keeps_only_the_newest_500_events() {
        let conn = Connection::open_in_memory().expect("in-memory SQLite");
        conn.execute(
            "CREATE TABLE activity_events(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            [],
        ).expect("create activity table");

        for index in 0..505 {
            conn.execute(
                "INSERT INTO activity_events(title,status,detail) VALUES(?1,'ok','')",
                [format!("event-{index}")],
            ).expect("insert event");
        }

        assert_eq!(prune_activity_events(&conn).expect("prune events"), 5);
        let count: i64 = conn.query_row("SELECT COUNT(*) FROM activity_events", [], |row| row.get(0)).expect("count events");
        let oldest: String = conn.query_row("SELECT title FROM activity_events ORDER BY id ASC LIMIT 1", [], |row| row.get(0)).expect("oldest retained event");
        let newest: String = conn.query_row("SELECT title FROM activity_events ORDER BY id DESC LIMIT 1", [], |row| row.get(0)).expect("newest retained event");

        assert_eq!(count, MAX_ACTIVITY_EVENTS);
        assert_eq!(oldest, "event-5");
        assert_eq!(newest, "event-504");
    }

    #[test]
    fn activity_retention_is_safe_for_an_empty_log() {
        let conn = Connection::open_in_memory().expect("in-memory SQLite");
        conn.execute(
            "CREATE TABLE activity_events(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, status TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
            [],
        ).expect("create activity table");
        assert_eq!(prune_activity_events(&conn).expect("prune empty log"), 0);
    }
}
