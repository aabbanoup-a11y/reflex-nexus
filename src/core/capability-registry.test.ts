/// <reference types="bun" />
import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  capabilityStatus,
  createCapabilityDraft,
  defineCapability,
  discoverCapabilities,
  getCapability,
} from "./capability-registry";
import { executeCapability, executeCapabilityText, parseCapabilityCalls } from "./capability-executor";
import "../lib/capability-runtime.server";

const successfulObservation = { output: "نتيجة فعلية", verified: true, verification: "تحقق الاختبار" };

function registerTestCapability(id = "test.echo") {
  if (getCapability(id)) return;
  defineCapability({
    id,
    kind: "tool",
    description: "أداة اختبار تعيد المدخل",
    inputSchema: z.object({ value: z.string().min(1) }),
    inputJsonSchema: { type: "object", required: ["value"] },
    handler: async (input) => ({ ...successfulObservation, output: String((input as { value: string }).value) }),
    permissions: ["authenticated"],
    risk: "safe",
    version: "1.0.0",
    tests: [{ id: `${id}.works`, description: "تعيد النتيجة" }],
  });
}

describe("central capability registry", () => {
  it("derives implemented only from a handler and contract tests", () => {
    registerTestCapability();
    expect(capabilityStatus(getCapability("test.echo"))).toBe("implemented");
    expect(capabilityStatus(undefined)).toBe("planned");
    expect(capabilityStatus({ handler: async () => successfulObservation, tests: [] })).toBe("cataloged");
  });

  it("discovers real definitions with schemas, permissions, risk and version", () => {
    registerTestCapability();
    const [tool] = discoverCapabilities("test.echo");
    expect(tool?.id).toBe("test.echo");
    expect(tool?.inputSchema).toEqual({ type: "object", required: ["value"] });
    expect(tool?.permissions).toEqual(["authenticated"]);
    expect(tool?.risk).toBe("safe");
    expect(tool?.version).toBe("1.0.0");
  });

  it("keeps generated drafts isolated and inert", () => {
    const draft = createCapabilityDraft({ id: "test.never_executable", kind: "tool", description: "مسودة اختبار لا تُنفذ" });
    expect(draft.status).toBe("draft");
    expect(draft.tests).toHaveLength(2);
    expect(getCapability(draft.id)).toBeUndefined();
  });
});

describe("capability execution loop", () => {
  it("runs plan, validate, execute, observe, verify and report on success", async () => {
    registerTestCapability();
    const result = await executeCapability("test.echo", { value: "تم" }, { userId: "user-a" });
    expect(result.status).toBe("succeeded");
    expect(result.output).toBe("تم");
    expect(result.stages.map((item) => item.name)).toEqual(["plan", "validate", "execute", "observe", "verify", "report"]);
    expect(result.stages.every((item) => item.status === "completed")).toBe(true);
  });

  it("rejects invalid input before invoking the handler", async () => {
    registerTestCapability();
    const result = await executeCapability("test.echo", { value: "" }, { userId: "user-a" });
    expect(result.status).toBe("failed");
    expect(result.stages.find((item) => item.name === "validate")?.status).toBe("failed");
    expect(result.stages.some((item) => item.name === "execute")).toBe(false);
  });

  it("does not report success without verification evidence", async () => {
    defineCapability({
      id: "test.unverified", kind: "tool", description: "نتيجة غير موثقة",
      inputSchema: z.object({}).strict(), inputJsonSchema: { type: "object" },
      handler: async () => ({ output: "أُرسل فقط", verified: false, verification: "لا يوجد تأكيد" }),
      permissions: [], risk: "safe", version: "1.0.0", tests: [{ id: "unverified", description: "يفشل" }],
    });
    const result = await executeCapability("test.unverified", {}, { userId: "user-a" });
    expect(result.status).toBe("failed");
    expect(result.stages.find((item) => item.name === "verify")?.status).toBe("failed");
  });

  it("reports handler exceptions as failures", async () => {
    defineCapability({
      id: "test.failure", kind: "tool", description: "فشل متعمد",
      inputSchema: z.object({}).strict(), inputJsonSchema: { type: "object" },
      handler: async () => { throw new Error("فشل مؤكد"); },
      permissions: [], risk: "safe", version: "1.0.0", tests: [{ id: "failure", description: "يفشل" }],
    });
    const result = await executeCapability("test.failure", {}, { userId: "user-a" });
    expect(result.status).toBe("failed");
    expect(result.output).toBe("فشل مؤكد");
  });

  it("reports a missing tool as unsupported", async () => {
    const result = await executeCapability("missing.tool", {}, { userId: "user-a" });
    expect(result.status).toBe("unsupported");
    expect(result.output).toContain("لا توجد أداة");
  });

  it("requires an authenticated user before invoking a safe handler", async () => {
    registerTestCapability();
    const result = await executeCapability("test.echo", { value: "سر" }, {});
    expect(result.status).toBe("failed");
    expect(result.output).toContain("مصادق");
  });

  it("blocks sensitive handlers until the user explicitly approves that capability", async () => {
    defineCapability({
      id: "test.sensitive", kind: "tool", description: "عملية حساسة للاختبار",
      inputSchema: z.object({}).strict(), inputJsonSchema: { type: "object" },
      handler: async () => successfulObservation,
      permissions: ["authenticated"], risk: "sensitive", version: "1.0.0",
      tests: [{ id: "sensitive.approval", description: "تتطلب موافقة" }],
    });
    const blocked = await executeCapability("test.sensitive", {}, { userId: "user-a" });
    expect(blocked.status).toBe("failed");
    expect(blocked.output).toContain("موافقة");
    const approved = await executeCapability("test.sensitive", {}, { userId: "user-a", approvedCapabilities: ["test.sensitive"] });
    expect(approved.status).toBe("succeeded");
  });

  it("blocks guest sessions from server-side GitHub and Cloudflare credentials", async () => {\n    defineCapability({\n      id: "test.private_github_read", kind: "tool", description: "قراءة تكامل خاص للاختبار",\n      inputSchema: z.object({}).strict(), inputJsonSchema: { type: "object" },\n      handler: async () => successfulObservation,\n      permissions: ["authenticated", "github:read"], risk: "safe", version: "1.0.0",\n      tests: [{ id: "private.github.guest", description: "تُحجب عن جلسة الضيف" }],\n    });\n    const result = await executeCapability("test.private_github_read", {}, {\n      userId: "guest-device", claims: { is_anonymous: true },\n    });\n    expect(result.status).toBe("failed");\n    expect(result.output).toContain("جلسة الضيف");\n  });\n  it("parses only the unified advertised tag and executes its real registry entry", async () => {
    registerTestCapability();
    const calls = parseCapabilityCalls('[[CAPABILITY:test.echo|{"value":"موثق"}]]');
    expect(calls).toHaveLength(1);
    const result = await executeCapabilityText('[[CAPABILITY:test.echo|{"value":"موثق"}]]', { userId: "user-a" });
    expect(result.executions[0]?.status).toBe("succeeded");
    expect(result.clean).not.toContain("CAPABILITY");
  });
});

describe("advertised capability contract", () => {
  it("has a handler, schema, tests and parsable tag for every advertised capability", () => {
    const tools = discoverCapabilities();
    expect(tools.length).toBeGreaterThanOrEqual(18);
    for (const tool of tools) {
      const definition = getCapability(tool.id);
      expect(definition?.handler).toBeDefined();
      expect(definition?.inputSchema).toBeDefined();
      expect(definition?.tests.length).toBeGreaterThan(0);
      expect(tool.status).toBe("implemented");
      expect(parseCapabilityCalls(`[[CAPABILITY:${tool.id}|{}]]`)[0]?.id).toBe(tool.id);
    }
  });

  it("marks unknown catalog entries planned instead of trusting seed text", () => {
    expect(capabilityStatus(getCapability("phone.open"))).toBe("planned");
  });
});
