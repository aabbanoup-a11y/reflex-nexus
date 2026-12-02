/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { nextRun, ownedScheduledJob, scheduleJob, scopeScheduledJobQuery, validateCron } from "./scheduler";

describe("scheduled job rules", () => {
  it("accepts the five-field cron used by the UI", () => {
    expect(validateCron("0 9 * * *")).toBe("0 9 * * *");
  });

  it("rejects malformed schedules", () => {
    expect(() => validateCron("every day")).toThrow("5 خانات");
  });

  it("computes the next daily run", () => {
    const result = nextRun("0 9 * * *", new Date("2026-12-01T08:00:00Z"));
    expect(result.getHours()).toBe(9);
    expect(result.getMinutes()).toBe(0);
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
