/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { ChatRequest, deduplicateResponses, orchestrate, type Expert, type TeamDependencies } from "./orchestrator";
const roster: Expert[] = Array.from({ length: 162 }, (_, i) => ({ id: `employee-${i}`, department: "engineering", job_title: "reviewer" }));
const dependencies = (overrides: Partial<TeamDependencies> = {}): TeamDependencies => ({ plan: async () => ({ experts: ["employee-0", "employee-1"], review: true }), ask: async (expert) => expert.id, review: async () => "review", synthesize: async (_r, replies, errors) => replies.join("\n") || errors.join("\n"), progress: () => {}, ...overrides });
describe("unified orchestrator", () => {
  it("rejects invalid and empty messages", () => { expect(ChatRequest.safeParse({ id: "not-uuid", message: "" }).success).toBe(false); });
  it("accepts owner-scoped attachment metadata without exposing model selection", () => { expect(ChatRequest.safeParse({ id: crypto.randomUUID(), message: "حلل الصورة", attachments: [{ path: "u/user-id/file.png", mime: "image/png", name: "file.png" }] }).success).toBe(true); });
  it("rejects more than ten attachments per request", () => { expect(ChatRequest.safeParse({ id: crypto.randomUUID(), message: "حلل الملفات", attachments: Array.from({ length: 11 }, (_, i) => ({ path: `u/user-id/${i}.png`, mime: "image/png", name: `${i}.png` })) }).success).toBe(false); });

  it("uses at most three existing experts instead of all 162", async () => { let calls = 0; const result = await orchestrate("task", roster, dependencies({ ask: async () => { calls++; return "analysis"; } })); expect(calls).toBe(2); expect(result.experts).toEqual(["employee-0", "employee-1"]); });
  it("rejects a fabricated employee", async () => { await expect(orchestrate("task", roster, dependencies({ plan: async () => ({ experts: ["fictional", "employee-1"] }) }))).rejects.toThrow("غير موجود"); });
  it("rejects plans that invoke four experts", async () => { await expect(orchestrate("task", roster, dependencies({ plan: async () => ({ experts: roster.slice(0, 4).map((e) => e.id) }) }))).rejects.toThrow(); });
  it("removes exact duplicates", () => { expect(deduplicateResponses([" ANSWER ", "answer", "different"])).toEqual([" ANSWER ", "different"]); });
  it("does not claim a review when only one employee/model can participate", async () => {
    let reviewCalls = 0;
    const first = roster[0];
    if (!first) throw new Error("Expected the 162 employee fixture");
    const result = await orchestrate("task", [first], dependencies({
      plan: async () => ({ experts: ["employee-0"], review: true, rounds: 2 }),
      ask: async () => "single analysis",
      review: async () => { reviewCalls++; return "should not run"; },
      synthesize: async (_request, replies, errors) => [...replies, ...errors].join("\n"),
    }));
    expect(result.experts).toEqual(["employee-0"]);
    expect(result.reviewed).toBe(false);
    expect(reviewCalls).toBe(0);
    expect(result.text).toContain("single analysis");
  });
  it("reviews only when needed and there are multiple different responses", async () => { const result = await orchestrate("task", roster, dependencies()); expect(result.reviewed).toBe(true); expect(result.text).toContain("review"); });
  it("preserves an expert failure without inventing success", async () => { const result = await orchestrate("task", roster, dependencies({ ask: async () => { throw new Error("provider"); } })); expect(result.errors.length).toBe(2); expect(result.reviewed).toBe(false); expect(result.text).toContain("تعذر إكمال أحد التحليلات المتخصصة"); });
  it("reports inaccessible roster rather than inventing 162 workers", async () => { const result = await orchestrate("task", [], dependencies({ synthesize: async () => "manager only" })); expect(result.experts).toEqual([]); expect(result.errors[0]).toContain("غير متاحة"); });
  it("rejects empty final output", async () => { await expect(orchestrate("task", [], dependencies({ synthesize: async () => "" }))).rejects.toThrow("نتيجة"); });
  it("rotates temporary specialist slots and runs two bounded debate rounds", async () => {
    const slots: number[] = [];
    const rounds: number[] = [];
    const result = await orchestrate("task", roster, dependencies({
      plan: async () => ({ experts: ["employee-0", "employee-1"], review: true, rounds: 2 }),
      ask: async (_expert, _request, slot) => { slots.push(slot); return `analysis-${slot}`; },
      review: async (_request, _responses, round) => { rounds.push(round); return `review-${round}`; },
    }));
    expect(slots).toEqual([0, 1]);
    expect(rounds).toEqual([0, 1]);
    expect(result.reviewed).toBe(true);
  });

});
