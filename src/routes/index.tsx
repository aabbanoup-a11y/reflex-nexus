import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/")({
  component: UnifiedChat,
  head: () => ({
    meta: [
      { title: "AbanoubAI — مساحة العمل الشخصية" },
      { name: "description", content: "مركز واحد لفهم أهدافك وتخطيطها وتنفيذها ومراجعة النتائج." },
      { property: "og:title", content: "AbanoubAI — مساحة العمل الشخصية" },
      { property: "og:description", content: "Personal Intelligence & Execution OS" },
    ],
  }),
});
