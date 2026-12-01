export type ScheduledJob = {
  id?: string; name: string; instruction?: string; command?: string; cron: string; timezone?: string;
  enabled?: boolean; status?: string; nextRunAt?: string | null; next_run_at?: string | null;
};
type Db = { from: (table: string) => any };

type CronField = { values: Set<number>; wildcard: boolean };
const FIELD_RANGES = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const;

function parseField(source: string, index: number): CronField {
  const [min, max] = FIELD_RANGES[index];
  const values = new Set<number>();
  const wildcard = source === "*";
  for (const segment of source.split(",")) {
    if (!segment) throw new Error("قيمة cron غير صالحة");
    const [rangePart, stepPart, extra] = segment.split("/");
    if (extra !== undefined) throw new Error("خطوة cron غير صالحة");
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) throw new Error("خطوة cron خارج النطاق");
    let start: number, end: number;
    if (rangePart === "*") { start = min; end = max; }
    else if (rangePart.includes("-")) {
      const range = rangePart.split("-");
      if (range.length !== 2) throw new Error("نطاق cron غير صالح");
      start = Number(range[0]); end = Number(range[1]);
    } else {
      start = Number(rangePart); end = stepPart === undefined ? start : max;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
      throw new Error("قيمة cron خارج النطاق");
    }
    for (let value = start; value <= end; value += step) values.add(index === 4 && value === 7 ? 0 : value);
  }
  if (!values.size) throw new Error("حقل cron فارغ");
  return { values, wildcard };
}

function parseCron(cron: string) {
  const fields = cron.trim().split(/\\s+/);
  if (fields.length !== 5) throw new Error("صيغة الجدولة يجب أن تحتوي على 5 خانات cron");
  return fields.map(parseField);
}

export function validateCron(cron: string) {
  parseCron(cron);
  return cron.trim();
}

export function scheduleJob(input: Omit<ScheduledJob, "id">): ScheduledJob {
  const timezone = input.timezone || "Africa/Cairo";
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(new Date()); }
  catch { throw new Error("المنطقة الزمنية غير معروفة"); }
  return { ...input, cron: validateCron(input.cron), name: input.name.trim().slice(0, 120), instruction: input.instruction?.trim().slice(0, 4000) ?? "", timezone };
}

export function ownedScheduledJob<T extends object>(userId: string, job: T) {
  if (!userId) throw new Error("هوية المستخدم مطلوبة");
  return { ...job, user_id: userId };
}

export function scopeScheduledJobQuery<T extends { eq: (column: string, value: string) => T }>(query: T, userId: string): T {
  if (!userId) throw new Error("هوية المستخدم مطلوبة");
  return query.eq("user_id", userId);
}

function cronMatches(fields: CronField[], date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, minute: "numeric", hour: "numeric", day: "numeric",
    month: "numeric", weekday: "short", hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const weekdayNames: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = weekdayNames[parts.find((p) => p.type === "weekday")?.value ?? "Sun"];
  const [minute, hour, day, month, dow] = fields;
  const dayMatches = day.values.has(part("day"));
  const dowMatches = dow.values.has(weekday);
  const calendarDayMatches = day.wildcard && dow.wildcard ? true
    : day.wildcard ? dowMatches
    : dow.wildcard ? dayMatches
    : dayMatches || dowMatches;
  return minute.values.has(part("minute")) && hour.values.has(part("hour"))
    && month.values.has(part("month")) && calendarDayMatches;
}

/** Returns the next matching instant in the requested IANA timezone, including DST transitions. */
export function nextRun(cron: string, from: Date, timezone = "Africa/Cairo") {
  const fields = parseCron(cron);
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(from); }
  catch { throw new Error("المنطقة الزمنية غير معروفة"); }
  const candidate = new Date(Math.floor(from.getTime() / 60_000) * 60_000 + 60_000);
  const limit = candidate.getTime() + 366 * 24 * 60 * 60_000;
  while (candidate.getTime() <= limit) {
    if (cronMatches(fields, candidate, timezone)) return candidate;
    candidate.setTime(candidate.getTime() + 60_000);
  }
  throw new Error("لم يتم العثور على موعد مطابق خلال عام");
}

async function executeLocalCommand(command: string) {
  const text = command.trim();
  if (text.startsWith("notify:") && typeof Notification !== "undefined" && Notification.permission === "granted") {
    new Notification("AbanoupAi — مهمة مجدولة", { body: text.slice(7).trim() || "تم تنفيذ المهمة" });
    return "تم إرسال إشعار محلي";
  }
  return "تم تسجيل المهمة محليًا فقط؛ لم يتم تشغيل وكيل AI أو تنفيذ تعليمات خارجية";
}

type DueJob = { id: string; user_id: string; name: string; cron: string; instruction: string; enabled: boolean; next_run_at: string | null };
export async function listDueJobs(db: Db, now = new Date()): Promise<DueJob[]> {
  const { data: jobs, error } = await db.from("scheduled_jobs").select("id,user_id,name,cron,instruction,enabled,next_run_at").eq("enabled", true).lte("next_run_at", now.toISOString()).limit(25);
  if (error) throw new Error(error.message);
  return (jobs ?? []) as DueJob[];
}
export async function markJobRun(db: Db, job: DueJob, result: string, now = new Date()) {
  const { error } = await db.from("scheduled_jobs").update({
    last_run_at: now.toISOString(),
    next_run_at: nextRun(job.cron, now, "Africa/Cairo").toISOString(),
    last_status: result.slice(0, 500),
  }).eq("id", job.id).eq("user_id", job.user_id);
  if (error) throw new Error(error.message);
}
export async function runDueScheduledJobs(db: Db, now = new Date()) {
  const jobs = await listDueJobs(db, now);
  const results: string[] = [];
  for (const job of jobs) {
    const result = await executeLocalCommand(job.instruction || "");
    await markJobRun(db, job, result, now);
    results.push(`${job.name}: ${result}`);
  }
  return results;
}
export function startLocalScheduler(db: Db) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runDueScheduledJobs(db); }
    catch (error) { console.error("local scheduler", error); }
    finally { running = false; }
  };
  void tick();
  const timer = window.setInterval(() => void tick(), 60_000);
  return () => window.clearInterval(timer);
}
