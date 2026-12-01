import { z } from "zod";

export type JsonSchemaValue = string | number | boolean | null | JsonSchemaValue[] | { [key: string]: JsonSchemaValue };
export type JsonSchema = { [key: string]: JsonSchemaValue };
export type CapabilityKind = "tool" | "command" | "skill" | "workflow";
export type RiskClass = "safe" | "sensitive" | "destructive";
export type CatalogStatus = "implemented" | "cataloged" | "planned";

export type CapabilityObservation = {
  output: string;
  verified: boolean;
  verification: string;
  link?: string;
  shot?: string;
};

export type CapabilityTest = {
  id: string;
  description: string;
};

export type CapabilityDefinition = {
  id: string;
  kind: CapabilityKind;
  description: string;
  inputSchema: z.ZodTypeAny;
  inputJsonSchema: JsonSchema;
  handler: (input: unknown, context: unknown) => Promise<CapabilityObservation>;
  permissions: string[];
  risk: RiskClass;
  version: string;
  tests: CapabilityTest[];
};

export type CapabilityDraft = {
  id: string;
  kind: CapabilityKind;
  description: string;
  inputSchema: Record<string, unknown>;
  tests: CapabilityTest[];
  status: "draft";
  version: "0.1.0-draft";
};

const idSchema = z.string().regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/, "معرف القدرة غير صالح");
const registry = new Map<string, CapabilityDefinition>();

export function defineCapability(definition: CapabilityDefinition): CapabilityDefinition {
  idSchema.parse(definition.id);
  if (!definition.description.trim()) throw new Error(`الوصف مطلوب للقدرة ${definition.id}`);
  if (!definition.version.trim()) throw new Error(`الإصدار مطلوب للقدرة ${definition.id}`);
  if (registry.has(definition.id)) throw new Error(`القدرة مسجلة مرتين: ${definition.id}`);
  registry.set(definition.id, definition);
  return definition;
}

export function getCapability(id: string) {
  return registry.get(id);
}

export function listCapabilities() {
  return [...registry.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function capabilityStatus(definition: Pick<CapabilityDefinition, "handler" | "tests"> | undefined): CatalogStatus {
  if (!definition) return "planned";
  return typeof definition.handler === "function" && definition.tests.length > 0 ? "implemented" : "cataloged";
}

export function discoverCapabilities(query = "", kind?: CapabilityKind) {
  const needle = query.trim().toLowerCase();
  return listCapabilities()
    .filter((capability) => !kind || capability.kind === kind)
    .filter((capability) => !needle || `${capability.id} ${capability.description} ${capability.permissions.join(" ")}`.toLowerCase().includes(needle))
    .slice(0, 30)
    .map((capability) => ({
      id: capability.id,
      kind: capability.kind,
      description: capability.description,
      inputSchema: capability.inputJsonSchema,
      permissions: capability.permissions,
      risk: capability.risk,
      status: capabilityStatus(capability),
      version: capability.version,
      tests: capability.tests,
    }));
}

const draftInput = z.object({
  id: idSchema,
  kind: z.enum(["tool", "command", "skill", "workflow"]),
  description: z.string().trim().min(5).max(1000),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: "object", additionalProperties: false }),
});

/** Creates an inert specification only. Drafts cannot be registered or executed. */
export function createCapabilityDraft(value: unknown): CapabilityDraft {
  const input = draftInput.parse(value);
  if (registry.has(input.id)) throw new Error(`القدرة موجودة بالفعل: ${input.id}`);
  return {
    id: input.id,
    kind: input.kind,
    description: input.description,
    inputSchema: input.inputSchema,
    status: "draft",
    version: "0.1.0-draft",
    tests: [
      { id: `${input.id}.schema`, description: "يرفض المدخلات غير الصالحة قبل التنفيذ" },
      { id: `${input.id}.contract`, description: "لا يتحول إلى implemented إلا بمعالج واختبار ناجح" },
    ],
  };
}

export function clearCapabilityRegistryForTests() {
  registry.clear();
}
