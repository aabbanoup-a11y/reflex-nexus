import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { REPOS } from "./models30";
import { requireCloudAuth } from "@/integrations/supabase/runtime-auth";
import { executeConfirmedCapability, runNetworkTurn, NetworkTurnInput, type TurnReply } from "./agent-runtime.server";
export type { ToolEvent } from "./agent-runtime.server";
import { authenticateAccessToken } from "./request-auth.server";
import { integrationStatus } from "./network.server";

export const networkTurn = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => NetworkTurnInput.parse(input))
  .handler(async ({ data }): Promise<TurnReply> => {
    const context = await authenticateAccessToken(data.accessToken);
    return runNetworkTurn(data, context);
  });

export const executeUserCapability = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((input: unknown) => z.object({
    id: z.string().min(3).max(160),
    input: z.unknown().default({}),
    confirmation: z.string().max(240).default(""),
  }).parse(input))
  .handler(async ({ data, context }) => executeConfirmedCapability(data, context));

export const createDailyReport = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .handler(async ({ context }) => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [{ data: messages }, { data: events }] = await Promise.all([
      context.supabase.from("network_messages").select("who,content,created_at").eq("user_id", context.userId).gte("created_at", since).order("created_at", { ascending: true }).limit(100),
      context.supabase.from("companion_events").select("event_type,message,created_at").eq("user_id", context.userId).gte("created_at", since).order("created_at", { ascending: true }).limit(100),
    ]);
    const lines = (events ?? []).slice(-12).map((event) => `- ${event.event_type}: ${(event.message ?? "").slice(0, 240)}`);
    const content = [
      "تقرير AbanoupAi لآخر 24 ساعة",
      `المحادثات المسجلة: ${messages?.length ?? 0}`,
      `أحداث الهاتف: ${events?.length ?? 0}`,
      `الأخطاء: ${(events ?? []).filter((event) => event.event_type === "error").length}`,
      lines.length ? `آخر الأحداث:\n${lines.join("\n")}` : "لا توجد أحداث هاتف مسجلة.",
    ].join("\n\n");
    const { data, error } = await context.supabase.from("daily_reports").insert({
      user_id: context.userId,
      report_date: new Date().toISOString().slice(0, 10),
      content,
    }).select("id,report_date,content,created_at").single();
    if (error) throw new Error(error.message);
    return data;
  });

export const mergeRepo = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((input: unknown) => z.object({ repo: z.enum(REPOS) }).parse(input))
  .handler(async ({ data }) => {
    const n = await import("./network.server");
    return { url: await n.ghMerge(data.repo) };
  });

export const getIntegrationStatus = createServerFn({ method: "GET" })
  .middleware([requireCloudAuth])
  .handler(async () => integrationStatus());
