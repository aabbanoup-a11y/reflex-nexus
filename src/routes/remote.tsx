import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/remote")({
  component: UnifiedChat,
  head: () => ({ meta: [{ title: "AbanoubAI — تنفيذ أوامر الأجهزة" }] }),
});
