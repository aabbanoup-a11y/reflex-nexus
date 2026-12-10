import { createFileRoute } from "@tanstack/react-router";
import { ChatRequest } from "@/core/orchestrator";

export const Route = createFileRoute("/api/public/unified-chat")({
  server: { handlers: { POST: async ({ request }) => {
    const { authenticateRequest } = await import("@/lib/request-auth.server");
    let context;
    try { context = await authenticateRequest(request); } catch { return Response.json({ error: "جلسة الحساب غير صالحة؛ سجّل الدخول ثم أعد الطلب." }, { status: 401 }); }
    const parsed = ChatRequest.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "الرسالة أو معرف الطلب غير صالح." }, { status: 400 });
    const input = parsed.data;
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${context.userId}:${input.id}:reply`)));
    hash[6] = ((hash[6] ?? 0) & 15) | 64; hash[8] = ((hash[8] ?? 0) & 63) | 128;
    const h = Array.from(hash.slice(0, 16), (x) => x.toString(16).padStart(2, "0")).join("");
    const replyId = `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
    const attachmentNames = input.attachments.map((item) => item.name);
    const saved = await context.supabase.from("network_messages").insert({
      id: input.id,
      user_id: context.userId,
      who: "me",
      content: attachmentNames.length ? `${input.message}\n\nالمرفقات: ${attachmentNames.join("، ")}` : input.message,
      tools: attachmentNames.length ? { attachments: input.attachments.map(({ name, mime }) => ({ name, mime })) } : [],
    });
    if (saved.error) {
      if (saved.error.code === "23505") {
        const previous = await context.supabase.from("network_messages").select("content,is_error").eq("id", replyId).eq("user_id", context.userId).maybeSingle();
        if (previous.data) return Response.json({ replay: true, text: previous.data.content, error: previous.data.is_error });
        return Response.json({ error: "هذا الطلب مسجل بالفعل؛ لا يعاد تنفيذ الأدوات تلقائيًا. انتظر النتيجة أو أرسل طلبًا جديدًا." }, { status: 409 });
      }
      return Response.json({ error: "فشل حفظ رسالتك؛ لم يبدأ استدعاء النموذج." }, { status: 503 });
    }
    const { runUnifiedChat, diagnostic } = await import("@/lib/unified-chat.server");
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      const emit = (data: object) => { try { controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(data)}\n\n`)); } catch { /* client disconnected; never replay side effects */ } };
      void (async () => {
        try {
          const result = await runUnifiedChat(input.message, input.attachments, context, (stage) => emit({ type: "progress", stage }));
          const { error } = await context.supabase.from("network_messages").insert({ id: replyId, user_id: context.userId, who: "AbanoubAI", content: result.text.slice(0, 50000), tools: JSON.parse(JSON.stringify(result.tools)), is_error: false });
          if (error) throw new Error("وصل الرد لكن تعذر حفظه؛ لا تُعد تنفيذ الطلب تلقائيًا.");
          emit({ type: "result", id: replyId, ...result });
        } catch (error) {
          const text = diagnostic(error);
          await context.supabase.from("network_messages").insert({ id: replyId, user_id: context.userId, who: "AbanoubAI", content: text, is_error: true });
          emit({ type: "error", text });
        } finally { try { controller.close(); } catch { /* disconnected */ } }
      })();
    } });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" } });
  } } },
});
