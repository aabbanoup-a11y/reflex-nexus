/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { ChatRequest, deduplicateResponses, orchestrate, type Expert, type TeamDependencies } from "./orchestrator";
const roster: Expert[] = Array.from({ length: 162 }, (_, i) => ({ id: `employee-${i}`, department: "engineering", job_title: "reviewer", ai_model: null }));
const dependencies = (overrides: Partial<TeamDependencies> = {}): TeamDependencies => ({ plan: async () => ({ experts: ["employee-0", "employee-1"], review: true }), ask: async (expert) => expert.id, review: async () => "review", synthesize: async (_r, replies, errors) => replies.join("\n") || errors.join("\n"), progress: () => {}, ...overrides });
describe("unified orchestrator", () => {
  it("rejects invalid request IDs", () => { expect(ChatRequest.safeParse({ id: "not-uuid", message: "hello" }).success).toBe(false); });\n  it("accepts an attachment-only request", () => { expect(ChatRequest.safeParse({ id: crypto.randomUUID(), message: "", attachments: [{ path: "u/user-id/file.png", mime: "image/png", name: "file.png" }] }).success).toBe(true); });\n  it("rejects an empty request without attachments", () => { expect(ChatRequest.safeParse({ id: crypto.randomUUID(), message: "", attachments: [] }).success).toBe(false); });
  it("uses at most three existing experts instead of all 162", async () => { let calls = 0; const result = await orchestrate("task", roster, dependencies({ ask: async () => { calls++; return "analysis"; } })); expect(calls).toBe(2); expect(result.experts).toEqual(["employee-0", "employee-1"]); });
  it("rejects a fabricated employee", async () => { await expect(orchestrate("task", roster, dependencies({ plan: async () => ({ experts: ["fictional"] }) }))).rejects.toThrow("غير موجود"); });
  it("rejects plans that invoke four experts", async () => { await expect(orchestrate("task", roster, dependencies({ plan: async () => ({ experts: roster.slice(0, 4).map((e) => e.id) }) }))).rejects.toThrow(); });
  it("removes exact duplicates", () => { expect(deduplicateResponses([" ANSWER ", "answer", "different"])).toEqual([" ANSWER ", "different"]); });
  it("reviews only when needed and there are multiple different responses", async () => { const result = await orchestrate("task", roster, dependencies()); expect(result.reviewed).toBe(true); expect(result.text).toContain("review"); });
  it("preserves an expert failure without inventing success", async () => { const result = await orchestrate("task", roster, dependencies({ ask: async () => { throw new Error("provider"); } })); expect(result.errors.length).toBe(2); expect(result.reviewed).toBe(false); expect(result.text).toContain("تعذر رد تخصص"); });
  it("reports inaccessible roster rather than inventing 162 workers", async () => { const result = await orchestrate("task", [], dependencies({ synthesize: async () => "manager only" })); expect(result.experts).toEqual([]); expect(result.errors[0]).toContain("غير متاحة"); });
  it("rejects empty final output", async () => { await expect(orchestrate("task", [], dependencies({ synthesize: async () => "" }))).rejects.toThrow("نتيجة"); });
});
