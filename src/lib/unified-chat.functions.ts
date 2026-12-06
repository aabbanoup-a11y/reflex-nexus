import { createServerFn } from "@tanstack/react-start";
import { requireCloudAuth } from "@/integrations/supabase/runtime-auth";
export const getUnifiedHistory = createServerFn({ method: "GET" }).middleware([requireCloudAuth]).handler(async ({ context }) => {
  const { data, error } = await context.supabase.from("network_messages").select("id,who,content,tools,is_error,created_at").eq("user_id", context.userId).order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error("تعذر تحميل المحادثة المحفوظة في حسابك.");
  return (data ?? []).reverse();
});
export const getWorkspaceAccess = createServerFn({ method: "GET" }).middleware([requireCloudAuth]).handler(async ({ context }) => {
  const { data, error } = await context.supabase.rpc("has_role", { _user_id: context.userId, _role: "owner" });
  return { admin: !error && data === true };
});
