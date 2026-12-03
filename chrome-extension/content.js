// Bridges only the signed-in AbanoubAI workspace to this extension.
// Session material is sent only to this extension's own service worker.
(() => {
  const allowed = location.hostname === "reflex-nexus.lovable.app" ||
    location.hostname.endsWith(".lovable.app") ||
    location.hostname === "localhost";
  if (!allowed) return;
  const ready = () => window.postMessage({
    source: "abanoubai-extension",
    type: "ABANOUPAI_EXTENSION_READY",
  }, location.origin);
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (data?.source !== "abanoubai-web") return;
    if (data.type === "ABANOUPAI_SESSION" && data.session && data.deviceId) {
      chrome.runtime.sendMessage({
        type: "autoPair",
        deviceId: data.deviceId,
        session: data.session,
      });
    } else if (data.type === "ABANOUPAI_SESSION" && data.session === null) {
      chrome.runtime.sendMessage({ type: "signedOut" });
    }
  });
  // Retry once after the app shell has attached its listener.
  ready();
  setTimeout(ready, 900);
})();
