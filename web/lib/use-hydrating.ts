"use client";

import * as React from "react";

const neverChanges = () => () => {};

/**
 * True on the server and while the browser takes over the server's page, when both must show the
 * same; false from then on, and from the start on a page the browser makes itself.
 */
export function useHydrating(): boolean {
  return React.useSyncExternalStore(
    neverChanges,
    () => false,
    () => true,
  );
}
