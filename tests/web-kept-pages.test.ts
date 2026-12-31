/** Which page is on screen when a click asks for one that is already in the browser. */
import { describe, expect, it } from "vitest";

import { clicked, placeOf, shownPath } from "../web/lib/kept-pages.ts";

const KEPT = ["/", "/profile"];

describe("placeOf", () => {
  it("splits a link into its page and the mark on it", () => {
    expect(placeOf("/profile")).toEqual({ path: "/profile", mark: null });
    expect(placeOf("/#new-for-you")).toEqual({ path: "/", mark: "new-for-you" });
    expect(placeOf("/profile#section-data")).toEqual({ path: "/profile", mark: "section-data" });
  });
});

describe("clicked", () => {
  it("shows a kept page at once, before the router has it", () => {
    expect(clicked("/profile", "/", "/", KEPT)).toEqual({ from: "/", to: "/profile", mark: null });
    expect(clicked("/", "/profile", "/profile", KEPT)).toEqual({
      from: "/profile",
      to: "/",
      mark: null,
    });
  });

  it("carries the mark to go to on that page", () => {
    expect(clicked("/#progress", "/profile", "/profile", KEPT)).toEqual({
      from: "/profile",
      to: "/",
      mark: "progress",
    });
  });

  it("goes back at once when the router hasn't followed the click before", () => {
    expect(clicked("/", "/", "/profile", KEPT)).toBeNull();
  });

  it("leaves a click on the page that is on screen to the router", () => {
    expect(clicked("/", "/", "/", KEPT)).toBeUndefined();
    expect(clicked("/#new-for-you", "/", "/", KEPT)).toBeUndefined();
  });

  it("leaves a page that isn't kept to the router", () => {
    expect(clicked("/", "/profile", "/profile", ["/profile"])).toBeUndefined();
    expect(clicked("/privacy", "/", "/", KEPT)).toBeUndefined();
  });

  it("shows a kept page from one that isn't", () => {
    expect(clicked("/profile", "/onboarding", "/onboarding", ["/profile"])).toEqual({
      from: "/onboarding",
      to: "/profile",
      mark: null,
    });
  });
});

describe("shownPath", () => {
  it("is the page just asked for while the router is still on the old one", () => {
    expect(shownPath("/", { from: "/", to: "/profile", mark: null })).toBe("/profile");
  });

  it("is the router's page once it has moved, wherever to", () => {
    const going = { from: "/", to: "/profile", mark: null };
    expect(shownPath("/profile", going)).toBe("/profile");
    expect(shownPath("/onboarding", going)).toBe("/onboarding");
    expect(shownPath("/", null)).toBe("/");
  });
});
