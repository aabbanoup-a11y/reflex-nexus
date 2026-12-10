(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  const $ = (id) => document.getElementById(id);
  if (!invoke || !$("computer-agent-nav")) return;
  const panel = $("computer-agent-panel");
  const show = () => {
    for (const id of ["models-panel", "tasks-panel", "memory-panel", "activity-panel"]) {
      const el = $(id); if (el) el.hidden = true;
    }
    panel.hidden = false;
    refresh();
  };
  const setStatus = (message) => { $("computer-agent-status").textContent = message; };
  function render(status) {
    setStatus(status.message || (status.running ? "متصل" : "غير متصل"));
    const host = $("computer-agent-tools");
    host.replaceChildren();
    for (const name of status.tools || []) {
      const tag = document.createElement("span");
      tag.textContent = name;
      host.append(tag);
    }
    if (status.workspace) $("computer-agent-workspace").value = status.workspace;
    $("computer-agent-connect").disabled = !!status.running;
    $("computer-agent-disconnect").disabled = !status.running;
  }
  async function refresh() {
    try { render(await invoke("local_computer_agent_status")); }
    catch (error) { setStatus("تعذر قراءة الحالة: " + String(error)); }
  }
  $("computer-agent-nav").addEventListener("click", show);
  $("computer-agent-close").addEventListener("click", () => { panel.hidden = true; });
  $("computer-agent-refresh").addEventListener("click", refresh);
  $("computer-agent-connect").addEventListener("click", async () => {
    const path = $("computer-agent-workspace").value.trim();
    if (!path) { setStatus("أدخل مسار مجلد موجود على الكمبيوتر أولًا."); return; }
    setStatus("جارٍ تشغيل محرك MCP المحلي والتحقق من الأدوات...");
    $("computer-agent-connect").disabled = true;
    try { render(await invoke("start_local_computer_agent", { workspacePath: path })); }
    catch (error) { setStatus("فشل الاتصال المحلي: " + String(error)); $("computer-agent-connect").disabled = false; }
  });
  $("computer-agent-disconnect").addEventListener("click", async () => {
    try { await invoke("stop_local_computer_agent"); await refresh(); }
    catch (error) { setStatus("تعذر قطع الاتصال: " + String(error)); }
  });
  $("computer-agent-read").addEventListener("click", async () => {
    const path = $("computer-agent-file").value.trim();
    if (!path) { $("computer-agent-output").textContent = "أدخل اسم ملف أو مسارًا نسبيًا داخل مساحة العمل."; return; }
    $("computer-agent-read").disabled = true;
    $("computer-agent-output").textContent = "جارٍ القراءة محليًا...";
    try {
      const result = await invoke("call_local_computer_read_tool", {
        toolName: "read_file",
        arguments: { path, isUrl: false, offset: 0, length: 1000, origin: "ui" }
      });
      const text = (result.content || []).map(item => item.text || "").filter(Boolean).join("\n") || JSON.stringify(result, null, 2);
      $("computer-agent-output").textContent = text;
      const prompt = $("prompt");
      if (prompt) {
        prompt.value = (prompt.value.trim() ? prompt.value.trim() + "\n\n" : "") +
          "[محتوى ملف محلي للقراءة فقط: " + path + "]\n" + text;
        prompt.focus();
      }
    } catch (error) {
      $("computer-agent-output").textContent = "فشلت القراءة: " + String(error);
    } finally { $("computer-agent-read").disabled = false; }
  });
  refresh();
})();
