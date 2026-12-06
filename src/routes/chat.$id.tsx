import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/chat/$id")({
  component: UnifiedChat,
  head: () => ({ meta: [{ title: "AbanoubAI — المحادثة الموحدة" }] }),
});
