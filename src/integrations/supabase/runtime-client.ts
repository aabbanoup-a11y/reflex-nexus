// Browser client for the independently hosted AbanoubAI Supabase project.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

function browserStorage(): Storage | undefined {
  try {
    return typeof window !== "undefined" ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function make(): SupabaseClient<Database> {
  const url =
    import.meta.env["VITE_SUPABASE_URL"] ||
    (typeof process !== "undefined" ? process.env["SUPABASE_URL"] : undefined);
  const key =
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    (typeof process !== "undefined" ? process.env["SUPABASE_PUBLISHABLE_KEY"] : undefined);
  if (!url || !key) throw new Error("Supabase environment is not configured for this deployment");
  return createClient<Database>(url, key, {
    global: {
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(
          typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined,
        );
        if (init?.headers) new Headers(init.headers).forEach((v, k) => headers.set(k, v));
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      }) as typeof fetch,
    },
    auth: { storage: browserStorage(), persistSession: true, autoRefreshToken: true },
  }) as unknown as SupabaseClient<Database>;
}

let client: ReturnType<typeof make> | undefined;
export const supabase = new Proxy({} as ReturnType<typeof make>, {
  get(_, prop, receiver) {
    if (!client) client = make();
    return Reflect.get(client, prop, receiver);
  },
});
