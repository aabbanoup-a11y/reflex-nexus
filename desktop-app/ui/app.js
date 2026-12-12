const invoke = window.__TAURI__.core.invoke;
const $ = (id) => document.getElementById(id);
let busy = false;

function addBubble(role, value, model = "") {
  const bubble = document.createElement("div");
  bubble.className = "bubble " + role;
  const label = document.createElement("small");
  label.textContent = role === "user" ? "أنت" : (model || "AbanoubAI · Qwen2.5");
  const body = document.createElement("div");
  body.textContent = value;
  bubble.append(label, body);
  $("chat").append(bubble);
  $("chat").scrollTop = $("chat").scrollHeight;
  return bubble;
}

async function refreshModel() {
  try {
    const models = await invoke("list_models");
    const model = models.find((item) => item.id === "qwen-0.5b");
    if (!model) throw new Error("لم يتم العثور على النموذج المحلي.");
    $("model-description").textContent = model.downloaded
      ? model.name + " جاهز على هذا الجهاز."
      : model.name + " يحتاج إلى تنزيل أول مرة.";
    $("download-model").hidden = model.downloaded;
    $("runtime-status").textContent = model.downloaded
      ? "النموذج المحلي جاهز · لا يلزم تسجيل دخول."
      : "النموذج لم يُجهّز بعد. اضغط «تنزيل النموذج».";
    return model;
  } catch (error) {
    $("runtime-status").textContent = "تعذر فحص النموذج: " + String(error);
    return null;
  }
}

async function downloadModel() {
  const button = $("download-model");
  button.disabled = true;
  button.textContent = "جارٍ تجهيز النموذج...";
  try {
    await invoke("download_model", { id: "qwen-0.5b" });
    $("runtime-status").textContent = "تم تنزيل النموذج والتحقق من حجمه.";
    await refreshModel();
  } catch (error) {
    $("runtime-status").textContent = "فشل تنزيل النموذج: " + String(error);
  } finally {
    button.disabled = false;
    button.textContent = "تنزيل النموذج";
  }
}

async function send() {
  if (busy) return;
  const message = $("prompt").value.trim();
  if (!message) return;
  $("prompt").value = "";
  addBubble("user", message);
  busy = true;
  $("send").disabled = true;
  const pending = addBubble("assistant", "جارٍ التفكير محليًا...");
  try {
    const result = await invoke("chat_local", { message });
    pending.lastChild.textContent = result.text;
    pending.querySelector("small").textContent = result.model;
  } catch (error) {
    pending.lastChild.textContent = "تعذر الحصول على رد: " + String(error);
  } finally {
    busy = false;
    $("send").disabled = false;
    $("prompt").focus();
  }
}

$("send").addEventListener("click", send);
$("prompt").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    send();
  }
});
$("model-settings").addEventListener("click", async () => {
  $("model-panel").hidden = false;
  await refreshModel();
});
$("close-model-panel").addEventListener("click", () => {
  $("model-panel").hidden = true;
});
$("download-model").addEventListener("click", downloadModel);

refreshModel();
