import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/assistant")({
  component: UnifiedChat,
  head: () => ({ meta: [{ title: "AbanoubAI — المحادثة الموحدة" }, { name: "description", content: "واجهة الشات الموحدة لكل النماذج والموظفين والمهام." }] }),
});
