import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

export type RequestAuth = {
  supabase: SupabaseClient<Database>;
  userId: string;
  claims: User;
  accessToken: string;
};

/** Authenticates native/API callers and returns a client constrained by that user's RLS policies. */
export async function authenticateRequest(request: Request): Promise<RequestAuth> {
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) throw new Error("Unauthorized");
  const accessToken = authorization.slice(7).trim();
  if (!accessToken) throw new Error("Unauthorized");
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Lovable Cloud connection is not configured");
  const supabase = createClient<Database>(url, key, {
    global: {
      headers: { Authorization: `Bearer ${accessToken}` },
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        headers.set("Authorization", `Bearer ${accessToken}`);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(accessToken);
  if (error || !data.user) throw new Error("Unauthorized");
  return { supabase, userId: data.user.id, claims: data.user, accessToken };
}


/** Authenticates a client-supplied Supabase access token for a server function call. */
export async function authenticateAccessToken(accessToken: string): Promise<RequestAuth> {
  const token = accessToken.trim();
  if (!token || token.length > 4096) throw new Error("Unauthorized");
  return authenticateRequest(new Request("https://abanoubai.internal/network-turn", {
    headers: { Authorization: `Bearer ${token}` },
  }));
}
