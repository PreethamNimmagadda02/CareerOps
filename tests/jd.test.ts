import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Browser } from "playwright";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

import { lookup } from "node:dns/promises";
import { checkJdReadable, fetchJD } from "../src/lib/jd.js";

describe("fetchJD's check of the job link", () => {
  const newPage = vi.fn();
  const browser = { newPage } as unknown as Browser;
  beforeEach(() => vi.clearAllMocks());

  it("calls a site that doesn't exist unreadable, not private, without opening it", async () => {
    vi.mocked(lookup).mockRejectedValueOnce(
      Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }),
    );
    const text = await fetchJD(browser, "https://careers.no-such-company.org/jobs/1");
    expect(checkJdReadable(text)).toEqual({ ok: false, reason: "the page couldn't be opened" });
    expect(newPage).not.toHaveBeenCalled();
  });

  it("refuses a link that resolves inside the network without opening it", async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: "10.0.0.7", family: 4 }] as never);
    const text = await fetchJD(browser, "https://careers.acme.org/jobs/1");
    expect(checkJdReadable(text)).toEqual({
      ok: false,
      reason: "the link points to a private network",
    });
    expect(newPage).not.toHaveBeenCalled();
  });
});

const REAL_JD = [
  "Backend Engineer, Payments",
  "About the role: you will design and run the services that move money for millions of users.",
  "Responsibilities: own APIs end to end, improve reliability, mentor engineers.",
  "Requirements: 3+ years of experience with Go or Java, PostgreSQL, Kafka; strong system design skills.",
  "Benefits: health cover, learning budget, hybrid work from our Bengaluru office.",
].join("\n");

describe("checkJdReadable", () => {
  it("accepts a real job description, even one with a 'Sign in to apply' button", () => {
    expect(checkJdReadable(REAL_JD)).toEqual({ ok: true });
    expect(checkJdReadable(`Sign in to apply\n${REAL_JD}`)).toEqual({ ok: true });
  });

  it("accepts a description in another language", () => {
    const german =
      "Wir suchen eine Backend-Entwicklerin oder einen Backend-Entwickler für unser Zahlungsteam in Berlin. " +
      "Deine Aufgaben: Du entwickelst skalierbare Dienste in Go, betreibst sie in Kubernetes und arbeitest eng mit dem Produktteam zusammen. " +
      "Dein Profil: mehrere Jahre Erfahrung mit verteilten Systemen.";
    expect(checkJdReadable(german)).toEqual({ ok: true });
  });

  it("refuses a sign-in wall instead of scoring it", () => {
    const wall = [
      "Sign in to view more jobs",
      "Email or phone",
      "Password",
      "Forgot password?",
      "Sign in",
      "New to LinkedIn? Join now",
      "By clicking Continue to join or sign in, you agree to the User Agreement, Privacy Policy and Cookie Policy.",
    ].join("\n");
    expect(checkJdReadable(wall)).toEqual({
      ok: false,
      reason: "the site asked for a sign-in or a robot check",
    });
  });

  it("refuses fetch failures, empty pages and near-empty pages, saying why", () => {
    expect(checkJdReadable("(JD fetch failed: page.goto: Timeout 30000ms exceeded)")).toEqual({
      ok: false,
      reason: "the page took too long to load",
    });
    expect(checkJdReadable("(JD fetch failed: net::ERR_NAME_NOT_RESOLVED)")).toEqual({
      ok: false,
      reason: "the page couldn't be opened",
    });
    expect(
      checkJdReadable("(JD fetch failed: the page tried to reach a private network address)"),
    ).toEqual({ ok: false, reason: "the link points to a private network" });
    expect(checkJdReadable("(Could not extract text)")).toEqual({
      ok: false,
      reason: "the page had no readable text",
    });
    expect(checkJdReadable("Just a moment...")).toEqual({
      ok: false,
      reason: "the page had almost no text",
    });
  });
});
