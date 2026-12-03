import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireCloudAuth } from "@/integrations/supabase/runtime-auth";
import { MANAGER_ID } from "@/lib/models30";
import { nextRun, ownedScheduledJob, scheduleJob, scopeScheduledJobQuery, validateCron } from "@/core/scheduler";

const input = z.object({
  name: z.string().trim().min(1).max(120),
  instruction: z.string().trim().min(1).max(4000),
  cron: z.string().trim().min(9).max(120),
  timezone: z.string().trim().min(1).max(100).default("Africa/Cairo"),
  enabled: z.boolean().default(true),
});
const selection = "id,user_id,name,instruction,cron,timezone,enabled,next_run_at,last_run_at,last_status,created_at,updated_at";

export const listScheduledJobs = createServerFn({ method: "GET" })
  .middleware([requireCloudAuth])
  .handler(async ({ context }) => {
    const db = context.supabase as any;
    const query = scopeScheduledJobQuery(db.from("scheduled_jobs").select(selection), context.userId);
    const { data, error } = await query.order("created_at", { ascending: false }).limit(100);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const createScheduledJob = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((value: unknown) => input.parse(value))
  .handler(async ({ context, data }) => {
    const job = scheduleJob(data);
    const db = context.supabase as any;
    const { data: row, error } = await db.from("scheduled_jobs")
      .insert(ownedScheduledJob(context.userId, { ...job, next_run_at: nextRun(job.cron, new Date(), job.timezone).toISOString() }))
      .select(selection).single();
    if (error) throw new Error(error.message);
    return row;
  });

export const updateScheduledJob = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((value: unknown) => input.extend({ id: z.string().uuid() }).parse(value))
  .handler(async ({ context, data }) => {
    const job = scheduleJob(data);
    const db = context.supabase as any;
    const query = scopeScheduledJobQuery(db.from("scheduled_jobs").update({
      ...job,
      next_run_at: nextRun(job.cron, new Date(), job.timezone).toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", data.id), context.userId);
    const { data: row, error } = await query.select(selection).single();
    if (error) throw new Error(error.message);
    return row;
  });

export const toggleScheduledJob = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((value: unknown) => z.object({ id: z.string().uuid(), enabled: z.boolean(), cron: z.string().max(120).optional(), timezone: z.string().max(100).optional() }).parse(value))
  .handler(async ({ context, data }) => {
    if (data.cron) validateCron(data.cron);
    const db = context.supabase as any;
    const query = scopeScheduledJobQuery(db.from("scheduled_jobs").update({
      enabled: data.enabled,
      ...(data.enabled && data.cron ? { next_run_at: nextRun(data.cron, new Date(), data.timezone || "Africa/Cairo").toISOString() } : {}),
      updated_at: new Date().toISOString(),
    }).eq("id", data.id), context.userId);
    const { data: row, error } = await query.select(selection).single();
    if (error) throw new Error(error.message);
    return row;
  });

export const deleteScheduledJob = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((value: unknown) => z.object({ id: z.string().uuid() }).parse(value))
  .handler(async ({ context, data }) => {
    const db = context.supabase as any;
    const query = scopeScheduledJobQuery(db.from("scheduled_jobs").delete().eq("id", data.id), context.userId);
    const { data: row, error } = await query.select("id").single();
    if (error) throw new Error(error.message);
    return row;
  });

export const runScheduledJobNow = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((value: unknown) => z.object({ id: z.string().uuid() }).parse(value))
  .handler(async ({ context, data }) => {
    const db = context.supabase as any;
    const { data: job, error } = await scopeScheduledJobQuery(
      db.from("scheduled_jobs").select(selection).eq("id", data.id), context.userId,
    ).single();
    if (error || !job) throw new Error(error?.message ?? "المهمة غير موجودة");
    const network = await import("@/lib/network.server");
    const result = await network.callModel(
      MANAGER_ID,
      "أنت مساعد تنفيذي. نفّذ تعليمات المستخدم كمهمة تحليلية نصية. لا تدّع تنفيذ إجراءات خارجية أو الوصول لبيانات غير متاحة. اذكر بوضوح ما أنجزته وما يحتاج اتصالًا أو صلاحية.",
      [{ role: "user", content: job.instruction }],
    );
    const now = new Date();
    const next = job.enabled ? nextRun(job.cron, now, job.timezone).toISOString() : job.next_run_at;
    const { error: updateError } = await scopeScheduledJobQuery(
      db.from("scheduled_jobs").update({
        last_run_at: now.toISOString(),
        last_status: result.slice(0, 500),
        next_run_at: next,
        updated_at: now.toISOString(),
      }).eq("id", data.id), context.userId,
    );
    if (updateError) throw new Error(updateError.message);
    return { result, ran_at: now.toISOString(), next_run_at: next };
  });
