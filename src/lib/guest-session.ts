import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/runtime-client";
import { ensureUserProfile } from "@/lib/profile";

let guestSignIn: Promise<User> | null = null;

/**
 * Reuse the current account when one exists. Otherwise create an authenticated
 * Supabase guest session so the app can start without an email/password screen.
 * Database RLS and per-user authorization remain enabled for guest sessions.
 */
export async function ensureAppUser(): Promise<User> {
  const current = await supabase.auth.getUser();
  if (!current.error && current.data.user) {
    await ensureUserProfile(current.data.user);
    return current.data.user;
  }

  if (!guestSignIn) {
    const pending = supabase.auth.signInAnonymously({
      options: { data: { display_name: "ضيف AbanoubAI" } },
    }).then(async ({ data, error }) => {
      if (error) throw error;
      if (!data.user) throw new Error("لم يُنشأ مستخدم ضيف.");
      await ensureUserProfile(data.user);
      return data.user;
    });
    guestSignIn = pending;
    pending.then(
      () => { if (guestSignIn === pending) guestSignIn = null; },
      () => { if (guestSignIn === pending) guestSignIn = null; },
    );
  }

  return guestSignIn;
}

export function guestAuthMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/anonymous_provider_disabled|anonymous sign.?ins? (are )?disabled/i.test(message)) {
    return "وضع الاستخدام بدون تسجيل يدوي يحتاج تفعيل «Allow anonymous sign-ins» في إعدادات Auth لمشروع Supabase. لم يتم فتح البيانات للعامة.";
  }
  return "تعذر بدء جلسة الضيف الآمنة. تحقق من اتصال الخدمة وإعدادات الدخول المجهول؛ لم يتم تجاوز حماية قاعدة البيانات.";
}
