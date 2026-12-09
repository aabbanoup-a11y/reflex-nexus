import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/runtime-client";

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [authError, setAuthError] = useState("");
  useEffect(() => {
    let alive = true;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (alive) {
        setUser(session?.user ?? null);
        if (session?.user) setAuthError("");
      }
    });
    void (async () => {
      try {
        const { data: current, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (current.session) {
          if (alive) setUser(current.session.user);
        } else {
          const { data: anonymous, error: anonymousError } = await supabase.auth.signInAnonymously();
          if (anonymousError) throw anonymousError;
          if (alive) setUser(anonymous.user);
        }
      } catch (error) {
        if (alive) setAuthError(error instanceof Error ? error.message : "تعذر بدء جلسة الاستخدام.");
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => { alive = false; data.subscription.unsubscribe(); };
  }, []);
  return { user, ready, authError };
}
