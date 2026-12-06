// Browser fallback uses WebLLM; the Windows desktop bridge uses CPU-only llama.cpp.
type Engine = { chat: { completions: { create: (r: unknown) => Promise<{ choices: { message: { content: string | null } }[] }> } } };
const engines = new Map<string, Promise<Engine>>();

export const localSupported = () =>
  typeof window !== "undefined" &&
  (Boolean(window.abanoubaiDesktop) || ("gpu" in navigator));

export async function runLocal(
  id: string,
  system: string,
  thread: { who: string; text: string }[],
  onProgress?: (msg: string) => void,
): Promise<string> {
  const messages = thread.slice(-8).map((item) => ({
    role: item.who === "me" ? "user" as const : "assistant" as const,
    content: item.text.slice(0, 1600),
  }));
  if (typeof window !== "undefined" && window.abanoubaiDesktop) {
    const modelId = id.endsWith("qwen3-0.6b") ? "qwen3-0.6b" : "qwen3-1.7b";
    const unsubscribe = window.abanoubaiDesktop.onProgress((event) => {
      onProgress?.(event.percent == null ? event.stage : event.stage + " " + event.percent + "%");
    });
    try {
      const answer = await window.abanoubaiDesktop.chat({ modelId, system, messages });
      if (!answer.trim()) throw new Error("النموذج المحلي رجع ردًا فارغًا.");
      return answer.trim();
    } finally {
      unsubscribe();
    }
  }

  if (!("gpu" in navigator)) throw new Error("تشغيل النموذج المحلي عبر المتصفح يحتاج WebGPU؛ استخدم تطبيق Windows لتشغيل CPU.");
  const browserModel = id.endsWith("qwen3-0.6b")
    ? "local/Qwen2.5-0.5B-Instruct-q4f16_1-MLC"
    : "local/Llama-3.2-1B-Instruct-q4f16_1-MLC";
  const model = browserModel.replace(/^local\//, "");
  let engine = engines.get(model);
  if (!engine) {
    engine = import("@mlc-ai/web-llm").then((webllm) =>
      webllm.CreateMLCEngine(model, { initProgressCallback: (progress) => onProgress?.(progress.text) }) as unknown as Promise<Engine>,
    );
    engines.set(model, engine);
    engine.catch(() => engines.delete(model));
  }
  const runtime = await engine;
  const promptMessages = [
    { role: "system", content: system },
    ...messages,
  ];
  const response = await runtime.chat.completions.create({ messages: promptMessages, max_tokens: 420 });
  return response.choices[0]?.message.content?.trim() || "(لم يصل رد من النموذج المحلي)";
}
