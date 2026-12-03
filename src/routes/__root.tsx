import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { Toaster } from "@/components/ui/sonner";
import { supabase } from "@/integrations/supabase/runtime-client";
import { useAndroidAutoPair } from "@/components/DeviceLink";
import { ChatSidebar } from "@/components/ChatSidebar";

declare global {
  interface Window {
    AbanoubAIWindows?: {
      pair(data: { deviceId: string; accessToken: string; refreshToken: string; userId: string }): Promise<{ paired: boolean }>;
      stop(): Promise<{ paired: boolean }>;
      status(): Promise<{ paired: boolean; deviceId: string | null }>;
      localAI?: {
        selectRuntime(): Promise<{ configured: boolean; runtimeSelected: boolean; modelSelected: boolean; running: boolean; endpoint: string | null; modelName: string | null; lastError: string | null }>;
        selectModel(): Promise<{ configured: boolean; runtimeSelected: boolean; modelSelected: boolean; running: boolean; endpoint: string | null; modelName: string | null; lastError: string | null }>;
        status(): Promise<{ configured: boolean; runtimeSelected: boolean; modelSelected: boolean; running: boolean; endpoint: string | null; modelName: string | null; lastError: string | null }>;
        start(): Promise<{ configured: boolean; runtimeSelected: boolean; modelSelected: boolean; running: boolean; endpoint: string | null; modelName: string | null; lastError: string | null }>;
        stop(): Promise<{ configured: boolean; runtimeSelected: boolean; modelSelected: boolean; running: boolean; endpoint: string | null; modelName: string | null; lastError: string | null }>;
        chat(messages: { role: "system" | "user" | "assistant"; content: string }[]): Promise<{ content: string; model: string; local: boolean }>;
      };
    };
  }
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">الصفحة غير موجودة</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          الرابط غير صحيح أو تم نقله. يمكنك الرجوع للرئيسية أو فتح تسجيل الدخول.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            الرئيسية
          </Link>
          <Link
            to="/auth"
            className="inline-flex items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            تسجيل الدخول
          </Link>
          <Link
            to="/assistant"
            className="inline-flex items-center justify-center rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            المساعد الذكي
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "AbanoubAI — مساحة العمل الشخصية" },
      { name: "description", content: "نظام الذكاء والتنفيذ الشخصي." },
      { name: "theme-color", content: "#0D0D10" },
      { property: "og:site_name", content: "AbanoubAI" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap",
      },
      { rel: "icon", href: "/abanoubai-mark.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/manifest.json" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className="dark">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  useAndroidAutoPair();

  // Windows desktop client registers itself against the same account and
  // hands its session to the isolated Electron preload bridge.
  useEffect(() => {
    const desktop = window.AbanoubAIWindows;
    if (!desktop?.pair) return;
    const pairDesktop = async (session: any) => {
      if (!session) {
        await desktop.stop().catch(() => undefined);
        return;
      }
      const storageKey = `abanoubai.windows.device-id:${session.user.id}`;
      let deviceId = localStorage.getItem(storageKey) || "";
      if (!deviceId) {
        deviceId = crypto.randomUUID();
        localStorage.setItem(storageKey, deviceId);
      }
      const { error } = await supabase.from("companion_devices").upsert({
        id: deviceId,
        user_id: session.user.id,
        device_name: "Windows PC — AbanoubAI Desktop",
        platform: "windows",
        status: "online",
        last_seen_at: new Date().toISOString(),
      }, { onConflict: "id" });
      if (error) {
        console.error("AbanoubAI Windows pairing failed", error.message);
        return;
      }
      await desktop.pair({
        deviceId,
        accessToken: session.access_token,
        refreshToken: session.refresh_token,
        userId: session.user.id,
      });
    };
    void supabase.auth.getSession().then(({ data }) => pairDesktop(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") queueMicrotask(() => void pairDesktop(session));
      if (event === "SIGNED_OUT") queueMicrotask(() => void pairDesktop(null));
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Automatically pair the installed AbanoubAI Chrome extension when this
  // authenticated workspace is opened. The extension never receives a token
  // until this app confirms the current Supabase session.
  useEffect(() => {
    const postSessionToExtension = async (sessionOverride?: any) => {
      const session = sessionOverride === undefined
        ? (await supabase.auth.getSession()).data.session
        : sessionOverride;
      if (!session) {
        window.postMessage({ source: "abanoubai-web", type: "ABANOUPAI_SESSION", session: null }, window.location.origin);
        return;
      }
      let deviceId = localStorage.getItem(`abanoubai.chrome.device-id:${session.user.id}`) || "";
      if (!deviceId) {
        deviceId = crypto.randomUUID();
        localStorage.setItem(`abanoubai.chrome.device-id:${session.user.id}`, deviceId);
      }
      const { error } = await supabase.from("companion_devices").upsert({
        id: deviceId,
        user_id: session.user.id,
        device_name: "Chrome — هذا الكمبيوتر",
        platform: "chrome",
        status: "online",
        last_seen_at: new Date().toISOString(),
      }, { onConflict: "id" });
      if (error) {
        window.postMessage({ source: "abanoubai-web", type: "ABANOUPAI_PAIR_ERROR", message: error.message }, window.location.origin);
        return;
      }
      window.postMessage({
        source: "abanoubai-web",
        type: "ABANOUPAI_SESSION",
        deviceId,
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_at: session.expires_at,
          user_id: session.user.id,
        },
      }, window.location.origin);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (event.data?.source === "abanoubai-extension" && event.data?.type === "ABANOUPAI_EXTENSION_READY") {
        void postSessionToExtension();
      }
    };
    window.addEventListener("message", onMessage);
    const { data: auth } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "SIGNED_OUT") {
        queueMicrotask(() => void postSessionToExtension(session));
      }
    });
    return () => {
      window.removeEventListener("message", onMessage);
      auth.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const inIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();
    const preview =
      location.hostname.includes("id-preview--") ||
      location.hostname.includes("lovableproject.com") ||
      location.hostname === "localhost";

    if (!("serviceWorker" in navigator)) return;
    if (inIframe || preview) {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((registration) => registration.unregister());
      });
      return;
    }
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      void router.invalidate();
      if (event !== "SIGNED_OUT" && session) void queryClient.invalidateQueries();
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient, router]);

  return (
    <QueryClientProvider client={queryClient}>
      <div className="min-h-screen lg:pr-[288px]">
        <ChatSidebar />
        <Outlet />
      </div>
      <Toaster position="top-center" richColors />
    </QueryClientProvider>
  );
}
