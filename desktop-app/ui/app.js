const invoke = window.__TAURI__.core.invoke;
const listen = window.__TAURI__.event.listen;
const $ = (id) => document.getElementById(id);
let busy = false;
let modelReady = false;

function bubble(role, content) {
  const item = document.createElement("article");
  item.className = "bubble " + (role === "user" ? "user" : "assistant");
  item.dir = "auto";
  item.textContent = content;
  $("chat").append(item);
  $("chat").scrollTop = $("chat").scrollHeight;
  return item;
}

function setReady(ready) {
  modelReady = ready;
  $("setup").hidden = ready;
  $("prompt").disabled = !ready;
  $("send").disabled = !ready;
  $("connection").textContent = ready ? "النموذج المحلي جاهز" : "يلزم تنزيل النموذج";
  $("runtime-status").textContent = ready
    ? "Qwen المحلي جاهز — المحادثة محفوظة على الجهاز."
    : "نزّل Qwen مرة واحدة قبل بدء المحادثة.";
}

async function initialize() {
  try {
    const models = await invoke("list_models");
    const qwen = models.find((model) => model.id === "qwen-0.5b");
    setReady(Boolean(qwen?.downloaded));
    if (qwen?.downloaded) {
      const messages = await invoke("load_local_messages");
      $("chat").replaceChildren();
      if (!messages.length) $("chat").append($("welcome"));
      for (const message of messages) bubble(message.role, message.content);
    }
  } catch (error) {
    $("runtime-status").textContent = "تعذر تهيئة التطبيق: " + String(error);
    $("notice").textContent = "تأكد من تشغيل التطبيق بصورة صحيحة.";
  }
}

listen("model-download-progress", (event) => {
  if (event.payload.id !== "qwen-0.5b") return;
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
    await invoke("download_model", { id: "qwen-0.5b" });
    $("progress").style.width = "100%";
    setReady(true);
    $("chat").replaceChildren($("welcome"));
    $("prompt").focus();
  } catch (error) {
    $("download-status").textContent = "فشل التنزيل: " + String(error);
    button.disabled = false;
    button.textContent = "إعادة المحاولة";
  }
});

$("composer").addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = $("prompt").value.trim();
  if (!message || busy || !modelReady) return;
  $("prompt").value = "";
  bubble("user", message);
  const response = bubble("assistant", "جارٍ التفكير...");
  busy = true;
  $("send").disabled = true;
  $("prompt").disabled = true;
  $("notice").textContent = "";
  try {
    const result = await invoke("chat_local", { message });
    response.textContent = result.text;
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

initialize();
