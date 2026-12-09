/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { modelOrderForTask, rotateModelOrder, routeTask } from "./task-routing";

describe("task-aware model routing", () => {
  it("uses the cheapest route for short conversational tasks", () => {
    expect(routeTask("شكرا")).toBe("simple");
    expect(modelOrderForTask("simple")[0]).toContain("llama-3.1-8b");
  });
  it("routes coding tasks to code-specialist models first", () => {
    expect(routeTask("راجع كود TypeScript وأصلح الخطأ")).toBe("code");
    expect(modelOrderForTask("code")[0]).toContain("kimi-k2.7-code");
  });
  it("reserves premium candidates for complex multi-step work", () => {
    expect(routeTask("ابنِ تطبيقًا كاملًا مع هندسة قاعدة البيانات وخطة نشر واختبارات متعددة المراحل")).toBe("complex-code");
    expect(modelOrderForTask("complex-code")[0]).toContain("kimi-k2.7-code");
    expect(modelOrderForTask("complex")).toContain("anthropic/claude-opus-5-5");
  });
  it("uses multimodal-capable candidates when attachments are present", () => {
    expect(routeTask("حلل الملف", { image: true })).toBe("multimodal");
    expect(modelOrderForTask("multimodal")[0]).toContain("gemini-3.1-pro");
  });
  it("rotates the model order without pinning a provider to a role", () => {
    const models = ["one", "two", "three"];
    expect(rotateModelOrder(models, 1)).toEqual(["two", "three", "one"]);
    expect(rotateModelOrder(models, 2)).toEqual(["three", "one", "two"]);
    expect(rotateModelOrder([], 1)).toEqual([]);
  });
});
