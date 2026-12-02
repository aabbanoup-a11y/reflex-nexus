import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/login" as any)({
  beforeLoad: () => {
    throw redirect({ to: "/auth", replace: true });
  },
  component: () => null,
});
