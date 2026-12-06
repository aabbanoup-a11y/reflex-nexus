import { createFileRoute } from "@tanstack/react-router";
import { UnifiedChat } from "@/components/UnifiedChat";

export const Route = createFileRoute("/network")({
  component: UnifiedChat,
  head: () => ({ meta: [{ title: "AbanoubAI — فريق الذكاء الموحد" }, { name: "description", content: "كل النماذج والموظفين يعملون خلف محادثة واحدة." }] }),
});
