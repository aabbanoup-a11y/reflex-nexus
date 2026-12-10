export type TaskTier = "simple" | "standard" | "complex" | "code" | "complex-code" | "multimodal";
export type TaskMedia = { image?: boolean; document?: boolean; audio?: boolean; video?: boolean };

const COMPLEX_SIGNALS = /\b(architect|architecture|debug|refactor|security audit|benchmark|research|compare|strategy|roadmap|migration|design system|multi.?step|production|scalable)\b|تحليل عميق|بحث شامل|قارن|خطه متكامله|خطة متكاملة|هندسه|هندسة|معماريه|معمارية|راجع الكود|اصلح|أصلح|اختبر|اختبارات|تطبيق كامل|مشروع كامل|بناء نظام|استراتيجيه|استراتيجية/i;
const CODE_SIGNALS = /\b(code|coding|typescript|javascript|rust|python|sql|api|database|github|bug|compiler|build|deploy|react|tauri|supabase|cloudflare)\b|برمجه|برمجة|كود|مشكله برمجيه|مشكلة برمجية|مستودع|مستودع|داتابيز|قاعدة بيانات|نشر التطبيق|تطبيق كامل|قاعدة البيانات|هندسة|مشروع برمجي/i;
const SIMPLE_SIGNALS = /^(hi|hello|thanks|thank you|مرحبا|أهلا|اهلا|شكرا|شكرًا|تمام|نعم|لا|موافق)[.!؟\s]*$/i;

export function routeTask(message: string, media: TaskMedia = {}): TaskTier {
  if (media.image || media.document || media.audio || media.video) return "multimodal";
  const compact = message.trim();
  const score = (compact.length > 1400 ? 2 : compact.length > 650 ? 1 : 0)
    + (COMPLEX_SIGNALS.test(compact) ? 2 : 0)
    + (/[\n•]|\b(and|then|also|step|phase|requirement)\b|وكمان|بالاضافه|بالإضافة|خطوه|خطوة|مراحل/i.test(compact) ? 1 : 0);
  const isCode = CODE_SIGNALS.test(compact);
  if (isCode && score >= 3) return "complex-code";
  if (isCode) return "code";
  if (SIMPLE_SIGNALS.test(compact) || (compact.length <= 180 && !COMPLEX_SIGNALS.test(compact))) return "simple";
  return score >= 3 ? "complex" : "standard";
}

/** Ordered by cost/capability for the current task. Credentials gate every candidate. */
export function modelOrderForTask(tier: TaskTier): string[] {
  switch (tier) {
    case "simple":
      return [
        "cf/@cf/meta/llama-3.1-8b-instruct-fast",
        "google/gemini-3.8-flash",
        "anthropic/claude-haiku-4-5",
        "openai/gpt-5.4",
        "cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      ];
    case "complex-code":
      return [
        "cf/@cf/moonshotai/kimi-k2.7-code",
        "cf/@cf/qwen/qwen2.5-coder-32b-instruct",
        "anthropic/claude-opus-5-5",
        "openai/gpt-5.5-pro",
        "google/gemini-3.1-pro-preview",
        "cf/@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
      ];
    case "code":
      return [
        "cf/@cf/moonshotai/kimi-k2.7-code",
        "cf/@cf/qwen/qwen2.5-coder-32b-instruct",
        "anthropic/claude-sonnet-5",
        "openai/gpt-5.4",
        "google/gemini-3.1-pro-preview",
      ];
    case "complex":
      return [
        "google/gemini-3.1-pro-preview",
        "anthropic/claude-opus-5-5",
        "openai/gpt-5.5-pro",
        "cf/@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
        "cf/@cf/openai/gpt-oss-120b",
        "cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        "google/gemini-3.8-flash",
      ];
    case "multimodal":
      return [
        "google/gemini-3.1-pro-preview",
        "openai/gpt-5.4",
        "anthropic/claude-sonnet-5",
        "cf/@cf/meta/llama-4-scout-17b-16e-instruct",
      ];
    default:
      return [
        "google/gemini-3.8-flash",
        "cf/@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        "anthropic/claude-sonnet-5",
        "openai/gpt-5.4",
        "cf/@cf/meta/llama-3.1-8b-instruct-fast",
      ];
  }
}

export function rotateModelOrder<T>(items: T[], slot: number): T[] {
  if (!items.length) return [];
  const offset = ((Math.trunc(slot) % items.length) + items.length) % items.length;
  return [...items.slice(offset), ...items.slice(0, offset)];
}
