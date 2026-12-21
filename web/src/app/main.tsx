import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

// Offline support: only in the built app, never in local development (it would cache stale code).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
}

// A Home Screen app can sit in memory for weeks, still running the version it opened with, so fixes
// never reached the phone (voice kept failing on a build that was already fixed). Coming back to the
// app after a while, it checks for a newer build and reloads into it; the split in progress is kept
// (store.tsx saves it), and nothing reloads while the microphone is recording.
if (import.meta.env.PROD) {
  const scriptOf = (root: ParentNode | string) => {
    const src = typeof root === "string"
      ? root.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/)?.[1]
      : root.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute("src");
    return src ? new URL(src, location.href).pathname : null;
  };
  const running = scriptOf(document);
  let hiddenAt = Date.now();
  const check = async () => {
    try {
      navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
      const latest = scriptOf(await (await fetch("/", { cache: "no-store", credentials: "same-origin" })).text());
      if (running && latest && latest !== running && !document.body.dataset.recording) location.reload();
    } catch { /* offline: try next time */ }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (Date.now() - hiddenAt > 60_000) void check();
  });
}
