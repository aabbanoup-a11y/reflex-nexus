const invoke=window.__TAURI__.core.invoke;const listen=window.__TAURI__.event.listen;
const $=id=>document.getElementById(id);let busy=false;let recorder=null;let mediaStream=null;let audioChunks=[];let lastAnswer="";let recordingTimer=null;
const fmt=n=>(n/1e9).toFixed(2)+" GB";
function addBubble(role,text){const el=document.createElement("div");el.className="bubble "+role;const body=document.createElement("div");body.textContent=text;el.append(body);$("chat").append(el);$("chat").scrollTop=$("chat").scrollHeight;return el;}
async function loadModels(){const models=await invoke("list_models");$("model-list").innerHTML="";for(const m of models){const card=document.createElement("div");card.className="model-card";const info=document.createElement("div");const title=document.createElement("h3");title.textContent=m.name;const desc=document.createElement("p");desc.textContent=fmt(m.bytes)+" · "+m.license+" · "+(m.downloaded?"مثبت على الجهاز":"لم يتم تنزيله");const progress=document.createElement("div");progress.className="progress";const bar=document.createElement("span");progress.append(bar);info.append(title,desc,progress);const btn=document.createElement("button");btn.textContent=m.downloaded?(m.active?"قيد التشغيل":"مثبت"): "تنزيل النموذج";btn.disabled=m.downloaded;btn.onclick=async()=>{btn.disabled=true;btn.textContent="جارٍ التنزيل...";try{await invoke("download_model",{id:m.id});btn.textContent="تم التنزيل";await loadModels();}catch(e){alert(String(e));btn.disabled=false;btn.textContent="إعادة المحاولة";}};card.append(info,btn);$("model-list").append(card);}}
listen("model-download-progress",e=>{const m=e.payload;const cards=[...document.querySelectorAll(".model-card")];const models=[...document.querySelectorAll(".model-card h3")];const prefix=m.id==="qwen-0.5b"?"Qwen2.5":m.id==="llama-1b"?"Llama":"Qwen3";const index=models.findIndex(x=>x.textContent.startsWith(prefix));if(cards[index])cards[index].querySelector(".progress span").style.width=m.percent+"%";});
async function send(){if(busy)return;let text=$("prompt").value.trim();const files=$("attachments").files;if(!text&&!files.length)return;if(files.length){for(const f of files){if(!/\\.(txt|md|csv|json|log|pdf|docx|wav|mp3|m4a|aac|ogg|flac|mp4|mov|mkv|webm|png|jpg|jpeg|bmp|tif|tiff)$/i.test(f.name)){alert("الأنواع المدعومة حاليًا: TXT وMD وCSV وJSON وLOG وPDF وDOCX وWAV وMP4 وMOV وMKV وWEBM. الفيديو يُحلل صوتيًا فقط؛ الصور تُحلل باستخراج النصوص OCR عربي/إنجليزي، وليس فهم المشهد بصريًا.");return;}const bytes=new Uint8Array(await f.arrayBuffer());let binary="";for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));const extracted=await invoke("extract_attachment",{filename:f.name,encoded:btoa(binary)});text+="\\n\\n"+extracted;}}$("attachments").value="";$("prompt").value="";addBubble("user",text);busy=true;$("send").disabled=true;const pending=addBubble("assistant","جاري التحليل والمراجعة...");try{const r=await invoke("chat_local",{message:text});pending.lastChild.textContent=r.text;lastAnswer=r.text;$("speak-answer").disabled=false;if($("voice-auto").checked)speakAnswer();}catch(e){pending.lastChild.textContent="تعذر إكمال الرد: "+String(e);}finally{busy=false;$("send").disabled=false;}}
let activeSpeech=null;
async function speakAnswer(){
 if(!lastAnswer)return;
 $("speak-answer").disabled=true;
 $("runtime-status").textContent="جارٍ توليد الصوت العربي محليًا...";
 try{
  const encoded=await invoke("synthesize_speech",{text:lastAnswer});
  const raw=atob(encoded), bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const url=URL.createObjectURL(new Blob([bytes],{type:"audio/wav"}));
  if(activeSpeech){activeSpeech.pause();if(activeSpeech.src.startsWith("blob:"))URL.revokeObjectURL(activeSpeech.src);}
  activeSpeech=new Audio(url);
  activeSpeech.onended=()=>{URL.revokeObjectURL(url);activeSpeech=null;};
  activeSpeech.onerror=()=>{$("runtime-status").textContent="تعذر تشغيل الصوت العربي الناتج.";URL.revokeObjectURL(url);activeSpeech=null;};
  await activeSpeech.play();
  $("runtime-status").textContent="يتم تشغيل الرد بصوت عربي محلي.";
 }catch(e){$("runtime-status").textContent="تعذر توليد الرد الصوتي: "+String(e);}
 finally{$("speak-answer").disabled=false;}
}
function loadVoices(){if(!window.speechSynthesis)return;const select=$("voice-select");const current=select.value;const voices=window.speechSynthesis.getVoices().filter(v=>v.localService&&/^ar(-|_)/i.test(v.lang));select.innerHTML='<option value="">الصوت العربي المحلي الافتراضي</option>';for(const v of voices){const option=document.createElement("option");option.value=v.voiceURI;option.textContent=v.name+" ("+v.lang+") · محلي";select.append(option);}if(current)select.value=current;if(!voices.length)$("runtime-status").textContent="لم يتم العثور على صوت عربي محلي في Windows؛ ثبّت حزمة صوت عربية لتفعيل الرد الصوتي دون إنترنت.";}
function encodeWav(samples,sampleRate){const buffer=new ArrayBuffer(44+samples.length*2);const view=new DataView(buffer);const write=(offset,str)=>{for(let i=0;i<str.length;i++)view.setUint8(offset+i,str.charCodeAt(i));};write(0,"RIFF");view.setUint32(4,36+samples.length*2,true);write(8,"WAVE");write(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);write(36,"data");view.setUint32(40,samples.length*2,true);let offset=44;for(let i=0;i<samples.length;i++){const s=Math.max(-1,Math.min(1,samples[i]));view.setInt16(offset,s<0?s*32768:s*32767,true);offset+=2;}return new Uint8Array(buffer);}
async function blobToWav(blob){const bytes=await blob.arrayBuffer();const AudioCtx=window.AudioContext||window.webkitAudioContext;const ctx=new AudioCtx();const decoded=await ctx.decodeAudioData(bytes.slice(0));const targetRate=16000;const frames=Math.ceil(decoded.duration*targetRate);const offline=new OfflineAudioContext(1,frames,targetRate);const source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();const rendered=await offline.startRendering();const wav=encodeWav(rendered.getChannelData(0),targetRate);await ctx.close();let binary="";const chunk=0x8000;for(let i=0;i<wav.length;i+=chunk)binary+=String.fromCharCode(...wav.subarray(i,i+chunk));return btoa(binary);}
async function startVoice(){if(recorder){recorder.stop();return;}if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){$("runtime-status").textContent="الميكروفون غير مدعوم في بيئة Windows الحالية.";return;}try{mediaStream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});audioChunks=[];recorder=new MediaRecorder(mediaStream);recorder.ondataavailable=e=>{if(e.data.size)audioChunks.push(e.data);};recorder.onstop=async()=>{clearTimeout(recordingTimer);$("voice").textContent="جارٍ تحويل كلامك محليًا...";$("voice").disabled=true;mediaStream?.getTracks().forEach(t=>t.stop());try{const blob=new Blob(audioChunks,{type:recorder.mimeType||"audio/webm"});const wav=await blobToWav(blob);const transcript=await invoke("transcribe_audio",{wavBase64:wav});$("prompt").value=transcript;$("runtime-status").textContent="تم التعرف على كلامك محليًا. جارٍ معالجة رسالتك.";await send();}catch(e){$("runtime-status").textContent="تعذر تحويل التسجيل: "+String(e);}finally{recorder=null;mediaStream=null;audioChunks=[];$("voice").disabled=false;$("voice").textContent="🎙 ابدأ التحدث";}};recorder.start(250);$("voice").textContent="⏹ إنهاء التسجيل";$("runtime-status").textContent="الميكروفون يعمل. تحدث بالعربية ثم اضغط إنهاء التسجيل.";recordingTimer=setTimeout(()=>{if(recorder&&recorder.state==="recording")recorder.stop();},90000);}catch(e){$("runtime-status").textContent="تعذر الوصول إلى الميكروفون: "+String(e);}}
$("download-voice-model").onclick=async()=>{const b=$("download-voice-model");b.disabled=true;b.textContent="جارٍ تنزيل نموذج Whisper (حوالي 75MB)...";try{await invoke("download_voice_model");b.textContent="نموذج الاستماع مثبت";$("runtime-status").textContent="تم تثبيت نموذج Whisper المحلي. يمكنك التحدث دون إنترنت.";}catch(e){b.textContent="إعادة تنزيل نموذج الصوت";$("runtime-status").textContent=String(e);}finally{b.disabled=false;}};
$("speak-answer").onclick=speakAnswer;
$("save-memory").onclick=async()=>{const v=$("memory-input").value.trim();if(!v)return;const b=$("save-memory");b.disabled=true;try{await invoke("save_memory",{content:v});$("memory-input").value="";$("runtime-status").textContent="تم حفظ الذاكرة محليًا على هذا الجهاز.";}catch(e){$("runtime-status").textContent=String(e);}finally{b.disabled=false;}};
$("check-updates").onclick=async()=>{const b=$("check-updates");b.disabled=true;b.textContent="جارٍ الفحص...";try{const u=await invoke("check_updates");$("runtime-status").textContent=u.available?"أحدث إصدار منشور: "+u.version+" · "+u.url:u.message;}catch(e){$("runtime-status").textContent="تعذر فحص التحديثات: "+String(e);}finally{b.disabled=false;b.textContent="فحص التحديثات";}};
$("send").onclick=send;$("prompt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}});$("voice").onclick=startVoice;
$("choose-model").onclick=()=>{$("models-panel").hidden=false;loadModels();};$("models-nav").onclick=()=>{$("models-panel").hidden=false;loadModels();};$("close-panel").onclick=()=>$("models-panel").hidden=true;

invoke("get_local_status").then(s=>{$("runtime-status").textContent="قاعدة SQLite جاهزة · ذكريات: "+s.memories+" · نماذج مثبتة: "+s.installed_models+"/"+(s.available_models||3)+" · محركات نشطة: "+(s.active_models||[]).length;if(s.whisper_model_installed){$("download-voice-model").textContent="نموذج الاستماع مثبت محليًا";$("download-voice-model").disabled=true;}}).catch(e=>$("runtime-status").textContent=String(e));


function closePanels(){["computer-panel","models-panel","tasks-panel","memory-panel","activity-panel"].forEach(id=>$(id).hidden=true);}
async function loadMemories(){
 const host=$("memory-list");host.textContent="جارٍ تحميل الذكريات...";
 try{
  const items=await invoke("list_memories");host.innerHTML="";
  if(!items.length){host.textContent="لا توجد ذكريات محفوظة بعد.";return;}
  for(const m of items){
   const card=document.createElement("article");card.className="memory-item";
   const body=document.createElement("p");body.textContent=m.content;
   const meta=document.createElement("small");meta.textContent=(m.source==="auto-model"?"اقتراح تلقائي":"ذاكرة محلية")+" · "+m.created_at;
   const edit=document.createElement("button");edit.textContent="تعديل";edit.onclick=async()=>{const next=prompt("عدّل نص الذاكرة:",m.content);if(next===null)return;try{await invoke("update_memory",{id:m.id,content:next});await loadMemories();}catch(e){alert(String(e));}};
   const del=document.createElement("button");del.textContent="حذف";del.onclick=async()=>{if(!confirm("حذف هذه الذاكرة نهائيًا من هذا الجهاز؟"))return;try{await invoke("delete_memory",{id:m.id});await loadMemories();}catch(e){alert(String(e));}};
   card.append(body,meta,edit,del);host.append(card);
  }
 }catch(e){host.textContent="تعذر تحميل الذاكرة: "+String(e);}
}
function taskInput(title,due,repeat,enabled=true){return {title,due_at:due,repeat_seconds:repeat,enabled};}
async function loadTasks(){
 const host=$("task-list");host.textContent="جارٍ تحميل التذكيرات...";
 try{
  const tasks=await invoke("list_scheduled_tasks");host.innerHTML="";
  if(!tasks.length){host.textContent="لا توجد تذكيرات مجدولة.";return;}
  for(const t of tasks){
   const card=document.createElement("article");card.className="memory-item";
   const title=document.createElement("b");title.textContent=t.title;
   const when=document.createElement("p");when.textContent=new Date(t.due_at*1000).toLocaleString()+" · "+(t.repeat_seconds?("يتكرر كل "+Math.round(t.repeat_seconds/3600)+" ساعة تقريبًا"):"مرة واحدة");
   const state=document.createElement("small");state.textContent=t.enabled?"نشط":"متوقف/منفذ";
   const toggle=document.createElement("button");toggle.textContent=t.enabled?"إيقاف مؤقت":"تفعيل";
   toggle.onclick=async()=>{try{await invoke("update_scheduled_task",{id:t.id,task:taskInput(t.title,t.due_at,t.repeat_seconds,!t.enabled)});await loadTasks();}catch(e){alert(String(e));}};
   const edit=document.createElement("button");edit.textContent="تعديل";edit.onclick=async()=>{const nextTitle=prompt("عنوان التذكير:",t.title);if(nextTitle===null)return;const date=new Date(t.due_at*1000);const local=new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);const nextDate=prompt("موعد التنفيذ (YYYY-MM-DDTHH:mm):",local);if(nextDate===null)return;const ts=Date.parse(nextDate);if(!Number.isFinite(ts)){alert("صيغة التاريخ غير صحيحة");return;}try{await invoke("update_scheduled_task",{id:t.id,task:taskInput(nextTitle,Math.floor(ts/1000),t.repeat_seconds,t.enabled)});await loadTasks();}catch(e){alert(String(e));}};
   const del=document.createElement("button");del.textContent="حذف";del.onclick=async()=>{if(!confirm("حذف هذا التذكير؟"))return;try{await invoke("delete_scheduled_task",{id:t.id});await loadTasks();}catch(e){alert(String(e));}};
   card.append(title,when,state,toggle,edit,del);host.append(card);
  }
 }catch(e){host.textContent="تعذر تحميل التذكيرات: "+String(e);}
}
$("tasks-nav").onclick=()=>{closePanels();$("tasks-panel").hidden=false;loadTasks();};
$("memory-nav").onclick=()=>{closePanels();$("memory-panel").hidden=false;loadMemories();};
$("models-nav").onclick=()=>{closePanels();$("models-panel").hidden=false;loadModels();};
$("choose-model").onclick=()=>{closePanels();$("models-panel").hidden=false;loadModels();};
$("close-panel").onclick=()=>$("models-panel").hidden=true;
$("close-tasks").onclick=()=>$("tasks-panel").hidden=true;
$("close-memory").onclick=()=>$("memory-panel").hidden=true;
$("task-create").onclick=async()=>{
 const title=$("task-title").value.trim(), date=$("task-due").value, repeat=Number($("task-repeat").value);
 if(!title||!date){$("runtime-status").textContent="أدخل عنوان التذكير وموعده.";return;}
 const ts=Date.parse(date);if(!Number.isFinite(ts)||ts<=Date.now()){ $("runtime-status").textContent="اختر موعدًا مستقبليًا.";return;}
 const b=$("task-create");b.disabled=true;
 try{await invoke("create_scheduled_task",{task:taskInput(title,Math.floor(ts/1000),repeat,true)});$("task-title").value="";$("task-due").value="";await loadTasks();$("runtime-status").textContent="تم حفظ التذكير محليًا.";}
 catch(e){$("runtime-status").textContent=String(e);}finally{b.disabled=false;}
};
const shownTaskNotifications=new Set();
async function showTaskNotification(p){
 if(shownTaskNotifications.has(p.id))return;
 shownTaskNotifications.add(p.id);
 alert("حان موعد التذكير: "+p.title);
 $("runtime-status").textContent="تم تشغيل التذكير المحلي: "+p.title;
 try{await invoke("acknowledge_task_notification",{id:p.id});}catch(e){$("runtime-status").textContent="تعذر تأكيد قراءة التذكير: "+String(e);}
}
async function loadPendingTaskNotifications(){
 try{const items=await invoke("list_pending_task_notifications");for(const item of items)await showTaskNotification(item);}
 catch(e){$("runtime-status").textContent="تعذر تحميل التذكيرات الفائتة: "+String(e);}
}
listen("scheduled-task-due",e=>showTaskNotification(e.payload));
loadPendingTaskNotifications();
$("export-memories").onclick=async()=>{
 const b=$("export-memories");b.disabled=true;
 try{
  const data=await invoke("export_memories");
  const blob=new Blob([data],{type:"application/json;charset=utf-8"});
  const url=URL.createObjectURL(blob);const a=document.createElement("a");
  a.href=url;a.download="abanoubai-memory-backup.json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  $("runtime-status").textContent="تم تجهيز نسخة الذاكرة المحلية للتصدير.";
 }catch(e){$("runtime-status").textContent="فشل تصدير الذاكرة: "+String(e);}
 finally{b.disabled=false;}
};
$("import-memories").onclick=()=>$("memory-backup-file").click();
$("memory-backup-file").onchange=async()=>{
 const file=$("memory-backup-file").files?.[0];if(!file)return;
 const b=$("import-memories");b.disabled=true;
 try{
  const json=await file.text();
  const count=await invoke("import_memories",{backupJson:json});
  $("runtime-status").textContent="تم استيراد "+count+" ذاكرة محليًا.";
  await loadMemories();
 }catch(e){$("runtime-status").textContent="فشل استعادة الذاكرة: "+String(e);}
 finally{b.disabled=false;$("memory-backup-file").value="";}
};


async function loadActivity(){
 const host=$("activity-list");host.textContent="جارٍ تحميل سجل النشاط...";
 try{
  const events=await invoke("list_activity_events",{limit:150});
  host.innerHTML="";
  if(!events.length){host.textContent="لا توجد أحداث مسجلة بعد.";return;}
  for(const event of events){
   const card=document.createElement("article");card.className="memory-item activity-item";
   const title=document.createElement("strong");title.textContent=event.title;
   const meta=document.createElement("small");meta.textContent=(event.kind||"event")+" · "+(event.status||"info")+" · "+(event.created_at||"");
   const detail=document.createElement("p");detail.textContent=event.detail||"";
   card.append(title,meta,detail);host.append(card);
  }
 }catch(e){host.textContent="تعذر تحميل سجل النشاط: "+String(e);}
}
$("activity-nav").onclick=()=>{closePanels();$("activity-panel").hidden=false;loadActivity();};
$("close-activity").onclick=()=>$("activity-panel").hidden=true;


// Local Windows computer connection: automatic read-only inventory, user-approved
// extra folders, and explicit file-to-chat selection. No remote upload or shell actions.
let computerRootPath = "";
let computerCurrentPath = "";
let computerAppsCache = [];

function computerCard(title, meta, actionLabel, action) {
 const card=document.createElement("article");
 card.className="computer-item";
 const details=document.createElement("div");
 const strong=document.createElement("strong");strong.textContent=title;
 details.append(strong);
 if(meta){const small=document.createElement("small");small.textContent=meta;details.append(small);}
 card.append(details);
 if(actionLabel){const button=document.createElement("button");button.textContent=actionLabel;button.onclick=action;card.append(button);}
 return card;
}
async function loadComputerOverview(){
 $("computer-summary").textContent="جارٍ الاتصال بحساب Windows الحالي وقراءة جرد التطبيقات...";
 $("computer-apps").textContent="جارٍ تحميل التطبيقات...";
 $("computer-running").textContent="جارٍ تحميل النوافذ المفتوحة...";
 try{
  const overview=await invoke("get_computer_overview");
  $("computer-summary").textContent="متصل: "+overview.computer_name+" · "+overview.operating_system+" · صلاحية قراءة فقط · "+overview.installed_apps.length+" تطبيقًا مثبتًا · "+overview.running_apps.length+" تطبيقًا مفتوحًا";
  computerAppsCache=[...(overview.installed_apps||[]),...(overview.start_apps||[])];
  renderComputerApps($("computer-app-search").value);
  $("computer-running").innerHTML="";
  if(!overview.running_apps?.length){$("computer-running").textContent="لا توجد نوافذ تطبيقات مفتوحة يمكن عرضها.";}
  else for(const app of overview.running_apps){
   $("computer-running").append(computerCard(app.window||app.name,"العملية: "+app.name+" · PID "+app.pid,null,null));
  }
  $("computer-roots").innerHTML="";
  for(const folder of overview.folders||[]){
   $("computer-roots").append(computerCard(folder.name,folder.path,folder.is_default?"عرض الملفات":"عرض الملفات",()=>openComputerFolder(folder.path,folder.path)));
   if(!folder.is_default){
    const card=$("computer-roots").lastChild;
    const revoke=document.createElement("button");revoke.textContent="إلغاء الإذن";revoke.onclick=async()=>{
     if(!confirm("إلغاء صلاحية قراءة هذا المجلد؟"))return;
     try{await invoke("revoke_computer_folder",{path:folder.path});if(computerRootPath===folder.path){computerRootPath="";computerCurrentPath="";$("computer-files").textContent="اختر مجلدًا لعرض ملفاته.";}await loadComputerOverview();}
     catch(e){alert(String(e));}
    };
    card.append(revoke);
   }
  }
  $("runtime-status").textContent="الكمبيوتر متصل محليًا · قراءة فقط · "+computerAppsCache.length+" تطبيقًا في الجرد.";
 }catch(e){
  $("computer-summary").textContent="تعذر جرد الكمبيوتر: "+String(e);
  $("computer-apps").textContent="لم يتمكن التطبيق من قراءة سجل التطبيقات ضمن صلاحيات Windows الحالية.";
  $("computer-running").textContent="";
  $("runtime-status").textContent="تعذر الاتصال بجرد الكمبيوتر: "+String(e);
 }
}
function renderComputerApps(query=""){
 const host=$("computer-apps");host.innerHTML="";
 const normalized=query.trim().toLowerCase();
 const seen=new Set();
 const apps=computerAppsCache.filter(app=>{
  const name=(app.name||"").trim();
  const key=name.toLowerCase();
  if(!name||seen.has(key))return false;
  seen.add(key);
  return !normalized||[name,app.publisher,app.version,app.source].join(" ").toLowerCase().includes(normalized);
 });
 if(!apps.length){host.textContent="لا توجد تطبيقات مطابقة.";return;}
 for(const app of apps){
  host.append(computerCard(app.name,[app.version,app.publisher,app.source].filter(Boolean).join(" · "),null,null));
 }
}
async function openComputerFolder(path,rootPath){
 computerRootPath=rootPath||computerRootPath||path;
 computerCurrentPath=path;
 $("computer-current-path").textContent="المسار: "+path+" · جارٍ تحميل الملفات...";
 $("computer-files").textContent="جارٍ قراءة أسماء الملفات...";
 try{
  const files=await invoke("list_computer_files",{path});
  $("computer-current-path").textContent="المسار الحالي: "+path;
  const host=$("computer-files");host.innerHTML="";
  if(path.toLowerCase()!==computerRootPath.toLowerCase()){
   const parent=path.replace(/[\\/]+$/,"").replace(/[\\/][^\\/]+$/,"");
   if(parent&&parent.toLowerCase()!==path.toLowerCase()){
    host.append(computerCard("… الرجوع للمجلد السابق",parent,"فتح",()=>openComputerFolder(parent,computerRootPath)));
   }
  }
  if(!files.length){host.textContent="هذا المجلد فارغ أو لا يحتوي عناصر يمكن عرضها.";}
  for(const item of files){
   if(item.is_dir){
    host.append(computerCard("📁 "+item.name,"مجلد", "فتح",()=>openComputerFolder(item.path,computerRootPath)));
   }else{
    const size=item.size<1024?item.size+" بايت":(item.size/1024).toFixed(1)+" كيلوبايت";
    host.append(computerCard("📄 "+item.name,size,"إضافة للمحادثة",async()=>{
     try{
      const content=await invoke("read_computer_text_file",{path:item.path});
      $("prompt").value=($("prompt").value.trim()?$("prompt").value.trim()+"\n\n":"")+"[ملف محلي: "+item.name+"]\n"+content;
      closePanels();
      $("prompt").focus();
      $("runtime-status").textContent="تم تحميل الملف إلى مربع الرسالة محليًا. أرسل الرسالة عندما تكون جاهزًا.";
     }catch(e){alert(String(e));}
    }));
   }
  }
  if($("computer-files").children.length===0)host.textContent="لا توجد ملفات قابلة للعرض.";
 }catch(e){
  $("computer-current-path").textContent="تعذر قراءة المسار المحدد.";
  $("computer-files").textContent=String(e);
 }
}
$("computer-nav").onclick=()=>{closePanels();$("computer-panel").hidden=false;loadComputerOverview();};
$("close-computer").onclick=()=>$("computer-panel").hidden=true;
$("computer-refresh").onclick=()=>loadComputerOverview();
$("computer-add-folder").onclick=async()=>{
 const button=$("computer-add-folder");button.disabled=true;button.textContent="افتح نافذة اختيار المجلد...";
 try{
  const folder=await invoke("choose_computer_folder");
  if(folder){await loadComputerOverview();await openComputerFolder(folder.path,folder.path);}
 }catch(e){alert(String(e));}
 finally{button.disabled=false;button.textContent="إضافة مجلد";}
};
$("computer-app-search").addEventListener("input",e=>renderComputerApps(e.target.value));
invoke("get_computer_overview").then(overview=>{
 $("runtime-status").textContent="متصل بالكمبيوتر: "+overview.computer_name+" · قراءة فقط · التطبيقات: "+overview.installed_apps.length;
}).catch(e=>{
 $("runtime-status").textContent="وضع الجهاز المحلي جاهز؛ تعذر جرد الكمبيوتر تلقائيًا: "+String(e);
});
