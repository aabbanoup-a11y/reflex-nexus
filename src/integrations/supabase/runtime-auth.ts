import { createClient } from "@supabase/supabase-js";
import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import type { Database } from "./types";
import { resolvePublishableKey } from "../../../supabase/functions/agent-control/feature-policy";

export const requireCloudAuth = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const request = getRequest();
  const authorization = request?.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) throw new Error("Unauthorized");

  const token = authorization.slice(7);
  const url = process.env["SUPABASE_URL"];
  const key = resolvePublishableKey((name) => process.env[name]);
  if (!url || !key) throw new Error("Lovable Cloud connection is not configured");

  const userClient = createClient<Database>(url, key, {
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        headers.set("apikey", key);
        headers.set("Authorization", `Bearer ${token}`);
        return fetch(input, { ...init, headers });
      }) as typeof fetch,
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data.user) throw new Error("Unauthorized");

  return next({
    context: {
      supabase: userClient,
      userId: data.user.id,
      claims: data.user,
      accessToken: token,
    },
  });
});
