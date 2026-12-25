"use client";

import * as React from "react";

import { localTimeZone, timeZoneCookie, timeZoneFromCookies } from "../../src/lib/dates";

/**
 * Tells the server the browser's time zone, so a day it stamps (a job added by hand) is the
 * user's day. Writes the `tz` cookie only when it changes. Renders nothing.
 */
export function TimeZoneCookie() {
  React.useEffect(() => {
    const zone = localTimeZone();
    if (timeZoneFromCookies(document.cookie) === zone) return;
    document.cookie = timeZoneCookie(zone, window.location.protocol === "https:");
  }, []);
  return null;
}
