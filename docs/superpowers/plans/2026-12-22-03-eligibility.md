# Eligibility Check Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every scored job says whether the user can get it: visa sponsorship, required years, clearance, remote-country limits and languages. Each answer is backed by a quote checked against the posting. Users who need sponsorship also see the company's USCIS H-1B record.

**Architecture:**
- The scoring prompt gains an `## ELIGIBILITY` section in the same LLM call.
- `src/lib/eligibility.ts` holds the pure logic. It parses the section, drops any quote not found in the job description, reads the user's free-text visa status, and judges ok / check / blocked.
- `src/cli/evaluate.ts` stores the facts and status next to the existing insight columns. It also uploads a report whose eligibility section holds only verified quotes.
- `src/lib/sponsorship.ts` imports the USCIS H-1B Employer Data Hub file and looks companies up through `Portal.employerName`.
- The dashboard re-judges the stored facts against the current profile when it reads. It shows one line with its quote, the "check" items and the USCIS line, plus a "Hide jobs I can't get" filter.

**Tech Stack:** TypeScript (ESM), Prisma 7.8 / Postgres, Next.js 15 (App Router), React, lucide-react, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-build-now-design.md` (Feature 3)

## Deviations from the design

- **`sponsorshipNeed` and "citizen".** The design lists "citizen" as a "no_need" keyword. Here "citizen" means no_need only when the text names the US ("US citizen", "U.S. citizen", "American citizen") or says nothing else ("Citizen"). "Indian citizen" returns `"unknown"`. A non-US citizenship says nothing about the right to work in the US. "unknown" never produces "blocked", so the safe side is to ask.
- **Remote limits as "check".** The design's check rule doesn't mention remote limits, but its "What the user sees" list shows "Remote, US only" as a check item. So a remote role limited to countries that leave out the user's country is "blocked" by the design's rule when it can be. Otherwise it is a "check": the user doesn't need sponsorship, their country is blank, the limit is a region such as "EMEA", or the quote couldn't be verified.
- **USCIS columns.** The hub's current download is a browser-only Tableau "crosstab" export. It is UTF-16, tab-separated, and has no "initial" or "continuing" column. It splits approvals into six I-129 categories. This plan sets:
  - `initialApprovals = New Employment Approval + New Concurrent Approval`
  - `continuingApprovals = Continuation + Change with Same Employer + Change of Employer + Amended` (approvals)

  This is USCIS's own initial/continuing split, which the archived yearly files used. The importer also reads those archived yearly CSVs (FY2009–FY2023, comma-separated, with `Initial Approval` and `Continuing Approval` columns).
- **Company-to-portal matching.** `Application` has no link to `Portal`. The scan copies the portal's name into `Posting.company` and then `Application.company`, so the lookup matches `Portal.name = Application.company`. A hand-added job whose company isn't a portal name uses its own company text.

**Decisions the design leaves open (made here):**
- **"Blocked" needs evidence that is on topic.** `SPONSORSHIP: NO` stands only if its quote is found and mentions sponsorship, visas, citizenship, permanent residency or work authorization. Otherwise it drops to UNKNOWN. The remote block also needs a verified quote. Both follow the anti-goal "a 'you're not eligible' label resting on a quote the posting doesn't contain".
- **Reasons come from the current profile.** The dashboard judges the stored facts against the profile each time it reads. Saving the profile re-judges every stored `eligibilityStatus` (no LLM call), so Feature 4's SQL filter matches what the user sees.
- **The stored report holds only verified quotes.** The `## ELIGIBILITY` section of the report uploaded to MinIO is rewritten with verified quotes only, so the report modal can never show an unchecked quote. `web/components/report-modal.tsx` therefore needs no change.
- **What this round doesn't use.** `WORK_AUTHORIZATION` is parsed and stored, but no rule uses it, as in the design.
- **No eligibility in the backfill.** `scripts/backfill-evaluations.ts` writes no eligibility, because it has no job description to check quotes against.
- **The filter starts off.** "Hide jobs I can't get" is off by default.

## Global Constraints

- The migration is additive only: `prisma/migrations/20261222000003_eligibility/`. It sorts after Feature 1's `20261222000001_tracker_truth` and Feature 2's `20261222000002_listing_trust`.
- Use the fixed names:
  - `Application.eligibility` (Json?, holding `EligibilityFacts`) and `Application.eligibilityStatus` (`"ok" | "check" | "blocked"`)
  - `Portal.employerName`, and the `EmployerSponsorship` model with exactly the design's fields
  - `src/lib/eligibility.ts` with `parseEligibility`, `sponsorshipNeed` and `judgeEligibility`
  - `npm run sponsors:import -- <file>`
- The prompt change is one new section in the same call. Every existing section, the score bands, the `VERDICT:` line and the SKIP hard-blocker paragraph stay word for word.
- "blocked" only ever rests on a quote found in the job description the model was given. Blocked jobs are never deleted or hidden by default. They sort below the others.
- USCIS figures are shown only when `sponsorshipNeed` is `"needs"`, always with "(USCIS, whole company — not this role)". They never change `eligibilityStatus`.
- Exact copy:
  - "Can't sponsor visas"
  - "Doesn't say whether it sponsors visas"
  - "Remote, {countries} only"
  - "Needs a security clearance"
  - "Asks for {n}+ years"
  - "Needs {languages}"
  - "Nothing in the posting rules you out."
  - "This company got {n} new H-1B approvals in FY{year} (USCIS, whole company — not this role)"
  - "Hide jobs I can't get"
- Every query is scoped by `userId`, except the global `Portal` and `EmployerSponsorship` tables.
- No new npm dependencies. The CSV/TSV reader is written in-house.
- Root `src/` imports use `.js` suffixes. `web/` imports `src/lib` by relative path without a suffix, e.g. `../../src/lib/eligibility`.
- Before each commit, all of these must pass: `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm run test`, `cd web && npm run lint && npx tsc --noEmit`.
- Never run migrations or the importer against production by hand. Pushing to `main` deploys and migrates. Loading USCIS data into production is a separate operator step.

## Review Focus

1. **The model copies the template or drifts in format.** It writes `SPONSORSHIP: YES | NO | UNKNOWN — "<…>"`, bolds the keys, uses an en dash, or leaves no spaces around the dash. Template echoes must be ignored, never read as YES, and the format variants must still parse. Test in Task 2.
2. **"NO" backed by a real but off-topic sentence**, such as `SPONSORSHIP: NO — "We're an equal opportunity employer"`. This must never be "blocked". Tests in Tasks 2 and 3.
3. **Countries written differently, or as a region.** The user's "USA" against the posting's "United States", or "Remote (EMEA)". There must be no false "blocked", and a region gives at most a "check". Test in Task 3.
4. **The user changes their visa status or country after jobs were scored.** The dashboard lines and the stored status must follow without re-scoring. Tests in Tasks 5 and 8.
5. **The profile store (DynamoDB) is unreachable when the dashboard loads.** The job list must still load, judged as an unknown need, with no USCIS line. Test in Task 8.

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (models `Application` and `Portal`; add `EmployerSponsorship`)
- Create: `prisma/migrations/20261222000003_eligibility/migration.sql`

**Interfaces:**
- Produces:
  - `Application.eligibility Json?` and `Application.eligibilityStatus String?`
  - `Portal.employerName String?`
  - model `EmployerSponsorship` exactly as in the design's Data model, with `@@unique([employerKey, fiscalYear])`

- [ ] **Step 1: Edit `prisma/schema.prisma`.** Put the two Application fields in the "Evaluation insights" block, each with a `///` doc line:
  - `eligibility`: "Eligibility facts read from the job description at scoring time (EligibilityFacts); quotes are verified."
  - `eligibilityStatus`: "ok | check | blocked, judged against the profile; re-judged when the profile changes."

  Add `employerName` to `Portal`: "Legal employer name for matching USCIS H-1B data, when the board name differs." Then add the model.
- [ ] **Step 2: Write `migration.sql` by hand,** in the style of `20261221000001_add_application_location_notes` (a one-line comment, then the statements):
  ```sql
  -- Eligibility facts and verdict per scored job, the legal employer name of a
  -- portal, and USCIS H-1B approvals per employer and fiscal year.
  ALTER TABLE "Application" ADD COLUMN "eligibility" JSONB;
  ALTER TABLE "Application" ADD COLUMN "eligibilityStatus" TEXT;
  ALTER TABLE "Portal" ADD COLUMN "employerName" TEXT;

  CREATE TABLE "EmployerSponsorship" (
      "id" UUID NOT NULL DEFAULT gen_random_uuid(),
      "employerKey" TEXT NOT NULL,
      "employerName" TEXT NOT NULL,
      "fiscalYear" INTEGER NOT NULL,
      "initialApprovals" INTEGER NOT NULL,
      "continuingApprovals" INTEGER NOT NULL,
      CONSTRAINT "EmployerSponsorship_pkey" PRIMARY KEY ("id")
  );
  CREATE UNIQUE INDEX "EmployerSponsorship_employerKey_fiscalYear_key"
      ON "EmployerSponsorship"("employerKey", "fiscalYear");
  ```
  There is no backfill. Existing jobs get facts when they're re-scored with `--recheck`.
- [ ] **Step 3: Check that the schema matches the SQL.**
  Run: `npx prisma validate && npx prisma generate && npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --script --shadow-database-url "$SHADOW_DATABASE_URL"`
  Expected: validate passes, and the diff is empty (`-- This is an empty migration.`). The shadow database must be a disposable local Postgres, never production.
- [ ] **Step 4: Typecheck.** Run: `npm run typecheck && (cd web && npx tsc --noEmit)`. Expected: exit 0.
- [ ] **Step 5: Commit.**
  ```bash
  git add prisma/schema.prisma prisma/migrations/20261222000003_eligibility
  git commit -m "feat(eligibility): add eligibility columns, portal employer name and USCIS sponsorship table"
  ```

### Task 2: Parse the ELIGIBILITY section and check its quotes

**Files:**
- Create: `src/lib/eligibility.ts`
- Modify: `src/lib/evaluation.ts` (export the existing private `section` helper unchanged)
- Test: `tests/eligibility.test.ts` (new)

**Interfaces:**
- Produces, from `src/lib/eligibility.ts`:
  ```ts
  export interface Fact<T> { value: T; quote: string | null }
  export type SponsorshipValue = "yes" | "no" | "unknown";
  export type RemoteScope = "anywhere" | "not_remote" | string[];  // string[] = countries as written
  export interface EligibilityFacts {
    sponsorship: Fact<SponsorshipValue>;
    workAuthorization: Fact<string[]>;   // [] = NONE
    minYears: Fact<number | null>;       // null = NONE
    clearance: Fact<boolean>;
    remoteScope: Fact<RemoteScope>;
    languages: Fact<string[]>;           // [] = NONE; never contains English
  }
  export function quoteFound(quote: string, source: string): boolean;
  export function parseEligibility(report: string, jdText: string): EligibilityFacts | null;
  export function readEligibilityFacts(value: unknown): EligibilityFacts | null; // validates stored JSON
  export function replaceEligibilitySection(report: string, facts: EligibilityFacts): string;
  ```
- Also produces `export function section(text: string, title: string): string | null` from `src/lib/evaluation.ts`.

- [ ] **Step 1: Write the failing tests.** Shared fixtures:
  ```ts
  const JD = [
    "We’re hiring a Backend Engineer in Austin, TX.",
    "- 5+\u00a0years of backend experience with Go or Java.",
    "- Candidates must be authorized to work in the United States without",
    "  sponsorship; we are unable to sponsor visas for this role.",
    "- Fluency in German is required.",
    "Full-time — no relocation support.",
    "We’re an equal opportunity employer.",
  ].join("\n");
  const withSection = (lines: string[]) =>
    `## F) INTERVIEW PREP\n| # |\n\n## ELIGIBILITY\n${lines.join("\n")}\n\n## SCORE BREAKDOWN\n- Technical Fit: 4/5 — ok\n`;
  const ANSWER = withSection([
    'SPONSORSHIP: NO — "we are unable to sponsor visas for this role"',
    'WORK_AUTHORIZATION: United States — "must be authorized to work in the United States without sponsorship"',
    'MIN_YEARS: 5 — "5+ years of backend experience"',
    "CLEARANCE: NO — none",
    "REMOTE_SCOPE: NOT_REMOTE — none",
    'LANGUAGES: German — "Fluency in German is required"',
  ]);
  ```
  Tests:
  - `"reads all six facts with their quotes"`: `parseEligibility(ANSWER, JD)` toEqual
    - `sponsorship: { value: "no", quote: "we are unable to sponsor visas for this role" }`
    - `workAuthorization: { value: ["United States"], quote: "must be authorized to work in the United States without sponsorship" }`
    - `minYears: { value: 5, quote: "5+ years of backend experience" }`
    - `clearance: { value: false, quote: null }`
    - `remoteScope: { value: "not_remote", quote: null }`
    - `languages: { value: ["German"], quote: "Fluency in German is required" }`

    The quote crosses the JD's line break and the NBSP, and still verifies.
  - `"returns null without an ELIGIBILITY section"`: a report with no such heading ⇒ `null`. A section whose lines are all template echoes ⇒ `null`.
  - `"ignores a copied template line"`: with `SPONSORSHIP: YES | NO | UNKNOWN — "<exact quote from the posting, or none>"` and the other five real lines ⇒ `sponsorship` is `{ value: "unknown", quote: null }`. Any value containing `|` or `<` is skipped.
  - `"accepts bold keys, bullets, en dashes, unspaced em dashes and curly quotes"`:
    - `- **SPONSORSHIP:** NO – “we are unable to sponsor visas for this role”` ⇒ value "no", quote kept.
    - `MIN_YEARS: 5—"5+ years of backend experience"` ⇒ 5 with its quote.
  - `"quote check ignores case, spacing, smart quotes and dashes"`:
    - `quoteFound("we're hiring a backend engineer", JD)` ⇒ true (straight vs curly apostrophe).
    - `quoteFound("FULL-TIME - NO RELOCATION SUPPORT", JD)` ⇒ true (em dash vs hyphen).
    - `quoteFound("we are unable to sponsor visas for this role.", JD)` ⇒ true (trailing period).
  - `"quote check rejects text the posting doesn't contain"`:
    - `quoteFound("we sponsor H-1B visas", JD)` ⇒ false.
    - `quoteFound("must be authorized ... without sponsorship", JD)` ⇒ false (pieces joined with an ellipsis).
    - `quoteFound("visas", JD)` ⇒ false (under 2 words or 8 characters).
  - `"drops an unverified SPONSORSHIP: NO to UNKNOWN"`: quote `"this role is not eligible for visa sponsorship"` (not in JD) ⇒ `{ value: "unknown", quote: null }`.
  - `"drops SPONSORSHIP: NO when its quote isn't about sponsorship"`: quote `"We’re an equal opportunity employer"` (in JD) ⇒ `{ value: "unknown", quote: null }`.
  - `"keeps other facts without an unverified quote"`: `MIN_YEARS: 8 — "8+ years of experience"` ⇒ `{ value: 8, quote: null }`.
  - `"reads each value form"`:
    - MIN_YEARS: `NONE` ⇒ null, `3-5` ⇒ 3, `60` ⇒ null (over 40)
    - LANGUAGES: `English, Spanish` ⇒ `["Spanish"]`
    - REMOTE_SCOPE: `US, Canada` ⇒ `["US", "Canada"]`, `ANYWHERE` ⇒ "anywhere", `HYBRID` ⇒ "not_remote"
    - WORK_AUTHORIZATION: `NONE` ⇒ `[]`
    - CLEARANCE: `YES` ⇒ true
    - a missing line ⇒ that fact's quiet default (`unknown`, `[]`, `null`, `false`, `not_remote`, `[]`)
  - `"rewrites the report with verified quotes only"`:
    - Take an answer whose `MIN_YEARS` quote is invented. `out = replaceEligibilitySection(answer, facts)`.
    - `out` doesn't contain the invented quote.
    - `out` contains `- MIN_YEARS: 8 — none` and `## SCORE BREAKDOWN` unchanged.
    - `parseEligibility(out, JD)` toEqual `facts`.
    - A report without the section comes back unchanged.
  - `"reads stored facts back"`: `readEligibilityFacts(JSON.parse(JSON.stringify(facts)))` toEqual facts. `null`, `[]`, `{ sponsorship: "no" }` ⇒ `null`.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/eligibility.test.ts`. Expected: FAIL, cannot resolve `../src/lib/eligibility.js`.
- [ ] **Step 3: Implement.** Find the section with `section(report, "ELIGIBILITY")`. The algorithms the tests don't fully pin down:
  - **Line:** `/^[\s>*_-]*(SPONSORSHIP|WORK[_ ]AUTHORI[SZ]ATION|MIN[_ ]YEARS|CLEARANCE|REMOTE[_ ]SCOPE|LANGUAGES)[\s*_]*:[\s*_]*(.*)$/i`. The first match of each key wins.
  - **Value and quote:** split the remainder at the first match of `/\s*[—–]\s*|\s+-{1,2}\s+/`. Strip `*` and whitespace from both ends of the value, and a trailing `.`. For the quote, strip whitespace, then one layer of `"“”'‘’` from each end. `none` (any case) or empty ⇒ `null`.
  - **List values:** split on `,`, `;`, `/` and the word `or`; for LANGUAGES also on `and`. Trim, drop empties, and drop `english` from languages.
  - **Normalising for the quote check** (applied to both the quote and the JD):
    1. `normalize("NFKC")`
    2. `[‘’‚‛′`´]` → `'`; `[“”„‟″«»]` → `"`
    3. `[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]` → `-`
    4. remove `[\u200B-\u200D\uFEFF\u00AD*]`
    5. lowercase
    6. `/\s*-+\s*/g` → `" - "`
    7. `/\s+/g` → `" "`, then trim
  - **`quoteFound`:** also trim `"'.,;:!? -` from the ends of the normalised quote. It returns false when the result has fewer than 2 words or 8 characters. Otherwise it is `normalisedSource.includes(q)`.
  - **Sponsorship topic:** `/sponsor|visa|h-?1b|citizen|permanent resident|green card|authori[sz]ed to work|work authori[sz]ation|eligible to work|right to work|work permit|immigration/`. Test it against the lowercased quote, before step 6 spaces out the dashes.
  - **Rendering:** one bullet per key, in the prompt's order. Values are `YES/NO/UNKNOWN`, lists joined with `", "` or `NONE`, `ANYWHERE`/`NOT_REMOTE`, and `" — none"` when the quote is null.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/eligibility.test.ts tests/evaluation.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/eligibility.ts src/lib/evaluation.ts tests/eligibility.test.ts
  git commit -m "feat(eligibility): parse the eligibility section and keep only quotes found in the posting"
  ```

### Task 3: Who needs sponsorship, and the eligibility rules

**Files:**
- Modify: `src/lib/eligibility.ts`
- Test: `tests/eligibility.test.ts`

**Interfaces:**
- Consumes: `EligibilityFacts` and `parseEligibility` (Task 2); `Profile` from `src/lib/profile-store.ts` (type-only import).
- Produces:
  ```ts
  export type SponsorshipNeed = "needs" | "no_need" | "unknown";
  export type EligibilityStatus = "ok" | "check" | "blocked";
  export interface EligibilityContext { need: SponsorshipNeed; country: string }
  export interface EligibilityReason {
    kind: "sponsorship" | "remote" | "clearance" | "min_years" | "languages";
    level: "blocked" | "check";
    text: string;
    quote: string | null;
  }
  export interface EligibilityJudgement { status: EligibilityStatus; reasons: EligibilityReason[] }
  export function sponsorshipNeed(visaStatus: string): SponsorshipNeed;
  export function countryKey(name: string): string;
  export function judgeEligibility(facts: EligibilityFacts, ctx: EligibilityContext): EligibilityJudgement;
  export function eligibilityContext(profile: Profile | null): EligibilityContext;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `"reads sponsorship need from free-text visa status"` as an `it.each` over these pairs:

    | Visa status | Need |
    |---|---|
    | "US Citizen" | no_need |
    | "U.S. citizen" | no_need |
    | "Citizen" | no_need |
    | "H-1B (needs transfer)" | needs |
    | "F-1 OPT" | needs |
    | "Green card holder" | no_need |
    | "Authorized to work, no sponsorship needed" | no_need |
    | "" | unknown |
    | "Indian citizen" | unknown |
    | "Will require visa sponsorship" | needs |
    | "Not authorized to work in the US" | needs |
    | "Permanent resident" | no_need |
    | "H1B, green card in process" | needs |
    | "Prefer not to say" | unknown |

  - Rule tests, one per rule. Build facts from `QUIET` (each fact's quiet default, with `sponsorship: { value: "yes", quote: "we sponsor visas" }`) plus overrides:
    - `"blocks a user who needs sponsorship when the posting can't sponsor"`: sponsorship `{ value: "no", quote: Q }`, ctx `{ need: "needs", country: "United States" }` ⇒ `status "blocked"` and `reasons[0]` toEqual `{ kind: "sponsorship", level: "blocked", text: "Can't sponsor visas", quote: Q }`.
    - `"the same posting is fine for someone who doesn't need sponsorship"`: need `no_need` ⇒ `{ status: "ok", reasons: [] }`.
    - `"blocks a remote role limited to countries the user isn't in, when they need sponsorship"`: remoteScope `{ value: ["US"], quote: R }`, ctx `{ need: "needs", country: "India" }` ⇒ blocked, `{ kind: "remote", level: "blocked", text: "Remote, US only", quote: R }`.
    - `"matches countries however they're written"`: remoteScope `["USA"]`, country `"United States of America"`, need `needs` ⇒ ok. `["United Kingdom"]` with country `"UK"` ⇒ ok.
    - `"a region never blocks"`: `["EMEA"]`, country "India", needs ⇒ `check` with text "Remote, EMEA only".
    - `"a remote limit is a check when it can't block"`:
      - `["US", "Canada"]` with country "India" and need `unknown` ⇒ check "Remote, US or Canada only"
      - country `""` with need `needs` ⇒ check
    - `"flags a required clearance"` ⇒ check "Needs a security clearance".
    - `"flags required years"`: minYears 8 ⇒ check "Asks for 8+ years".
    - `"flags required languages"`: `["German", "French"]` ⇒ check "Needs German and French".
    - `"asks to check when a user who needs sponsorship can't tell from the posting"`:
      - sponsorship unknown with need `needs` ⇒ check "Doesn't say whether it sponsors visas"
      - the same with `no_need` ⇒ ok
    - `"lists blocked reasons before checks"`: sponsorship NO plus minYears 5, need `needs` ⇒ `reasons.map(r => r.level)` equals `["blocked", "check"]`.
  - **`"an unverifiable quote never leads to blocked"`.** This is the named guarantee, so build it from `parseEligibility(withSection(lines), JD)` (Task 2 fixtures) with ctx `{ need: "needs", country: "India" }`, and expect `status` not `"blocked"` in each case:
    - (a) `SPONSORSHIP: NO — "we never sponsor work visas"` (not in JD)
    - (b) `SPONSORSHIP: NO — "We’re an equal opportunity employer"` (in JD, off topic)
    - (c) `REMOTE_SCOPE: US — "remote within the US only"` (not in JD)
  - `"builds the context from the profile"`:
    - `location.visa_status: "F-1 OPT"`, `country: "United States"` ⇒ `{ need: "needs", country: "United States" }`
    - an empty `location.visa_status` falls back to `matching.visa_status`
    - `null` ⇒ `{ need: "unknown", country: "" }`
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/eligibility.test.ts`. Expected: FAIL (the functions are missing).
- [ ] **Step 3: Implement.**
  - **`sponsorshipNeed`.** Lowercase, delete `.`, `-` and apostrophes (so "u.s." → "us", "h-1b" → "h1b" and "don't" → "dont"), and collapse whitespace. Then the first matching step wins:
    1. Empty ⇒ unknown.
    2. Visa type `/\b(h1b|opt|cpt|f1|j1|l1)\b/` ⇒ needs.
    3. Negated sponsorship `/\b(no|not|without|never|dont|do not|doesnt|does not|wont|will not)\b[^,;]{0,20}\b(sponsor\w*|visa)\b/` ⇒ no_need.
    4. `/\bnot\s+(currently\s+)?(authori[sz]ed|eligible)\b/` ⇒ needs.
    5. `/sponsor|visa required|requires? (a )?visa|needs? (a )?visa/` ⇒ needs.
    6. `/green card|permanent resident|authori[sz]ed/`, or `citizen` when the text matches `/\b(us|usa|united states|american)\b/` or is exactly `citizen`/`citizenship` ⇒ no_need.
    7. Otherwise ⇒ unknown.
  - **`countryKey`.** Lowercase, delete `.`, trim, drop a leading `the `, collapse whitespace. Then map aliases:
    - `us, usa, united states, united states of america, america, u s, u s a` → `us`
    - `uk, united kingdom, great britain, britain, england, gb` → `uk`
    - `uae, united arab emirates` → `ae`
    - anything else is returned as cleaned
  - **Regions.** `REGIONS = ["europe", "eu", "eea", "emea", "apac", "asia", "latam", "latin america", "north america", "americas", "africa", "middle east", "oceania", "worldwide", "global"]`.
  - **`judgeEligibility`.** Reasons are added in this order:
    1. **sponsorship blocked** when `need === "needs" && value === "no" && quote !== null`. A `"no"` without a quote is treated as unknown.
    2. **remote** when the value is a country list and `countryKey(ctx.country)` isn't among the `countryKey`s of the list. It is blocked when `need === "needs"`, the country is non-empty, no entry is a region, and the quote is non-null. Otherwise it is a check.
    3. sponsorship-unknown check when `need === "needs"`.
    4. clearance.
    5. min years.
    6. languages.

    Blocked reasons sort before checks, keeping that order otherwise. A list reads `"US"`, `"US or Canada"`, `"US, Canada or Mexico"`; languages join with `" and "`.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/eligibility.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/eligibility.ts tests/eligibility.test.ts
  git commit -m "feat(eligibility): read sponsorship need from visa status and judge ok/check/blocked"
  ```

### Task 4: Ask for the ELIGIBILITY section in the scoring prompt

**Files:**
- Modify: `src/lib/prompt.ts` (`buildPrompt`, between `## F) INTERVIEW PREP` and `## SCORE BREAKDOWN`)
- Test: `tests/prompt.test.ts`, `tests/evaluation.test.ts`

**Interfaces:**
- Consumes: `parseEligibility` (Task 2), used only in a test.
- Produces: the same `buildPrompt` signature. The prompt text gains the section below.

- [ ] **Step 1: Write the failing tests.**
  - `tests/prompt.test.ts`, `"asks for the eligibility section before the score"`: in `buildPrompt(...)`, `indexOf("## F) INTERVIEW PREP") < indexOf("## ELIGIBILITY") < indexOf("## SCORE BREAKDOWN")`, and it contains each of the six format lines below verbatim.
  - `tests/prompt.test.ts`, `"keeps the verdict bands and the SKIP hard-blocker rule"`: it contains `"A hard blocker overrides the band and means SKIP"`, `"- 4.2 or higher: APPLY NOW"` and `"VERDICT: <APPLY NOW | APPLY WITH TWEAKS | MONITOR | SKIP> — <one sentence on why>"`.
  - `tests/evaluation.test.ts`, `"parses the same insights when the report has an ELIGIBILITY section"`: insert an `## ELIGIBILITY` block of six real lines before `## SCORE BREAKDOWN` in `REPORT` ⇒ `parseEvaluation(withEligibility)` toEqual `parseEvaluation(REPORT)`.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/prompt.test.ts tests/evaluation.test.ts`. Expected: the first prompt test FAILs. The evaluation test may already pass, because it pins that the existing parsers don't change.
- [ ] **Step 3: Insert this exact text** after the F) table header lines and before `## SCORE BREAKDOWN`, separated by blank lines:
  ```
  ## ELIGIBILITY
  Fill this in from the job description only, not the CV or profile. Write
  exactly these six lines, in this order. After each value write " — " and a
  quote copied word for word from the job description that shows it, in double
  quotes: one continuous phrase or sentence, never reworded, never pieces joined
  with "...". If the job description says nothing about it, write none instead
  of a quote.
  SPONSORSHIP: YES | NO | UNKNOWN — "<exact quote from the posting, or none>"
  WORK_AUTHORIZATION: <countries required, or NONE> — "<quote or none>"
  MIN_YEARS: <number or NONE> — "<quote or none>"
  CLEARANCE: YES | NO — "<quote or none>"
  REMOTE_SCOPE: ANYWHERE | NOT_REMOTE | <comma-separated countries> — "<quote or none>"
  LANGUAGES: <required non-English languages, or NONE> — "<quote or none>"
  How to choose each value:
  - SPONSORSHIP: NO if the posting says it won't sponsor a visa, or requires
    citizenship, permanent residency or the right to work without sponsorship.
    YES only if it says it sponsors visas. UNKNOWN if it doesn't say.
  - WORK_AUTHORIZATION: the countries the candidate must already be allowed to
    work in, or NONE.
  - MIN_YEARS: the fewest years of experience the posting requires ("5+ years"
    is 5, "3–5 years" is 3). Years that are only preferred don't count.
  - CLEARANCE: YES only if a security clearance is required.
  - REMOTE_SCOPE: ANYWHERE if the role is remote with no country limit,
    NOT_REMOTE if it is onsite or hybrid or doesn't mention remote work,
    otherwise the countries remote work is limited to.
  - LANGUAGES: languages other than English that the posting requires, or NONE.
  ```
  Change nothing else in the prompt.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/prompt.test.ts tests/evaluation.test.ts tests/eligibility.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.**
  ```bash
  git add src/lib/prompt.ts tests/prompt.test.ts tests/evaluation.test.ts
  git commit -m "feat(eligibility): ask for sponsorship, years, clearance, remote scope and languages with quotes"
  ```

### Task 5: Store eligibility when a job is scored

**Files:**
- Modify: `src/lib/tracker.ts` (add `eligibilityColumns`, an optional parameter on `updateTracker`, and `rejudgeEligibility`)
- Modify: `src/cli/evaluate.ts` (in `main`: once after the readiness check; per job after `parseEvaluation` and at `writeReport`/`updateTracker`)
- Test: `tests/tracker.test.ts`

**Interfaces:**
- Consumes: `parseEligibility`, `readEligibilityFacts` and `replaceEligibilitySection` (Task 2); `judgeEligibility`, `eligibilityContext` and `EligibilityContext` (Task 3); the columns (Task 1).
- Produces:
  ```ts
  export interface StoredEligibility { facts: EligibilityFacts | null; status: EligibilityStatus | null }
  export function eligibilityColumns(e: StoredEligibility): Prisma.ApplicationUpdateManyMutationInput;
  export async function updateTracker(id, userId, score, reportNum, company, date, insights?, eligibility?: StoredEligibility): Promise<boolean>;
  export async function rejudgeEligibility(userId: string, ctx: EligibilityContext): Promise<number>; // rows changed
  ```

- [ ] **Step 1: Write the failing tests** in `tests/tracker.test.ts`. Add `findMany` to the mocked `db.application`.
  - `"stores eligibility facts and status next to the insights"`: `updateTracker("app-1", "user-1", "3.8", 5, "Acme", "2026-06-16", undefined, { facts: F, status: "check" })` ⇒ `data` contains `eligibility: F, eligibilityStatus: "check"`.
  - `"clears old facts when a re-score has no eligibility section"`: `{ facts: null, status: null }` ⇒ `data.eligibility === Prisma.DbNull` and `data.eligibilityStatus === null`.
  - `"leaves eligibility alone when none is given"`: the existing call ⇒ `data` has no `eligibility` or `eligibilityStatus` key. The existing `toHaveBeenCalledWith` test keeps passing unchanged.
  - `"re-judges stored facts against a changed profile"`. `findMany` returns three rows:
    - a: facts with sponsorship NO plus quote, stored `"blocked"`
    - b: facts with minYears 5, stored `"check"`
    - c: `eligibility: { junk: 1 }`, stored `"ok"`

    Then `rejudgeEligibility("user-1", { need: "no_need", country: "United States" })`:
    - returns 1
    - `findMany` where is `{ userId: "user-1", eligibilityStatus: { not: null } }`
    - `updateMany` is called once with `{ where: { userId: "user-1", id: { in: ["a"] } }, data: { eligibilityStatus: "ok" } }`
    - row c is skipped
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/tracker.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement in `src/lib/tracker.ts`.**
  - `eligibilityColumns` returns `{ eligibility: facts ? (facts as unknown as Prisma.InputJsonValue) : Prisma.DbNull, eligibilityStatus: status }`.
  - `updateTracker` spreads it after `insightColumns` only when `eligibility !== undefined`.
  - `rejudgeEligibility` reads each row's facts with `readEligibilityFacts`, groups changed ids by new status, and runs one `updateMany` per status.

  Leave `insightColumns` and `scripts/backfill-evaluations.ts` unchanged.
- [ ] **Step 4: Wire `src/cli/evaluate.ts`.**
  - After the readiness check: `const eligibilityCtx = eligibilityContext(profileRec);`
  - After `const insights = parseEvaluation(evaluation);`:
    - `const facts = parseEligibility(evaluation, jdText);`
    - `const judgement = facts ? judgeEligibility(facts, eligibilityCtx) : null;`
    - log `${tag} 🛂 Eligibility: ${judgement ? judgement.status : "not stated"}`, adding ` — ${judgement.reasons[0].text}` when there is a reason.

    `jdText` is exactly the text the model saw: the pasted, cached or fetched description, capped at `MAX_JD_CHARS`.
  - Pass `evaluation: facts ? replaceEligibilitySection(evaluation, facts) : evaluation` to `writeReport`.
  - Pass `{ facts, status: judgement?.status ?? null }` as the 8th argument to `updateTracker`.
  - Add one line to the header comment: "--recheck also refreshes eligibility".
- [ ] **Step 5: Run the tests and see them pass**, then typecheck. Run: `npx vitest run tests/tracker.test.ts && npm run typecheck`. Expected: PASS, exit 0.
- [ ] **Step 6: Commit.**
  ```bash
  git add src/lib/tracker.ts src/cli/evaluate.ts tests/tracker.test.ts
  git commit -m "feat(eligibility): store verified facts and status when a job is scored"
  ```

### Task 6: Import USCIS H-1B employer data

**Files:**
- Create: `src/lib/sponsorship.ts`
- Create: `src/cli/sponsors-import.ts`
- Create: `tests/fixtures/uscis-yearly-2023.csv`
- Create: `tests/fixtures/uscis-hub-export.tsv`
- Modify: `package.json` (scripts `"sponsors:import": "tsx src/cli/sponsors-import.ts"` and `"sponsors:import:prod": "node dist/cli/sponsors-import.js"`)
- Modify: `.gitignore` (add `data/uscis/`)
- Test: `tests/sponsorship.test.ts` (new)

**Interfaces:**
- Consumes: `EmployerSponsorship` (Task 1).
- Produces:
  ```ts
  export interface EmployerYear {
    employerKey: string; employerName: string; fiscalYear: number;
    initialApprovals: number; continuingApprovals: number;
  }
  export function employerKey(name: string): string;
  export function parseDelimited(text: string, delimiter: "," | "\t"): string[][];
  export function readUscisRows(file: Buffer): EmployerYear[];   // throws "Unrecognised USCIS file: …"
  export async function importSponsorship(rows: EmployerYear[]): Promise<number>;
  ```

**File formats (checked 22 Dec 2026):**
- **The current hub export.** USCIS's hub page (https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub) covers FY2009 through FY2026 (Q4). The file comes only from the browser: "Crosstab View" → filters → "Download to Excel" → CSV. It is saved as `Employer Information.csv`, but it is UTF-16LE with a BOM and tab-separated. Its header, in order, is:
  1. `Line by line`
  2. `Fiscal Year   ` (with trailing spaces)
  3. `Employer (Petitioner) Name`
  4. `Tax ID`
  5. `Industry (NAICS) Code`
  6. `Petitioner City`
  7. `Petitioner State`
  8. `Petitioner Zip Code`
  9. `New Employment Approval`
  10. `New Employment Denial`
  11. `Continuation Approval`
  12. `Continuation Denial`
  13. `Change with Same Employer Approval`
  14. `Change with Same Employer Denial`
  15. `New Concurrent Approval`
  16. `New Concurrent Denial`
  17. `Change of Employer Approval`
  18. `Change of Employer Denial`
  19. `Amended Approval`
  20. `Amended Denial`

  Sources: the column definitions on https://www.uscis.gov/tools/reports-and-studies/h-1b-employer-data-hub/understanding-our-h-1b-employer-data-hub, and a published sample export at https://github.com/calvinlee326/h1b-sponsor-mcp (`data/h1b_employers.sample.csv`).
- **The archived yearly files.** These are https://www.uscis.gov/sites/default/files/document/data/h1b_datahubexport-<YYYY>.csv for 2009–2023, listed on https://www.uscis.gov/archive/h-1b-employer-data-hub-files. They are UTF-8, comma-separated, with quoted names. The header, downloaded and verified, is:
  ```
  "Fiscal Year",Employer,"Initial Approval","Initial Denial","Continuing Approval","Continuing Denial",NAICS,"Tax ID",State,City,ZIP
  ```
- Both formats have many rows per employer, one per tax ID and address. They also have rows with a blank employer, and spelling variants such as `AMAZON.COM SERVICES LLC` and `AMAZON COM SERVICES LLC`.

- [ ] **Step 1: Write the fixtures.**
  - `tests/fixtures/uscis-yearly-2023.csv`, verbatim:
    ```
    "Fiscal Year",Employer,"Initial Approval","Initial Denial","Continuing Approval","Continuing Denial",NAICS,"Tax ID",State,City,ZIP
    2023,"AMAZON.COM SERVICES LLC",120,3,900,10,45,4587,WA,SEATTLE,98109
    2023,"AMAZON COM SERVICES LLC",20,0,100,1,45,4687,VA,ARLINGTON,22202
    2023,"22 MILES DIGITAL SIGNAGE, INC",1,0,0,0,54,6697,GA,NORCROSS,30092
    2023,"STRIPE, INC.",30,0,40,0,54,1234,CA,"SOUTH SAN FRANCISCO",94080
    2022,"STRIPE INC",25,0,35,0,54,1234,CA,"SOUTH SAN FRANCISCO",94080
    2023,,1,0,0,0,51,8070,DE,WILMINGTON,19801
    ```
  - `tests/fixtures/uscis-hub-export.tsv` holds the 20-column header above. Write it as UTF-8 with real tab characters; the test re-encodes it. It has these rows, giving the 12 numeric cells as New Employment A/D, Continuation A/D, Change with Same Employer A/D, New Concurrent A/D, Change of Employer A/D, Amended A/D:

    | Line | FY | Employer | Tax ID | NAICS | City | State | Zip | Numeric cells |
    |---|---|---|---|---|---|---|---|---|
    | 1 | 2025 | STRIPE, INC. | 1234 | 54 - Professional, Scientific, and Technical Services | SOUTH SAN FRANCISCO | CA | 94080 | 90 2 50 0 5 0 10 0 30 1 10 0 |
    | 2 | 2025 | STRIPE INC | 1234 | 54 - Professional, Scientific, and Technical Services | SEATTLE | WA | 98101 | 30 0 1,200 0 0 0 10 0 0 0 0 0 |
    | 3 | 2024 | STRIPE INC | 1234 | 54 - Professional, Scientific, and Technical Services | SOUTH SAN FRANCISCO | CA | 94080 | 80 0 40 0 0 0 0 0 20 0 0 0 |
    | 4 | 2025 | 0 AGE MEDICAL SPA LLC | 0132 | 81 - Other Services (except Public Administration) | KATY | TX | 77494 | 1 0 0 0 0 0 0 0 0 0 0 0 |
    | 5 | 2025 | *(blank)* | 9999 | 99 | | | | 3 0 0 0 0 0 0 0 0 0 0 0 |

    The `1,200` cell guards against thousands separators.
- [ ] **Step 2: Write the failing tests.** Mock `../src/lib/db.js` with `$executeRaw`.
  - `"normalises employer names"` as an `it.each` over:
    - `"Stripe, Inc."` and `"STRIPE INC"` → `"stripe"`
    - `"Amazon.com Services LLC"` and `"AMAZON COM SERVICES LLC"` → `"amazon com services"`
    - `"Acme Holdings Corp."` → `"acme holdings"`
    - `"Foo Co., Ltd."` → `"foo"`
    - `"Widgets L.L.C."` → `"widgets"`
    - `"The Trade Desk, Inc."` → `"trade desk"`
    - `"1-800-FLOWERS.COM, INC."` → `"1 800 flowers com"`
    - `"Ltd"` → `"ltd"` (never empty)
  - `"reads quoted fields, doubled quotes and CRLF"`: `parseDelimited('a,"b, c","say ""hi"""\r\n1,2,3\r\n', ",")` toEqual `[["a", "b, c", 'say "hi"'], ["1", "2", "3"]]`.
  - `"reads the yearly file and sums an employer's rows per year"`: `readUscisRows(readFileSync(yearly))`:
    - has length 4
    - contains `{ employerKey: "amazon com services", employerName: "AMAZON.COM SERVICES LLC", fiscalYear: 2023, initialApprovals: 140, continuingApprovals: 1000 }`. The name comes from the row with the most approvals.
    - contains `{ employerKey: "stripe", fiscalYear: 2022, initialApprovals: 25, continuingApprovals: 35, … }`
    - contains `{ employerKey: "22 miles digital signage", … initialApprovals: 1 }`
  - `"reads the hub export: UTF-16, tabs, padded headers and thousands separators"`. Build the input as `Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tsv, "utf16le")])`. Expect:
    - length 3
    - `{ employerKey: "stripe", employerName: "STRIPE INC", fiscalYear: 2025, initialApprovals: 140, continuingApprovals: 1295 }`
    - `{ employerKey: "stripe", fiscalYear: 2024, initialApprovals: 80, continuingApprovals: 60, … }`
    - the blank-employer row skipped
  - `"reads the yearly file with Windows line endings"`: the yearly fixture with `\n` → `\r\n` ⇒ the same result as without.
  - `"refuses a file it doesn't recognise"`: `Buffer.from("name,count\nx,1\n")` ⇒ throws `/Unrecognised USCIS file/`.
  - `"saves in batches and replaces a year's figures on re-import"`: 2,500 rows ⇒ `$executeRaw` is called 3 times. The joined SQL contains `ON CONFLICT ("employerKey", "fiscalYear") DO UPDATE SET` and `"initialApprovals" = EXCLUDED."initialApprovals"`. Returns the summed counts.
- [ ] **Step 3: Run and see them fail.** Run: `npx vitest run tests/sponsorship.test.ts`. Expected: FAIL, cannot resolve `../src/lib/sponsorship.js`.
- [ ] **Step 4: Implement `src/lib/sponsorship.ts`.**
  - **`employerKey`.**
    1. NFKC, lowercase.
    2. Turn `l.l.c` / `l l c` into `llc`, and the same for `llp`.
    3. Replace every non-`[a-z0-9]` run with a space, and collapse.
    4. Drop a leading `the`.
    5. Repeatedly drop a trailing token from `inc incorporated llc llp lp ltd limited corp corporation co company plc pllc pc gmbh ag sa bv nv pvt private`.
    6. If nothing is left, return the step-3 string.
  - **Decoding.** BOM `FF FE` ⇒ `utf16le`, BOM `FE FF` ⇒ `new TextDecoder("utf-16be")`, BOM `EF BB BF` ⇒ utf8 without the BOM, else utf8. The delimiter is a tab when the first line contains one, else a comma.
  - **Headers** are matched after trimming, lowercasing and collapsing spaces:
    - Hub format needs `fiscal year`, `employer (petitioner) name` and the six `… approval` columns.
    - Yearly format needs `fiscal year`, `employer`, `/^initial approvals?$/` and `/^continuing approvals?$/`.
    - If neither matches, throw `Unrecognised USCIS file: expected the H-1B Employer Data Hub export ("Fiscal Year", "Employer (Petitioner) Name", "New Employment Approval", …) or a yearly file ("Fiscal Year", "Employer", "Initial Approval", "Continuing Approval", …).`
  - **Rows.**
    - Counts strip `,` and spaces. An empty or non-numeric count is 0.
    - Skip a row with a blank employer or a fiscal year that isn't 4 digits.
    - Sum per `employerKey|fiscalYear`. `employerName` is the raw name of the contributing row with the most `initial + continuing`; on a tie, the first seen.
  - **`importSponsorship`.** Upsert in chunks of 1000 with `INSERT … ON CONFLICT ("employerKey", "fiscalYear") DO UPDATE SET` `employerName`, `initialApprovals` and `continuingApprovals` = `EXCLUDED.*`. Follow `upsertPostings` in `src/lib/postings.ts`.
- [ ] **Step 5: Write `src/cli/sponsors-import.ts`.**
  - Usage: `npm run sponsors:import -- <file> [--dry-run]`. With no file, print the usage and exit 1.
  - Log `📥 {rows} employer-years from {file} (FY{min}–FY{max})`.
  - On `--dry-run`, stop there. Otherwise log `✅ Saved {n} employer-years`.
  - Use `closeDb` and the fatal handler as `src/cli/evaluate.ts` does.
  - Header comment: where to download each format, and to keep downloads in `data/uscis/` (git-ignored).
- [ ] **Step 6: Run the tests and see them pass,** then dry-run the CLI on a fixture. Run: `npx vitest run tests/sponsorship.test.ts && npm run sponsors:import -- tests/fixtures/uscis-yearly-2023.csv --dry-run`. Expected: PASS, then `📥 4 employer-years … (FY2022–FY2023)`, with no database write.
- [ ] **Step 7: Commit.**
  ```bash
  git add src/lib/sponsorship.ts src/cli/sponsors-import.ts tests/sponsorship.test.ts tests/fixtures package.json .gitignore
  git commit -m "feat(eligibility): import USCIS H-1B employer approvals"
  ```

### Task 7: Match companies to USCIS records

**Files:**
- Modify: `src/lib/sponsorship.ts` (add `sponsorHistoryFor` and `sponsorHistoryLine`)
- Modify: `src/cli/portals.ts` (`--employer-name` on `add` and `update`; show it in `list`; usage text)
- Test: `tests/sponsorship.test.ts`

**Interfaces:**
- Consumes: `employerKey` (Task 6); `Portal.employerName` (Task 1).
- Produces:
  ```ts
  export interface SponsorHistory { employerName: string; fiscalYear: number; initialApprovals: number; continuingApprovals: number }
  export async function sponsorHistoryFor(companies: string[]): Promise<Map<string, SponsorHistory>>; // keyed by the company string given
  export function sponsorHistoryLine(h: SponsorHistory): string;
  ```

- [ ] **Step 1: Write the failing tests.** Add `portal.findMany` and `employerSponsorship.findMany` to the db mock.
  - `"matches through the portal's employer name first"`. Portals are `[{ name: "Amazon", employerName: "Amazon.com Services LLC" }]`; sponsorship rows hold `amazon com services` for 2025 (initial 140) and 2024. Expect:
    - `(await sponsorHistoryFor(["Amazon"])).get("Amazon")` has `fiscalYear` 2025 and `initialApprovals` 140
    - the `employerSponsorship.findMany` where is `{ employerKey: { in: ["amazon com services"] } }`
  - `"falls back to the company name"`: no portal, company `"Stripe, Inc."` ⇒ looks up `"stripe"`.
  - `"uses each employer's latest year"`: rows for 2023 and 2025 in either order ⇒ 2025.
  - `"skips the database for an empty page"`: `sponsorHistoryFor([])` ⇒ empty map, with no `findMany` calls.
  - `"words the USCIS line"`:
    - 140 / 2025 ⇒ `"This company got 140 new H-1B approvals in FY2025 (USCIS, whole company — not this role)"`
    - 1 ⇒ `"…got 1 new H-1B approval in FY…"`
    - 0 ⇒ `"…got no new H-1B approvals in FY…"`
    - 1234 ⇒ `"1,234"`
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/sponsorship.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - `sponsorHistoryFor` dedupes the companies, then reads `db.portal.findMany({ where: { name: { in } }, select: { name: true, employerName: true } })`.
  - The key is `employerKey(portal?.employerName || company)`.
  - One `employerSponsorship.findMany` with `orderBy: { fiscalYear: "desc" }`, keeping the first row per key.
  - Numbers use `toLocaleString("en-US")`.
- [ ] **Step 4: Extend the portals CLI.**
  - `add … [--employer-name X]` and `update … [--employer-name X]`. An empty value clears it to null.
  - `list` appends `  (USCIS: X)` when the name is set.
  - Add both to the usage text.
- [ ] **Step 5: Run the tests and see them pass,** then typecheck. Run: `npx vitest run tests/sponsorship.test.ts && npm run typecheck`. Expected: PASS, exit 0.
- [ ] **Step 6: Commit.**
  ```bash
  git add src/lib/sponsorship.ts src/cli/portals.ts tests/sponsorship.test.ts
  git commit -m "feat(eligibility): look up a company's USCIS H-1B record through its portal's legal name"
  ```

### Task 8: Return eligibility with each application

**Files:**
- Modify: `web/lib/types.ts` (`Application`, plus the new view types)
- Create: `web/lib/eligibility-view.ts`
- Modify: `web/lib/tracker.ts` (`ReadApplicationsOptions`, `readApplications`)
- Modify: `web/app/api/applications/route.ts` (`GET`)
- Modify: `web/app/api/profile/route.ts` (`PATCH`)
- Test: `tests/web-eligibility.test.ts` (new), `tests/web-tracker.test.ts`

**Interfaces:**
- Consumes:
  - `readEligibilityFacts` (Task 2)
  - `judgeEligibility`, `eligibilityContext` and `EligibilityContext` (Task 3)
  - `rejudgeEligibility` (Task 5)
  - `sponsorHistoryFor`, `sponsorHistoryLine` and `SponsorHistory` (Task 7)
- Produces:
  ```ts
  // web/lib/types.ts
  export interface EligibilityReasonView { level: "blocked" | "check"; text: string; quote: string | null }
  export interface EligibilityView {
    status: "ok" | "check" | "blocked" | null;  // null: not checked yet (scored before this feature)
    reasons: EligibilityReasonView[];
    sponsorHistory: string | null;              // USCIS line; only for users who need sponsorship
  }
  // Application gains: eligibility: EligibilityView | null;

  // web/lib/eligibility-view.ts
  export function toEligibilityView(stored: unknown, ctx: EligibilityContext, sponsor: SponsorHistory | null): EligibilityView | null;
  export async function loadEligibilityContext(
    userId: string,
    read?: (userId: string) => Promise<Profile | null>,   // defaults to getProfile
  ): Promise<EligibilityContext>;
  // web/lib/tracker.ts: ReadApplicationsOptions gains eligibility?: EligibilityContext
  ```

- [ ] **Step 1: Write the failing tests.**
  - `tests/web-eligibility.test.ts`. Mock `../src/lib/db.js` and `../src/lib/profile-store.js` so importing doesn't reach AWS or Postgres.
    - `"judges stored facts against the current profile"`:
      - facts with sponsorship NO plus quote Q, ctx `needs` ⇒ `{ status: "blocked", reasons: [{ level: "blocked", text: "Can't sponsor visas", quote: Q }], sponsorHistory: null }`
      - the same facts with ctx `no_need` ⇒ `status: "ok"`, `reasons: []`
    - `"adds the USCIS line only for users who need sponsorship"`:
      - sponsor S with `needs` ⇒ `sponsorHistory === sponsorHistoryLine(S)`
      - with `no_need` ⇒ `null`
    - `"shows the USCIS line before the job has eligibility facts"`: stored `null`, `needs`, S ⇒ `{ status: null, reasons: [], sponsorHistory: line }`.
    - `"returns null when there's nothing to say"`: stored `null`, no sponsor ⇒ `null`. Stored `{ junk: 1 }` ⇒ treated as no facts.
    - `"loads the list even when the profile can't be read"`: `loadEligibilityContext("u", () => Promise.reject(new Error("dynamo down")))` ⇒ `{ need: "unknown", country: "" }`.
  - `tests/web-tracker.test.ts`. Add `application.findMany`, and `posting.findMany` (resolving `[]`, for Feature 1's lookup) to the db mock, and mock `../src/lib/sponsorship.js` with `sponsorHistoryFor` and the real `sponsorHistoryLine`.
    - `"returns eligibility with each job and looks up USCIS once per page"`: two rows (Stripe with facts, Acme without) and `{ eligibility: { need: "needs", country: "India" } }`. Expect:
      - `sponsorHistoryFor` called once with `["Stripe", "Acme"]`
      - each `application.eligibility` matches `toEligibilityView(...)` for its row
    - `"doesn't look up USCIS for users who don't need sponsorship"`: `no_need` ⇒ `sponsorHistoryFor` is not called.
    - `"still lists jobs when the USCIS lookup fails"`: `sponsorHistoryFor` rejects ⇒ both rows are returned, with `sponsorHistory: null`.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/web-eligibility.test.ts tests/web-tracker.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - **`toEligibilityView`:** `readEligibilityFacts(stored)`, then `judgeEligibility` when facts exist. Drop `kind` from the reasons. Add the sponsor line only when `ctx.need === "needs"`.
  - **`readApplications`:** default the context to `{ need: "unknown", country: "" }`. When `need === "needs"`, call `sponsorHistoryFor(pageRows.map(r => r.company)).catch(() => new Map())` once. Set `eligibility` on every mapped row.
  - **`GET /api/applications`:** `const eligibility = await loadEligibilityContext(userId);`, then pass it to `readApplications`.
  - **`PATCH /api/profile`:** after the profile is saved and re-read, when `body.profile` was sent, run `await rejudgeEligibility(userId, eligibilityContext(profile)).catch(() => {})`. A failure here must not fail the save.
- [ ] **Step 4: Run the tests and see them pass,** then type-check web. Run: `npx vitest run tests/web-eligibility.test.ts tests/web-tracker.test.ts && (cd web && npx tsc --noEmit)`. Expected: PASS, exit 0. Fix any place that builds `Application` objects by hand by adding `eligibility: null`.
- [ ] **Step 5: Commit.**
  ```bash
  git add web/lib/types.ts web/lib/eligibility-view.ts web/lib/tracker.ts web/app/api/applications/route.ts web/app/api/profile/route.ts tests/web-eligibility.test.ts tests/web-tracker.test.ts
  git commit -m "feat(eligibility): return eligibility and USCIS history with each job; re-judge on profile save"
  ```

### Task 9: Show it on the dashboard

**Files:**
- Modify: `web/lib/eligibility-view.ts` (add `isBlocked` and `blockedLast`)
- Modify: `web/components/application-detail.tsx` (add `EligibilitySummary`; extend `hasAnything` in `ApplicationInsights`)
- Modify: `web/components/dashboard.tsx` (`DashboardInner` state and filter/sort; the controls row; `AppRow` verdict cell)
- Test: `tests/web-eligibility.test.ts`
- No change: `web/components/report-modal.tsx`. The stored report's eligibility section already holds only verified quotes, as bullets (Task 5), so it renders as a list.

**Interfaces:**
- Consumes: `Application.eligibility` and `EligibilityView` (Task 8).
- Produces:
  ```ts
  export function isBlocked(app: Pick<Application, "eligibility">): boolean;
  export function blockedLast(a: Pick<Application, "eligibility">, b: Pick<Application, "eligibility">): number; // 0 unless exactly one is blocked
  ```

- [ ] **Step 1: Write the failing tests.**
  - `"spots blocked jobs"`: `isBlocked({ eligibility: { status: "blocked", … } })` ⇒ true. Status `"check"`, `null`, or `eligibility: null` ⇒ false.
  - `"moves blocked jobs below the rest without reordering others"`: `[blocked, ok, check].sort(blockedLast)` ⇒ `[ok, check, blocked]`.
- [ ] **Step 2: Run and see them fail.** Run: `npx vitest run tests/web-eligibility.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the helpers,** then build the UI.
  - **`EligibilitySummary({ view })`,** rendered in `ApplicationInsights` straight after the verdict line. `hasAnything` also counts `app.eligibility`.
    - Each blocked reason: a `ShieldX` icon (`text-ctp-red`), the text in `font-medium`, then ` — “{quote}”` in muted italic when there is a quote.
    - Check reasons under a `ShieldAlert` icon (`text-ctp-yellow`): one line each, the text, then the quote in muted smaller text.
    - Status `"ok"`: a `ShieldCheck` icon (muted) and "Nothing in the posting rules you out."
    - Status `null`: no shield line.
    - `sponsorHistory`, when present: a `Landmark` icon (muted) and the line.
  - **Dashboard filter and sort.**
    - Add `const [hideBlocked, setHideBlocked] = React.useState(false)`.
    - After Feature 2, the `filtered` memo returns `{ rows, hiddenStale }`. When `hideBlocked` is on, drop `isBlocked(a)` rows alongside the tab and search filters, before Feature 2's stale filter. Add `hideBlocked` to the memo's deps.
    - In the sort, apply `blockedLast` after the group-priority check and before `byMode`, whose score case is Feature 2's `byScoreThenTrust`.
  - **The toggle.** After Feature 2's "Hide likely-stale listings", a `<Button variant={hideBlocked ? "default" : "outline"} size="sm" aria-pressed={hideBlocked}>` with a `ShieldX` icon and "Hide jobs I can't get". Feature 2's toggle already uses `EyeOff`.
  - **The verdict cell.** In `AppRow`, under `RecommendationBadge`, when `isBlocked(app)`, add `<span className="mt-0.5 block text-xs text-ctp-red">{first blocked reason's text}</span>`. Keep `AppRow` memoised.
- [ ] **Step 4: Run the tests and see them pass,** then lint and typecheck web. Run: `npx vitest run tests/web-eligibility.test.ts && (cd web && npm run lint && npx tsc --noEmit)`. Expected: PASS, exit 0.
- [ ] **Step 5: Check it in the running app.**
  - Use the **local** stack and a throwaway user. In the local database only, give three scored rows these `eligibility` facts: sponsorship NO with a quote; minYears 8; all quiet.
  - Set the user's visa status to "F-1 OPT" in the profile page. Then check:
    - (a) the first row's verdict cell says "Can't sponsor visas", and the row sorts below the others
    - (b) expanding it shows the line with its quote; the second row shows "Asks for 8+ years"; the third shows "Nothing in the posting rules you out."
    - (c) "Hide jobs I can't get" hides only the first row
    - (d) after `npm run sponsors:import -- tests/fixtures/uscis-hub-export.tsv` into the local DB, a row whose company is "Stripe" shows "This company got 140 new H-1B approvals in FY2025 (USCIS, whole company — not this role)". The UTF-8 fixture imports as is: decoding falls back to UTF-8 and the tab delimiter is detected.
    - (e) changing the visa status to "US Citizen" makes the first row's line disappear on reload, and its stored `eligibilityStatus` becomes `ok`
  - Don't start scoring or scan runs. Delete the throwaway rows afterwards.
- [ ] **Step 6: Run all the checks.** Run: `npm run format:check && npm run lint && npm run typecheck && npm run test && (cd web && npm run lint && npx tsc --noEmit)`. Expected: all exit 0.
- [ ] **Step 7: Commit.**
  ```bash
  git add web/lib/eligibility-view.ts web/components/application-detail.tsx web/components/dashboard.tsx tests/web-eligibility.test.ts
  git commit -m "feat(dashboard): show eligibility with its quote, USCIS history and a hide-blocked filter"
  ```

---

## Self-review

- **Coverage of the design's Feature 3:**

  | Design item | Task |
  |---|---|
  | Prompt section in the same call | 4 |
  | `parseEligibility` and the quote check | 2 |
  | `sponsorshipNeed` | 3 |
  | `judgeEligibility` rules | 3 |
  | The SKIP rule kept | 4 |
  | Written at evaluate time next to the insight columns | 5 |
  | `--recheck` refreshes, with no forced backfill | 5 |
  | `sponsors:import` | 6 |
  | `Portal.employerName` matching | 7 |
  | USCIS line only for "needs", never changing status | 7, 8 |
  | One line plus quote, "check" items | 8, 9 |
  | "Hide jobs I can't get", with blocked rows sorting last | 9 |

  "Done when":
  - New scores carry facts and a status (Task 5).
  - An unverifiable quote never produces "blocked" (Task 3's named test).
  - The filter works (Task 9).
  - Import and display work for the latest fiscal year (Tasks 6, 7 and 9, step 5d).
- **Type consistency.**
  - `EligibilityFacts`, `EligibilityContext`, `EligibilityStatus` and `SponsorHistory` are defined once in `src/lib` and reused.
  - The web `EligibilityView` is a separate display type built only by `toEligibilityView`.
  - `updateTracker`'s new 8th parameter is optional, so `scripts/backfill-evaluations.ts` and existing tests are unaffected.
- **Review Focus coverage.**
  - 1 and 2: Task 2. 2 also has Task 3's named test.
  - 3: Task 3.
  - 4: Tasks 5 (`rejudgeEligibility`) and 8 (read-time judging).
  - 5: Task 8 (`loadEligibilityContext`).
- **Open for the owner:**
  - "Indian citizen" is read as unknown rather than "needs".
  - `Portal.employerName` holds one legal entity, so Amazon's figures cover only the entity named.
  - The filter starts off.
  - Loading USCIS data into production is a manual operator step (`npm run sponsors:import:prod -- <file>` with production database access).
