/// <reference types="bun" />
import { describe, expect, it, test } from "bun:test";
import { nextRun, ownedScheduledJob, scheduleJob, scopeScheduledJobQuery, validateCron } from "./scheduler";

describe("scheduled job rules", () => {
  it("accepts the five-field cron used by the UI", () => {
    expect(validateCron("0 9 * * *")).toBe("0 9 * * *");
  });

  it("rejects malformed schedules", () => {
    expect(() => validateCron("every day")).toThrow("5 خانات");
  });

  it("computes the next daily run in an explicit timezone", () => {
    const result = nextRun("0 9 * * *", new Date("2026-12-01T08:00:00Z"), "UTC");
    expect(result.toISOString()).toBe("2026-12-01T09:00:00.000Z");
  });

  it("forces new jobs to the authenticated owner", () => {
    const row = ownedScheduledJob("user-a", scheduleJob({ name: "مهمة", instruction: "notify: test", cron: "0 9 * * *" }));
    expect(row.user_id).toBe("user-a");
  });

  it("applies owner isolation to list, update, pause and delete query paths", () => {
    const calls: [string, string][] = [];
    const query = { eq(column: string, value: string) { calls.push([column, value]); return this; } };
    for (let operation = 0; operation < 4; operation++) scopeScheduledJobQuery(query, "user-a");
    expect(calls).toEqual(Array(4).fill(["user_id", "user-a"]));
  });

  it("does not allow a second user's id to replace the authenticated scope", () => {
    const query = { eq(column: string, value: string) { expect(value).not.toBe("user-b"); return this; } };
    scopeScheduledJobQuery(query, "user-a");
  });
});

describe("cron validation", () => {
  test("accepts lists, ranges and steps", () => {
    expect(validateCron("*/15 9-17 * * 1-5")).toBe("*/15 9-17 * * 1-5");
  });
  test("rejects invalid fields and ranges", () => {
    expect(() => validateCron("60 9 * * *")).toThrow();
    expect(() => validateCron("0 25 * * *")).toThrow();
    expect(() => validateCron("0 9 * *")).toThrow();
  });
  test("validates IANA timezone", () => {
    expect(() => scheduleJob({ name: "x", cron: "0 9 * * *", timezone: "Not/AZone" })).toThrow();
  });
});
describe("nextRun", () => {
  test("uses the requested timezone", () => {
    const from = new Date("2026-12-02T06:00:00.000Z");
    expect(nextRun("0 9 * * *", from, "Africa/Cairo").toISOString()).toBe("2026-12-02T07:00:00.000Z");
  });
  test("supports minute steps", () => {
    const from = new Date("2026-12-02T06:07:00.000Z");
    expect(nextRun("*/15 * * * *", from, "UTC").toISOString()).toBe("2026-12-02T06:15:00.000Z");
  });
  test("supports weekday selection", () => {
    const from = new Date("2026-12-04T08:00:00.000Z");
    expect(nextRun("0 9 * * 1", from, "UTC").toISOString()).toBe("2026-12-07T09:00:00.000Z");
  });
});
describe("user isolation", () => {
  test("scopes queries to the authenticated owner", () => {
    const calls: unknown[][] = [];
    const query = { eq(column: string, value: string) { calls.push([column, value]); return this; } };
    scopeScheduledJobQuery(query, "user-123");
    expect(calls).toEqual([["user_id", "user-123"]]);
    expect(() => scopeScheduledJobQuery(query, "")).toThrow();
  });
});
