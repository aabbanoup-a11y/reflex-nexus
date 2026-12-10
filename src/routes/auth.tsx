import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * Manual authentication UI has been removed.
 * The home chat creates or resumes a secure Supabase guest session automatically.
 */
export const Route = createFileRoute("/auth")({
  beforeLoad: () => {
    throw redirect({ to: "/" });
  },
  component: () => null,
});
