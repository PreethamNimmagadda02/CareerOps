"use client";

import * as React from "react";

import { localTimeZone } from "../../src/lib/dates";

const PageZone = React.createContext<string | null>(null);

/** Says which zone the server made the page for: the one in the browser's `tz` cookie. */
export function TimeZoneProvider({
  zone,
  children,
}: {
  zone: string | null;
  children: React.ReactNode;
}) {
  return <PageZone.Provider value={zone}>{children}</PageZone.Provider>;
}

let browserZone: string | undefined;
const readBrowserZone = () => (browserZone ??= localTimeZone());
const neverChanges = () => () => {};

/**
 * The reader's time zone, for the days a page shows. The browser starts from the server's zone, so
 * that both make the same page, and moves to its own at once. They differ only on a first visit.
 */
export function useTimeZone(): string {
  const pageZone = React.useContext(PageZone);
  return React.useSyncExternalStore(neverChanges, readBrowserZone, () => pageZone ?? "UTC");
}
