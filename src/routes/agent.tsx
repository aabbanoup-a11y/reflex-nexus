import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/agent")({
  component: UnifiedChat,
  head: () => ({ meta: [{ title: "AbanoubAI — تنفيذ المهام من الشات" }] }),
});
