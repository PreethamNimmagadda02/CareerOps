import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the page and its pieces are rendered with react-dom/server,
// and react is loaded the way the web app's files find it (web/, or the root in CI), as
// tests/tailored-review-ui.test.ts does. Hoisted so the stand-ins below can use it.
const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  // Next compiles JSX with the automatic runtime, and vitest with the classic one, which calls
  // a global `React`.
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
  };
});

// The components import through the web app's "@/" alias, which vitest doesn't resolve. The
// privacy facts are the real ones; the link is a plain <a>, the logo is left out, and the class
// helper is a join, since next and the styling packages are only installed under web/.
vi.mock("next/link", () => ({
  default: (props: Record<string, unknown>) => createElement("a", props),
}));
vi.mock("@/components/brand", () => ({ Wordmark: () => null }));
vi.mock("@/lib/privacy", () => import("../web/lib/privacy.ts"));
vi.mock("@/lib/utils", () => ({
  cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
}));

import { timeZoneCookie } from "../src/lib/dates.js";
import { BUILTIN_PROVIDER_IDS } from "../src/lib/llm.js";
import PrivacyPage from "../web/app/privacy/page.tsx";
import { AiNote } from "../web/components/ai-note.tsx";
import { SiteFooter } from "../web/components/site-footer.tsx";
import {
  AI_PROVIDERS,
  CONTACT_PLACEHOLDER,
  COOKIES,
  DB_BACKUP_DAYS,
  HOSTING,
  LOG_RETENTION_DAYS,
  PRIVACY_CONTACT,
  aiProviderNames,
} from "../web/lib/privacy.ts";
import { isPublicPage } from "../web/lib/public-paths.ts";

const tf = (file: string) =>
  readFileSync(new URL(`../deploy/terraform/${file}`, import.meta.url), "utf8");

describe("the privacy notice", () => {
  it("names every built-in AI provider, NVIDIA as the default", () => {
    expect(AI_PROVIDERS.map((p) => p.id).sort()).toEqual([...BUILTIN_PROVIDER_IDS].sort());
    // evaluate-run.ts, resume-extract.ts and the evaluate CLI fall back to "nvidia"; Terraform sets no CAREER_OPS_PROVIDER
    expect(AI_PROVIDERS.filter((p) => p.isDefault).map((p) => p.id)).toEqual(["nvidia"]);
    expect(aiProviderNames()).toBe("NVIDIA or OpenCode Zen");
  });

  it("names the region the app is deployed to", () => {
    expect(tf("variables.tf")).toMatch(
      /variable "aws_region"[\s\S]*?default\s*=\s*"ap-southeast-2"/,
    );
    expect(HOSTING).toEqual({
      provider: "Amazon Web Services (AWS)",
      region: "ap-southeast-2",
      place: "Sydney, Australia",
    });
    expect(tf("ecs.tf")).not.toMatch(/CAREER_OPS_PROVIDER/);
  });

  it("states the log and backup retention the infrastructure sets", () => {
    expect(tf("main.tf")).toMatch(new RegExp(`retention_in_days\\s*=\\s*${LOG_RETENTION_DAYS}\\b`));
    expect(tf("services.tf")).toMatch(
      new RegExp(`backup_retention_period\\s*=\\s*${DB_BACKUP_DAYS}\\b`),
    );
  });

  it("makes only the privacy page public", () => {
    expect(isPublicPage("/privacy")).toBe(true);
    for (const p of ["/", "/privacyx", "/privacy/x", "/profile", "/api/account/export", "/login"])
      expect(isPublicPage(p)).toBe(false);
  });

  it("renders the notice with its facts and the contact line", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    for (const text of [
      "Sydney, Australia",
      "NVIDIA",
      "build.nvidia.com",
      "OpenCode Zen",
      "opencode.ai",
      "14 days",
      "1 day",
      "authjs.session-token",
      "No ads, analytics or tracking",
      'href="/profile#section-data"',
    ])
      expect(html).toContain(text);
    expect(html).toContain(PRIVACY_CONTACT ?? CONTACT_PLACEHOLDER);
  });

  it("names the sign-in tokens, the picture requests and the pruned jobs", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    for (const text of [
      // Account rows hold the OAuth tokens; the export reads only provider, type and id.
      "The sign-in tokens Google or GitHub issue when you sign in.",
      "never included in your download",
      "everything above, except sign-in tokens and the logs of your runs",
      // user.image is a Google or GitHub URL, shown with a plain <img>.
      "so your browser contacts them when it shows the picture",
      // The scan prunes untouched suggested jobs once their posting is inactive.
      "until you delete your account, at the longest",
      "A suggested job you never acted on is taken off your list after its listing closes.",
    ])
      expect(html).toContain(text);
  });

  it("says what each AI step sends, contact details and visa status included", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    for (const text of [
      // web/lib/resume-extract.ts sends the résumé's whole text.
      "To fill in your profile: the text of your résumé, including your contact details.",
      // profileToYaml and cvToMarkdown (src/lib/candidate-loader.ts) in buildPrompt.
      "To score a job: your whole profile, your CV and the job&#x27;s listing.",
      "your name, email address, phone number, location and links, your languages, salary " +
        "expectations and job preferences, your visa status, and the countries where you can work.",
      // cvLinesForPrompt and section E of the report in buildTailorPrompt.
      "To tailor your résumé: your CV&#x27;s summary, experience and skills, the job&#x27;s " +
        "listing, and the suggestions from its score report.",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("the AI reads your CV, your preferences and the job description");
  });

  it("names OpenStreetMap and says the outside services keep data by their own rules", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    // web/app/api/locations/route.ts sends a location box's text to nominatim.openstreetmap.org.
    expect(html).toContain(
      "OpenStreetMap, which gets the letters you type in a location box so it can suggest place names.",
    );
    expect(html).toContain("get your name or account.");
    expect(html).toContain("The AI services and OpenStreetMap have their own rules");
  });

  it("lists each cookie by its name alone", () => {
    for (const { name } of COOKIES) expect(name).toMatch(/^[\w.:-]+$/);
  });

  it("lists the tz cookie, and no longer says every cookie is a sign-in cookie", () => {
    // web/components/time-zone-cookie.tsx writes `tz`; only POST /api/applications reads it, to
    // date a job added by hand with the user's day. The browser shows dates in its own zone.
    const purpose =
      "Your time zone, sent with each request so a job you add by hand is dated with your day. Kept for a year.";
    expect(COOKIES).toContainEqual({ name: "tz", purpose });
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("CareerOps sets sign-in cookies and one cookie for your time zone.");
    expect(html).not.toContain("sets only sign-in cookies");
    expect(html).toContain(purpose);
    expect(html).not.toContain("so dates show in your local time");
  });

  it("states the tz cookie's path and lifetime as the code sets them", () => {
    // Path=/ sends it with every request; Max-Age is 365 days.
    const cookie = timeZoneCookie("Asia/Kolkata", true);
    expect(cookie).toContain("; Path=/;");
    expect(cookie).toContain(`; Max-Age=${365 * 24 * 60 * 60};`);
    expect(
      readFileSync(new URL("../web/app/api/applications/route.ts", import.meta.url), "utf8"),
    ).toContain('timeZoneFromCookies(request.headers.get("cookie"))');
  });

  it("links the footer and the AI note to the privacy page", () => {
    expect(renderToStaticMarkup(createElement(SiteFooter))).toContain('href="/privacy"');
    const note = renderToStaticMarkup(createElement(AiNote));
    expect(note).toContain(
      "Your résumé is sent to an AI service (NVIDIA or OpenCode Zen) to fill in your profile.",
    );
    expect(note).toContain('href="/privacy"');
    // The link opens a new tab, and says so to screen readers.
    expect(note).toContain('<span class="sr-only"> (opens in a new tab)</span>');
  });
});
