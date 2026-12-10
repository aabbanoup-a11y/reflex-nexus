import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { ensureAppUser } from "@/lib/guest-session";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    try {
      const user = await ensureAppUser();
      return { user };
    } catch {
      // The public chat explains when guest auth is disabled; do not force
      // every route through an email/password login screen.
      throw redirect({ to: "/" });
    }
  },
  component: () => <Outlet />,
});
