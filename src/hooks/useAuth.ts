import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/runtime-client";

/** Read an existing session only. Public chat never creates a guest account. */
export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      setAuthError(null);
      setReady(true);
    });

    void supabase.auth.getSession().then(({ data: sessionData, error }) => {
      if (!active) return;
      if (error) throw error;
      setUser(sessionData.session?.user ?? null);
      setAuthError(null);
    }).catch((error: unknown) => {
      if (!active) return;
      setUser(null);
      setAuthError(error instanceof Error ? error.message : "تعذر قراءة الجلسة الحالية.");
    }).finally(() => {
      if (active) setReady(true);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return { user, ready, authError };
}
