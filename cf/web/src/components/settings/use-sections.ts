"use client";

import { useEffect, useState } from "react";

export const SECTIONS = [
  { id: "budget", label: "Budget" },
  { id: "alpaca", label: "Alpaca account" },
  { id: "finnhub", label: "Finnhub" },
  { id: "limits", label: "Risk limits" },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];

const TAKE_OVER = ["pointerdown", "wheel", "touchstart", "keydown"] as const;

function sectionElement(id: string): HTMLElement | null {
  return SECTIONS.some((section) => section.id === id) ? document.getElementById(id) : null;
}

/**
 * The section at the reading line. The line sits just under the sticky bars and moves to the
 * bottom of the window over the last screen of scrolling, so short last sections get a turn.
 */
function sectionInView(): SectionId {
  const page = document.documentElement;
  const top = parseFloat(getComputedStyle(page).scrollPaddingTop) + 40;
  const range = Math.max(0, window.innerHeight - top);
  const scrollable = page.scrollHeight - window.innerHeight;
  const last = Math.min(range, scrollable);
  const line = last > 0 ? top + range * Math.max(0, 1 - (scrollable - window.scrollY) / last) : top;
  const passed = SECTIONS.filter(({ id }) => {
    const element = document.getElementById(id);
    return element && element.getBoundingClientRect().top <= line;
  });
  return (passed.at(-1) ?? SECTIONS[0]).id;
}

/**
 * Tracks the current section and lands on the linked one. Sections grow as they load, so the
 * linked one is held in place until the user scrolls, taps or types.
 */
export function useCurrentSection(): SectionId {
  const [current, setCurrent] = useState<SectionId>(SECTIONS[0].id);
  useEffect(() => {
    let held: HTMLElement | null = null;
    const hold = (id: string) => {
      held = sectionElement(id);
      if (!held) return;
      setCurrent(held.id as SectionId);
      held.scrollIntoView();
    };
    const follow = () => {
      if (!held) setCurrent(sectionInView());
    };
    const release = () => {
      held = null;
    };
    const holdLinked = () => hold(window.location.hash.slice(1));
    const resized = new ResizeObserver(() => (held ? held.scrollIntoView() : follow()));

    // The result of Alpaca Connect is shown in the Alpaca section.
    const returned = new URLSearchParams(window.location.search).has("oauth");
    if (returned && !window.location.hash) hold("alpaca");
    else holdLinked();
    resized.observe(document.body);
    window.addEventListener("hashchange", holdLinked);
    window.addEventListener("scroll", follow, { passive: true });
    for (const event of TAKE_OVER) window.addEventListener(event, release, { passive: true });
    return () => {
      resized.disconnect();
      window.removeEventListener("hashchange", holdLinked);
      window.removeEventListener("scroll", follow);
      for (const event of TAKE_OVER) window.removeEventListener(event, release);
    };
  }, []);
  return current;
}
