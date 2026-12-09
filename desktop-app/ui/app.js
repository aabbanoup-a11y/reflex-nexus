const invoke=window.__TAURI__.core.invoke;const listen=window.__TAURI__.event.listen;
const $=id=>document.getElementById(id);let busy=false;let recorder=null;let mediaStream=null;let audioChunks=[];let lastAnswer="";let recordingTimer=null;
const fmt=n=>(n/1e9).toFixed(2)+" GB";
const activity=[];
function renderActivity(items){
 const host=$("activity-list");if(!host)return;host.innerHTML="";
 for(const item of items){
  const card=document.createElement("article");card.className="memory-item";
  const heading=document.createElement("b");heading.textContent=item.title+" · "+item.status;
  const meta=document.createElement("small");meta.textContent=item.created_at||item.at||"";
  const body=document.createElement("p");body.textContent=item.detail||"";
  card.append(heading,meta,body);host.append(card);
 }
}
async function refreshActivity(){try{renderActivity(await invoke("list_activity",{limit:100}));}catch(e){console.warn("Activity Center load failed",e);}}
function logActivity(title,status,detail=""){
 activity.unshift({title,status,detail,at:new Date().toLocaleString()});
 renderActivity(activity);
 invoke("record_activity",{title,status,detail}).then(refreshActivity).catch(e=>console.warn("Activity persistence failed",e));
}
function addBubble(role,text,model){const el=document.createElement("div");el.className="bubble "+role;const tag=document.createElement("small");tag.textContent=role==="user"?"أنت":("النموذجان المحليان · "+(model||"Qwen + Llama"));const body=document.createElement("div");body.textContent=text;el.append(tag,body);$("chat").append(el);$("chat").scrollTop=$("chat").scrollHeight;return el;}
async function loadModels(){const models=await invoke("list_models");$("model-list").innerHTML="";for(const m of models){const card=document.createElement("div");card.className="model-card";const info=document.createElement("div");const title=document.createElement("h3");title.textContent=m.name;const desc=document.createElement("p");desc.textContent=fmt(m.bytes)+" · "+m.license+" · "+(m.downloaded?"مثبت على الجهاز":"لم يتم تنزيله");const progress=document.createElement("div");progress.className="progress";const bar=document.createElement("span");progress.append(bar);info.append(title,desc,progress);const btn=document.createElement("button");btn.textContent=m.downloaded?(m.active?"قيد التشغيل":"مثبت"): "تنزيل النموذج";btn.disabled=m.downloaded;btn.onclick=async()=>{btn.disabled=true;btn.textContent="جارٍ التنزيل...";try{await invoke("download_model",{id:m.id});btn.textContent="تم التنزيل";await loadModels();}catch(e){alert(String(e));btn.disabled=false;btn.textContent="إعادة المحاولة";}};card.append(info,btn);$("model-list").append(card);}}
listen("model-download-progress",e=>{const m=e.payload;const cards=[...document.querySelectorAll(".model-card")];const models=[...document.querySelectorAll(".model-card h3")];const prefix=m.id==="qwen-0.5b"?"Qwen2.5":m.id==="llama-1b"?"Llama":"Qwen3";const index=models.findIndex(x=>x.textContent.startsWith(prefix));if(cards[index])cards[index].querySelector(".progress span").style.width=m.percent+"%";});
async function send(){if(busy)return;let text=$("prompt").value.trim();const files=$("attachments").files;if(!text&&!files.length)return;if(files.length){for(const f of files){if(!/\\.(txt|md|csv|json|log|pdf|docx|wav|mp3|m4a|aac|ogg|flac|mp4|mov|mkv|webm|png|jpg|jpeg|bmp|tif|tiff)$/i.test(f.name)){alert("الأنواع المدعومة حاليًا: TXT وMD وCSV وJSON وLOG وPDF وDOCX وWAV وMP4 وMOV وMKV وWEBM. الفيديو يُحلل صوتيًا فقط؛ الصور تُحلل باستخراج النصوص OCR عربي/إنجليزي، وليس فهم المشهد بصريًا.");return;}const bytes=new Uint8Array(await f.arrayBuffer());let binary="";for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));const extracted=await invoke("extract_attachment",{filename:f.name,encoded:btoa(binary)});text+="\\n\\n"+extracted;}}$("attachments").value="";$("prompt").value="";addBubble("user",text);busy=true;$("send").disabled=true;const pending=addBubble("assistant","النموذجان Qwen وLlama يحللان الرسالة بالتوازي...");try{const r=await invoke("chat_local",{message:text});pending.lastChild.textContent=r.text;pending.querySelector("small").textContent="AbanoubAI · "+r.model;lastAnswer=r.text;logActivity("المحادثة المحلية","نجحت",r.model);$("speak-answer").disabled=false;if($("voice-auto").checked)speakAnswer();}catch(e){pending.lastChild.textContent="تعذر الحصول على رد من النموذجين: "+String(e);logActivity("المحادثة المحلية","فشلت",String(e));}finally{busy=false;$("send").disabled=false;}}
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
async function startVoice(){if(recorder){recorder.stop();return;}if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){$("runtime-status").textContent="الميكروفون غير مدعوم في بيئة Windows الحالية.";return;}try{mediaStream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});audioChunks=[];recorder=new MediaRecorder(mediaStream);recorder.ondataavailable=e=>{if(e.data.size)audioChunks.push(e.data);};recorder.onstop=async()=>{clearTimeout(recordingTimer);$("voice").textContent="جارٍ تحويل كلامك محليًا...";$("voice").disabled=true;mediaStream?.getTracks().forEach(t=>t.stop());try{const blob=new Blob(audioChunks,{type:recorder.mimeType||"audio/webm"});const wav=await blobToWav(blob);const transcript=await invoke("transcribe_audio",{wavBase64:wav});$("prompt").value=transcript;$("runtime-status").textContent="تم التعرف على كلامك محليًا. جارٍ إرسال الرسالة للنموذجين.";await send();}catch(e){$("runtime-status").textContent="تعذر تحويل التسجيل: "+String(e);}finally{recorder=null;mediaStream=null;audioChunks=[];$("voice").disabled=false;$("voice").textContent="🎙 ابدأ التحدث";}};recorder.start(250);$("voice").textContent="⏹ إنهاء التسجيل";$("runtime-status").textContent="الميكروفون يعمل. تحدث بالعربية ثم اضغط إنهاء التسجيل.";recordingTimer=setTimeout(()=>{if(recorder&&recorder.state==="recording")recorder.stop();},90000);}catch(e){$("runtime-status").textContent="تعذر الوصول إلى الميكروفون: "+String(e);}}
$("download-voice-model").onclick=async()=>{const b=$("download-voice-model");b.disabled=true;b.textContent="جارٍ تنزيل نموذج Whisper (حوالي 75MB)...";try{await invoke("download_voice_model");b.textContent="نموذج الاستماع مثبت";$("runtime-status").textContent="تم تثبيت نموذج Whisper المحلي. يمكنك التحدث دون إنترنت.";}catch(e){b.textContent="إعادة تنزيل نموذج الصوت";$("runtime-status").textContent=String(e);}finally{b.disabled=false;}};
$("speak-answer").onclick=speakAnswer;
$("save-memory").onclick=async()=>{const v=$("memory-input").value.trim();if(!v)return;const b=$("save-memory");b.disabled=true;try{await invoke("save_memory",{content:v});$("memory-input").value="";$("runtime-status").textContent="تم حفظ الذاكرة محليًا على هذا الجهاز.";}catch(e){$("runtime-status").textContent=String(e);}finally{b.disabled=false;}};
$("check-updates").onclick=async()=>{const b=$("check-updates");b.disabled=true;b.textContent="جارٍ الفحص...";try{const u=await invoke("check_updates");$("runtime-status").textContent=u.available?"أحدث إصدار منشور: "+u.version+" · "+u.url:u.message;}catch(e){$("runtime-status").textContent="تعذر فحص التحديثات: "+String(e);}finally{b.disabled=false;b.textContent="فحص التحديثات";}};
$("send").onclick=send;$("prompt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}});$("voice").onclick=startVoice;
$("choose-model").onclick=()=>{$("models-panel").hidden=false;loadModels();};$("models-nav").onclick=()=>{$("models-panel").hidden=false;loadModels();};$("close-panel").onclick=()=>$("models-panel").hidden=true;

invoke("get_local_status").then(s=>{$("runtime-status").textContent="قاعدة SQLite جاهزة · ذكريات: "+s.memories+" · نماذج مثبتة: "+s.installed_models+"/"+(s.available_models||3)+" · محركات نشطة: "+(s.active_models||[]).length;if(s.whisper_model_installed){$("download-voice-model").textContent="نموذج الاستماع مثبت محليًا";$("download-voice-model").disabled=true;}}).catch(e=>$("runtime-status").textContent=String(e));


function closePanels(){["models-panel","tasks-panel","memory-panel","activity-panel"].forEach(id=>$(id).hidden=true);}

$("export-memories").onclick=async()=>{
 const b=$("export-memories");b.disabled=true;
 try{const payload=await invoke("export_memories");const blob=new Blob([payload],{type:"application/json;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="abanoubai-memory-backup.json";a.click();URL.revokeObjectURL(url);logActivity("تصدير الذاكرة","نجح","تم إنشاء ملف JSON محلي.");}
 catch(e){logActivity("تصدير الذاكرة","فشل",String(e));alert(String(e));}finally{b.disabled=false;}
};
$("import-memories").onchange=async e=>{
 const file=e.target.files&&e.target.files[0];if(!file)return;
 try{if(file.size>5000000)throw new Error("حجم الملف أكبر من 5MB");const raw=await file.text();const count=await invoke("import_memories",{backupJson:raw,replaceExisting:$("replace-memories").checked});logActivity("استعادة الذاكرة","نجحت","تم استيراد "+count+" ذاكرة.");await loadMemories();}
 catch(err){logActivity("استعادة الذاكرة","فشلت",String(err));alert(String(err));}
 finally{e.target.value="";}
};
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
$("activity-nav").onclick=()=>{closePanels();$("activity-panel").hidden=false;refreshActivity();};
$("close-activity").onclick=()=>$("activity-panel").hidden=true;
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
 try{await invoke("create_scheduled_task",{task:taskInput(title,Math.floor(ts/1000),repeat,true)});logActivity("إنشاء تذكير","نجح",title);$("task-title").value="";$("task-due").value="";await loadTasks();$("runtime-status").textContent="تم حفظ التذكير محليًا.";}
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
logActivity("التطبيق المحلي","بدأ التشغيل","تم تحميل واجهة التطبيق وقاعدة البيانات المحلية.");
