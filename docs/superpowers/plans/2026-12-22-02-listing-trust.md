# Listing Trust Score Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every job in the list and detail panel shows how fresh and trustworthy its listing looks (High / Medium / Low with plain reasons), with a "Hide likely-stale listings" filter and low-trust rows sorted below others with the same score.

**Architecture:**
- The scanner keeps each board's own publish date (`Job.postedAt`).
- `upsertPostings` stores that date and a `groupKey` that ties together the same job listed again under new links.
- At the end of each shared scan, `refreshPostingTrust` runs one pass over active postings. Two SQL aggregates feed it. One works per `groupKey`: the group's earliest date, and its reposts (listings at least 14 days after that date). The other is company staleness, from one `GROUP BY company`. The pure `assessTrust` in `src/lib/trust.ts` decides the level and reasons, and only changed rows are written back.
- The web tier only reads. `readApplications` adds four trust fields from the posting lookup Feature 1 added (`Application.url = Posting.url`). Pure helpers in `web/lib/trust-view.ts` build the label, sort and filter. A `TrustLabel` component shows them.

Builds on Feature 1 (already merged): `Posting.missedScans` and `closedAt`, the two-miss close, `tests/postings.test.ts`, the single `db.posting.findMany` in `readApplications` and `postingClosedAt`.

**Tech Stack:** TypeScript (ESM), Prisma 7.8 / Postgres (raw SQL via `$queryRaw` / `$executeRaw`), Next.js 15, React, lucide-react, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-build-now-design.md` (Rules every feature follows, Data model, Feature 2)

## Deviations from the design

None remain. The first draft of this plan raised these points, and the owner settled them on 22 Dec. The design doc now says each of them, so the plan and spec agree:
- Age runs from the earliest date in the repost group. Each posting's date is its `postedAt` if known, else its `firstSeenAt`. (Live example: Stripe's "Legal Entity Controller, Bangalore" has two links, first published 2024-10-15 and 2026-11-30.)
- Without an employer date, the label reads "First seen 3 days ago". From 30 days on, it shows the date ("First seen 6 Nov").
- C++, C# and .NET stay distinct: before punctuation is stripped they become `cplusplus`, `csharp` and `dotnet`.
- A listing is a repost only when its date is at least `REPOST_MIN_GAP_DAYS = 14` days after the group's earliest. Openings listed together are not reposts. (Of Stripe's 7 same-title, same-place pairs, 2 were listed within 14 days.)
- Company staleness never lowers a level on its own. Its reason is added only to a medium or low listing, because some strong companies hire all the time. (With it as a level signal, every Palantir and Linear job would have been Medium.)
- "evergreen" counts only as "evergreen role/position/requisition/req/posting/opening", so names like "Evergreen Health" don't match.

One reading of the spec to note: company staleness dates each posting by its own `postedAt`, else its own `firstSeenAt`, not by its group's earliest date. That keeps it one plain `GROUP BY company` with no join.

## Global Constraints

- Migrations are additive only. This feature's migration is `prisma/migrations/20261222000002_listing_trust/` (after Feature 1's `20261222000001_tracker_truth`).
- Fixed names: `Posting.postedAt DateTime?`, `Posting.groupKey String @default("")` with `@@index([groupKey])`, `Posting.trustLevel String?` (`"high" | "medium" | "low"`), `Posting.trustReasons Json?` (`string[]`), and `assessTrust` in `src/lib/trust.ts`.
- Rules, verbatim from the spec:
  - **Low:** `reposts ≥ 3`, or `ageDays > 120` together with either `reposts ≥ 1` or open-ended wording.
  - **Medium:** any of `ageDays > 60`, `reposts ≥ 1`, or open-ended wording. Company staleness never lowers the level on its own.
  - **High:** otherwise. High shows no reasons.
- Company staleness is the share of the company's active postings older than **90** days. When it's over **50%**, the reason "Most of this company's listings are over 3 months old" is added, but only to a listing that is already medium or low.
- `groupKey = company + "|" + normalisedTitle + "|" + normalisedLocation`.
- Reposts is the number of distinct URLs in the group, active or closed, whose date (`postedAt`, else `firstSeenAt`) is at least `REPOST_MIN_GAP_DAYS = 14` days after the group's earliest date. Listings within 14 days of the first are more openings, not reposts.
- Open-ended wording, exactly: "talent pool", "future opportunities", "evergreen (role|position|requisition|req|posting|opening)", "general application", "pipeline role". Any run of whitespace may separate the words. One pattern string must work in both a JS `RegExp` (flag `i`) and Postgres `~*`.
- Reason copy: "Listed for 4 months", "Posted again 3 times", "Asks for applicants for future openings", "Most of this company's listings are over 3 months old".
- Copy is plain words. Dates show as "12 Dec" or "3 days ago". The words "fake" and "scam" never appear.
- Trust never hides a job by default. The filter is opt-in, and low trust only breaks ties on score.
- Heavy work stays off the web tier: trust is computed in the shared scan, and the web only reads it.
- No new dependencies or third-party services.
- Root `src/` imports use `.js` suffixes. `web/` imports `src/lib` by relative path without a suffix, as `web/lib/tracker.ts` does.
- Before each commit, run `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test` and `cd web && npm run lint && npx tsc --noEmit`.
- Never run migrations against production by hand. The e2e test runs only against a disposable local database.

## Review Focus

1. **A board's publish date is missing, malformed, or in seconds instead of milliseconds.** Expect a fall-back to first-seen, never a 1970 date and never "Listed for 56 years". Test in Task 4.
2. **A later scan has no publish date for a posting** (e.g. the API failed and the browser fallback found the job). Expect the stored `postedAt` to be kept, not wiped. Test in Task 5.
3. **Postgres reads the wording pattern differently from JavaScript.** Only Postgres `~*` matches wording in production, but the unit tests use a JS `RegExp`. Expect the same results in both: a line break between "talent" and "pool" matches, and "Evergreen Health" doesn't. Test in Task 6 (e2e).
4. **A title that normalises to nothing** (e.g. just "R-12345"). Expect `groupKey = ""` and no reposts, not one giant group of unrelated jobs. Tests in Tasks 2 and 6.
5. **The trust pass throws** (e.g. a database error). Expect the shared scan to still finish and report `trustAssessed: 0`. Test in Task 7.

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (model `Posting`)
- Create: `prisma/migrations/20261222000002_listing_trust/migration.sql`

**Interfaces:**
- Produces: `Posting.postedAt DateTime?`, `Posting.groupKey String @default("")`, `Posting.trustLevel String?`, `Posting.trustReasons Json?`, `@@index([groupKey])`.

- [ ] **Step 1: Edit `prisma/schema.prisma`.** Add the four fields and the index to `Posting`, each with a `///` doc line in the house style. Say what it means and where it comes from:
  - `postedAt`: Greenhouse `first_published`, Lever `createdAt`, Ashby `publishedAt`; null when the board gives none.
  - `groupKey`: `company|normalised title|normalised location`; `""` when the title normalises to nothing.
  - `trustLevel` and `trustReasons`: recomputed after each shared scan.
- [ ] **Step 2: Write `migration.sql` by hand,** following `20261221000001_add_application_location_notes`. Start with a short comment saying that existing rows get group keys from the first scan after deploy (`backfillGroupKeys`, Task 6). Then:
  ```sql
  ALTER TABLE "Posting" ADD COLUMN "postedAt" TIMESTAMP(3);
  ALTER TABLE "Posting" ADD COLUMN "groupKey" TEXT NOT NULL DEFAULT '';
  ALTER TABLE "Posting" ADD COLUMN "trustLevel" TEXT;
  ALTER TABLE "Posting" ADD COLUMN "trustReasons" JSONB;

  -- CreateIndex
  CREATE INDEX "Posting_groupKey_idx" ON "Posting"("groupKey");
  ```
- [ ] **Step 3: Check the schema matches the SQL.**
  Run: `npx prisma validate && npx prisma generate && npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --script --shadow-database-url "$SHADOW_DATABASE_URL"`
  Expected: validate passes, and the diff is empty (`-- This is an empty migration.`). The shadow database must be a disposable local Postgres database.
- [ ] **Step 4: Typecheck.** Run: `npm run typecheck && (cd web && npx tsc --noEmit)`. Expected: exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add prisma/schema.prisma prisma/migrations/20261222000002_listing_trust
  git commit -m "feat(trust): add publish date, repost group key and trust columns to Posting"
  ```

### Task 2: Group key normalisation

**Files:**
- Create: `src/lib/trust.ts`
- Test: `tests/trust.test.ts` (new)

**Interfaces:**
- Produces:
  - `normaliseGroupPart(text: string): string`
  - `groupKeyFor(job: { company: string; title: string; location: string }): string`. It returns `` `${company.trim()}|${normaliseGroupPart(title)}|${normaliseGroupPart(location)}` ``, or `""` when the normalised title is empty.

- [ ] **Step 1: Write the failing tests.**
  ```ts
  it.each([
    ["Senior Software Engineer (R-12345)", "senior software engineer"],
    ["Senior Software Engineer - R12345", "senior software engineer"],
    ["Backend Engineer, Payments [REQ-1234]", "backend engineer payments"],
    ["Data Engineer (Req #4567)", "data engineer"],
    ["Data Engineer (Req. 4567)", "data engineer"],
    ["Staff Engineer JR123456", "staff engineer"],
    ["Staff Engineer (JR-123456)", "staff engineer"],
    ["Site Reliability Engineer – Job ID: 98765", "site reliability engineer"],
    ["Requisition 123456 - Product Manager", "product manager"],
    ["Product Designer #10234", "product designer"],
    ["ML Engineer 2024567", "ml engineer"],
    ["  Account Executive,   AI Sales ", "account executive ai sales"],
    ["High School Internship, Software Engineering (Summer 2027)", "high school internship software engineering summer 2027"],
    ["Software Engineer III", "software engineer iii"],
    ["Jr. Developer", "jr developer"],
    ["R&D Engineer", "r d engineer"],
    ["C++ Developer", "cplusplus developer"],
    ["C# Developer", "csharp developer"],
    ["ASP.NET Developer", "asp dotnet developer"],
    ["Ingeniero/a de Software — München", "ingeniero a de software münchen"],
    ["सॉफ्टवेयर इंजीनियर", "सॉफ्टवेयर इंजीनियर"],
    ["R-12345", ""],
    ["San Francisco, CA", "san francisco ca"],
    ["US-NYC", "us nyc"],
    ["Austin, TX 78701", "austin tx"],
  ])("normaliseGroupPart(%j) is %j", (input, expected) => {
    expect(normaliseGroupPart(input)).toBe(expected);
  });

  it("gives a repost the same key as the original, whatever its requisition ID or spacing", () => {
    const original = { company: "Stripe", title: "Legal Entity Controller", location: "Bangalore" };
    expect(groupKeyFor(original)).toBe("Stripe|legal entity controller|bangalore");
    expect(groupKeyFor({ ...original, title: "Legal Entity Controller (R-1001)", location: "Bangalore " }))
      .toBe(groupKeyFor(original));
  });
  it("keeps different roles and places apart", () => {
    const base = { company: "Acme", title: "C++ Developer", location: "Remote" };
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, title: "C# Developer" }));
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, location: "Berlin" }));
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, company: "Globex" }));
  });
  it("gives no key when the title is only a requisition ID", () => {
    expect(groupKeyFor({ company: "Acme", title: "R-12345", location: "Remote" })).toBe("");
  });
  ```
- [ ] **Step 2: Run it and see it fail.** Run: `npx vitest run tests/trust.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** both functions in `src/lib/trust.ts`. The module stays pure: no imports from `db` or Node built-ins, because the web client imports it later. The normaliser has to work like this. It's already checked against every case above:
  ```ts
  const TECH_NAMES: Array<[RegExp, string]> = [
    [/\bc\+\+/g, " cplusplus "], [/\bc#/g, " csharp "], [/\.net\b/g, " dotnet "],
  ];
  const REQUISITION_IDS = [
    /\b(?:req(?:uisition)?|job|jr|r)(?:\s*(?:id|no|number))?\s*[#:.-]?\s*\d{3,}\b/gu, // R-12345, REQ-1234, Req #4567, JR123456, Job ID: 98765
    /#\s*\d{3,}\b/gu,                                                                  // #10234
    /\b\d{5,}\b/gu,                                                                    // bare 5+ digit ids (keeps years like 2027)
  ];
  // NFKC → lowercase → tech names → strip ids → every run of non-letter/mark/digit becomes one space → trim
  // s.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
  ```
- [ ] **Step 4: Run it and see it pass.** Run: `npx vitest run tests/trust.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/trust.ts tests/trust.test.ts
  git commit -m "feat(trust): group reposts of the same job by normalised company, title and location"
  ```

### Task 3: Trust rules, reasons and age labels

**Files:**
- Modify: `src/lib/trust.ts`
- Test: `tests/trust.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type TrustLevel = "high" | "medium" | "low";
  export function isTrustLevel(value: unknown): value is TrustLevel;
  export interface TrustSignals {
    ageDays: number;           // whole days since the group's earliest date
    reposts: number;           // URLs in the group dated ≥ REPOST_MIN_GAP_DAYS after its earliest date; 0 when groupKey is ""
    openEnded: boolean;        // the cached JD matches OPEN_ENDED_PATTERN
    companyStaleShare: number; // 0..1, share of the company's active postings older than 90 days
  }
  export interface TrustAssessment { level: TrustLevel; reasons: string[] }
  export function assessTrust(signals: TrustSignals): TrustAssessment;
  export const TRUST_AGE_MEDIUM_DAYS = 60;
  export const TRUST_AGE_LOW_DAYS = 120;
  export const TRUST_REPOSTS_LOW = 3;
  export const REPOST_MIN_GAP_DAYS = 14;
  export const COMPANY_STALE_AGE_DAYS = 90;
  export const COMPANY_STALE_SHARE = 0.5;
  /** Regex sources; a space stands for any run of whitespace. Groups, alternation and \s only: valid in JS and Postgres ARE. */
  export const OPEN_ENDED_PATTERNS = ["talent pool", "future opportunities",
    "evergreen (role|position|requisition|req|posting|opening)", "general application", "pipeline role"] as const;
  export const OPEN_ENDED_PATTERN: string; // patterns joined by "|", each space → "\\s+"; used case-insensitively
  export function ageInDays(since: Date, now: Date): number; // max(0, floor((now − since) / 86_400_000))
  export function isAgeReason(reason: string): boolean;      // startsWith("Listed for ")
  export function listingAgeLabel(postedAt: Date | null, firstSeenAt: Date | null, now: Date): string | null;
  ```
- The level comes only from signals about the posting itself: age, reposts and wording. `companyStaleShare` never changes the level.
- Reasons are listed in this fixed order: age, then reposts, then wording, then company. Each reason appears only when its own signal fires:
  - The age reason appears when `ageDays > 60`. Under 365 days it is `Listed for ${floor(ageDays / 30)} months`. From 365 to 729 days it is "Listed for over a year". From 730 days it is `Listed for ${floor(ageDays / 365)} years`.
  - The repost reason appears when `reposts ≥ 1`: "Posted again once", else `Posted again ${n} times`.
  - The wording reason is "Asks for applicants for future openings".
  - The company reason, "Most of this company's listings are over 3 months old", appears when the share is > 0.5 **and** the level is medium or low.
  - High trust always has `reasons: []`.
- `listingAgeLabel`:
  - It uses `postedAt ?? firstSeenAt` (null when both are null), with the verb "Posted" when `postedAt` is set, else "First seen".
  - 0 days ⇒ `${verb} today`; 1 day ⇒ `${verb} yesterday`; 2–29 days ⇒ `${verb} ${n} days ago`.
  - From 30 days on ⇒ `${verb} ${toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`.

- [ ] **Step 1: Write the failing tests.** Use `const S = { ageDays: 0, reposts: 0, openEnded: false, companyStaleShare: 0 }`.
  ```ts
  // Boundaries — every threshold on both sides
  it.each([
    [{ ...S }, "high"],
    [{ ...S, ageDays: 60 }, "high"],   [{ ...S, ageDays: 61 }, "medium"],
    [{ ...S, reposts: 1 }, "medium"],
    [{ ...S, reposts: 2 }, "medium"],  [{ ...S, reposts: 3 }, "low"],
    [{ ...S, openEnded: true }, "medium"],
    [{ ...S, companyStaleShare: 1 }, "high"],                 // company staleness alone never lowers the level
    [{ ...S, ageDays: 121 }, "medium"],                       // old alone is not low
    [{ ...S, ageDays: 120, reposts: 1 }, "medium"], [{ ...S, ageDays: 121, reposts: 1 }, "low"],
    [{ ...S, ageDays: 120, openEnded: true }, "medium"], [{ ...S, ageDays: 121, openEnded: true }, "low"],
  ])("assessTrust(%o).level is %s", (signals, level) => {
    expect(assessTrust(signals).level).toBe(level);
  });

  it("explains a low-trust listing in plain words, oldest signal first", () => {
    expect(assessTrust({ ...S, ageDays: 150, reposts: 3 })).toEqual({
      level: "low", reasons: ["Listed for 5 months", "Posted again 3 times"],
    });
    expect(assessTrust({ ...S, ageDays: 800, reposts: 1, openEnded: true, companyStaleShare: 0.8 }).reasons).toEqual([
      "Listed for 2 years", "Posted again once", "Asks for applicants for future openings",
      "Most of this company's listings are over 3 months old",
    ]);
  });
  it.each([[61, "Listed for 2 months"], [121, "Listed for 4 months"], [364, "Listed for 12 months"],
           [365, "Listed for over a year"], [729, "Listed for over a year"], [730, "Listed for 2 years"]])(
    "ageDays %i reads %j", (ageDays, reason) => {
      expect(assessTrust({ ...S, ageDays }).reasons).toEqual([reason]);
      expect(isAgeReason(reason)).toBe(true);
    });
  it("gives no reasons for a high-trust listing, even at a stale company", () => {
    expect(assessTrust(S).reasons).toEqual([]);
    expect(assessTrust({ ...S, companyStaleShare: 1 })).toEqual({ level: "high", reasons: [] });
  });
  it("adds the company reason only to a listing that is already medium or low", () => {
    expect(assessTrust({ ...S, ageDays: 61, companyStaleShare: 1 })).toEqual({
      level: "medium", reasons: ["Listed for 2 months", "Most of this company's listings are over 3 months old"],
    });
    expect(assessTrust({ ...S, ageDays: 61, companyStaleShare: 0.5 }).reasons).toEqual(["Listed for 2 months"]);
    expect(assessTrust({ ...S, ageDays: 61, companyStaleShare: 0.5001 }).reasons).toEqual([
      "Listed for 2 months", "Most of this company's listings are over 3 months old",
    ]);
    expect(assessTrust({ ...S, reposts: 3, companyStaleShare: 0.9 }).reasons).toEqual([
      "Posted again 3 times", "Most of this company's listings are over 3 months old",
    ]);
  });
  it("never calls a listing fake", () => {
    for (const ageDays of [0, 61, 121, 800]) for (const reposts of [0, 1, 5]) for (const openEnded of [false, true])
      for (const companyStaleShare of [0, 1])
        for (const r of assessTrust({ ageDays, reposts, openEnded, companyStaleShare }).reasons)
          expect(r).not.toMatch(/fake|scam/i);
  });

  it("spots open-ended wording across line breaks and case, but not near misses", () => {
    const re = new RegExp(OPEN_ENDED_PATTERN, "i");
    expect(OPEN_ENDED_PATTERN).toBe(
      "talent\\s+pool|future\\s+opportunities|evergreen\\s+(role|position|requisition|req|posting|opening)|general\\s+application|pipeline\\s+role");
    for (const t of ["Join our Talent\n  Pool today", "considered for FUTURE opportunities", "This is an evergreen requisition",
                     "an evergreen role", "an Evergreen\nPosition", "submit a general application"])
      expect(re.test(t), t).toBe(true);
    for (const t of ["Evergreen Health is hiring", "evergreen content", "talent acquisition partner", "We build data pipelines"])
      expect(re.test(t), t).toBe(false);
  });

  const NOW = new Date("2026-12-22T12:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  it("labels a listing's age", () => {
    expect(listingAgeLabel(ago(3), ago(1), NOW)).toBe("Posted 3 days ago");
    expect(listingAgeLabel(ago(0.5), null, NOW)).toBe("Posted today");
    expect(listingAgeLabel(ago(1.5), null, NOW)).toBe("Posted yesterday");
    expect(listingAgeLabel(new Date("2026-11-06T15:32:55Z"), null, NOW)).toBe("Posted 6 Nov");
    expect(listingAgeLabel(null, ago(1), NOW)).toBe("First seen yesterday");
    expect(listingAgeLabel(null, null, NOW)).toBeNull();
  });
  it("treats a publish date in the future as today", () => {
    expect(ageInDays(new Date(NOW.getTime() + 2 * 3_600_000), NOW)).toBe(0);
    expect(listingAgeLabel(new Date(NOW.getTime() + 2 * 3_600_000), null, NOW)).toBe("Posted today");
  });
  it("recognises only the three trust levels", () => {
    expect(["high", "medium", "low"].every(isTrustLevel)).toBe(true);
    expect(isTrustLevel("unknown")).toBe(false);
    expect(isTrustLevel(null)).toBe(false);
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/trust.test.ts`. Expected: the new tests FAIL (exports missing).
- [ ] **Step 3: Implement** the exports above in `src/lib/trust.ts`. Keep it pure.
- [ ] **Step 4: Run them and see them pass.** Run: `npx vitest run tests/trust.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/trust.ts tests/trust.test.ts
  git commit -m "feat(trust): rate a listing high, medium or low with plain-language reasons"
  ```

### Task 4: Keep each board's publish date

**Files:**
- Modify: `src/types.ts` (`Job`)
- Modify: `src/lib/scanner.ts` (`fetchStructuredJobs`, new export `parsePublishDate`)
- Test: `tests/scanner.test.ts`

**Interfaces:**
- Produces:
  - `Job.postedAt?: Date | null`. It's optional, so browser-scraped jobs and every other `Job` builder stay unchanged.
  - `parsePublishDate(value: unknown): Date | null`. A finite number is epoch milliseconds (Lever). A non-empty string goes through `Date.parse` (Greenhouse, Ashby). Anything else is null. So is any result that's `NaN` or earlier than `2000-01-01T00:00:00Z`.
- Field names, checked against live responses on 22 Dec 2026:

  | Board | Field | Sample value |
  |---|---|---|
  | Greenhouse `boards-api.greenhouse.io/v1/boards/stripe/jobs` | `first_published` (present on 732/732) | `"2026-11-06T10:32:55-05:00"` |
  | Lever `api.lever.co/v0/postings/palantir?mode=json` | `createdAt` (number, ms) | `1786469891368` |
  | Ashby `api.ashbyhq.com/posting-api/job-board/linear` | `publishedAt` | `"2021-04-27T20:13:45.158+00:00"` |

  Greenhouse's `updated_at` is **not** a publish date. Edits move it, so don't fall back to it.

- [ ] **Step 1: Write the failing tests.** These fixtures are trimmed real responses. Stub `fetch` with `vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))` and call `vi.unstubAllGlobals()` in `afterEach`.
  ```ts
  const GREENHOUSE = {
    jobs: [
      { absolute_url: "https://stripe.com/jobs/search?gh_jid=8332467", id: 8332467, internal_job_id: 3601697,
        location: { name: "San Francisco, CA" }, title: "Account Executive, AI Sales", company_name: "Stripe",
        updated_at: "2026-12-15T17:31:50-05:00", first_published: "2026-11-06T10:32:55-05:00",
        requisition_id: "See Opening ID", metadata: null, language: "en" },
      // Same real job, `first_published` removed: older or custom Greenhouse-style boards omit it.
      { absolute_url: "https://stripe.com/jobs/search?gh_jid=6209187", id: 6209187,
        location: { name: "Bangalore" }, title: "Legal Entity Controller", updated_at: "2026-12-01T09:00:00-05:00" },
    ],
    meta: { total: 2 },
  };
  const LEVER = [{
    id: "6ed76ce8-4156-4b60-b120-403538bd66cd", text: "Administrative Business Partner",
    categories: { commitment: "Full-time", location: "Singapore, Singapore", team: "Administrative",
                  allLocations: ["Singapore, Singapore"] },
    country: "SG", workplaceType: "hybrid", createdAt: 1786469891368,
    hostedUrl: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd",
    applyUrl: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply",
  }];
  const ASHBY = {
    apiVersion: "1",
    jobs: [{
      id: "d3bc1ced-3ce4-4086-a050-555055dbb1ff", title: "Senior / Staff Fullstack Engineer",
      department: "Product", team: "Engineering", employmentType: "FullTime", location: "Europe",
      secondaryLocations: [], publishedAt: "2021-04-27T20:13:45.158+00:00", isListed: true, isRemote: true,
      workplaceType: "Remote",
      jobUrl: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff",
      applyUrl: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff/application",
    }],
  };

  it("keeps Greenhouse's first_published, and null when a board omits it", async () => {
    const r = await scanCompany({ name: "Stripe", careers_url: "https://boards.greenhouse.io/stripe" });
    expect(r.jobs).toEqual([
      { company: "Stripe", title: "Account Executive, AI Sales", url: "https://stripe.com/jobs/search?gh_jid=8332467",
        location: "San Francisco, CA", source: "https://boards-api.greenhouse.io/v1/boards/stripe/jobs",
        postedAt: new Date("2026-11-06T15:32:55.000Z") },
      expect.objectContaining({ title: "Legal Entity Controller", postedAt: null }),
    ]);
  });
  it("keeps Lever's createdAt", async () => {
    const r = await scanCompany({ name: "Palantir", careers_url: "https://jobs.lever.co/palantir" });
    expect(r.jobs[0]).toEqual({ company: "Palantir", title: "Administrative Business Partner",
      url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd", location: "Singapore, Singapore",
      source: "https://api.lever.co/v0/postings/palantir?mode=json", postedAt: new Date("2026-08-11T17:38:11.368Z") });
  });
  it("keeps Ashby's publishedAt", async () => {
    const r = await scanCompany({ name: "Linear", careers_url: "https://jobs.ashbyhq.com/linear" });
    expect(r.jobs[0]).toEqual({ company: "Linear", title: "Senior / Staff Fullstack Engineer",
      url: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff", location: "Europe",
      source: "https://api.ashbyhq.com/posting-api/job-board/linear", postedAt: new Date("2021-04-27T20:13:45.158Z") });
  });
  it("ignores publish dates it can't trust", () => {                     // Review Focus 1
    for (const v of [undefined, null, "", "not a date", {}, [], "1999-12-31T00:00:00Z", 1786469891 /* seconds */, NaN])
      expect(parsePublishDate(v), String(v)).toBeNull();
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/scanner.test.ts`. Expected: the new tests FAIL (`postedAt` missing; `parsePublishDate` not exported).
- [ ] **Step 3: Implement.**
  - Add `postedAt?: Date | null` to `Job`, with a doc line.
  - Export `parsePublishDate` from `scanner.ts`.
  - In `fetchStructuredJobs`, set `postedAt: parsePublishDate(job.publishedAt)` for Ashby, `parsePublishDate(job.createdAt)` for Lever, and `parsePublishDate(job.first_published)` for Greenhouse.
- [ ] **Step 4: Run them and see them pass.** Run: `npx vitest run tests/scanner.test.ts && npm run typecheck`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/types.ts src/lib/scanner.ts tests/scanner.test.ts
  git commit -m "feat(scan): keep the employer's publish date from Greenhouse, Lever and Ashby"
  ```

### Task 5: Store the publish date and group key on each posting

**Files:**
- Modify: `src/lib/postings.ts` (`upsertPostings`)
- Test: `tests/postings.test.ts`

**Interfaces:**
- Consumes: `groupKeyFor` (Task 2), `Job.postedAt` (Task 4), Feature 1's `upsertPostings` (already resets `missedScans`/`closedAt`).
- Produces: every upserted row has `groupKey = groupKeyFor(job)`. `postedAt` is the new value, or the stored one when the new value is null.

- [ ] **Step 1: Write the failing tests** in Feature 1's `tests/postings.test.ts`, reusing its `JOB` and `$executeRaw` mock. The interpolated `Prisma.join(...)` is the second argument of the tagged call, and its `.values` are the row parameters in column order.
  ```ts
  it("stores the publish date and the repost group key", async () => {
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);
    const postedAt = new Date("2026-11-06T15:32:55.000Z");
    await upsertPostings([{ ...JOB, postedAt }], new Date());
    const [strings, rows] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [string[], Prisma.Sql];
    const sql = strings.join("?");
    expect(sql).toContain('"postedAt", "groupKey"');
    expect(sql).toContain('"groupKey" = EXCLUDED."groupKey"');
    expect(rows.values).toEqual(expect.arrayContaining([postedAt, groupKeyFor(JOB)]));
  });
  it("keeps a known publish date when a later scan has none", async () => {   // Review Focus 2
    vi.mocked(db.$executeRaw).mockResolvedValue(1 as never);
    await upsertPostings([JOB], new Date());                                   // no postedAt
    const [strings, rows] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [string[], Prisma.Sql];
    expect(strings.join("?")).toContain('"postedAt" = COALESCE(EXCLUDED."postedAt", "Posting"."postedAt")');
    expect(rows.values).toContain(null);
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/postings.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Add `"postedAt", "groupKey"` to the INSERT column list and `${j.postedAt ?? null}, ${groupKeyFor(j)}` to each row tuple, in matching positions.
  - Add `"groupKey" = EXCLUDED."groupKey"` and `"postedAt" = COALESCE(EXCLUDED."postedAt", "Posting"."postedAt")` to `DO UPDATE SET`.
  - Import `groupKeyFor` from `./trust.js`.
- [ ] **Step 4: Run them and see them pass.** Run: `npx vitest run tests/postings.test.ts`. Expected: PASS (Feature 1's tests too).
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/postings.ts tests/postings.test.ts
  git commit -m "feat(trust): save each posting's publish date and repost group key"
  ```

### Task 6: The trust pass

**Files:**
- Modify: `src/lib/trust.ts` (add `planTrustUpdates`)
- Modify: `src/lib/postings.ts` (add `backfillGroupKeys`, `refreshPostingTrust`)
- Test: `tests/trust.test.ts`, `tests/postings.test.ts`
- Create: `tests/e2e/listing-trust.e2e.ts`

**Interfaces:**
- Consumes: `assessTrust`, `ageInDays`, `OPEN_ENDED_PATTERN`, `REPOST_MIN_GAP_DAYS`, `COMPANY_STALE_AGE_DAYS` (Task 3); `groupKeyFor` (Task 2).
- Produces:
  ```ts
  // src/lib/trust.ts
  export interface TrustRow {
    id: string;
    company: string;
    listedSince: Date;   // the group's earliest COALESCE(postedAt, firstSeenAt); the posting's own when groupKey = ""
    reposts: number;     // from SQL: URLs in the group dated ≥ listedSince + REPOST_MIN_GAP_DAYS; 0 when groupKey = ""
    openEnded: boolean;
    trustLevel: string | null;   // as stored
    trustReasons: unknown;       // as stored
  }
  export interface TrustUpdate { id: string; level: TrustLevel; reasons: string[] }
  export function planTrustUpdates(rows: TrustRow[], companyStaleShare: Map<string, number>, now: Date): TrustUpdate[];
  // signals: ageDays = ageInDays(listedSince, now), reposts = row.reposts,
  // companyStaleShare = map.get(company) ?? 0. Returns only rows whose level or
  // JSON.stringify(reasons) differs from what's stored.

  // src/lib/postings.ts
  export async function backfillGroupKeys(): Promise<number>;   // rows given a non-empty key
  export async function refreshPostingTrust(now: Date): Promise<{ assessed: number; changed: number }>;
  ```
- `backfillGroupKeys` gives keys to rows saved before this release. Closed postings matter most here, because they're what reposts count. It pages with `SELECT id, company, title, location FROM "Posting" WHERE "groupKey" = '' AND id > ${after}::uuid ORDER BY id LIMIT 1000`. The first `after` is the all-zero UUID, and it stops on a short page. Each page computes `groupKeyFor` and writes only the non-empty keys, with one `UPDATE "Posting" AS p SET "groupKey" = v.key FROM (VALUES (${id}::uuid, ${key}), …) AS v(id, key) WHERE p.id = v.id`. After the first run, only titles that normalise to nothing are left, so later runs are near no-ops.
- `refreshPostingTrust(now)` runs in this order: `backfillGroupKeys()`, then the company aggregate, then the one pass, then `planTrustUpdates`, then writes in chunks of 500. The SQL has to take this shape (counts cast to `::int` so they arrive as numbers, not bigint):
  ```sql
  -- Company staleness: one GROUP BY. staleBefore = now − COMPANY_STALE_AGE_DAYS days; share = old / active
  SELECT company, COUNT(*)::int AS active,
         COUNT(*) FILTER (WHERE COALESCE("postedAt", "firstSeenAt") < ${staleBefore})::int AS old
  FROM "Posting" WHERE active GROUP BY company

  -- One pass over active postings, with each one's group stats and wording flag
  SELECT p.id, p.company, p."trustLevel", p."trustReasons",
         COALESCE(g.reposts, 0) AS reposts,
         COALESCE(g."listedSince", p."postedAt", p."firstSeenAt") AS "listedSince",
         COALESCE(p.jd ~* ${OPEN_ENDED_PATTERN}, false) AS "openEnded"
  FROM "Posting" p
  LEFT JOIN (
    -- Per group: its earliest date, and how many listings came REPOST_MIN_GAP_DAYS or more after it.
    -- Listings inside the gap are more openings of the same job, not reposts. The earliest never counts.
    SELECT "groupKey", MIN(listed) AS "listedSince",
           COUNT(*) FILTER (WHERE listed >= first + make_interval(days => ${REPOST_MIN_GAP_DAYS}::int))::int AS reposts
    FROM (
      SELECT "groupKey", COALESCE("postedAt", "firstSeenAt") AS listed,
             MIN(COALESCE("postedAt", "firstSeenAt")) OVER (PARTITION BY "groupKey") AS first
      FROM "Posting" WHERE "groupKey" <> ''
    ) dated
    GROUP BY "groupKey"
  ) g ON g."groupKey" = p."groupKey"
  WHERE p.active

  -- Write back changed rows only, ≤ 500 per statement
  UPDATE "Posting" AS p SET "trustLevel" = v.level, "trustReasons" = v.reasons::jsonb
  FROM (VALUES (${id}::uuid, ${level}, ${JSON.stringify(reasons)}), …) AS v(id, level, reasons)
  WHERE p.id = v.id
  ```
  - The group subquery covers closed postings too, because a repost replaces a link that has since closed.
  - `url` is unique, so each row is a distinct URL and `COUNT(*)` counts URLs.
  - Wording is matched in Postgres, so JD text never leaves the database.
  - `updatedAt` is left alone.

- [ ] **Step 1: Write the failing unit tests.**
  In `tests/trust.test.ts` (`ago` as in Task 3):
  ```ts
  const row = (o: Partial<TrustRow>): TrustRow => ({ id: "p1", company: "Stripe", listedSince: ago(3),
    reposts: 0, openEnded: false, trustLevel: null, trustReasons: null, ...o });
  const STALE_CO = "Most of this company's listings are over 3 months old";
  it("rates every posting that has no level yet", () => {
    expect(planTrustUpdates([row({})], new Map(), NOW)).toEqual([{ id: "p1", level: "high", reasons: [] }]);
  });
  it("uses the group's first listing date and its repost count", () => {
    expect(planTrustUpdates([row({ listedSince: ago(150), reposts: 3 })], new Map(), NOW))
      .toEqual([{ id: "p1", level: "low", reasons: ["Listed for 5 months", "Posted again 3 times"] }]);
  });
  it("skips rows whose level and reasons haven't changed, and rewrites ones whose reasons have", () => {
    const company = new Map([["Stripe", 0.75]]);
    const same = row({ listedSince: ago(90), trustLevel: "medium", trustReasons: ["Listed for 3 months", STALE_CO] });
    const older = row({ id: "p2", listedSince: ago(150), trustLevel: "medium", trustReasons: ["Listed for 4 months", STALE_CO] });
    expect(planTrustUpdates([same, older], company, NOW).map((u) => u.id)).toEqual(["p2"]);
  });
  it("treats a company missing from the staleness numbers as not stale", () => {
    expect(planTrustUpdates([row({ company: "Unknown", listedSince: ago(61) })], new Map([["Stripe", 1]]), NOW)[0]?.reasons)
      .toEqual(["Listed for 2 months"]);
  });
  ```
  In `tests/postings.test.ts`, add `$queryRaw: vi.fn()` to the `db` mock. Route its results by SQL text so call order doesn't matter: `strings.join("?")` containing `"groupKey" = ''` is the backfill page, `GROUP BY company` is the company query, and `PARTITION BY` is the active-postings pass.
  ```ts
  it("fills group keys for postings saved before this release, skipping titles that normalise to nothing", async () => {
    // backfill page → [{ id: A, company: "Stripe", title: "Legal Entity Controller (R-1001)", location: "Bangalore" },
    //                  { id: B, company: "Acme", title: "R-12345", location: "" }]
    expect(await backfillGroupKeys()).toBe(1);
    const [, values] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [string[], Prisma.Sql];
    expect(values.values).toEqual([A, "Stripe|legal entity controller|bangalore"]);
  });
  it("assesses every active posting and writes only the changed ones", async () => {
    // company → [{ company: "Stripe", active: 4, old: 3 }]; backfill → []
    // pass → [{ id: P1, company: "Stripe", listedSince: 150 days ago, reposts: 3, openEnded: false, trustLevel: null, trustReasons: null },
    //         { id: P2, company: "Stripe", listedSince: 3 days ago, reposts: 0, openEnded: false,
    //           trustLevel: "high", trustReasons: [] }]   // stale company, fresh listing: stays high
    expect(await refreshPostingTrust(NOW)).toEqual({ assessed: 2, changed: 1 });
    const pass = vi.mocked(db.$queryRaw).mock.calls.find(([s]) => (s as unknown as string[]).join("?").includes("PARTITION BY"))!;
    expect(pass.slice(1)).toEqual(expect.arrayContaining([REPOST_MIN_GAP_DAYS, OPEN_ENDED_PATTERN]));
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, values] = vi.mocked(db.$executeRaw).mock.calls[0] as unknown as [string[], Prisma.Sql];
    expect(strings.join("?")).toContain('"trustReasons" = v.reasons::jsonb');
    expect(values.values).toEqual([P1, "low", JSON.stringify(["Listed for 5 months", "Posted again 3 times",
      "Most of this company's listings are over 3 months old"])]);
  });
  it("writes changes 500 rows at a time", async () => {
    // pass → 501 rows like P1 above with distinct ids, trustLevel: null
    expect(await refreshPostingTrust(NOW)).toEqual({ assessed: 501, changed: 501 });
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
  });
  it("writes nothing when nothing changed", async () => {
    // pass → [P2 above] only
    expect(await refreshPostingTrust(NOW)).toEqual({ assessed: 1, changed: 0 });
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/trust.test.ts tests/postings.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `planTrustUpdates`, `backfillGroupKeys` and `refreshPostingTrust` as specified. Add a line on the trust pass to the `postings.ts` header comment.
- [ ] **Step 4: Run them and see them pass.** Run: `npx vitest run tests/trust.test.ts tests/postings.test.ts`. Expected: PASS.
- [ ] **Step 5: Write the e2e test** `tests/e2e/listing-trust.e2e.ts` against real Postgres. It checks the raw SQL, which the mocks can't: the repost gap and the wording pattern under `~*`.
  - Set `const RUN = randomUUID()`. Each test uses its own company `e2e-trust-${RUN}-<tag>`, so groups never mix. `afterAll` runs `deleteMany({ where: { company: { startsWith: \`e2e-trust-${RUN}\` } } })`.
  - Insert with `upsertPostings([...], now)` and `https://e2e.example/${randomUUID()}` URLs. Make all dates relative to `now`.
  - Each test calls `refreshPostingTrust(now)`, then reads back `trustLevel` and `trustReasons` by URL.

  Tests:
  - `"rates every active posting, counting a repost of a closed link"`:
    - A (pre-release, closed): create it with `db.posting.create`, so its `groupKey` is the default `""`. Title "Legal Entity Controller (R-1001)", location "Bangalore", `postedAt = now − 800 d`, `active: false`.
    - B: upsert "Legal Entity Controller", location "Bangalore ", `postedAt = now − 22 d`.
    - C: upsert "Backend Engineer", "Remote", `postedAt = now − 3 d`, then `setPostingJD(C.url, "…join our talent\npool…")`.
    - D: upsert "Platform Engineer", "Remote", no `postedAt`.
    - E: upsert "Data Engineer", "Remote", `postedAt = now − 5 d`, then `setPostingJD(E.url, "Evergreen Health is hiring a data engineer.")`.
    - F: upsert "Site Reliability Engineer", "Remote", `postedAt = now − 4 d`, then `setPostingJD(F.url, "This is an evergreen requisition.")`.
    - Expect:
      - A and B share a non-empty `groupKey`. B is `low` with `["Listed for 2 years", "Posted again once"]`.
      - C and F are `medium` with `["Asks for applicants for future openings"]`.
      - D and E are `high` with `[]`.
      - A's `trustLevel` stays null.
      - A second `refreshPostingTrust(now)` returns `changed: 0`.
  - `"two openings listed 3 days apart are not a repost"`: one title and location, `postedAt` now − 10 d and now − 7 d ⇒ both `high`, `[]`.
  - `"a listing 20 days after the first counts as a repost"`: now − 30 d and now − 10 d ⇒ both `medium`, `["Posted again once"]`.
  - `"a listing exactly 14 days after the first counts; 13 days does not"`:
    - One title: now − 40 d and now − 26 d ⇒ both `medium`, `["Posted again once"]`.
    - Another title: now − 40 d and now − 27 d ⇒ both `high`, `[]`.
  - `"the first crawl, where every posting is first seen the same day, finds no reposts"`: three URLs with one title and location, no `postedAt`, all in one `upsertPostings(jobs, now)` call ⇒ all three `high`, `[]`.
- [ ] **Step 6: Run the e2e test on a disposable local database.** With `docker compose up -d` healthy, point `DATABASE_URL` at a throwaway database such as `careerops_jobseeker_test`, never the dev or production one.
  Run: `DATABASE_URL=<local test db> npx prisma migrate deploy && DATABASE_URL=<local test db> npm run test:e2e -- tests/e2e/listing-trust.e2e.ts`. Expected: PASS.
- [ ] **Step 7: Commit.**
  ```bash
  git add src/lib/trust.ts src/lib/postings.ts tests/trust.test.ts tests/postings.test.ts tests/e2e/listing-trust.e2e.ts
  git commit -m "feat(trust): assess every active posting in one pass after each shared scan"
  ```

### Task 7: Run the trust pass at the end of the shared scan

**Files:**
- Modify: `src/lib/global-scan.ts` (`runGlobalScan`, `GlobalScanStats`)
- Modify: `src/cli/scan-portals.ts` (summary log line)
- Test: `tests/global-scan.test.ts` (new)

**Interfaces:**
- Consumes: `refreshPostingTrust` (Task 6).
- Produces: `GlobalScanStats.trustAssessed: number`. Feature 4 queues background refreshes after `runGlobalScan` returns, so trust is already current by then.

- [ ] **Step 1: Write the failing tests.**
  - Mock `playwright` (`chromium.launch`), `../src/lib/portals-db.js` (`loadPortals` ⇒ one Greenhouse portal), `../src/lib/scanner.js` (`hasStructuredApi` ⇒ true, `scanCompany` ⇒ one job, no error), `../src/lib/jd.js` and `../src/lib/logger.js`.
  - Mock every export of `../src/lib/postings.js`, with `upsertPostings` ⇒ `1`, `deactivatePostingsNotSeenSince` ⇒ `0`, `getPostingsNeedingJD` ⇒ `[]` and `refreshPostingTrust` ⇒ `{ assessed: 7, changed: 2 }`.
  ```ts
  const first = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0]!;
  it("rates listings after postings are saved, closed and their descriptions cached", async () => {
    const stats = await runGlobalScan();
    expect(stats.trustAssessed).toBe(7);
    expect(first(vi.mocked(refreshPostingTrust))).toBeGreaterThan(first(vi.mocked(deactivatePostingsNotSeenSince)));
    expect(first(vi.mocked(refreshPostingTrust))).toBeGreaterThan(first(vi.mocked(getPostingsNeedingJD)));
    expect(first(vi.mocked(deactivatePostingsNotSeenSince))).toBeGreaterThan(first(vi.mocked(upsertPostings)));
  });
  it("still finishes the scan when the trust pass fails", async () => {         // Review Focus 5
    vi.mocked(refreshPostingTrust).mockRejectedValue(new Error("connection reset"));
    await expect(runGlobalScan()).resolves.toMatchObject({ trustAssessed: 0, upserted: expect.any(Number) });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("trust"));
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/global-scan.test.ts`. Expected: FAIL (`trustAssessed` undefined).
- [ ] **Step 3: Implement.**
  - After the JD-prefetch block (wording reads the cached JDs), add a best-effort block in the same style: `try { trustAssessed = (await refreshPostingTrust(new Date())).assessed } catch (err) { log.warn(\`⚠️  Listing trust pass failed: ${…}\`) }`.
  - It runs on capped (`limitPortals`) scans too, since it reads the whole corpus.
  - Add `trustAssessed` to the stats, to the `✅ Global scan done` line ("N listing(s) rated") and to the `scan-portals` summary (`trust=${stats.trustAssessed}`).
- [ ] **Step 4: Run them and see them pass.** Run: `npx vitest run tests/global-scan.test.ts && npm run test`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/global-scan.ts src/cli/scan-portals.ts tests/global-scan.test.ts
  git commit -m "feat(scan): rate listing trust at the end of every shared scan"
  ```

### Task 8: Return each tracked job's listing trust

**Files:**
- Modify: `web/lib/types.ts` (`Application`)
- Modify: `web/lib/tracker.ts` (`readApplications`)
- Test: `tests/web-tracker.test.ts`

**Interfaces:**
- Consumes: Feature 1's single `db.posting.findMany({ where: { url: { in: urls } }, select: { url, active, closedAt, lastSeenAt } })` in `readApplications`; `isTrustLevel`, `TrustLevel` (Task 3).
- Produces, on `Application`. All four describe an **open** listing: an inactive posting, or no posting at all, gives `null` / `[]` (Feature 1's closed notice covers taken-down jobs).
  - `trustLevel: TrustLevel | null`
  - `trustReasons: string[]`
  - `postingPostedAt: string | null` (ISO)
  - `postingFirstSeenAt: string | null` (ISO)

- [ ] **Step 1: Write the failing tests.** Use the `application.findMany` / `posting.findMany` mocks Feature 1 added.
  - `"returns the listing's trust with a tracked job whose posting is open"`:
    - The posting is `{ url, active: true, closedAt: null, lastSeenAt: L, postedAt: P, firstSeenAt: F, trustLevel: "low", trustReasons: ["Listed for 5 months", "Posted again 3 times"] }`.
    - Expect the app `toMatchObject({ trustLevel: "low", trustReasons: [...same], postingPostedAt: P.toISOString(), postingFirstSeenAt: F.toISOString() })`.
    - Expect `posting.findMany` to be called **once**, with `select` matching `{ postedAt: true, firstSeenAt: true, trustLevel: true, trustReasons: true }`.
  - `"shows no trust for a taken-down posting or a job outside the corpus"`: `active: false` ⇒ `trustLevel: null, trustReasons: [], postingPostedAt: null, postingFirstSeenAt: null`. No posting row ⇒ the same.
  - `"drops trust values it doesn't recognise"`: `trustLevel: "unknown"` ⇒ `null`. `trustReasons: [1, "Posted again once", null]` ⇒ `["Posted again once"]`. `trustReasons: {}` ⇒ `[]`.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/web-tracker.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Add the four fields, with doc comments, to `Application`. Extend Feature 1's posting `select` with `postedAt`, `firstSeenAt`, `trustLevel` and `trustReasons`. Map them in the same loop. A private `readTrustReasons(value: unknown): string[]` keeps the string entries of an array and returns `[]` for anything else. Import from `../../src/lib/trust`.
- [ ] **Step 4: Run them and see them pass,** then type-check web. Run: `npx vitest run tests/web-tracker.test.ts && (cd web && npx tsc --noEmit)`. Expected: PASS and exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/types.ts web/lib/tracker.ts tests/web-tracker.test.ts
  git commit -m "feat(trust): return the listing's trust level and reasons with each tracked job"
  ```

### Task 9: Label, sort and filter helpers

**Files:**
- Create: `web/lib/trust-view.ts` (pure; relative imports only, so vitest can load it)
- Test: `tests/trust-view.test.ts` (new)

**Interfaces:**
- Consumes: the Task 8 fields; `isAgeReason`, `listingAgeLabel` (Task 3).
- Produces:
  ```ts
  type TrustFields = Pick<Application, "trustLevel" | "trustReasons" | "postingPostedAt" | "postingFirstSeenAt">;
  export function trustLabel(app: TrustFields, now: Date): { text: string; tone: "neutral" | "caution" } | null;
  // null when trustLevel is null. The text always leads with the age: the stored "Listed for …" reason if
  // there is one, else listingAgeLabel(postedAt, firstSeenAt, now). The other reasons follow, joined by " · ".
  // tone is "caution" only for low.
  export function byScoreThenTrust(a: Application, b: Application): number; // score desc (null = 0), then low trust last
  export function filterLikelyStale(apps: Application[], hide: boolean): { shown: Application[]; hidden: number };
  export function hiddenStaleNote(hidden: number): string | null; // 0 ⇒ null; 1 ⇒ "1 likely-stale listing hidden"; n ⇒ "n likely-stale listings hidden"
  ```

- [ ] **Step 1: Write the failing tests** (`NOW = 2026-12-22T12:00:00Z`; `app(o)` builds a minimal `Application`).
  ```ts
  it("labels a high-trust listing with its age, in a neutral tone", () => {
    expect(trustLabel({ trustLevel: "high", trustReasons: [], postingPostedAt: ago(3).toISOString(), postingFirstSeenAt: ago(1).toISOString() }, NOW))
      .toEqual({ text: "Posted 3 days ago", tone: "neutral" });
  });
  it("labels a low-trust listing with its reasons, as a caution", () => {
    expect(trustLabel({ trustLevel: "low", trustReasons: ["Listed for 5 months", "Posted again 3 times"],
      postingPostedAt: ago(150).toISOString(), postingFirstSeenAt: ago(150).toISOString() }, NOW))
      .toEqual({ text: "Listed for 5 months · Posted again 3 times", tone: "caution" });
  });
  it("leads a medium label with the age when no reason is about age", () => {
    expect(trustLabel({ trustLevel: "medium", trustReasons: ["Posted again once", "Most of this company's listings are over 3 months old"],
      postingPostedAt: null, postingFirstSeenAt: ago(20).toISOString() }, NOW)?.text)
      .toBe("First seen 20 days ago · Posted again once · Most of this company's listings are over 3 months old");
  });
  it("shows nothing for a job with no rated listing", () => {
    expect(trustLabel({ trustLevel: null, trustReasons: [], postingPostedAt: null, postingFirstSeenAt: null }, NOW)).toBeNull();
  });
  it("sorts low-trust jobs below others with the same score, and only then", () => {
    const a = app({ num: "a", score: 4.2, trustLevel: "low" }), b = app({ num: "b", score: 4.2, trustLevel: "high" });
    const c = app({ num: "c", score: 4.5, trustLevel: "low" }), d = app({ num: "d", score: null, trustLevel: "medium" });
    expect([a, d, b, c].sort(byScoreThenTrust).map((x) => x.num)).toEqual(["c", "b", "a", "d"]);
  });
  it("hides only likely-stale listings, and only when asked", () => {
    const apps = [app({ num: "a", trustLevel: "low" }), app({ num: "b", trustLevel: "medium" }), app({ num: "c", trustLevel: null })];
    expect(filterLikelyStale(apps, false)).toEqual({ shown: apps, hidden: 0 });
    expect(filterLikelyStale(apps, true)).toEqual({ shown: [apps[1], apps[2]], hidden: 1 });
  });
  it("says how many listings it hid", () => {
    expect(hiddenStaleNote(0)).toBeNull();
    expect(hiddenStaleNote(1)).toBe("1 likely-stale listing hidden");
    expect(hiddenStaleNote(3)).toBe("3 likely-stale listings hidden");
  });
  ```
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/trust-view.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `web/lib/trust-view.ts`. Use `import type { Application } from "./types"` and `import { isAgeReason, listingAgeLabel } from "../../src/lib/trust"`.
- [ ] **Step 4: Run them and see them pass.** Run: `npx vitest run tests/trust-view.test.ts && (cd web && npx tsc --noEmit)`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/trust-view.ts tests/trust-view.test.ts
  git commit -m "feat(trust): build the listing label, trust-aware sort and stale filter"
  ```

### Task 10: Show it on the dashboard

**Files:**
- Create: `web/components/trust-label.tsx`
- Modify: `web/components/dashboard.tsx` (`DashboardInner` state, the `filtered` memo, controls, table footer, `AppRow`)
- Modify: `web/components/application-detail.tsx` (`ApplicationInsights`)

**Interfaces:**
- Consumes: `trustLabel`, `byScoreThenTrust`, `filterLikelyStale`, `hiddenStaleNote` (Task 9).
- Produces: `TrustLabel({ app, variant }: { app: Application; variant: "row" | "detail" })`.
  - It returns null when `trustLabel(app, new Date())` is null.
  - It renders a lucide `Clock` icon (`h-3 w-3`) and the text at `text-xs`. Tone `neutral` uses `text-muted-foreground/80` and `caution` uses `text-ctp-yellow`.
  - `row` is one line with `line-clamp-1` and `title={text}`. `detail` wraps.

- [ ] **Step 1: Build and wire it in.**
  - **Row:** in `AppRow`, put `<TrustLabel app={app} variant="row" />` on the location line, after the location. Render that line when there's a location *or* a label. It stays above Feature 1's `RowSignal`.
  - **Detail panel:** in `ApplicationInsights`, render `<TrustLabel app={app} variant="detail" />` above the meta chips. Also render it under the "Not scored yet…" / "No breakdown saved…" paragraph, so unscored jobs show it too without losing that message.
  - **Filter:** add `const [hideStale, setHideStale] = React.useState(false)`. Add a toggle after "Group": `<Button variant={hideStale ? "default" : "outline"} size="sm" aria-pressed={hideStale}>` with an `EyeOff` icon and the text "Hide likely-stale listings".
    - The `filtered` memo applies `filterLikelyStale` after the tab and search filters, and returns `{ rows, hiddenStale }`. Add `hideStale` to its dependencies.
    - When `hiddenStaleNote(hiddenStale)` is non-null, show it in `text-xs text-muted-foreground` under the table.
    - When every match is hidden, the empty row reads "Only likely-stale listings match. Turn off “Hide likely-stale listings” to see them."
  - **Sort:** the `"score"` case of `byMode` becomes `return byScoreThenTrust(a, b);`.
  - Keep `AppRow` memoised. The filter is off by default and is not persisted.
- [ ] **Step 2: Lint, typecheck and check the copy.** Run: `cd web && npm run lint && npx tsc --noEmit && cd .. && ! grep -rniE "fake|scam" src/lib/trust.ts web/lib/trust-view.ts web/components/trust-label.tsx`. Expected: exit 0 and no grep output.
- [ ] **Step 3: Check it in the running app.**
  - Start the local stack (`docker compose up -d`; recreate `app` with `--renew-anon-volumes` if dependencies changed).
  - Use a throwaway user. On the **local** database only, set `Posting` trust columns by SQL for two tracked jobs with the same score: one `high` with `postedAt` 3 days ago, and one `low` with reasons `["Listed for 5 months","Posted again 3 times"]`. Also add one job by hand.
  - Fulfil `POST /api/pipeline/**` with a 429 so no real runs queue.
  - Check each of these and take a screenshot:
    - (a) The high job's row and detail panel show "Posted 3 days ago" in a muted colour.
    - (b) The low job shows "Listed for 5 months · Posted again 3 times" in yellow, and with Sort: score it sits below the high job.
    - (c) "Hide likely-stale listings" hides the low job and shows "1 likely-stale listing hidden". Turning it off brings the job back.
    - (d) The hand-added job shows no trust label.
  - Expected: all four, and no browser console errors. Delete the throwaway user's rows afterwards.
- [ ] **Step 4: Commit.**
  ```bash
  git add web/components/trust-label.tsx web/components/dashboard.tsx web/components/application-detail.tsx
  git commit -m "feat(dashboard): show listing trust, hide likely-stale listings, sort low trust last"
  ```

---

## Self-review

- **Spec coverage:**
  - Label in the list and detail panel: Task 10. Copy: Tasks 3 and 9.
  - Filter and sort: Tasks 9 and 10. "fake" never appears: Tasks 3 and 10.
  - Signals:
    - Age: Tasks 4–6.
    - Reposts and `groupKey`: Tasks 2, 5 and 6. The 14-day gap is in the Task 6 SQL, with its tests in the Task 6 e2e: 3 days apart, 20 days, 14 vs 13 days, and the first crawl.
    - Wording, with the narrowed "evergreen": Tasks 3 and 6, in both JS and Postgres.
    - Company staleness: computed in Task 6. Task 3 tests that it never lowers a level and that its reason goes only on medium or low listings.
  - Rules, reasons and boundaries: Task 3.
  - Computed at the end of the shared scan, in one pass, with a `GROUP BY`, and stored on `Posting`: Tasks 6 and 7.
  - Migration and index: Task 1.
  - Done-when:
    - "every active posting has a level and reasons": the e2e test in Task 6.
    - "labels and filter show": Task 10.
    - "thresholds tested at their boundaries": Task 3.
- **Type consistency:**
  - `TrustLevel`, `TrustSignals`, `TrustRow` (with `reposts` computed in SQL), `TrustUpdate` and `planTrustUpdates(rows, Map<string, number>, now)` are used identically in Tasks 3, 6, 8 and 9.
  - `REPOST_MIN_GAP_DAYS` and `OPEN_ENDED_PATTERN` are defined in Task 3 and passed into the Task 6 SQL as parameters.
  - The `Application` fields `trustLevel`, `trustReasons`, `postingPostedAt` and `postingFirstSeenAt` match between Tasks 8, 9 and 10.
  - `GlobalScanStats.trustAssessed` is the same in Task 7.
- **Review Focus:** each of the five has a pinned test (Tasks 4, 5, 6 e2e, 2 + 6, and 7).
- **Open questions:** none. The three from the first draft were settled on 22 Dec and are now in the design doc: openings vs reposts, company staleness, and "evergreen". See Deviations.
