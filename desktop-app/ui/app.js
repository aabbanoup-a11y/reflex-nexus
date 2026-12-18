const invoke = window.__TAURI__.core.invoke;
const listen = window.__TAURI__.event.listen;
const $ = (id) => document.getElementById(id);
let busy = false;
let modelReady = false;
let activeConversationId = null;
let conversations = [];
let showArchivedConversations = false;


let activePage = "home";
let pageHistory = ["home"];
let pageHistoryIndex = 0;
function setPage(page, record=true) {
  if (!["home","computer"].includes(page)) return;
  activePage=page;
  $("home-page").hidden=page!=="home";
  $("computer-page").hidden=page!=="computer";
  document.querySelectorAll(".nav-item[data-page]").forEach(button=>button.classList.toggle("active",button.dataset.page===page));
  if(record && pageHistory[pageHistoryIndex]!==page) {
    pageHistory=pageHistory.slice(0,pageHistoryIndex+1);
    pageHistory.push(page);
    pageHistoryIndex=pageHistory.length-1;
  }
  $("nav-back").disabled=pageHistoryIndex<=0;
  $("nav-forward").disabled=pageHistoryIndex>=pageHistory.length-1;
  closeSidebar();
}
function movePageHistory(delta) {
  const next=pageHistoryIndex+delta;
  if(next<0||next>=pageHistory.length) return;
  pageHistoryIndex=next;
  setPage(pageHistory[next],false);
}
function openSidebar() {
  $("app-sidebar").classList.add("open");
  $("sidebar-backdrop").hidden=false;
  $("sidebar-toggle").setAttribute("aria-expanded","true");
}
function closeSidebar() {
  $("app-sidebar").classList.remove("open");
  $("sidebar-backdrop").hidden=true;
  $("sidebar-toggle").setAttribute("aria-expanded","false");
}
$("sidebar-toggle").addEventListener("click",()=> $("app-sidebar").classList.contains("open")?closeSidebar():openSidebar());
$("sidebar-backdrop").addEventListener("click",closeSidebar);
$("nav-back").addEventListener("click",()=>movePageHistory(-1));
$("nav-forward").addEventListener("click",()=>movePageHistory(1));
document.querySelectorAll(".nav-item[data-page]").forEach(button=>button.addEventListener("click",()=>setPage(button.dataset.page)));
function bubble(role, content) {
  const item = document.createElement("article");
  item.className = "bubble " + (role === "user" ? "user" : "assistant");
  item.dir = "auto";
  const text = document.createElement("div");
  text.className = "bubble-content";
  text.textContent = content;
  item.append(text);
  if (role !== "user") {
    const actions = document.createElement("div");
    actions.className = "bubble-actions";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "copy-button";
    copy.textContent = "نسخ";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(text.textContent);
        copy.textContent = "تم النسخ";
      } catch {
        copy.textContent = "تعذر النسخ";
      }
      setTimeout(() => { copy.textContent = "نسخ"; }, 1400);
    });
    actions.append(copy);
    item.append(actions);
  }
  $("chat").append(item);
  $("chat").scrollTop = $("chat").scrollHeight;
  return text;
}

function setReady(ready) {
  modelReady = ready;
  $("setup").hidden = ready;
  $("prompt").disabled = !ready || busy;
  $("send").disabled = !ready || busy;
  $("connection").textContent = ready ? "النموذج المحلي جاهز" : "يلزم تنزيل النموذج";
  $("runtime-status").textContent = ready
    ? "Qwen المحلي جاهز — يعمل دون اتصال بالإنترنت."
    : "نزّل Qwen مرة واحدة قبل بدء المحادثة.";
}

function renderHistory() {
  const query = $("history-search").value.trim().toLocaleLowerCase();
  const list = $("history-list");
  list.replaceChildren();
  const filtered = conversations
    .filter((item) => Boolean(item.archived) === showArchivedConversations && item.title.toLocaleLowerCase().includes(query))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  if (!filtered.length) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = query ? "لا توجد محادثات مطابقة." : "ستظهر محادثاتك هنا.";
    list.append(empty);
    return;
  }
  for (const conversation of filtered) {
    const row = document.createElement("div");
    row.className = "history-row" + (conversation.id === activeConversationId ? " active" : "") + (conversation.pinned ? " pinned" : "");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "history-open";
    open.textContent = conversation.title || "محادثة جديدة";
    open.title = open.textContent;
    open.addEventListener("click", () => openConversation(conversation.id));
    const menu = document.createElement("div");
    menu.className = "history-actions";
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "pin-button";
    pin.textContent = conversation.pinned ? "★" : "☆";
    pin.title = conversation.pinned ? "إزالة التمييز من المحادثة" : "تمييز المحادثة";
    pin.setAttribute("aria-label", pin.title);
    pin.setAttribute("aria-pressed", String(Boolean(conversation.pinned)));
    pin.addEventListener("click", async () => {
      try {
        await invoke("set_conversation_pinned", { id: conversation.id, pinned: !conversation.pinned });
        await refreshHistory();
      } catch (error) { $("notice").textContent = "تعذر تمييز المحادثة: " + String(error); }
    });
    const archive = document.createElement("button");
    archive.type = "button";
    archive.textContent = conversation.archived ? "استعادة" : "أرشفة";
    archive.title = conversation.archived ? "استعادة المحادثة من الأرشيف" : "نقل المحادثة إلى الأرشيف";
    archive.addEventListener("click", async () => {
      try {
        await invoke("set_conversation_archived", { id: conversation.id, archived: !conversation.archived });
        await refreshHistory();
        if (!conversation.archived && activeConversationId === conversation.id) {
          activeConversationId = null;
          await startNewConversation();
        }
      } catch (error) { $("notice").textContent = "تعذر تحديث الأرشيف: " + String(error); }
    });
    const rename = document.createElement("button");
    rename.type = "button";
    rename.textContent = "تعديل";
    rename.title = "إعادة تسمية المحادثة";
    rename.addEventListener("click", async () => {
      const title = window.prompt("اكتب اسم المحادثة:", conversation.title);
      if (title === null || !title.trim()) return;
      try {
        await invoke("rename_conversation", { id: conversation.id, title: title.trim() });
        await refreshHistory();
      } catch (error) { $("notice").textContent = "تعذر تغيير الاسم: " + String(error); }
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "حذف";
    remove.title = "حذف المحادثة";
    remove.addEventListener("click", async () => {
      if (!window.confirm("هل تريد حذف هذه المحادثة نهائيًا؟")) return;
      try {
        await invoke("delete_conversation", { id: conversation.id });
        await refreshHistory();
        if (activeConversationId === conversation.id) {
          activeConversationId = null;
          await startNewConversation();
        }
      } catch (error) { $("notice").textContent = "تعذر حذف المحادثة: " + String(error); }
    });
    menu.append(pin, archive, rename, remove);
    row.append(open, menu);
    list.append(row);
  }
}

async function refreshHistory() {
  conversations = await invoke("list_conversations");
  renderHistory();
}

async function openConversation(id) {
  setPage("home");
  activeConversationId = id;
  const conversation = conversations.find((item) => item.id === id);
  $("conversation-title").textContent = conversation?.title || "محادثة";
  $("chat").replaceChildren();
  const messages = await invoke("load_conversation_messages", { id });
  if (!messages.length) $("chat").append($("welcome"));
  for (const message of messages) bubble(message.role, message.content);
  renderHistory();
}

async function startNewConversation() {
  setPage("home");
  activeConversationId = await invoke("create_conversation");
  $("conversation-title").textContent = "محادثة جديدة";
  $("chat").replaceChildren($("welcome"));
  $("notice").textContent = "";
  await refreshHistory();
  if (modelReady) $("prompt").focus();
}

async function initialize() {
  try {
    const models = await invoke("list_models");
    const qwen = models.find((model) => model.id === "qwen3-0.6b");
    setReady(Boolean(qwen?.downloaded));
    await refreshHistory();
    await refreshAgentTasks();
    const interrupted = agentTasks.filter(task => task.status === "running");
    if (interrupted.length) $("agent-status").textContent = "توجد " + interrupted.length + " مهمة محفوظة من جلسة سابقة. راجع خططها واضغط «استكمال المهمة» لبدء الاستئناف؛ لن يبدأ التنفيذ تلقائيًا عند فتح التطبيق.";
    if (!conversations.length) {
      await startNewConversation();
    } else {
      await openConversation(conversations[0].id);
    }
  } catch (error) {
    $("runtime-status").textContent = "تعذر تهيئة التطبيق: " + String(error);
    $("notice").textContent = "تأكد من تشغيل التطبيق بصورة صحيحة.";
  }
}

  setPage("home",false);

listen("model-download-progress", (event) => {
  if (event.payload.id !== "qwen3-0.6b") return;
  const percent = Math.max(0, Math.min(100, event.payload.percent || 0));
  $("progress").style.width = percent + "%";
  $("download-status").textContent = "جارٍ تنزيل النموذج: " + percent + "%";
});

$("download").addEventListener("click", async () => {
  const button = $("download");
  button.disabled = true;
  button.textContent = "جارٍ التنزيل...";
  $("download-status").textContent = "قد يستغرق التنزيل بعض الوقت حسب سرعة الإنترنت.";
  try {
    await invoke("download_model", { id: "qwen3-0.6b" });
    $("progress").style.width = "100%";
    setReady(true);
    $("prompt").focus();
  } catch (error) {
    $("download-status").textContent = "فشل التنزيل: " + String(error);
    button.disabled = false;
    button.textContent = "إعادة المحاولة";
  }
});

$("new-chat").addEventListener("click", () => startNewConversation().catch((error) => {
  $("notice").textContent = "تعذر إنشاء محادثة: " + String(error);
}));
$("history-search").addEventListener("input", renderHistory);
$("toggle-archive").addEventListener("click", () => {
  showArchivedConversations = !showArchivedConversations;
  $("toggle-archive").textContent = showArchivedConversations ? "عرض المحادثات" : "عرض الأرشيف";
  $("toggle-archive").setAttribute("aria-pressed", String(showArchivedConversations));
  renderHistory();
});

$("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("prompt").value.trim();
  if (!message || busy || !modelReady || !activeConversationId) return;
  $("prompt").value = "";
  bubble("user", message);
  const response = bubble("assistant", "جارٍ التفكير...");
  busy = true;
  $("send").disabled = true;
  $("prompt").disabled = true;
  $("notice").textContent = "";
  try {
    const result = await invoke("chat_local", { message, conversationId: activeConversationId });
    if (!response.textContent.trim() || response.textContent === "جارٍ التفكير...") response.textContent = result.text;
    await refreshHistory();
    const active = conversations.find((item) => item.id === activeConversationId);
    if (active) $("conversation-title").textContent = active.title;
  } catch (error) {
    response.textContent = "تعذر الحصول على رد: " + String(error);
    $("notice").textContent = "لم يتم الاتصال بأي نموذج سحابي. هذا الشات يعمل بالنموذج المحلي فقط.";
  } finally {
    busy = false;
    $("send").disabled = !modelReady;
    $("prompt").disabled = !modelReady;
    $("prompt").focus();
  }
});

$("prompt").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});


function applySettings(settings) {
  $("temperature").value = settings.temperature;
  $("temperature-value").value = Number(settings.temperature).toFixed(2);
  $("max-tokens").value = String(settings.max_tokens);
  $("context-messages").value = String(settings.context_messages);
  $("threads").value = String(settings.threads);
}
function downloadText(filename, content) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.click();
  URL.revokeObjectURL(url);
}
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
$("temperature").addEventListener("input", () => $("temperature-value").value = Number($("temperature").value).toFixed(2));
$("open-settings").addEventListener("click", async () => {
  try { applySettings(await invoke("get_chat_settings")); $("settings-dialog").showModal(); }
  catch (error) { $("notice").textContent = "تعذر قراءة الإعدادات: " + String(error); }
});
$("close-settings").addEventListener("click", () => $("settings-dialog").close());
$("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const settings = { temperature:Number($("temperature").value), max_tokens:Number($("max-tokens").value), context_messages:Number($("context-messages").value), threads:Number($("threads").value) };
  try {
    await invoke("save_chat_settings", { settings });
    await invoke("stop_local_model");
    $("settings-dialog").close();
    $("notice").textContent = "تم حفظ الإعدادات وإيقاف النموذج؛ سيُعاد تشغيله بالإعدادات الجديدة عند إرسال الرسالة التالية.";
  } catch (error) { $("notice").textContent = "تعذر حفظ الإعدادات: " + String(error); }
});
$("export-chats").addEventListener("click", async () => {
  try { downloadText("abanoubai-conversations.json", await invoke("export_conversations")); $("notice").textContent = "تم تجهيز النسخة الاحتياطية."; }
  catch (error) { $("notice").textContent = "فشل التصدير: " + String(error); }
});
const importInput = document.createElement("input");
importInput.type = "file"; importInput.accept = ".json"; importInput.hidden = true; document.body.append(importInput);
$("import-chats").addEventListener("click", () => importInput.click());
importInput.addEventListener("change", async () => {
  const file = importInput.files?.[0]; if (!file) return;
  try {
    const count = await invoke("import_conversations", { backupJson: await file.text() });
    await refreshHistory();
    $("notice").textContent = "تم استيراد " + count + " محادثة.";
  } catch (error) { $("notice").textContent = "فشل الاستيراد: " + String(error); }
  finally { importInput.value = ""; }
});
$("attach-file").addEventListener("click", () => $("attachment").click());
$("attachment").addEventListener("change", async () => {
  const file = $("attachment").files?.[0]; if (!file) return;
  if (file.size > 55 * 1024 * 1024) { $("notice").textContent = "الحد الأقصى 60 ميجابايت."; $("attachment").value = ""; return; }
  $("notice").textContent = "جارٍ استخراج محتوى الملف محليًا...";
  $("attach-file").disabled = true;
  try {
    const extracted = await invoke("extract_attachment", { filename:file.name, encoded:toBase64(await file.arrayBuffer()) });
    $("prompt").value += ($("prompt").value ? "\n\n" : "") + "اقرأ هذا الملف وأجب عن طلبي بشأنه:\n" + extracted;
    $("prompt").focus();
    $("notice").textContent = "تم استخراج النص محليًا. راجعه ثم أرسل رسالتك.";
  } catch (error) { $("notice").textContent = "تعذرت قراءة الملف: " + String(error); }
  finally { $("attach-file").disabled = false; $("attachment").value = ""; }
});
listen("chat-token", (event) => {
  const payload = event.payload;
  if (payload.conversation_id !== activeConversationId) return;
  const bubbles = $("chat").querySelectorAll(".bubble.assistant .bubble-content");
  const assistant = bubbles[bubbles.length - 1];
  if (assistant) {
    if (assistant.textContent === "جارٍ التفكير...") assistant.textContent = "";
    assistant.textContent += payload.delta;
    $("chat").scrollTop = $("chat").scrollHeight;
  }
});


let computerOverview = null;
function computerMessage(message) { $("computer-status").textContent = message; }
function activeComputerPath() { return $("computer-folder").value; }

let agentTasks = [];
let agentBusy = false;
function renderAgentTasks() {
  const root=$("agent-task-list"); if(!root) return;
  root.replaceChildren();
  for (const task of agentTasks) {
    const card=document.createElement("article"); card.className="agent-task-card";
    const title=document.createElement("strong"); title.textContent=task.goal; card.append(title);
    const status=document.createElement("div"); status.className="muted"; status.textContent="الحالة: "+task.status+" — الخطوة الحالية: "+(task.current_step+1)+"/"+task.steps.length; card.append(status);
    for (const step of task.steps) {
      const row=document.createElement("div"); row.className="agent-step";
      row.textContent=(step.step_index+1)+". "+step.title+" — "+step.status+" — محاولات: "+step.attempts;
      if(step.error) row.title=step.error;
      card.append(row);
    }
    if(task.summary) {
      const report=document.createElement("pre"); report.className="agent-report"; report.textContent=task.summary; card.append(report);
    }
    if(["planned","paused","running"].includes(task.status)) {
      const resume=document.createElement("button"); resume.type="button"; resume.className="toolbar-button";
      resume.textContent=task.status==="planned"?"موافقة وبدء التنفيذ":task.status==="running"?"استكمال المهمة":"استئناف التنفيذ";
      resume.disabled=agentBusy;
      resume.addEventListener("click",()=>{
        if (task.status==="planned" && !window.confirm("الخطة وخطواتها ظاهرة أمامك. هل أبدأ التنفيذ الآن؟ لن ينفذ التطبيق أي خطوة إذا اخترت إلغاء.")) return;
        runAgentTask(task.id);
      });
      card.append(resume);
    }
    root.append(card);
  }
  if(!agentTasks.length) { const empty=document.createElement("p"); empty.className="muted"; empty.textContent="لا توجد مهام محفوظة بعد."; root.append(empty); }
}
async function refreshAgentTasks() {
  try { agentTasks=await invoke("list_agent_tasks"); renderAgentTasks(); }
  catch(error) { $("agent-status").textContent="تعذر تحميل المهام: "+String(error); }
}
async function runAgentTask(id) {
  if(agentBusy) return;
  agentBusy=true; $("agent-plan-run").disabled=true;
  $("agent-status").textContent="جارٍ تنفيذ الخطوات والتحقق من النتائج...";
  try {
    const task=await invoke("run_agent_task",{taskId:id});
    agentTasks=[task,...agentTasks.filter(item=>item.id!==task.id)]; renderAgentTasks();
    $("agent-status").textContent=task.status==="completed"?"اكتملت المهمة. راجع التقرير النهائي.":"توقفت المهمة مع حفظ حالتها؛ راجع الخطأ ثم استأنفها.";
  } catch(error) { $("agent-status").textContent="تعذر تنفيذ المهمة: "+String(error); }
  finally { agentBusy=false; $("agent-plan-run").disabled=false; await refreshAgentTasks(); }
}
$("agent-plan-run").addEventListener("click",async()=>{
  const goal=$("agent-goal").value.trim();
  if(!goal||agentBusy) return;
  agentBusy=true; $("agent-plan-run").disabled=true;
  $("agent-status").textContent="Qwen يحلل الهدف وينشئ خطة قابلة للتحقق...";
  try {
    const task=await invoke("plan_agent_task",{goal});
    agentTasks=[task,...agentTasks.filter(item=>item.id!==task.id)]; renderAgentTasks();
    $("agent-status").textContent="تم إنشاء الخطة وحفظها. راجع الخطوات الظاهرة، ثم اختر «موافقة وبدء التنفيذ» إذا أردت تنفيذها.";
    agentBusy=false;
    renderAgentTasks();
    $("agent-plan-run").disabled=false;
  } catch(error) {
    $("agent-status").textContent="تعذر إنشاء الخطة أو تنفيذها: "+String(error);
    agentBusy=false; $("agent-plan-run").disabled=false;
    await refreshAgentTasks();
  }
});
listen("agent-task-progress",async(event)=>{
  if(event.payload?.status==="retrying") $("agent-status").textContent="حدث خطأ في خطوة؛ تجري إعادة المحاولة...";
  await refreshAgentTasks();
});
listen("agent-task-updated",refreshAgentTasks);
async function refreshComputerOverview() {
  try {
    computerOverview = await invoke("get_computer_overview");
    const select = $("computer-folder");
    const previous = select.value;
    select.replaceChildren();
    for (const folder of computerOverview.folders || []) {
      const option = document.createElement("option");
      option.value = folder.path;
      option.textContent = folder.name + (folder.is_default ? " (افتراضي)" : "");
      select.append(option);
    }
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
    computerMessage("الجهاز: " + computerOverview.computer_name + " — وضع الوصول المحلي للمجلدات المصرح بها.");
  } catch (error) { computerMessage("تعذر قراءة معلومات الكمبيوتر: " + String(error)); }
}
async function showComputerFiles(path) {
  const items = await invoke("list_computer_files", { path });
  const root = $("computer-results");
  root.replaceChildren();
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "computer-file-row";
    const name = document.createElement("span");
    name.textContent = (item.is_dir ? "📁 " : "📄 ") + item.name;
    name.title = item.path;
    row.append(name);
    if (!item.is_dir) {
      const read = document.createElement("button");
      read.type = "button"; read.textContent = "قراءة";
      read.addEventListener("click", async () => {
        try {
          const content = await invoke("read_computer_text_file", { path:item.path });
          $("prompt").value += ($("prompt").value ? "\n\n" : "") + "حلل الملف التالي:\n" + content;
          $("prompt").focus();
          computerMessage("تم تحميل محتوى الملف إلى المحادثة.");
        } catch (error) { computerMessage(String(error)); }
      });
      const rename = document.createElement("button");
      rename.type = "button"; rename.textContent = "إعادة تسمية";
      rename.addEventListener("click", async () => {
        const next = window.prompt("الاسم الجديد:", item.name);
        if (!next || !next.trim()) return;
        try { await invoke("rename_computer_file", { path:item.path, newName:next.trim() }); await showComputerFiles(path); computerMessage("تمت إعادة التسمية."); }
        catch (error) { computerMessage(String(error)); }
      });
      const copy = document.createElement("button");
      copy.type = "button"; copy.textContent = "نسخ";
      copy.addEventListener("click", async () => {
        const destination = window.prompt("المسار الكامل للنسخة الجديدة:");
        if (!destination) return;
        try { await invoke("copy_computer_file", { source:item.path, destination }); await showComputerFiles(path); computerMessage("تم نسخ الملف."); }
        catch (error) { computerMessage(String(error)); }
      });
      const move = document.createElement("button");
      move.type = "button"; move.textContent = "نقل";
      move.addEventListener("click", async () => {
        const destination = window.prompt("المسار الكامل للمكان الجديد:");
        if (!destination) return;
        try { await invoke("move_computer_file", { source:item.path, destination }); await showComputerFiles(path); computerMessage("تم نقل الملف."); }
        catch (error) { computerMessage(String(error)); }
      });
      row.append(read, rename, copy, move);
    }
    root.append(row);
  }
  computerMessage("تم عرض " + items.length + " عنصر.");
}
$("computer-add-folder").addEventListener("click", async () => {
  try {
    const folder = await invoke("choose_computer_folder");
    if (folder) { await refreshComputerOverview(); $("computer-folder").value = folder.path; computerMessage("تمت إضافة المجلد: " + folder.path); }
  } catch(error) { computerMessage("تعذرت إضافة المجلد: " + String(error)); }
});
$("computer-revoke-folder").addEventListener("click", async () => {
  const path = activeComputerPath();
  if (!path) return;
  try {
    await invoke("revoke_computer_folder", {path});
    await refreshComputerOverview();
    $("computer-results").replaceChildren();
    computerMessage("تم إلغاء وصول التطبيق إلى المجلد المحدد.");
  } catch(error) { computerMessage("تعذر إلغاء الوصول: " + String(error)); }
});
$("computer-copy").addEventListener("click", async () => {
  try {
    await invoke("copy_computer_file", {source:$("computer-source-path").value, destination:$("computer-target-path").value});
    computerMessage("اكتملت عملية النسخ.");
  } catch(error) { computerMessage("فشل النسخ: " + String(error)); }
});
$("computer-move").addEventListener("click", async () => {
  try {
    await invoke("move_computer_file", {source:$("computer-source-path").value, destination:$("computer-target-path").value});
    computerMessage("اكتملت عملية النقل.");
    await refreshComputerOverview();
  } catch(error) { computerMessage("فشل النقل: " + String(error)); }
});
$("computer-rename").addEventListener("click", async () => {
  try {
    const path = await invoke("rename_computer_file", {path:$("computer-source-path").value, newName:$("computer-new-name").value});
    $("computer-source-path").value = path;
    computerMessage("تمت إعادة التسمية.");
  } catch(error) { computerMessage("فشلت إعادة التسمية: " + String(error)); }
});
$("computer-list-btn").addEventListener("click", async () => {
  try { await showComputerFiles(activeComputerPath()); } catch (error) { computerMessage(String(error)); }
});
$("computer-search-btn").addEventListener("click", async () => {
  try {
    const results = await invoke("search_computer_files", { path:activeComputerPath(), query:$("computer-query").value });
    const root = $("computer-results"); root.replaceChildren();
    for (const item of results) {
      const row = document.createElement("div"); row.className = "computer-file-row";
      const label = document.createElement("span"); label.textContent = (item.is_dir ? "📁 " : "📄 ") + item.name; label.title = item.path;
      row.append(label);
      if (!item.is_dir) {
        const read = document.createElement("button"); read.type = "button"; read.textContent = "قراءة";
        read.addEventListener("click", async () => {
          try { const content = await invoke("read_computer_text_file", {path:item.path}); $("prompt").value += ($("prompt").value ? "\n\n" : "") + "حلل الملف التالي:\n" + content; $("prompt").focus(); }
          catch(error) { computerMessage(String(error)); }
        });
        row.append(read);
      }
      root.append(row);
    }
    computerMessage("نتائج البحث: " + results.length);
  } catch (error) { computerMessage("فشل البحث: " + String(error)); }
});
$("computer-open-app").addEventListener("click", async () => {
  try {
    const result = await invoke("open_computer_app", { target:$("computer-app-target").value });
    computerMessage(result);
  } catch(error) { computerMessage("تعذر فتح البرنامج: " + String(error)); }
});
$("computer-close-app").addEventListener("click", async () => {
  try {
    const result = await invoke("close_computer_app", { processName:$("computer-process-name").value });
    computerMessage(result);
  } catch(error) { computerMessage("تعذر إغلاق البرنامج: " + String(error)); }
});
$("computer-resources").addEventListener("click", async () => {
  try {
    const data = await invoke("get_system_resources");
    $("computer-resource-output").textContent = JSON.stringify(data, null, 2);
    computerMessage("تم تحديث قراءة موارد النظام.");
  } catch(error) { computerMessage("تعذر قراءة الموارد: " + String(error)); }
});
$("computer-show-apps").addEventListener("click", async () => {
  try {
    const data = await invoke("get_computer_overview");
    const root = $("computer-results"); root.replaceChildren();
    const sections = [
      ["البرامج المثبتة", data.installed_apps || [], item => item.name + (item.version ? " — " + item.version : "")],
      ["برامج قائمة ابدأ", data.start_apps || [], item => item.name],
      ["النوافذ والعمليات المفتوحة", data.running_apps || [], item => item.name + " — " + item.window + " (PID " + item.pid + ")"]
    ];
    for (const [title, items, render] of sections) {
      const heading = document.createElement("strong"); heading.textContent = title + " (" + items.length + ")";
      root.append(heading);
      for (const item of items.slice(0, 80)) {
        const row = document.createElement("div"); row.className = "computer-file-row";
        const label = document.createElement("span"); label.textContent = render(item); row.append(label);
        if (item.name && item.source === "Start Menu" && item.app_id) {
          const launch = document.createElement("button"); launch.type = "button"; launch.textContent = "فتح";
          launch.addEventListener("click", async () => {
            try { computerMessage(await invoke("open_computer_app", {target:item.app_id})); }
            catch(error) { computerMessage(String(error)); }
          });
          row.append(launch);
        }
        root.append(row);
      }
    }
    computerMessage("تم جلب جرد البرامج والنوافذ المفتوحة.");
  } catch(error) { computerMessage("تعذر جلب البرامج: " + String(error)); }
});
$("computer-show-log").addEventListener("click", async () => {
  try {
    const events = await invoke("list_activity_events", {limit:100});
    const root = $("computer-results"); root.replaceChildren();
    for (const event of events) {
      const row = document.createElement("div"); row.className = "computer-file-row";
      const label = document.createElement("span");
      label.textContent = "[" + event.created_at + "] " + event.title + " — " + event.detail + " — " + event.status;
      row.append(label); root.append(row);
    }
    computerMessage("سجل النشاط: " + events.length + " حدث.");
  } catch(error) { computerMessage("تعذر قراءة سجل النشاط: " + String(error)); }
});
$("computer-refresh").addEventListener("click", refreshComputerOverview);

initialize();
