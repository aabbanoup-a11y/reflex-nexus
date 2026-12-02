import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireCloudAuth } from "@/integrations/supabase/runtime-auth";
import { capabilityStatus, discoverCapabilities, getCapability } from "@/core/capability-registry";

export type CatalogRow = {
  id: string;
  slug: string;
  name: string;
  domain: string;
  description: string;
  execution_mode: string;
  capability_status: string;
  status: "implemented" | "cataloged" | "planned";
  stored_status: string;
  handler?: string;
  safety_class?: string;
  command_count?: number;
  step_count?: number;
  entrypoint?: string;
};

export const listCapabilityCatalogs = createServerFn({ method: "GET" })
  .middleware([requireCloudAuth])
  .handler(async ({ context }) => {
    await import("./capability-runtime.server");
    const db = context.supabase as any;
    const [commands, skills, paths] = await Promise.all([
      db.from("command_catalog").select("id,slug,name,domain,description,execution_mode,capability_status,handler,safety_class").order("slug").limit(1000),
      db.from("skill_catalog").select("id,slug,name,domain,description,execution_mode,capability_status,command_count").order("slug").limit(1000),
      db.from("path_catalog").select("id,slug,name,domain,description,execution_mode,capability_status,entrypoint,step_count").order("slug").limit(1000),
    ]);
    const failure = [commands, skills, paths].find((result) => result.error);
    if (failure?.error) throw new Error(failure.error.message);
    const derive = (row: CatalogRow): CatalogRow => {
      const executable = getCapability(row.slug);
      return { ...row, stored_status: row.capability_status, status: capabilityStatus(executable) };
    };
    return {
      commands: ((commands.data ?? []) as CatalogRow[]).map(derive),
      skills: ((skills.data ?? []) as CatalogRow[]).map(derive),
      paths: ((paths.data ?? []) as CatalogRow[]).map(derive),
      executable: discoverCapabilities(),
    };
  });

export const createIsolatedCapabilityDraft = createServerFn({ method: "POST" })
  .middleware([requireCloudAuth])
  .inputValidator((value: unknown) => z.object({
    id: z.string().regex(/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)+$/),
    kind: z.enum(["tool", "command", "skill", "workflow"]).default("tool"),
    description: z.string().trim().min(5).max(1000),
  }).parse(value))
  .handler(async ({ context, data }) => {
    const { executeCapability } = await import("@/core/capability-executor");
    await import("./capability-runtime.server");
    const result = await executeCapability("tool.draft", data, {
      supabase: context.supabase,
      userId: context.userId,
      accessToken: context.accessToken,
      actor: "catalog-ui",
      approvedCapabilities: ["tool.draft"],
      modelCall: async () => { throw new Error("model calls are unavailable in the catalog UI"); },
    });
    if (result.status !== "succeeded") throw new Error(result.output);
    return result;
  });
