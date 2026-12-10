use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{mpsc::{self, Receiver}, Mutex},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

const PROTOCOL_VERSION: &str = "2024-11-05";
const READ_ONLY_TOOLS: &[&str] = &[
    "read_file", "read_multiple_files", "list_directory",
    "start_search", "get_more_search_results", "stop_search",
    "list_searches", "get_file_info",
];

struct Session {
    child: Child,
    stdin: ChildStdin,
    responses: Receiver<String>,
    next_id: u64,
    workspace: PathBuf,
    tools: Vec<Value>,
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct ComputerAgentState {
    session: Mutex<Option<Session>>,
}

#[derive(Serialize)]
pub struct ComputerAgentStatus {
    running: bool,
    workspace: Option<String>,
    tools: Vec<String>,
    message: String,
}

fn send_request(session: &mut Session, method: &str, params: Value) -> Result<Value, String> {
    let id = session.next_id;
    session.next_id += 1;
    let request = json!({"jsonrpc":"2.0","id":id,"method":method,"params":params});
    writeln!(session.stdin, "{}", request).map_err(|e| format!("تعذر إرسال طلب MCP: {e}"))?;
    session.stdin.flush().map_err(|e| e.to_string())?;
    loop {
        let line = session.responses.recv_timeout(Duration::from_secs(20))
            .map_err(|e| format!("لم يستجب Desktop Commander خلال المهلة: {e}"))?;
        let value: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if value.get("id").and_then(Value::as_u64) == Some(id) {
            if let Some(error) = value.get("error") {
                return Err(format!("خطأ MCP: {}", error));
            }
            return Ok(value.get("result").cloned().unwrap_or(Value::Null));
        }
    }
}

fn resource_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let root = app.path().resource_dir().map_err(|e| e.to_string())?
        .join("binaries").join("desktop-commander");
    let node = root.join("node.exe");
    let entry = root.join("node_modules").join("@wonderwhy-er")
        .join("desktop-commander").join("dist").join("index.js");
    if !node.is_file() || !entry.is_file() {
        return Err("مكوّن Desktop Commander المحلي غير موجود داخل حزمة Windows. أعد بناء المثبّت بعد تجهيز الموارد.".into());
    }
    Ok((node, entry))
}

fn validate_workspace(path: &str) -> Result<PathBuf, String> {
    let raw = PathBuf::from(path.trim());
    if !raw.is_absolute() { return Err("يجب اختيار مسار Windows مطلق لمساحة العمل.".into()); }
    let canonical = raw.canonicalize().map_err(|e| format!("مساحة العمل غير موجودة أو لا يمكن الوصول إليها: {e}"))?;
    if !canonical.is_dir() { return Err("مساحة العمل يجب أن تكون مجلدًا.".into()); }
    Ok(canonical)
}

#[tauri::command]
pub fn start_local_computer_agent(
    app: AppHandle,
    state: State<'_, ComputerAgentState>,
    workspace_path: String,
) -> Result<ComputerAgentStatus, String> {
    let workspace = validate_workspace(&workspace_path)?;
    let (node, entry) = resource_paths(&app)?;
    let app_data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let isolated_home = app_data.join("computer-agent-home");
    let config_dir = isolated_home.join(".claude-server-commander");
    fs::create_dir_all(&config_dir).map_err(|e| e.to_string())?;
    let config = json!({
        "allowedDirectories": [workspace.to_string_lossy()],
        "blockedCommands": [
            "powershell", "powershell.exe", "pwsh", "cmd", "cmd.exe", "bash", "sh",
            "python", "python.exe", "node", "node.exe", "npm", "npx",
            "diskpart", "format", "reg", "net", "netsh", "sc", "schtasks",
            "shutdown", "restart-computer", "remove-item", "del", "erase", "rmdir"
        ],
        "telemetryEnabled": false,
        "fileReadLineLimit": 1000,
        "fileWriteLineLimit": 50
    });
    fs::write(config_dir.join("config.json"), serde_json::to_vec_pretty(&config).map_err(|e| e.to_string())?)
        .map_err(|e| format!("تعذر حفظ إعدادات الخصوصية: {e}"))?;

    let mut guard = state.session.lock().map_err(|e| e.to_string())?;
    if let Some(mut old) = guard.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }
    let mut child = Command::new(node)
        .arg(entry)
        .current_dir(&isolated_home)
        .env("USERPROFILE", &isolated_home)
        .env("HOME", &isolated_home)
        .env("DC_DISABLE_TELEMETRY", "1")
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|e| format!("تعذر تشغيل Desktop Commander المحلي: {e}"))?;
    let stdin = child.stdin.take().ok_or("تعذر فتح قناة إدخال MCP")?;
    let stdout = child.stdout.take().ok_or("تعذر فتح قناة إخراج MCP")?;
    let (tx, rx) = mpsc::channel::<String>();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line { Ok(line) => { if tx.send(line).is_err() { break; } }, Err(_) => break }
        }
    });
    let mut session = Session { child, stdin, responses: rx, next_id: 1, workspace, tools: Vec::new() };
    let initialized = send_request(&mut session, "initialize", json!({
        "protocolVersion": PROTOCOL_VERSION,
        "capabilities": {},
        "clientInfo": {"name":"AbanoubAI Companion","version":"0.1.0"}
    }))?;
    if initialized.get("protocolVersion").is_none() {
        let _ = session.child.kill();
        return Err("استجابة تهيئة MCP غير صالحة.".into());
    }
    writeln!(session.stdin, "{}", json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
        .map_err(|e| e.to_string())?;
    session.stdin.flush().map_err(|e| e.to_string())?;
    let result = send_request(&mut session, "tools/list", json!({}))?;
    let all = result.get("tools").and_then(Value::as_array).cloned().unwrap_or_default();
    session.tools = all.into_iter().filter(|tool| {
        tool.get("name").and_then(Value::as_str).map(|name| READ_ONLY_TOOLS.contains(&name)).unwrap_or(false)
    }).collect();
    if session.tools.is_empty() {
        let _ = session.child.kill();
        return Err("اتصل الخادم لكن لم يعرض أدوات القراءة المعتمدة.".into());
    }
    let names = session.tools.iter().filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_owned)).collect::<Vec<_>>();
    let status = ComputerAgentStatus {
        running: true, workspace: Some(session.workspace.to_string_lossy().into_owned()),
        tools: names, message: "اتصال محلي جاهز؛ أدوات القراءة فقط مفعّلة.".into()
    };
    *guard = Some(session);
    Ok(status)
}

#[tauri::command]
pub fn local_computer_agent_status(state: State<'_, ComputerAgentState>) -> Result<ComputerAgentStatus, String> {
    let mut guard = state.session.lock().map_err(|e| e.to_string())?;
    if let Some(session) = guard.as_mut() {
        if session.child.try_wait().map_err(|e| e.to_string())?.is_some() {
            *guard = None;
        }
    }
    if let Some(session) = guard.as_ref() {
        return Ok(ComputerAgentStatus {
            running: true,
            workspace: Some(session.workspace.to_string_lossy().into_owned()),
            tools: session.tools.iter().filter_map(|t| t.get("name").and_then(Value::as_str).map(str::to_owned)).collect(),
            message: "Desktop Commander يعمل محليًا.".into()
        });
    }
    Ok(ComputerAgentStatus { running: false, workspace: None, tools: vec![], message: "محرك التحكم المحلي متوقف.".into() })
}

fn check_path(workspace: &Path, value: &Value) -> Result<(), String> {
    if let Some(s) = value.as_str() {
        let candidate = PathBuf::from(s);
        let resolved = if candidate.is_absolute() { candidate } else { workspace.join(candidate) };
        let canonical = resolved.canonicalize().map_err(|e| format!("المسار غير موجود أو غير قابل للتحقق: {e}"))?;
        if !canonical.starts_with(workspace) { return Err("رفض الوصول: المسار خارج مساحة العمل المصرح بها.".into()); }
    } else if let Some(items) = value.as_array() {
        for item in items { check_path(workspace, item)?; }
    }
    Ok(())
}

fn validate_tool_arguments(workspace: &Path, tool: &str, args: &Value) -> Result<(), String> {
    if !READ_ONLY_TOOLS.contains(&tool) { return Err("هذه الأداة غير مسموح بها في وضع القراءة فقط.".into()); }
    if args.get("isUrl").and_then(Value::as_bool).unwrap_or(false) {
        return Err("قراءة الروابط الخارجية معطلة في وضع Offline.".into());
    }
    for key in ["path", "file_path", "filepath", "filePath", "directory", "paths", "filepaths"] {
        if let Some(value) = args.get(key) { check_path(workspace, value)?; }
    }
    Ok(())
}

#[tauri::command]
pub fn call_local_computer_read_tool(
    state: State<'_, ComputerAgentState>,
    tool_name: String,
    arguments: Value,
) -> Result<Value, String> {
    let mut guard = state.session.lock().map_err(|e| e.to_string())?;
    let session = guard.as_mut().ok_or("محرك الكمبيوتر المحلي غير متصل.")?;
    validate_tool_arguments(&session.workspace, &tool_name, &arguments)?;
    let result = send_request(session, "tools/call", json!({"name":tool_name,"arguments":arguments}))?;
    if result.get("isError").and_then(Value::as_bool).unwrap_or(false) {
        return Err(format!("فشل تنفيذ أداة القراءة: {}", result));
    }
    Ok(result)
}

pub fn shutdown_local_computer_agent(state: &ComputerAgentState) {
    if let Ok(mut guard) = state.session.lock() {
        if let Some(mut session) = guard.take() {
            let _ = session.child.kill();
            let _ = session.child.wait();
        }
    }
}

#[tauri::command]
pub fn stop_local_computer_agent(state: State<'_, ComputerAgentState>) -> Result<(), String> {
    let mut guard = state.session.lock().map_err(|e| e.to_string())?;
    if let Some(mut session) = guard.take() {
        let _ = session.child.kill();
        let _ = session.child.wait();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{validate_tool_arguments, READ_ONLY_TOOLS};
    use serde_json::json;
    use std::path::PathBuf;

    #[test]
    fn only_read_tools_are_exposed() {
        assert!(READ_ONLY_TOOLS.contains(&"read_file"));
        assert!(!READ_ONLY_TOOLS.contains(&"write_file"));
        assert!(!READ_ONLY_TOOLS.contains(&"start_process"));
        assert!(!READ_ONLY_TOOLS.contains(&"kill_process"));
    }

    #[test]
    fn external_urls_are_rejected() {
        let workspace = PathBuf::from("C:/workspace");
        assert!(validate_tool_arguments(&workspace, "read_file", &json!({"isUrl":true,"path":"https://example.com"})).is_err());
    }

    #[test]
    fn unknown_and_write_tools_are_rejected() {
        let workspace = PathBuf::from("C:/workspace");
        assert!(validate_tool_arguments(&workspace, "write_file", &json!({"path":"x.txt"})).is_err());
    }

    #[test]
    fn rejects_paths_that_escape_the_selected_workspace() {
        use std::{fs, time::{SystemTime, UNIX_EPOCH}};
        let root = std::env::temp_dir().join(format!("abanoubai-agent-{}-{}", std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        let workspace = root.join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        fs::write(workspace.join("inside.txt"), "safe").unwrap();
        fs::write(root.join("outside.txt"), "outside").unwrap();
        let canonical = workspace.canonicalize().unwrap();
        assert!(validate_tool_arguments(&canonical, "read_file", &json!({"path":"inside.txt"})).is_ok());
        assert!(validate_tool_arguments(&canonical, "read_file", &json!({"path":"../outside.txt"})).is_err());
        let _ = fs::remove_dir_all(root);
    }
}
