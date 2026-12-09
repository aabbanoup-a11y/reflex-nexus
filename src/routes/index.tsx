import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/")({
  component: UnifiedChat,
  head: () => ({
    meta: [
      { title: "AbanoubAI — المحادثة الموحدة" },
      { name: "description", content: "مساحة واحدة لطلب المهام من AbanoubAI وتنسيق النماذج والموظفين والأدوات داخليًا." },
      { property: "og:title", content: "AbanoubAI — المحادثة الموحدة" },
      { property: "og:description", content: "One chat. One coordinated AI team." },
    ],
  }),
});
