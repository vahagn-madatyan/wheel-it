"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (notify) => {
        const media = window.matchMedia(query);
        media.addEventListener("change", notify);
        return () => media.removeEventListener("change", notify);
      },
      [query],
    ),
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Current time, re-rendered every `intervalMs`. */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export type Theme = "dark" | "light";

function readTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function useTheme(): { theme: Theme; setTheme: (next: Theme) => void } {
  const theme = useSyncExternalStore<Theme>(
    (notify) => {
      const observer = new MutationObserver(notify);
      observer.observe(document.documentElement, { attributeFilter: ["class"] });
      return () => observer.disconnect();
    },
    readTheme,
    () => "dark",
  );
  const setTheme = useCallback((next: Theme) => {
    window.localStorage.setItem("wheel-theme", next);
    document.documentElement.classList.toggle("dark", next === "dark");
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", next === "dark" ? "#1e1b4b" : "#eef2ff");
  }, []);
  return { theme, setTheme };
}

/**
 * iOS Safari lays the keyboard over fixed elements without resizing them. This publishes the
 * covered height as `--keyboard-inset` on the element so a sheet can lift itself above it.
 * It is a callback ref because a sheet's element only exists while the sheet is open.
 */
export function useKeyboardInset() {
  return useCallback((element: HTMLElement | null) => {
    const viewport = window.visualViewport;
    if (!element || !viewport) return;
    const update = () => {
      // Pinch zoom also shrinks the visual viewport; only react at normal scale.
      const covered =
        viewport.scale > 1.01 ? 0 : window.innerHeight - viewport.height - viewport.offsetTop;
      element.style.setProperty("--keyboard-inset", `${Math.max(0, Math.round(covered))}px`);
      return covered > 0;
    };
    // On a phone held sideways, little room is left. Keep the field being typed in visible.
    const resize = () => {
      const field = document.activeElement;
      if (update() && element.contains(field)) field?.scrollIntoView({ block: "nearest" });
    };
    update();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", update);
    };
  }, []);
}
