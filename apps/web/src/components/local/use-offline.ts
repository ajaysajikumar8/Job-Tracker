"use client";

import { useEffect, useState } from "react";
import { keepOfflineCopy } from "../../local/offline-copy";

type InstallPrompt = Event & { prompt: () => Promise<void> };

/**
 * Registers the service worker and keeps a copy of what this page loaded, so it opens without a
 * network. Not in development, where a cached copy would hide changes.
 */
export function useOffline() {
  const [ready, setReady] = useState(false);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    const offer = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", offer);

    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      (async () => {
        await navigator.serviceWorker.register("/app-sw.js", { scope: "/app" });
        await navigator.serviceWorker.ready;
        const loaded = performance
          .getEntriesByType("resource")
          .map((entry) => entry.name)
          .filter((url) => url.startsWith(`${location.origin}/_next/static/`));
        const cache = await caches.open("job-tracker-app");
        await keepOfflineCopy(cache, (path) => fetch(path), location.origin, loaded);
        setReady(true);
      })().catch(() => {});
    }
    return () => window.removeEventListener("beforeinstallprompt", offer);
  }, []);

  /** The browser allows each offer to be used once. */
  const prompt =
    install &&
    (() => {
      setInstall(null);
      install.prompt().catch(() => {});
    });

  return { ready, install: prompt };
}
