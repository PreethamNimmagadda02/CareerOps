/**
 * The facts the privacy notice (`/privacy`) states, kept in one place so the page, the
 * footer and the AI note on résumé upload say the same thing. Data only: no server imports,
 * so client components can use it too. `tests/privacy.test.ts` checks these against the code
 * and the Terraform they describe.
 */

/** When the notice last changed. */
export const PRIVACY_UPDATED = "25 Dec 2026";

export interface AiProvider {
  /** The id in `BUILTIN_PROVIDERS` in `src/lib/llm.ts`. */
  id: string;
  name: string;
  site: string;
  /** Used when `CAREER_OPS_PROVIDER` isn't set, which is the case in production. */
  isDefault: boolean;
}

/** Every built-in AI provider, the default first. */
export const AI_PROVIDERS: readonly AiProvider[] = [
  { id: "nvidia", name: "NVIDIA", site: "build.nvidia.com", isDefault: true },
  { id: "zen", name: "OpenCode Zen", site: "opencode.ai", isDefault: false },
];

/** "A or B", or "A, B or C". */
function joinOr(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

/** The providers' names, the default first: "NVIDIA or OpenCode Zen". */
export function aiProviderNames(): string {
  const ordered = [...AI_PROVIDERS].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  return joinOr(ordered.map((p) => p.name));
}

/** Where everything is stored: `aws_region` in `deploy/terraform/variables.tf`. */
export const HOSTING = {
  provider: "Amazon Web Services (AWS)",
  region: "ap-southeast-2",
  place: "Sydney, Australia",
} as const;

/** CloudWatch log retention, `retention_in_days` in `deploy/terraform/main.tf`. */
export const LOG_RETENTION_DAYS = 14;

/** RDS automated backups, `backup_retention_period` in `deploy/terraform/services.tf`. */
export const DB_BACKUP_DAYS = 1;

/** Auth.js's default session length; `web/auth.config.ts` sets none. */
export const SIGN_IN_DAYS = 30;

/** The cookies the app sets: Auth.js's, and `tz` and `seen-score`, which the browser writes. */
export const COOKIES: readonly { name: string; purpose: string }[] = [
  {
    name: "authjs.session-token",
    purpose: `Keeps you signed in, for up to ${SIGN_IN_DAYS} days.`,
  },
  { name: "authjs.csrf-token", purpose: "Protects the sign-in and sign-out forms." },
  { name: "authjs.callback-url", purpose: "The page to go back to after you sign in." },
  {
    name: "authjs.pkce.code_verifier",
    purpose:
      "Set, along with similar cookies, for a few minutes while you sign in with Google or GitHub.",
  },
  {
    name: "tz",
    purpose:
      "Your time zone, sent with each request so the days on your pages, and the day of a job you add by hand, are yours. Kept for a year.",
  },
  {
    name: "seen-score",
    purpose: "Your best score so far, so its celebration shows once. Kept for a year.",
  },
];

/** What the app keeps in the browser's local storage. */
export const BROWSER_STORAGE: readonly { name: string; purpose: string }[] = [
  { name: "theme", purpose: "Your light or dark theme." },
  {
    name: "careerops:weekly-goal",
    purpose: "How many applications you aim to send each week.",
  },
];

// Where people write to about their data: an email or a contact page URL. If you run your own copy of
// the app, put yours here. With null, the privacy page shows CONTACT_PLACEHOLDER.
export const PRIVACY_CONTACT: string | null = "preethamnimmagadda@gmail.com";

export const CONTACT_PLACEHOLDER = "Contact address to be added.";

/**
 * Where the lists of the profile page's dropdowns come from (`web/lib/options/*-data.json`, made by
 * `scripts/build-place-options.ts` and `scripts/build-profile-options.ts`). GeoNames, O*NET and
 * ESCO ask to be named wherever their data is used.
 */
export const LIST_SOURCES: readonly {
  name: string;
  url: string;
  what: string;
  licence: string;
}[] = [
    {
      name: "GeoNames",
      url: "https://www.geonames.org",
      what: "places and time zones",
      licence: "CC BY 4.0",
    },
    {
      name: "O*NET",
      url: "https://www.onetcenter.org/database.html",
      what: "job titles and skills",
      licence: "CC BY 4.0",
    },
    {
      name: "ESCO",
      url: "https://esco.ec.europa.eu",
      what: "job titles and skills",
      licence: "CC BY 4.0",
    },
    {
      name: "Research Organization Registry",
      url: "https://ror.org",
      what: "schools",
      licence: "CC0",
    },
    { name: "Wikidata", url: "https://www.wikidata.org", what: "companies", licence: "CC0" },
    {
      name: "Classification of Instructional Programs 2020",
      url: "https://nces.ed.gov/ipeds/cipcode",
      what: "fields of study, from the US Department of Education",
      licence: "Public domain",
    },
    {
      name: "Microsoft Learn",
      url: "https://learn.microsoft.com/credentials",
      what: "Microsoft and GitHub certificates",
      licence: "Names only",
    },
  ];
