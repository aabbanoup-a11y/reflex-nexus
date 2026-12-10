import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { ensureAppUser, guestAuthMessage } from "@/lib/guest-session";
import { supabase } from "@/integrations/supabase/runtime-client";

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
      if (session?.user) setAuthError(null);
    });

    void ensureAppUser().then((nextUser) => {
      if (!active) return;
      setUser(nextUser);
      setAuthError(null);
    }).catch((error: unknown) => {
      if (!active) return;
      setUser(null);
      setAuthError(guestAuthMessage(error));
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
