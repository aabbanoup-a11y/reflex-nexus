import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { ensureAppUser } from "@/lib/guest-session";
import { supabase } from "@/integrations/supabase/runtime-client";

/** Create a background guest session; never show or require a login screen. */
export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setUser(session?.user ?? null);
    });

    void ensureAppUser().then((nextUser) => {
      if (active) setUser(nextUser);
    }).catch(() => {
      // Stay in local mode silently when background guest auth is unavailable.
      if (active) setUser(null);
    }).finally(() => {
      if (active) setReady(true);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  return { user, ready };
}
