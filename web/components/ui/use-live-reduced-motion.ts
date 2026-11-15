"use client";

import { useSyncExternalStore } from "react";

const media = () => window.matchMedia("(prefers-reduced-motion: reduce)");
const current = () => media().matches;
const subscribe = (notify: () => void) => {
  const query = media();
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const server = () => false;

/** Follow live system changes while retaining the server snapshot during hydration. */
export function useLiveReducedMotion() {
  return useSyncExternalStore(subscribe, current, server);
}
