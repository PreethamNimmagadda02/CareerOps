# Money, Dates and Résumés Implementation Plan (Works anywhere, Part 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Salary is stored as amounts, a currency and a period, and shown the way the user's country writes money. Every date the app shows reads "9 Dec 2026" in the user's own time zone. Tailored résumé PDFs print on the job's country's paper, with the phone number and a Languages line. The truth check reads Indian and European number styles. The AI's pay estimate uses the job's currency, its ISO code and that country's pay sources.

**Architecture:**

- Four new pure modules. None does I/O or uses a Node-only API, so client components can import them:
  - `src/lib/geo/locale-data.ts`: the currency and paper size of every ISO country, the money locale, a currency-code check and the extra ways people write currencies.
  - `src/lib/money.ts`: `parseSalary`, `formatMoney`, `formatAmount`, `formatSalary` and `mentionsMoney`.
  - `src/lib/dates.ts`: `formatDay`, `isoDay`, `calendarDaysAgo`, the time-zone check and the `tz` cookie format.
  - `src/lib/user-locale.ts`: a profile's country code, currency, time zone and structured salary.
- `src/lib/world-words.ts` gains the multilingual money words (pay periods, scales, range and "up to" words) and the US/UK spelling pairs.
- Wiring:
  - Dates: `text.ts` (`today`), `trust.ts`, `web/lib/trust-view.ts`, `web/lib/alerts-view.ts`, `user-match.ts`, `evaluate-run.ts`, the dashboard components, the profile page and the add-job route.
  - A `TimeZoneCookie` client component in the root layout.
  - A salary editor shared by onboarding and the profile page.
  - `cv-render.ts` and `tailor-run.ts` for paper, phone and languages.
  - `tailor.ts` for the number check; `tailor-prompt.ts`, `prompt.ts`, `evaluation.ts` and `modes/` for the AI.

**Tech Stack:**

- TypeScript (ESM, NodeNext). Node 22 with ICU 77.1 locally; Node 20 in CI (`.github/workflows/ci.yml`).
- `Intl`: `NumberFormat`, `DateTimeFormat`, `DisplayNames` and `supportedValuesOf`.
- vitest.
- Next.js 15 (`web/`).

**Spec:** `docs/superpowers/specs/2026-12-23-location-agnostic-design.md`: "Rules every part follows", "Anti-goals" and "Part 3 — Money, dates and résumé conventions".

**Before you start:**

- Part 1 must be complete on this branch. Check with `grep -n "export function placeInfo" src/lib/geo/places.ts` and `grep -n "export function countryFromName" src/lib/geo/countries.ts`. If either is missing, stop and report: Task 7 needs `placeInfo`, and Tasks 1, 4 and 9 need `countries.ts`.
- Part 2 may or may not have landed. It edits the same blocks of `web/components/profile-view.tsx` (Work section), `web/components/onboarding/onboarding-flow.tsx` (`WorkPrefsCard`), `src/lib/prompt.ts` and `src/lib/evaluate-run.ts`. Each step that touches them says what to keep.
- Ledger: `.superpowers/sdd/2026-12-23-03-money-dates-resumes/progress.md`, like Part 1's. It is gitignored.

---

## Rulings (where the spec is silent, ambiguous or contradicts itself)

1. **One date style, with the year, wherever a date is shown: "9 Dec 2026".**
   - Day, then a fixed English month abbreviation, then the year. ICU's own en-GB style writes September as "Sept", so the month names are a fixed list.
   - Two existing assertions change on purpose. `tests/trust.test.ts`: "Posted 6 Nov" → "Posted 6 Nov 2026". `tests/alerts-view.test.ts`: "found 22 Nov" → "found 22 Nov 2026".
   - Stored days stay ISO `YYYY-MM-DD`. Report files, their names and the report's "**Date:**" line stay as they are, because `tests/__snapshots__/evaluate-cli.characterisation.test.ts.snap` pins them.
2. **No zone means UTC.**
   - Server, worker and test code that passes no zone behaves exactly as today.
   - Client components pass `localTimeZone()`. Every date they show renders only after a client-side fetch (dashboard, "New for you" and profile), so the server never renders a different text (no hydration mismatch).
3. **Where the zone comes from.**
   - Browser components: `localTimeZone()`.
   - The one server route that stamps a day (`POST /api/applications`, a job added by hand): the `tz` cookie, read from the request's `cookie` header, else UTC.
     - It reads the header, not `next/headers`, because CI installs only the root packages and the route tests can't load `next/headers`.
     - The spec's profile fallback is left out of this route. Sign-in needs cookies, so a signed-in browser accepts them, and the root layout sets `tz` on the first page load, before the add-job dialog can open. A profile read on every add would buy nothing.
   - Workers (scan matching and evaluate): the profile's time zone, else UTC.
   - Onboarding fills a blank profile time zone with the browser's. The profile editor prefills a blank one.
4. **Calendar days only for the listing labels ("today", "yesterday", "N days ago").** These stay elapsed time:
   - the trust age rule (`ageInDays` and the stored "Listed for …" reasons);
   - `foundAgo`'s minutes, hours and days. `foundAgo` uses the zone only for its date from 30 days on.
5. **The user's country is one ISO code read from `profile.location.country`, and nothing else.**
   - No guess from the city field or `candidate.location`.
   - When Part 2 has landed, it is Part 2's lenient `homeCountries(country)` (in `src/lib/work-rights.ts`) when that gives exactly one code. Before Part 2, it is `countryFromName(country)`, else the single country `placeInfo` finds when the text isn't remote.
   - None, several ("US/Canada") or a placeholder ("Remote", "N/A") gives `null`.
   - This keeps "no location → A4", reads "Bengaluru, India" as IN, and never picks one currency for two countries.
6. **Paper size.**
   - `paperFormat` takes an ISO code, in any case. Mexico, the Philippines and the other CLDR Letter countries now print on Letter. The `paperFormat` describe in `tests/cv-render.test.ts` is rewritten for codes.
   - `jobPaperFormat(jobLocation, userCountry)`:
     - When every country `placeInfo` finds in the job's location uses the same paper, it uses that paper.
     - When there is none, or a mix such as "London, UK; New York, NY", it uses the user's country's paper.
   - `renderCvHtml` gets an optional fifth argument, `paper`. The fourth stays `template`, so no existing call changes.
   - `runRenderCv` gets an optional dep, `loadJobLocation`. If it fails, the run goes on with the user's paper and logs only the error's name.
7. **Phone and languages on the résumé.**
   - The phone is plain text after the email, with no `tel:` link.
   - Languages are one line in a last section after Skills: "English (Native) · German (B2)".
   - The source is `candidate.languages` (Part 2's field, read defensively), else the CV's `languages`.
   - The section is removed when empty, so today's section counts hold.
8. **How `parseSalary` reads currencies.**
   - **Period:** set only when the text states one.
   - **ISO codes** count only in capitals.
   - **Marks that are only letters** ("kr", "Rs", "RM", "zł", "lei") count only right next to an amount.
     - Single-letter marks are ignored, except a capital "R" (rand) right before an amount. "Q3" is not quetzals, and "30L" is lakh.
   - **A mark several currencies share** ("$", "kr", "Rs") resolves in this order:
     1. the default currency, when it is one of them;
     2. else the currency whose English Intl symbol is that mark ("$" → USD, "£" → GBP, "¥" → JPY, "₩" → KRW);
     3. else none.
   - **No mark at all:** the default currency.
   - **Scales:** "mil" is a thousand (Spanish and Portuguese), not English slang for a million.
9. **Structured salary.**
   - `min_amount` and `max_amount` are the target range. `minimum` stays free text.
   - When the editor opens on a profile with no amounts, it reads the old `target_range` once to fill the boxes. Nothing is backfilled.
   - The old text stays as the "Salary note".
   - Saving also writes the currency code into the old free-text `currency`, so every reader agrees.
   - The amounts are shown in the user's country's money style.
10. **The number check compares numbers as written, never by value across scales.** Prompt rule 4 forbids converting, so "€2M" against "€2,000,000" stays a flag, as today. What changes is how digits are read:
    - Apostrophes, and no-break, narrow no-break and thin spaces, are grouping between digits. They are mapped to `'` only in the text the number check reads.
    - With both "." and "," in a number, the last one is the decimal mark.
    - **Commas only:** two or more commas, or one comma followed by exactly three digits, are grouping ("1,20,000", "10,000"). Otherwise the comma is the decimal mark: "2,5" → 2.5. Today "2,5" reads as 25, which can pass a false number.
    - **Dots only:** two or more dots with three-digit groups are grouping ("1.200.000"). One dot followed by exactly three digits is read both ways ("70.000" is 70.000 and 70000).
    - A plain space never joins digits ("Led 5 100-person teams" stays two numbers).
    - **New scales**, glued or spaced, with an optional trailing ".":
      - lakh, lakhs, lac, lacs and LPA (one scale, "lakh");
      - crore, crores and Cr (one scale, "crore");
      - Mio (= m);
      - Mrd (= b).
11. **English spelling follows the post.**
    - `englishVariant(jdText)` counts fixed US and UK spellings from a word table. The higher count wins; a tie (including none) keeps the CV's spelling.
    - A rule 15 is added after the fixed rules. The verifier already accepts respellings (Task 9 pins that).
12. **Placeholders.** Part 3 changes every country-specific placeholder except the visa and work-authorisation ones, which Part 2 rewrites: `profile-view.tsx` "US Citizen / H-1B…", and onboarding "e.g. Citizen, Needs sponsorship" and "e.g. Indian citizen; need sponsorship abroad".
13. **The app converts no currency.** The AI may give an approximate figure in the user's currency, marked "about". This follows the spec's non-goal.
14. **Number formatting stays en-US where the interface states a count**, for example "That's over 50,000 characters" in the applications route. The interface is English.
15. **The `tz` cookie.**
    - Format: `tz=<URI-encoded zone>; Path=/; Max-Age=31536000; SameSite=Lax`, plus `; Secure` on https.
    - Not HttpOnly: the browser writes it.
    - It holds only the zone name and is written only when it changes.
    - It joins the privacy page's cookie list (Task 5 Step 9).
16. **CI runs Node 20, whose ICU is older.**
    - `RECENT_CURRENCIES` (`XCG`, `ZWG`) are accepted as valid codes even where Intl lacks them.
    - Tests pin exact ICU strings only where they are long-stable (₹30,00,000, €70,000, $180,000, $60.50, R$15,000). Elsewhere they check substrings.
    - Bulgaria → EUR (euro from 1 Jan 2026) and Zimbabwe → ZWG are data choices.
17. **Formatting.**
    - `web/app/layout.tsx` fails Prettier at HEAD by one line. It gets a format-only commit before its real change.
    - `templates/cv-template.html`, `modes/pdf.md` and `modes/oferta.md` fail Prettier at HEAD and are outside `format:check`. They are hand-edited only.

## Global Constraints

From the spec's "Rules every part follows" and "Anti-goals" (verbatim):

- No new npm dependencies and nothing downloaded. Country, region and language names come from `Intl.DisplayNames` (full ICU is present: Node reports ICU 77.1). Anything Intl doesn't have (cities, regions, demonyms, currencies, paper sizes, subdivisions, multilingual words) is a typed data table in the repo.
- Unknown never blocks (see Anti-goals). Unknown resolves to today's behaviour or to "check".
- Matching text is folded the same way everywhere: Unicode NFKD, combining marks removed, lower case, "ß" → "ss", dashes and quotes normalised, spaces collapsed. Word boundaries are Unicode-aware; for Han, Hiragana, Katakana and Thai, which don't put spaces between words, no boundary is required.
- Interface copy is plain English, short, no jargon, same tone as today. Country names shown to users are the English names from Intl.
- Stored data stays backward compatible: old profiles, old eligibility facts and old postings keep working without a backfill. New profile fields are optional.
- Tests: vitest, test-first. No real LLM calls, no scan or evaluate CLIs, no worker. End-to-end tests use the isolated database guard in `tests/e2e/setup/isolated-db.ts`. Never `vitest -u`.
- Migrations: new Prisma migration folders only, applied to local test databases only. Never against production.
- Formatting: run Prettier on files you create or touch, except these files, which already fail Prettier at HEAD and are hand-edited only: `web/components/dashboard.tsx`, `web/components/profile-view.tsx`, `web/components/site-header.tsx`, `web/components/user-menu.tsx`, `web/app/api/profile/route.ts`, `web/lib/tracker.ts`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Blocking a job the user can actually get. When a country, a right or a quote can't be pinned down, the job is "check" at most, never "blocked".
- Hard-coding one country's rules in logic. Country knowledge lives in data tables in one place (`src/lib/geo/`) or comes from `Intl` (Node ships full ICU); logic reads it the same way for every country.
- Any regression for a US user: everything that works for them today keeps working (the existing tests stay green unless a test pinned US-only behaviour that this design deliberately changes, and then the change is named in the commit).
- A network call per job location (no bulk geocoding).

Plan-wide:

- **Your limits.** Test-first. No real LLM calls. Never run the scan, evaluate, tailor or render-cv CLIs, and never run the worker. Never `vitest -u`. No new npm dependencies and nothing downloaded.
- **No migration.** Profiles live in DynamoDB (`removeUndefinedValues: true`), and `Application.location` already exists.
- **Hand-edit only.** Besides the spec's list, these files fail Prettier at HEAD: `web/components/onboarding/onboarding-flow.tsx`, `web/app/login/page.tsx`, `templates/cv-template.html`, `modes/pdf.md` and `modes/oferta.md`. Change only the lines a step names.
- **Imports.**
  - Root `src/` imports use `.js` suffixes.
  - `web/` imports `src/lib` by relative path without a suffix, for example `../../src/lib/dates`.
  - New imports in `web/app/api/**` routes and in `web/lib/*` helpers that tests load use relative `src/lib` paths, not `@/…`. vitest doesn't resolve `@/`, and the existing route tests mock only the `@/` modules they list.
  - `src/lib/user-locale.ts` imports profile types with `import type` only, so the web bundle never pulls in DynamoDB.
- **The deliberately changed existing tests** (name each in its commit body):
  - `tests/trust.test.ts`: "Posted 6 Nov" → "Posted 6 Nov 2026" (Task 3, Ruling 1).
  - `tests/alerts-view.test.ts`: "found 22 Nov" → "found 22 Nov 2026" (Task 3, Ruling 1).
  - `tests/cv-render.test.ts`: `describe("paperFormat")` is rewritten for ISO codes. Mexico now prints on Letter, and a country name now gives A4 (Task 7, Ruling 6).
  - `tests/render-cv-cli.test.ts`: the hoisted stand-ins and the `tailored-resume-store` mock gain `getApplicationLocation`. This changes only the mock's shape (Task 7).
  - No other existing assertion changes. Nothing under `tests/__snapshots__/` changes.
- **Logs** carry ids, counts and error names only. Never a location, a salary or a time zone.
- **Checks.** Before each commit, all of these exit 0:
  ```
  npm run format:check && npm run lint && npm run typecheck && npm run test && (cd web && npm run lint && npx tsc --noEmit)
  ```
  Also run `npx prettier --check` on every `web/` file the task touched that isn't hand-edit only.
- **Commits.** Run them as separate commands, and never pipe `git commit` into `tail` or `head`:
  ```bash
  git commit -q -m "<subject>" -m "<body, if any>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

## Review Focus

1. **Salary text typed every way, old and new.** Examples: "₹45–55 LPA or €75k", "kr 600 000", "2,5 Mio. € pro Jahr", "R600 000 per year", "Q3 bonus 10,000", "Competitive + 10% bonus", "$150,000 - 200k". Results:
   - A wrong currency never appears. When the mark is ambiguous and the user's currency isn't among its currencies, there is none.
   - Saving an old profile without touching the salary keeps its text.
   - Tests: Tasks 2 and 6.
2. **Hostile or broken time zones and cookies.** Examples: `tz=Mars%2FBase`, `tz=%E0%A4%A`, a 100-character value, "Europe/Berlin " and a missing cookie. Each falls back to UTC, never throws and is never logged. Tests: Tasks 3 and 5.
3. **Midnight and daylight saving.** Examples:
   - A post 40 minutes old that is "yesterday" in Kolkata and "today" in UTC.
   - New York's spring-forward night.
   - Kathmandu's +5:45 at New Year.
   - Auckland stamping tomorrow's date.
   - Tests: Tasks 3 and 4.
4. **Job locations with several countries, regions or none.** Examples: "London, UK; New York, NY", "Remote (EMEA)", "Remote", "", and a location read that throws. Results:
   - Paper is the job's only when its countries agree.
   - A US user's PDF stays Letter whenever the job doesn't decide.
   - Tests: Task 7.
5. **Foreign number styles in the truth check.**
   - No new false pass: "2,5" against "25".
   - No new false flag for a US-written CV: "10,000", "$1.2M" and "10 M+" all keep today's results.
   - Lakh and crore are never confused.
   - Tests: Task 8, plus the unchanged number tests in `tests/tailor.test.ts`.

---

### Task 1: Currency and paper size for every country

**Files:**

- Create: `src/lib/geo/locale-data.ts`
- Test: `tests/geo-locale-data.test.ts` (new)

**Interfaces:**

- Consumes: `COUNTRY_CODES` from `src/lib/geo/countries.ts` (Part 1), and `foldText` (tests only).
- Produces:

  ```ts
  export type PaperSize = "Letter" | "A4";
  /** ISO 4217 code for every code in COUNTRY_CODES, keyed by ISO alpha-2. null only for AQ. */
  export const COUNTRY_CURRENCY: Readonly<Record<string, string | null>>;
  /** CLDR's Letter-paper countries. */
  export const LETTER_COUNTRIES: readonly string[];
  /** Codes too new for the ICU in Node 20 (CI); valid everywhere else. */
  export const RECENT_CURRENCIES: readonly string[];
  /** Ways people write a currency that Intl's English symbols don't cover. Keys stored folded. */
  export const CURRENCY_MARK_EXTRAS: Readonly<Record<string, readonly string[]>>;
  export function currencyForCountry(cc: string | null | undefined): string | null;
  export function paperForCountry(cc: string | null | undefined): PaperSize;
  /** "en-<CC>" for a known country code, else "en". */
  export function moneyLocale(cc: string | null | undefined): string;
  /** Three capitals that Intl (or RECENT_CURRENCIES) knows as a currency. */
  export function isCurrencyCode(code: unknown): code is string;
  ```

- [ ] **Step 1: Write the failing tests in `tests/geo-locale-data.test.ts`.**
  - `"has a currency for every country code, and only Antarctica has none"`:
    - `Object.keys(COUNTRY_CURRENCY).sort()` equals `[...COUNTRY_CODES].sort()`.
    - Every value except `COUNTRY_CURRENCY.AQ` is a string in `Intl.supportedValuesOf("currency")` or in `RECENT_CURRENCIES`.
    - `COUNTRY_CURRENCY.AQ` is `null`.
  - `"pins the currencies that are easy to get wrong"`, an `it.each` over:

    | Code | Currency | Code | Currency | Code | Currency |
    | ---- | -------- | ---- | -------- | ---- | -------- |
    | IN   | INR      | US   | USD      | GB   | GBP      |
    | DE   | EUR      | FR   | EUR      | BG   | EUR      |
    | HR   | EUR      | ME   | EUR      | JP   | JPY      |
    | CN   | CNY      | KR   | KRW      | BR   | BRL      |
    | MX   | MXN      | CA   | CAD      | AU   | AUD      |
    | NZ   | NZD      | SG   | SGD      | AE   | AED      |
    | SA   | SAR      | NG   | NGN      | KE   | KES      |
    | ZA   | ZAR      | EG   | EGP      | CH   | CHF      |
    | LI   | CHF      | SE   | SEK      | NO   | NOK      |
    | DK   | DKK      | GL   | DKK      | PL   | PLN      |
    | CZ   | CZK      | HU   | HUF      | RO   | RON      |
    | TR   | TRY      | IL   | ILS      | PS   | ILS      |
    | PK   | PKR      | BD   | BDT      | LK   | LKR      |
    | NP   | NPR      | BT   | BTN      | ID   | IDR      |
    | MY   | MYR      | PH   | PHP      | TH   | THB      |
    | VN   | VND      | AR   | ARS      | CL   | CLP      |
    | CO   | COP      | PE   | PEN      | EC   | USD      |
    | SV   | USD      | PA   | USD      | PR   | USD      |
    | ZW   | ZWG      | CW   | XCG      | SX   | XCG      |
    | SN   | XOF      | CM   | XAF      | PF   | XPF      |
    | GG   | GBP      | IM   | GBP      | HK   | HKD      |
    | TW   | TWD      | VE   | VES      | SL   | SLE      |

  - `"reads codes in any case and ignores junk"`:
    - `currencyForCountry("in")` → "INR"; `currencyForCountry(" de ")` → "EUR".
    - "ZZ", "", "India", `null`, `undefined` and "**proto**" → `null`.
  - `"prints on Letter in the CLDR Letter countries and on A4 elsewhere"`:
    - `LETTER_COUNTRIES` equals `["US","CA","MX","PH","CL","CO","CR","GT","NI","PA","PR","SV","VE","BZ"]`.
    - Each of them → "Letter"; "us" and "mx" → "Letter".
    - "IN", "GB", "DE", "JP", "BR", "AU", "ZA", "NG" → "A4".
    - "", "ZZ", `null` and `undefined` → "A4".
  - `"writes money in the country's English locale"`:
    - "IN" → "en-IN"; "de" → "en-DE".
    - "ZZ", "", `null` and `undefined` → "en".
    - For every code in `COUNTRY_CODES`, `new Intl.NumberFormat(moneyLocale(code))` doesn't throw.
  - `"knows a currency code when it sees one"`:
    - "INR", "EUR", "USD", "XCG" and "ZWG" → true.
    - "inr", "IN", "EURO", "", "ZZZ", "ABC", `null` and `42` → false.
  - `"stores the extra currency marks folded, with real codes"`:
    - Every key equals `foldText(key)`.
    - Every value is a non-empty list of codes for which `isCurrencyCode` is true.
    - `CURRENCY_MARK_EXTRAS.rs` contains "INR" and "PKR".

- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/geo-locale-data.test.ts`. Expected: FAIL, cannot resolve `../src/lib/geo/locale-data.js`.
- [ ] **Step 3: Write the data.** Write the module doc comment first: "Money and paper conventions per country. Pure data plus lookups; client components import this file."
  - **`COUNTRY_CURRENCY`.** One entry for every code in `COUNTRY_CODES`, in A–Z order, written from your own knowledge. A value you aren't sure of is the currency the territory's sovereign country uses. These groups are easy to miss:
    - EUR:
      - the euro area plus Bulgaria and Croatia (AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK);
      - AD, MC, SM, VA and ME;
      - AX, BL, GF, GP, MF, MQ, PM, RE, TF and YT.
    - USD: US, AS, BQ, EC, FM, GU, IO, MH, MP, PA, PR, PW, SV, TC, TL, UM, VG and VI.
    - AUD: AU, CC, CX, HM, KI, NF, NR and TV. NZD: NZ, CK, NU, PN and TK.
    - XCD: AG, AI, DM, GD, KN, LC, MS and VC.
    - XOF: BF, BJ, CI, GW, ML, NE, SN and TG. XAF: CF, CG, CM, GA, GQ and TD. XPF: NC, PF and WF.
    - XCG: CW and SX. DKK: DK, FO and GL. NOK: NO, BV and SJ. CHF: CH and LI.
    - GBP: GB, GG, GS, IM and JE. FKP: FK. GIP: GI. SHP: SH.
    - ILS: IL and PS. MAD: MA and EH. INR: IN. BTN: BT.
    - LSL: LS. NAD: NA. SZL: SZ. ZAR: ZA. ZWG: ZW. AQ: `null`.
  - `RECENT_CURRENCIES = ["XCG", "ZWG"]`.
  - **`CURRENCY_MARK_EXTRAS`**, keys folded:
    - `"rs"` and `"rs."` → INR, PKR, LKR, NPR, MUR;
    - `"us$"` → USD; `"s$"` → SGD; `"c$"` → CAD; `"au$"` → AUD;
    - `"rmb"` → CNY; `"fr."` and `"sfr"` → CHF.
- [ ] **Step 4: Implement the lookups.**
  - A private `code(cc)` returns `typeof cc === "string" ? cc.trim().toUpperCase() : ""`.
  - `currencyForCountry` uses `Object.hasOwn(COUNTRY_CURRENCY, code)`, so "**proto**" is `null`.
  - `paperForCountry` and `moneyLocale` read lazily built `Set`s of `LETTER_COUNTRIES` and `COUNTRY_CODES`.
  - `isCurrencyCode` requires `/^[A-Z]{3}$/`, then checks a lazily built `Set` of `Intl.supportedValuesOf("currency")` plus `RECENT_CURRENCIES`.
  - Nothing is built at import.
- [ ] **Step 5: Run the tests and see them pass.** Run: `npx vitest run tests/geo-locale-data.test.ts`. Expected: PASS.
- [ ] **Step 6: Run all checks, then commit.**
  ```bash
  git add src/lib/geo/locale-data.ts tests/geo-locale-data.test.ts
  git commit -q -m "feat(geo): currency and paper size for every country" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 2: Reading and writing money

**Files:**

- Create: `src/lib/money.ts`
- Modify: `src/lib/world-words.ts` (four new lists at the end)
- Test: `tests/money.test.ts` (new)

**Interfaces:**

- Consumes:
  - `foldText` and `unicodeWordPattern` (Part 1).
  - `isCurrencyCode`, `moneyLocale` and `CURRENCY_MARK_EXTRAS` (Task 1).
- Produces, in `src/lib/world-words.ts` (entries stored folded, each list with a doc comment):
  ```ts
  /** Words after an amount that say how often it is paid. */
  export const PAY_PERIOD_WORDS: Readonly<Record<"year" | "month" | "hour", readonly string[]>>;
  /** Scale words right after a number, folded → multiplier. */
  export const MONEY_SCALE_WORDS: Readonly<Record<string, number>>;
  /** Words between two amounts that make them a range. */
  export const PAY_RANGE_WORDS: readonly string[];
  /** Words before a lone amount that make it a maximum. */
  export const PAY_UP_TO_WORDS: readonly string[];
  ```
- Produces, in `src/lib/money.ts`:

  ```ts
  export type PayPeriod = "year" | "month" | "hour";
  export const PAY_PERIODS: readonly PayPeriod[]; // ["year", "month", "hour"]
  export const PAY_PERIOD_LABELS: Readonly<Record<PayPeriod, string>>; // "a year", "a month", "an hour"
  export interface Salary {
    min?: number;
    max?: number;
    currency?: string;
    period?: PayPeriod;
  }
  /** Amounts, currency and period from salary text in any common style; null when it has no amount. */
  export function parseSalary(text: string, defaultCurrency?: string | null): Salary | null;
  /** "₹30,00,000" for (3000000, "INR", "IN"); whole amounts without decimals. */
  export function formatMoney(
    amount: number,
    currency: string,
    cc: string | null | undefined,
  ): string;
  /** The number alone, grouped the country's way: "30,00,000" for (3000000, "IN"). */
  export function formatAmount(amount: number, cc: string | null | undefined): string;
  /** "₹30,00,000–₹40,00,000 a year", "up to $200,000 a year"; "" without amounts. */
  export function formatSalary(salary: Salary, cc: string | null | undefined): string;
  /** Whether a line states an amount of money: a digit plus a currency mark or code, or a lakh/crore scale. */
  export function mentionsMoney(text: string): boolean;
  ```

- [ ] **Step 1: Write the failing tests in `tests/money.test.ts`.**
  - `"reads salary text the way people write it"`, an `it.each` of `[text, defaultCurrency, expected]` using `toEqual`:

    | Text                              | Default | Expected                                                          |
    | --------------------------------- | ------- | ----------------------------------------------------------------- |
    | "₹30-40 LPA"                      | –       | `{ min: 3000000, max: 4000000, currency: "INR", period: "year" }` |
    | "30 lakh"                         | "INR"   | `{ min: 3000000, currency: "INR" }`                               |
    | "30 lakh"                         | –       | `{ min: 3000000 }`                                                |
    | "1.2 crore"                       | –       | `{ min: 12000000 }`                                               |
    | "12-15 LPA"                       | –       | `{ min: 1200000, max: 1500000, period: "year" }`                  |
    | "8L per annum"                    | "INR"   | `{ min: 800000, currency: "INR", period: "year" }`                |
    | "Rs 30 lakh per annum"            | "INR"   | `{ min: 3000000, currency: "INR", period: "year" }`               |
    | "1,20,000 INR per month"          | –       | `{ min: 120000, currency: "INR", period: "month" }`               |
    | "$180k–$220k"                     | –       | `{ min: 180000, max: 220000, currency: "USD" }`                   |
    | "$180k–$220k"                     | "SGD"   | `{ min: 180000, max: 220000, currency: "SGD" }`                   |
    | "$180k–$220k"                     | "INR"   | `{ min: 180000, max: 220000, currency: "USD" }`                   |
    | "$150,000 - 200k"                 | –       | `{ min: 150000, max: 200000, currency: "USD" }`                   |
    | "up to $200k"                     | –       | `{ max: 200000, currency: "USD" }`                                |
    | "$60/hour"                        | –       | `{ min: 60, currency: "USD", period: "hour" }`                    |
    | "CA$140k"                         | –       | `{ min: 140000, currency: "CAD" }`                                |
    | "A$130k-A$150k + super"           | –       | `{ min: 130000, max: 150000, currency: "AUD" }`                   |
    | "S$ 96,000 a year"                | –       | `{ min: 96000, currency: "SGD", period: "year" }`                 |
    | "SGD 8k per month"                | –       | `{ min: 8000, currency: "SGD", period: "month" }`                 |
    | "€70.000"                         | –       | `{ min: 70000, currency: "EUR" }`                                 |
    | "70.000 € brutto"                 | –       | `{ min: 70000, currency: "EUR" }`                                 |
    | "€60–70k"                         | –       | `{ min: 60000, max: 70000, currency: "EUR" }`                     |
    | "2,5 Mio. € pro Jahr"             | –       | `{ min: 2500000, currency: "EUR", period: "year" }`               |
    | "70 000 € par an"                 | –       | `{ min: 70000, currency: "EUR", period: "year" }`                 |
    | "£55k-£65k"                       | –       | `{ min: 55000, max: 65000, currency: "GBP" }`                     |
    | "CHF 120'000"                     | –       | `{ min: 120000, currency: "CHF" }`                                |
    | "R$ 15.000/mês"                   | –       | `{ min: 15000, currency: "BRL", period: "month" }`                |
    | "MXN 45,000 mensuales"            | –       | `{ min: 45000, currency: "MXN", period: "month" }`                |
    | "¥8,000,000"                      | –       | `{ min: 8000000, currency: "JPY" }`                               |
    | "¥8,000,000"                      | "CNY"   | `{ min: 8000000, currency: "CNY" }`                               |
    | "₩60,000,000"                     | –       | `{ min: 60000000, currency: "KRW" }`                              |
    | "NGN 500k/month"                  | –       | `{ min: 500000, currency: "NGN", period: "month" }`               |
    | "AED 25,000 monthly"              | –       | `{ min: 25000, currency: "AED", period: "month" }`                |
    | "R600 000 per year"               | –       | `{ min: 600000, currency: "ZAR", period: "year" }`                |
    | "kr 600 000"                      | –       | `{ min: 600000 }`                                                 |
    | "kr 600 000"                      | "NOK"   | `{ min: 600000, currency: "NOK" }`                                |
    | "kr 600 000"                      | "INR"   | `{ min: 600000 }`                                                 |
    | "zł 15 000 brutto"                | –       | `{ min: 15000, currency: "PLN" }`                                 |
    | "10 000 – 12 000 PLN miesięcznie" | –       | `{ min: 10000, max: 12000, currency: "PLN", period: "month" }`    |
    | "Rp 25.000.000 per bulan"         | "IDR"   | `{ min: 25000000, currency: "IDR", period: "month" }`             |
    | "₱80,000 monthly"                 | –       | `{ min: 80000, currency: "PHP", period: "month" }`                |
    | "30 to 40 lakh"                   | –       | `{ min: 3000000, max: 4000000 }`                                  |
    | "40-30 lakh"                      | –       | `{ min: 3000000, max: 4000000 }`                                  |
    | "₹45–55 LPA or €75k"              | –       | `{ min: 4500000, max: 5500000, currency: "INR", period: "year" }` |
    | "120000"                          | "EUR"   | `{ min: 120000, currency: "EUR" }`                                |
    | "120000"                          | –       | `{ min: 120000 }`                                                 |
    | "Q3 bonus 10,000"                 | "USD"   | `{ min: 10000, currency: "USD" }`                                 |
    | "EC2 cost 5,000 USD"              | –       | `{ min: 5000, currency: "USD" }`                                  |

  - `"has no salary to read"`:
    - "", "unparseable text", "Competitive + 10% bonus" and "Rs" → `null`.
    - `undefined` and `42` (cast `as never`) → `null`.
    - "120000" with default "rupees" → `{ min: 120000 }` (an invalid default is ignored).
  - `"stays fast on a huge paste"`: `parseSalary("€".repeat(2500) + "1".repeat(2500))` returns within 200 ms and never throws.
  - `"writes money the way the user's country does"`:
    - Exact:
      - `formatMoney(3000000, "INR", "IN")` → "₹30,00,000"
      - `formatMoney(70000, "EUR", "DE")` → "€70,000"
      - `formatMoney(180000, "USD", "US")` → "$180,000"
      - `formatMoney(60.5, "USD", "US")` → "$60.50"
      - `formatMoney(15000, "BRL", "BR")` → "R$15,000"
      - `formatMoney(180000, "USD", null)` and `formatMoney(180000, "USD", "ZZ")` → "$180,000"
    - Substrings:
      - `formatMoney(120000, "CHF", "CH")` contains "120’000";
      - `formatMoney(600000, "SEK", "SE")` contains "600\u00a0000";
      - `formatMoney(180000, "USD", "IN")` contains "1,80,000";
      - `formatMoney(180000, "USD", "SG")` contains "180,000" and "US$".
    - A code Intl rejects: `formatMoney(1000, "US", "US")` → "1,000 US".
  - `"writes a bare amount"`: `formatAmount(3000000, "IN")` → "30,00,000"; `formatAmount(70000, "DE")` → "70,000"; `formatAmount(1234.5, "US")` → "1,234.5".
  - `"writes a salary range with its period"`:
    - `formatSalary({ min: 3000000, max: 4000000, currency: "INR", period: "year" }, "IN")` → "₹30,00,000–₹40,00,000 a year"
    - `formatSalary({ max: 200000, currency: "USD", period: "year" }, "US")` → "up to $200,000 a year"
    - `formatSalary({ min: 60, currency: "USD", period: "hour" }, "US")` → "$60 an hour"
    - `formatSalary({ min: 15000, currency: "BRL", period: "month" }, "BR")` → "R$15,000 a month"
    - `formatSalary({ min: 600000 }, "US")` → "600,000"
    - `formatSalary({}, "US")` → ""
  - `"tells money from other numbers"`:
    - true: "₹45–60 LPA for India/remote", "CHF 120’000–140’000 a year", "SGD 96,000–120,000", "kr 600 000–700 000", "45 lakh to 60 lakh", "USD 120k", "R600k".
    - false: "Top 5 perks.", "Unknown.", "Based on 3 sources", "", "Rs", "EUR", "10% bonus".
  - `"stores the money words folded"`: every entry of `PAY_PERIOD_WORDS.year/.month/.hour`, `PAY_RANGE_WORDS` and `PAY_UP_TO_WORDS`, and every key of `MONEY_SCALE_WORDS`, equals `foldText(entry)`.

- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/money.test.ts`. Expected: FAIL, cannot resolve `../src/lib/money.js`.
- [ ] **Step 3: Add the word lists to `src/lib/world-words.ts`.** Entries are folded, one per line.
  - **`PAY_PERIOD_WORDS`:**
    - `year`: `a year`, `per year`, `per annum`, `p.a.`, `pa`, `annual`, `annually`, `yearly`, `/yr`, `/year`, `/y`, `/annum`, `pro jahr`, `/jahr`, `jahrlich`, `im jahr`, `par an`, `/an`, `annuel`, `al ano`, `por ano`, `/ano`, `anual`, `anuales`, `anuais`, `per jaar`, `all'anno`, `rocznie`, `na rok`, `per tahun`, `setahun`
    - `month`: `a month`, `per month`, `monthly`, `/mo`, `/month`, `pm`, `p.m.`, `pro monat`, `/monat`, `monatlich`, `im monat`, `par mois`, `/mois`, `mensuel`, `al mes`, `por mes`, `/mes`, `mensual`, `mensuales`, `mensal`, `mensais`, `per maand`, `miesiecznie`, `al mese`, `per bulan`, `sebulan`
    - `hour`: `an hour`, `per hour`, `hourly`, `/h`, `/hr`, `/hour`, `p.h.`, `pro stunde`, `/stunde`, `par heure`, `/heure`, `por hora`, `/hora`, `per uur`, `all'ora`, `per jam`
  - **`MONEY_SCALE_WORDS`:**
    - 1e3: `k`, `thousand`, `mil`, `tsd`
    - 1e5: `l`, `lakh`, `lakhs`, `lac`, `lacs`, `lpa`
    - 1e6: `m`, `mm`, `mn`, `million`, `millions`, `millionen`, `mio`, `millon`, `millones`, `milhao`, `milhoes`
    - 1e7: `cr`, `crore`, `crores`
    - 1e9: `b`, `bn`, `billion`, `mrd`, `milliard`, `milliarden`
  - `PAY_RANGE_WORDS`: `-`, `~`, `to`, `till`, `bis`, `a`, `au`, `hasta`, `ate`, `tot`, `do`
  - `PAY_UP_TO_WORDS`: `up to`, `upto`, `max`, `maximum`, `bis zu`, `jusqu'a`, `hasta`, `ate`
- [ ] **Step 4: Implement `src/lib/money.ts`.** Module doc comment: "Salary text in, structured salary out; money written the way the user's country writes it. Pure: client components import this file. The app never converts between currencies."
  - **Marks**, built lazily once:
    1. For every code in `Intl.supportedValuesOf("currency")`, and for both `currencyDisplay: "narrowSymbol"` and `"symbol"` in locale `"en"`, take the `currency` part of `formatToParts(1)`. Skip it when it equals the code.
    2. Key the mark (lower-cased when it contains a letter) → list of codes. Remember the `"symbol"` display as the mark's primary code ("$" → USD, "£" → GBP, "¥" → JPY, "₩" → KRW, "CA$" → CAD).
    3. Add `CURRENCY_MARK_EXTRAS`.
    4. Sort the marks longest first, so "R$" wins over "R" and "$", and "CA$" over "$".
  - **`parseSalary(text, defaultCurrency)`:**
    1. If `text` isn't a string, return `null`. Otherwise `t = text.normalize("NFKC").slice(0, 500)`.
    2. **Amounts.** Match `/(?<![\p{N}.,'’])\d+(?:(?:[.,'’]|[ \u00a0\u202f\u2009](?=\d{3}(?!\d)))\d+)*/gu`. Skip a match when:
       - it is followed by optional space and `%`;
       - the character before it is a letter, and the letters just before it (up to 4, plus an optional ".") don't end in a known letter mark of two or more letters, or in capital "R". So "EC2" and "Q3" are skipped, while "R600", "Rs30" and "RM8000" are kept.
    3. **The value of an amount.** Remove spaces and apostrophes, then:
       - both "." and ",": the last one is the decimal mark and the other is grouping;
       - commas only: grouping if there are two or more commas or the only comma is followed by exactly three digits, else a decimal;
       - dots only: two or more dots are grouping when every later group has three digits (otherwise skip the amount); one dot followed by exactly three digits is grouping; otherwise a decimal.
    4. **Its scale.** Take the next word, `/^\s?(\p{L}+)(\.)?(?![\p{L}\p{N}])/u`, folded. When it is a key of `MONEY_SCALE_WORDS`, multiply by its value, and the amount's span ends after the word.
    5. **Currency.** Find every mark occurrence:
       - an ISO code in capitals (`/(?<![\p{L}\p{N}])[A-Z]{3}(?![\p{L}\p{N}])/gu` passing `isCurrencyCode`);
       - a mark that holds a non-letter (any of `$ € £ ₹ ¥ ₩ R$ CA$ …`), anywhere, compared case-insensitively;
       - a mark that is only letters (and "."), compared case-insensitively, only when:
         - it doesn't touch another letter;
         - it isn't inside an amount's span;
         - it is directly before an amount (zero or one space) or directly after one;
         - single-letter marks are skipped except a capital "R" directly before an amount.
       - Skip an occurrence inside one already found. The earliest occurrence decides (Ruling 8):
         - one code → that code;
         - several → the valid default when it is one of them, else the mark's primary code when it is one of them, else none.
       - With no occurrence at all, use the default when `isCurrencyCode(defaultCurrency)`.
    6. **Range.** The first amount always counts. The second joins it as a range only when the text between them is in `PAY_RANGE_WORDS` once every mark and capital ISO code is removed (case-insensitively), it is folded and it is trimmed.
       - A scale written only after the second amount also applies to the first when the first is under 1,000 ("€60–70k", "30 to 40 lakh").
       - Swap when min > max.
       - Every later amount is ignored ("₹45–55 LPA or €75k").
    7. **Period.**
       - "year" when any amount's scale word was `lpa`.
       - Otherwise the earliest match in `foldText(t)` of any `PAY_PERIOD_WORDS` entry. Build a private pattern that puts a `(?<![\p{L}\p{N}])` guard only before an entry starting with a letter or digit, and `(?![\p{L}\p{N}])` only after one ending with one. `unicodeWordPattern` always guards, so "/yr" after "60" would never match.
    8. **Up to.** A lone amount is `max` instead of `min` when `unicodeWordPattern(PAY_UP_TO_WORDS)` matches the folded text before it.
    9. With no amount, return `null`. Otherwise return only the fields that are set.
  - **`formatAmount`**: `new Intl.NumberFormat(moneyLocale(cc), { maximumFractionDigits: 2 }).format(amount)`.
  - **`formatMoney`**:
    - Whole amounts get 0 fraction digits, others 2. Use `{ style: "currency", currency, minimumFractionDigits, maximumFractionDigits }` in `moneyLocale(cc)`.
    - If Intl throws, return `` `${formatAmount(amount, cc)} ${currency}`.trim() ``.
  - **`formatSalary`**:
    - Each amount goes through `formatMoney` when `currency` is set, else `formatAmount`.
    - min and max → `` `${a}–${b}` ``; only min → `a`; only max → `` `up to ${b}` ``; neither → "".
    - Then `" " + PAY_PERIOD_LABELS[period]` when a period is set.
  - **`mentionsMoney`**: true when the text has a digit and steps 2 and 5 find an amount plus a mark occurrence. Also true when an amount's scale word is one of `l`, `lakh`, `lakhs`, `lac`, `lacs`, `lpa`, `cr`, `crore`, `crores`. Share steps 2–5 through a private `readMoney(t)` so the two can't disagree.
- [ ] **Step 5: Run the tests and see them pass.** Run: `npx vitest run tests/money.test.ts tests/geo-fold.test.ts`. Expected: PASS.
- [ ] **Step 6: Run all checks, then commit.**
  ```bash
  git add src/lib/money.ts src/lib/world-words.ts tests/money.test.ts
  git commit -q -m "feat(money): read salary text from any country and write money the local way" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 3: One date style, in the user's time zone

**Files:**

- Create: `src/lib/dates.ts`
- Modify: `src/lib/text.ts`, `src/lib/trust.ts`, `web/lib/trust-view.ts`, `web/lib/alerts-view.ts`
- Test: `tests/dates.test.ts` (new). Modify `tests/text.test.ts`, `tests/trust.test.ts`, `tests/trust-view.test.ts` and `tests/alerts-view.test.ts`.

**Interfaces:**

- Produces, in `src/lib/dates.ts`:
  ```ts
  export const TIME_ZONE_COOKIE = "tz";
  /** The zone as given when Intl knows it; null for anything else (blank, padded, over 64 characters). */
  export function validTimeZone(zone: unknown): string | null;
  /** This browser's (or server's) zone, else "UTC". */
  export function localTimeZone(): string;
  /** "9 Dec 2026" in the zone (UTC when it is missing or unknown); "" for an invalid date. */
  export function formatDay(date: Date, timeZone?: string | null): string;
  /** "2026-12-09" in the zone (UTC when missing or unknown); "" for an invalid date. */
  export function isoDay(date: Date, timeZone?: string | null): string;
  /** Whole calendar days from `date` to `now` in the zone; never negative. */
  export function calendarDaysAgo(date: Date, now: Date, timeZone?: string | null): number;
  /** The Set-Cookie value the browser writes. */
  export function timeZoneCookie(zone: string, secure: boolean): string;
  /** The valid zone in a Cookie header's first `tz`, or null. */
  export function timeZoneFromCookies(header: string | null | undefined): string | null;
  ```
- Changes (each new parameter optional, so every existing call is unchanged):

  ```ts
  export function today(timeZone?: string | null): string; // src/lib/text.ts
  export function listingAgeLabel(
    postedAt: Date | null,
    firstSeenAt: Date | null,
    now: Date,
    timeZone?: string | null,
  ): string | null; // src/lib/trust.ts
  export function trustLabel(
    app: TrustFields,
    now: Date,
    timeZone?: string | null,
  ): { text: string; tone: "neutral" | "caution" } | null; // web/lib/trust-view.ts
  export function foundAgo(foundAt: Date, now: Date, timeZone?: string | null): string; // web/lib/alerts-view.ts
  ```

- [ ] **Step 1: Write the failing tests.**
  - **`tests/dates.test.ts`** (new):
    - `"writes one date style"`:
      - `formatDay(new Date("2026-12-09T12:00:00Z"))` → "9 Dec 2026".
      - `formatDay(new Date("2026-09-09T12:00:00Z"))` → "9 Sep 2026" (not "Sept").
      - For month m from 0 to 11, `formatDay(new Date(Date.UTC(2026, m, 15, 12)))` → `` `15 ${MONTHS[m]} 2026` ``, where `MONTHS` is the test's own list "Jan"…"Dec".
    - `"shows the day in the user's time zone"`. At `2026-11-06T20:00:00Z`:
      - "Asia/Tokyo" → "7 Nov 2026"; "Pacific/Honolulu" → "6 Nov 2026"; no zone → "6 Nov 2026".
      - "Asia/Kathmandu" (+5:45) at `2026-12-31T18:14:00Z` → "31 Dec 2026", and at `18:15:00Z` → "1 Jan 2027".
    - `"falls back to UTC for a zone it doesn't know"`:
      - "Mars/Base", "", "Europe/Berlin " (trailing space), `"x".repeat(100)` and `42 as never` all give what no zone gives.
      - `formatDay(new Date("garbage"))` → "" and `isoDay(new Date("garbage"))` → "".
    - `"stamps the day in the zone"`:
      - `isoDay(new Date("2026-12-22T20:00:00Z"), "Asia/Kolkata")` → "2026-12-23"; with "Pacific/Honolulu" → "2026-12-22"; with no zone → "2026-12-22".
      - `isoDay(new Date("2026-12-22T12:00:00Z"), "Pacific/Auckland")` → "2026-12-23".
    - `"counts calendar days, not 24-hour gaps"`:
      - `(2026-03-08T04:30Z, 2026-03-09T03:30Z, "America/New_York")` → 1 (a 23-hour gap across spring-forward).
      - `(2026-12-21T18:00Z, 2026-12-21T18:40Z, "Asia/Kolkata")` → 1, and with no zone → 0.
      - A future date → 0; the same instant → 0; `(2025-11-17T12:00Z, 2026-12-22T12:00Z)` → 400.
    - `"knows a real time zone"`:
      - "Europe/Berlin", "Asia/Kolkata", "America/Sao_Paulo" and "UTC" are returned as given.
      - `null` for "", " ", "Europe/Berlin ", "Mars/Base", "../../etc/passwd", "<script>", `"x".repeat(65)`, `42`, `null` and `undefined`.
    - `"reads this machine's zone, else UTC"`:
      - `validTimeZone(localTimeZone())` isn't null.
      - With `vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: undefined } as never)`, `localTimeZone()` → "UTC". Restore the spy.
    - `"writes and reads the tz cookie"`:
      - `timeZoneCookie("Asia/Kolkata", false)` → "tz=Asia%2FKolkata; Path=/; Max-Age=31536000; SameSite=Lax"; with `true` the same plus "; Secure".
      - `timeZoneFromCookies("authjs.session-token=abc; tz=Asia%2FKolkata")` → "Asia/Kolkata".
      - "tz=Europe/Berlin" → "Europe/Berlin"; "tz=Asia%2FTokyo; tz=Europe%2FParis" → "Asia/Tokyo".
      - "xtz=Asia%2FTokyo", "tz=", "tz=Mars%2FBase", "tz=%E0%A4%A", "", `null` and `undefined` → `null`.
  - **`tests/text.test.ts`**, in `describe("today")`, add `"stamps today in the zone it is given"`. With `vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T20:00:00Z") })`:
    - `today()` → "2026-12-22"; `today("Asia/Kolkata")` → "2026-12-23"; `today("Mars/Base")` → "2026-12-22".
    - Call `vi.useRealTimers()` in a `finally`.
  - **`tests/trust.test.ts`**, in `describe("listingAgeLabel")`:
    - Change the existing `toBe("Posted 6 Nov")` to `toBe("Posted 6 Nov 2026")`.
    - Add `"counts days in the user's time zone"`, with the describe's `NOW` (`2026-12-22T12:00:00Z`):
      - posted `2026-12-21T20:00:00Z`: with "Asia/Kolkata" → "Posted today"; with "America/Los_Angeles" → "Posted yesterday"; with no zone → "Posted yesterday";
      - posted `2026-12-21T18:00:00Z`, now `2026-12-21T18:40:00Z`: with "Asia/Kolkata" → "Posted yesterday"; with no zone → "Posted today";
      - posted `2026-03-08T04:30:00Z`, now `2026-03-09T03:30:00Z`, "America/New_York" → "Posted yesterday";
      - posted `2026-11-06T20:00:00Z`: with "Asia/Tokyo" → "Posted 7 Nov 2026"; with "Mars/Base" → "Posted 6 Nov 2026".
  - **`tests/trust-view.test.ts`**: add `"labels the age in the zone it is given"`. A rated app posted at `2026-12-21T20:00:00Z`, with `NOW` and "Asia/Kolkata", has text "Posted today".
  - **`tests/alerts-view.test.ts`**:
    - Change `toBe("found 22 Nov")` to `toBe("found 22 Nov 2026")`.
    - Add `"dates an old match in the user's time zone"`. With `foundAt = new Date("2026-11-21T20:00:00Z")` and `NOW`:
      - "Asia/Tokyo" → "found 22 Nov 2026"; no zone → "found 21 Nov 2026".
      - Five hours ago with "Asia/Tokyo" is still "found 5 hours ago".
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/dates.test.ts tests/text.test.ts tests/trust.test.ts tests/trust-view.test.ts tests/alerts-view.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write `src/lib/dates.ts`:**

  ```ts
  /**
   * Dates as the user reads them: one style ("9 Dec 2026") in their own time zone. No zone, or
   * one Intl doesn't know, means UTC, so server and test code behave the same on every machine.
   * Pure: client components import this file.
   */
  const MONTHS = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const DAY_MS = 86_400_000;
  const MAX_ZONE_LENGTH = 64;
  const ONE_YEAR_S = 31_536_000;
  export const TIME_ZONE_COOKIE = "tz";

  /** Zones Intl accepted; only valid ones are kept, so the set stays small. */
  const knownZones = new Set<string>();
  const dayFormats = new Map<string, Intl.DateTimeFormat>();

  export function validTimeZone(zone: unknown): string | null {
    if (
      typeof zone !== "string" ||
      zone === "" ||
      zone !== zone.trim() ||
      zone.length > MAX_ZONE_LENGTH
    ) {
      return null;
    }
    if (knownZones.has(zone)) return zone;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
    } catch {
      return null;
    }
    knownZones.add(zone);
    return zone;
  }

  export function localTimeZone(): string {
    return validTimeZone(new Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "UTC";
  }

  interface Day {
    year: number;
    month: number;
    day: number;
  }

  function dayIn(date: Date, timeZone: string | null | undefined): Day | null {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
    const zone = validTimeZone(timeZone) ?? "UTC";
    let format = dayFormats.get(zone);
    if (!format) {
      format = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        year: "numeric",
        month: "numeric",
        day: "numeric",
      });
      dayFormats.set(zone, format);
    }
    const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
    return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
  }

  export function formatDay(date: Date, timeZone?: string | null): string {
    const d = dayIn(date, timeZone);
    return d ? `${d.day} ${MONTHS[d.month - 1]} ${d.year}` : "";
  }

  export function isoDay(date: Date, timeZone?: string | null): string {
    const d = dayIn(date, timeZone);
    if (!d) return "";
    const pad = (n: number, width: number) => String(n).padStart(width, "0");
    return `${pad(d.year, 4)}-${pad(d.month, 2)}-${pad(d.day, 2)}`;
  }

  export function calendarDaysAgo(date: Date, now: Date, timeZone?: string | null): number {
    const from = dayIn(date, timeZone);
    const to = dayIn(now, timeZone);
    if (!from || !to) return 0;
    const gap =
      Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day);
    return Math.max(0, Math.round(gap / DAY_MS));
  }

  export function timeZoneCookie(zone: string, secure: boolean): string {
    const base = `${TIME_ZONE_COOKIE}=${encodeURIComponent(zone)}; Path=/; Max-Age=${ONE_YEAR_S}; SameSite=Lax`;
    return secure ? `${base}; Secure` : base;
  }

  export function timeZoneFromCookies(header: string | null | undefined): string | null {
    if (typeof header !== "string") return null;
    for (const pair of header.split(";")) {
      const at = pair.indexOf("=");
      if (at < 0 || pair.slice(0, at).trim() !== TIME_ZONE_COOKIE) continue;
      try {
        return validTimeZone(decodeURIComponent(pair.slice(at + 1).trim()));
      } catch {
        return null;
      }
    }
    return null;
  }
  ```

  Add the doc comments from the Interfaces block to each export.

- [ ] **Step 4: Wire it in.**
  - **`src/lib/text.ts`**: `import { isoDay } from "./dates.js";` and `today(timeZone?: string | null)` returns `isoDay(new Date(), timeZone)`. Doc comment: "Today's date as an ISO `YYYY-MM-DD` string, in `timeZone` (UTC when missing or unknown)."
  - **`src/lib/trust.ts`**:
    - `listingAgeLabel` takes `timeZone?: string | null`.
    - It computes `const days = calendarDaysAgo(since, now, timeZone);`. The 30-days-plus date is `formatDay(since, timeZone)`.
    - `ageInDays` and its other callers stay.
    - Update the doc comment: calendar days in the user's zone; the date as "6 Nov 2026".
  - **`web/lib/trust-view.ts`**: `trustLabel` takes `timeZone?: string | null` and passes it to `listingAgeLabel`.
  - **`web/lib/alerts-view.ts`**:
    - `import { formatDay } from "../../src/lib/dates";`.
    - `foundAgo` takes `timeZone?: string | null`, and its 30-days-plus branch returns `` `found ${formatDay(foundAt, timeZone)}` ``.
    - Change the header to "Pure helpers behind the "New for you" strip and the header badge. No React, no Next, and from `src/lib` only the pure `dates` module: client components import this file."
    - Update `foundAgo`'s doc comment to say "found 6 Nov 2026".
- [ ] **Step 5: Run the tests and see them pass.** Run the Step 2 command, then `npx vitest run tests/new-for-you.test.ts tests/scan-cli.characterisation.test.ts tests/evaluate-cli.characterisation.test.ts`. Expected: PASS. The snapshots must not change.
- [ ] **Step 6: Run all checks, plus `npx prettier --check web/lib/trust-view.ts web/lib/alerts-view.ts`, then commit.**
  ```bash
  git add src/lib/dates.ts src/lib/text.ts src/lib/trust.ts web/lib/trust-view.ts web/lib/alerts-view.ts tests/dates.test.ts tests/text.test.ts tests/trust.test.ts tests/trust-view.test.ts tests/alerts-view.test.ts
  git commit -q -m "feat(dates): one date style, in the user's time zone" -m "Listing ages count calendar days in the given zone (UTC when none). Deliberately changed: tests/trust.test.ts expects \"Posted 6 Nov 2026\" (was \"Posted 6 Nov\") and tests/alerts-view.test.ts expects \"found 22 Nov 2026\" (was \"found 22 Nov\"): one date style with the year everywhere." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 4: The user's country, currency, time zone and salary

**Files:**

- Create: `src/lib/user-locale.ts`
- Modify: `src/lib/profile-store.ts` (`Compensation`), `src/lib/candidate-loader.ts` (`profileToYaml`), `src/lib/user-match.ts`, `src/lib/evaluate-run.ts`
- Test: `tests/user-locale.test.ts` (new). Add to `tests/candidate-loader.test.ts` and `tests/user-match.test.ts`.

**Interfaces:**

- Consumes:
  - `countryFromName` and `placeInfo` (Part 1), and `homeCountries` (Part 2, only if it has landed).
  - `currencyForCountry` and `isCurrencyCode` (Task 1).
  - `PAY_PERIODS`, `PayPeriod` and `Salary` (Task 2).
  - `validTimeZone` (Task 3) and `today(timeZone)` (Task 3).
- Produces:

  ```ts
  // src/lib/profile-store.ts
  export interface Compensation {
    /** Free text. Before amounts were structured it held the target; now it is the "Salary note". */
    target_range: string;
    currency: string;
    minimum: string;
    location_flexibility: string;
    /** Target pay in `currency_code` per `period`. Optional: older profiles have only the text. */
    min_amount?: number;
    max_amount?: number;
    currency_code?: string;
    period?: PayPeriod;
  }

  // src/lib/user-locale.ts
  /** The parts of a stored profile these read; every field may be missing or damaged. */
  export interface ProfileLocaleFields {
    location?: Partial<Record<"country" | "timezone", unknown>> | null;
    compensation?: Partial<Record<keyof Compensation, unknown>> | null;
  }
  /** ISO code of the one country `location.country` names; null for none, several or a placeholder (Ruling 5). */
  export function profileCountry(profile: ProfileLocaleFields | null | undefined): string | null;
  /** The structured currency code, else the old free-text currency when it is a code, else the country's. */
  export function profileCurrency(profile: ProfileLocaleFields | null | undefined): string | null;
  /** The profile's time zone, trimmed, when Intl knows it. */
  export function profileTimeZone(profile: ProfileLocaleFields | null | undefined): string | null;
  /** The structured target salary, or null when no amount is stored. */
  export function profileSalary(profile: ProfileLocaleFields | null | undefined): Salary | null;
  ```

  `user-locale.ts` imports `Compensation` with `import type` only.

- [ ] **Step 1: Write the failing tests.**
  - **`tests/user-locale.test.ts`** (new):
    - `"reads one country from the user's country field"`. These hold before and after Part 2:
      - "India" → "IN"; "Deutschland" → "DE"; "United States" → "US"; "us" → "US"; "CA" → "CA"; "Bengaluru, India" → "IN".
      - "US/Canada", "London, UK; New York, NY", "Remote" and "N/A" → `null`.
      - `{}`, `{ location: null }`, `{ location: { country: 42 } }`, `null` and `undefined` → `null`.
    - `"picks the user's currency"`:
      - `{ compensation: { currency_code: "EUR" }, location: { country: "India" } }` → "EUR".
      - `{ compensation: { currency: " inr " } }` → "INR".
      - `{ compensation: { currency: "Rupees" }, location: { country: "India" } }` → "INR".
      - `{ location: { country: "Japan" } }` → "JPY".
      - `{ compensation: { currency_code: "XX" }, location: { country: "Brazil" } }` → "BRL".
      - `{}` → `null`.
    - `"reads a time zone Intl knows"`: "Asia/Kolkata" → "Asia/Kolkata"; " Europe/Berlin " → "Europe/Berlin"; "Mars/Base", "" and a missing location → `null`.
    - `"reads the structured salary"`:
      - `{ min_amount: 3000000, max_amount: 4000000, currency_code: "INR", period: "year" }` → `{ min: 3000000, max: 4000000, currency: "INR", period: "year" }`.
      - `{ max_amount: 200000 }` → `{ max: 200000 }`.
      - `{ min_amount: "3000000" }`, `{ min_amount: NaN }`, `{ min_amount: -5 }` and `{ target_range: "₹45–55 LPA" }` → `null`.
      - `{ min_amount: 1, currency_code: "rupees", period: "weekly" }` → `{ min: 1 }`.
  - **`tests/candidate-loader.test.ts`**, in `describe("profileToYaml")`:
    - `"writes the structured salary for the AI"`: the existing profile with compensation extended by `min_amount: 3000000, max_amount: 4000000, currency_code: "INR", period: "year"` gives YAML containing `"  min_amount: 3000000"`, `"  max_amount: 4000000"`, `'  currency_code: "INR"'` and `'  period: "year"'`.
    - `"writes no structured lines for an older profile"`: the existing profile's YAML doesn't contain "min_amount".
  - **`tests/user-match.test.ts`**:
    - Add `"stamps new rows with the day in the user's time zone"`:
      - `vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T12:00:00Z") })`.
      - `m.getProfile` resolves the beforeEach profile plus `location: { timezone: "Pacific/Auckland" }`.
      - After `await matchNewPostingsForUser("u1")`, `m.createMany.mock.calls[0][0].data[0].date` is "2026-12-23".
    - And `"…in UTC when the profile has no time zone"` → "2026-12-22".
    - Call `vi.useRealTimers()` in an `afterEach` or `finally`.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/user-locale.test.ts tests/candidate-loader.test.ts tests/user-match.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - **`src/lib/profile-store.ts`**: add the four optional fields and the doc comments above. Use `import type { PayPeriod } from "./money.js";`.
  - **`src/lib/user-locale.ts`**:
    - Read strings with `typeof x === "string"`.
    - **`profileCountry`:**
      - Run `grep -n "export function homeCountries" src/lib/work-rights.ts`. If Part 2's `homeCountries` is there, return its only code, or `null` when it gives zero or several.
      - Otherwise use `countryFromName(text)`, then `placeInfo(text)` when it isn't remote and has exactly one country, else `null`.
      - Either way, note in the ledger which one you used. Whichever of Parts 2 and 3 lands second makes `profileCountry` call `homeCountries`.
    - `profileCurrency` checks, in order: `currency_code` (valid by `isCurrencyCode`), `currency.trim().toUpperCase()` (valid), then `currencyForCountry(profileCountry(profile))`.
    - `profileSalary` keeps a number only when `Number.isFinite(n) && n >= 0`, a currency only when `isCurrencyCode` passes, and a period only when it is in `PAY_PERIODS`. It returns `null` when neither amount is kept.
  - **`src/lib/candidate-loader.ts`** (`profileToYaml`), right after the `location_flexibility` line:
    ```ts
    if (typeof comp.min_amount === "number") lines.push(`  min_amount: ${comp.min_amount}`);
    if (typeof comp.max_amount === "number") lines.push(`  max_amount: ${comp.max_amount}`);
    if (comp.currency_code) lines.push(`  currency_code: "${comp.currency_code}"`);
    if (comp.period) lines.push(`  period: "${comp.period}"`);
    ```
  - **`src/lib/user-match.ts`**:
    - Replace `const date = new Date().toISOString().slice(0, 10);` with `const date = today(profileTimeZone(profile));`.
    - Imports: `today` next to `normalizeUrl` from `./text.js`, and `profileTimeZone` from `./user-locale.js`.
  - **`src/lib/evaluate-run.ts`**:
    - `const date = today(profileTimeZone(profileRec));`, importing `profileTimeZone` from `./user-locale.js`.
    - `writeReport` and `reportFilename` keep their own UTC `today()` (Ruling 1).
- [ ] **Step 4: Run the tests and see them pass.** Run the Step 2 command, then `npx vitest run tests/scan-cli.characterisation.test.ts tests/evaluate-cli.characterisation.test.ts`. Expected: PASS with unchanged snapshots. Their profiles have no time zone, so they stay UTC.
- [ ] **Step 5: Run all checks, then commit.**
  ```bash
  git add src/lib/user-locale.ts src/lib/profile-store.ts src/lib/candidate-loader.ts src/lib/user-match.ts src/lib/evaluate-run.ts tests/user-locale.test.ts tests/candidate-loader.test.ts tests/user-match.test.ts
  git commit -q -m "feat(profile): structured salary fields, and workers stamp days in the user's time zone" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 5: The time zone in the web app

**Files:**

- Modify: `web/app/layout.tsx` (a format-only commit first)
- Create: `web/components/time-zone-cookie.tsx`
- Modify:
  - `web/components/trust-label.tsx`, `web/components/new-for-you.tsx`, `web/components/tracker-signals.tsx`
  - `web/lib/utils.ts` (remove `formatShortDate`)
  - `web/components/profile-view.tsx` (hand edit: `fmt`)
  - `web/app/api/applications/route.ts`
  - `web/lib/tracker.ts` (hand edit: `addManualApplication`)
- Conditional: `web/lib/privacy.ts` and the privacy page, if Part 5 has landed.
- Test: `tests/web-applications-route.test.ts` (new). Add to `tests/web-tracker.test.ts`.

**Interfaces:**

- Consumes: `localTimeZone`, `formatDay`, `isoDay`, `timeZoneCookie` and `timeZoneFromCookies` (Task 3).
- Produces:

  ```ts
  // web/components/time-zone-cookie.tsx ("use client"; renders nothing)
  export function TimeZoneCookie(): null;
  // web/lib/tracker.ts
  export async function addManualApplication(opts: {
    userId: string;
    url: string;
    company?: string;
    role?: string;
    location?: string;
    jdText?: string;
    /** The user's zone, for the day the row is stamped with. UTC when missing or unknown. */
    timeZone?: string;
  }): Promise<AddJobResult>;
  ```

- [ ] **Step 1: Format the root layout on its own.** Run `npx prettier --write web/app/layout.tsx`. `git diff` must show only the `<html …>` line wrapped. Then:
  ```bash
  git add web/app/layout.tsx
  git commit -q -m "style(web): format the root layout" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```
- [ ] **Step 2: Write the failing tests.**
  - **`tests/web-applications-route.test.ts`** (new). Copy the stand-ins from `tests/web-alerts-routes.test.ts`:
    - `vi.mock("../src/lib/alerts.js", …)` with `touchLastActive: vi.fn()`;
    - `vi.mock("@/lib/session", …)`;
    - `vi.mock("@/lib/tracker", () => ({ addManualApplication: vi.fn() }))`;
    - `vi.mock("@/lib/eligibility-view", …)`;
    - `@/lib/limits` and `@/lib/status` pointing at their real files.
    - Import `POST` from `../web/app/api/applications/route.ts`.
    - Each test sends `new Request("http://localhost/api/applications", { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ url: "https://jobs.example.com/1", company: "Acme", role: "Engineer" }) })`, with `addManualApplication` resolving `{ ok: true, id: "row-1" }`.
    - The tests:
      - `"stamps a job added by hand with the browser's time zone"`: cookie `"authjs.session-token=x; tz=Asia%2FKolkata"` gives status 201, and `addManualApplication` was called with `expect.objectContaining({ userId: USER, timeZone: "Asia/Kolkata" })`.
      - `"uses UTC when the tz cookie is missing or not a zone"`: with cookies `"tz=Mars%2FBase"`, `"tz=%E0%A4%A"` and no cookie header, `vi.mocked(addManualApplication).mock.calls[i][0].timeZone` is `undefined` each time. Read it directly: `objectContaining` with an `undefined` value doesn't prove the key is unset.
  - **`tests/web-tracker.test.ts`**, in `describe("addManualApplication")`, with the same link and stand-ins as its existing passing tests:
    - `"stamps the row with the day in the user's time zone"`: `vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T20:00:00Z") })`.
      - With `timeZone: "Asia/Kolkata"`, `db.application.create` was called with `data` containing `date: "2026-12-23"`.
      - Without `timeZone`, `date: "2026-12-22"`.
    - Call `vi.useRealTimers()` in a `finally`.
- [ ] **Step 3: Run them and see them fail.** Run: `npx vitest run tests/web-applications-route.test.ts tests/web-tracker.test.ts`. Expected: FAIL (no `timeZone` passed; the date is UTC).
- [ ] **Step 4: Server side.**
  - **`web/app/api/applications/route.ts`**:
    - `import { timeZoneFromCookies } from "../../../../src/lib/dates";`.
    - In `POST`, pass `timeZone: timeZoneFromCookies(request.headers.get("cookie")) ?? undefined` to `addManualApplication`.
    - Leave the `toLocaleString("en-US")` character counts (Ruling 14).
  - **`web/lib/tracker.ts`** (hand edit):
    - `import { isoDay } from "../../src/lib/dates";`.
    - Add `timeZone?: string;` to `addManualApplication`'s options, with the doc comment above.
    - Change `date: new Date().toISOString().slice(0, 10),` to `date: isoDay(new Date(), opts.timeZone),`.
    - Leave the `toISOString()` transport fields.
- [ ] **Step 5: Run the tests and see them pass.** Run the Step 3 command, then `npx vitest run tests/web-alerts-routes.test.ts`. Expected: PASS.
- [ ] **Step 6: The cookie component and the root layout.**
  - Create `web/components/time-zone-cookie.tsx`:

    ```tsx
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
    ```

  - **`web/app/layout.tsx`**: `import { TimeZoneCookie } from "@/components/time-zone-cookie";`, and render `<TimeZoneCookie />` right after `<Providers>{children}</Providers>` inside `<body>`.

- [ ] **Step 7: Dates shown in the browser.**
  - **`web/components/trust-label.tsx`**: `trustLabel(app, new Date(), localTimeZone())`, importing from `../../src/lib/dates`.
  - **`web/components/new-for-you.tsx`**: `foundAgo(new Date(item.foundAt), now, localTimeZone())`.
  - **`web/components/tracker-signals.tsx`**:
    - Drop the `formatShortDate` import.
    - Add `import { formatDay, localTimeZone } from "../../src/lib/dates";` and a private `const day = (iso: string) => formatDay(new Date(iso), localTimeZone());`.
    - Use it in `closedNotice` and in "Applied {…}".
  - **`web/lib/utils.ts`**: delete `formatShortDate` and its doc comment. `grep -rn formatShortDate web tests` must print nothing.
  - **`web/components/profile-view.tsx`** (hand edit):
    - `import { formatDay, localTimeZone } from "../../src/lib/dates";`.
    - `fmt` becomes `if (!d) return "—"; return formatDay(new Date(d), localTimeZone()) || "—";`.
- [ ] **Step 8: Run the web checks.**
  - `cd web && npm run lint && npx tsc --noEmit`.
  - `npx prettier --check web/app/layout.tsx web/components/time-zone-cookie.tsx web/components/trust-label.tsx web/components/new-for-you.tsx web/components/tracker-signals.tsx web/lib/utils.ts web/app/api/applications/route.ts`.
  - `npx vitest run tests/new-for-you.test.ts`.
  - Expected: all exit 0.
- [ ] **Step 9: The privacy page's cookie list (coordination with Part 5).** Run `test -f web/lib/privacy.ts && echo present`.
  - **If present:**
    - Append `{ name: "tz", purpose: "Your time zone, so dates show in your local time." }` to `COOKIES` in `web/lib/privacy.ts`.
    - Run `grep -rn "sets only sign-in cookies" web`. Change that sentence to "CareerOps sets sign-in cookies and one cookie for your time zone. On a secure connection the sign-in cookies' names start with `__Secure-` or `__Host-`."
    - Run `npx vitest run tests/privacy.test.ts`. If a test pins the cookie list or that sentence, update it and name the change in the commit body.
    - Add these files to the commit below.
  - **If absent:** append to the ledger: "Part 5 must add `{ name: "tz", purpose: "Your time zone, so dates show in your local time." }` to `COOKIES` and reword "CareerOps sets only sign-in cookies" (the `tz` cookie isn't a sign-in cookie)."
- [ ] **Step 10: Run all checks, then commit.**
  ```bash
  git add web/app/layout.tsx web/components/time-zone-cookie.tsx web/components/trust-label.tsx web/components/new-for-you.tsx web/components/tracker-signals.tsx web/lib/utils.ts web/components/profile-view.tsx web/app/api/applications/route.ts web/lib/tracker.ts tests/web-applications-route.test.ts tests/web-tracker.test.ts
  git commit -q -m "feat(web): dates in the browser's time zone, and a tz cookie for days the server stamps" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 6: The salary editor and country-neutral placeholders

**Files:**

- Create: `web/lib/salary.ts`, `web/components/salary-fields.tsx`
- Modify:
  - `web/components/profile-view.tsx` (hand edit: Work section and Personal placeholders)
  - `web/components/onboarding/onboarding-flow.tsx` (hand edit: `WorkPrefsCard`)
  - `web/components/add-job-dialog.tsx`
- Test: `tests/web-salary.test.ts` (new)

**Interfaces:**

- Consumes:
  - `parseSalary`, `formatAmount`, `formatSalary`, `PAY_PERIODS`, `PAY_PERIOD_LABELS` and `PayPeriod` (Task 2).
  - `isCurrencyCode` (Task 1).
  - `profileCountry`, `profileCurrency` and `profileSalary` (Task 4).
  - `localTimeZone` (Task 3).
- Produces:

  ```ts
  // web/lib/salary.ts (pure; relative src/lib imports only)
  export interface SalaryDraft {
    from: string;
    to: string;
    currency: string;
    period: PayPeriod;
  }
  export const SALARY_ERRORS: {
    readonly amount: "Enter the amounts as numbers.";
    readonly currency: "Enter a three-letter currency code.";
  };
  type CompensationLike = Partial<Compensation> | null | undefined;
  /** The editor's first values: the stored amounts, else the old text read once (Ruling 9). */
  export function salaryDraft(
    comp: CompensationLike,
    country: string | null,
    currency: string | null,
  ): SalaryDraft;
  /** The compensation to save, keeping every other field, or the message to show. */
  export function compensationFromDraft(
    draft: SalaryDraft,
    comp: CompensationLike,
  ): { ok: true; compensation: Partial<Compensation> } | { ok: false; error: string };
  /** The stored target in the country's money style, or "" when no amount is stored. */
  export function salaryText(comp: CompensationLike, country: string | null): string;

  // web/components/salary-fields.tsx ("use client")
  export function SalaryFields(props: {
    draft: SalaryDraft;
    onChange: (next: SalaryDraft) => void;
    /** Shown in an empty currency box: the user's currency. */
    currencyHint: string | null;
    /** The host form's input class, so the fields match it. */
    inputClassName: string;
  }): JSX.Element;
  ```

- [ ] **Step 1: Write the failing tests in `tests/web-salary.test.ts`.**
  - `"starts from the stored amounts"`: `salaryDraft({ min_amount: 3000000, max_amount: 4000000, currency_code: "INR", period: "year" }, "IN", "INR")` → `{ from: "30,00,000", to: "40,00,000", currency: "INR", period: "year" }`.
  - `"reads the old salary text once when no amount is stored"`, `[comp, country, currency] → draft`:
    - `{ target_range: "₹45–55 LPA" }`, "IN", "INR" → `{ from: "45,00,000", to: "55,00,000", currency: "INR", period: "year" }`
    - `{ target_range: "$180k–$220k" }`, "US", "USD" → `{ from: "180,000", to: "220,000", currency: "USD", period: "year" }`
    - `{ target_range: "€70.000" }`, "DE", "EUR" → `{ from: "70,000", to: "", currency: "EUR", period: "year" }`
    - `{ target_range: "Competitive" }`, "GB", "GBP" → `{ from: "", to: "", currency: "GBP", period: "year" }`
    - `{}`, "JP", "JPY" → `{ from: "", to: "", currency: "JPY", period: "year" }`
    - `null`, `null`, `null` → `{ from: "", to: "", currency: "", period: "year" }`
  - `"saves amounts, currency and period, and keeps the rest"`:
    - `compensationFromDraft({ from: "30 lakh", to: "40,00,000", currency: "inr", period: "year" }, { target_range: "₹45–55 LPA", minimum: "", currency: "", location_flexibility: "Remote" })` → `{ ok: true, compensation: { target_range: "₹45–55 LPA", minimum: "", location_flexibility: "Remote", currency: "INR", min_amount: 3000000, max_amount: 4000000, currency_code: "INR", period: "year" } }`.
  - `"orders the amounts and allows just a maximum"`:
    - `{ from: "200k", to: "150k", currency: "USD", period: "year" }` → `min_amount` 150000 and `max_amount` 200000.
    - `{ from: "", to: "200k", currency: "USD", period: "month" }` → `max_amount` 200000, no `min_amount` key, `period` "month".
  - `"clears the amounts when both boxes are empty"`: from a comp holding all four structured fields plus `target_range: "note"`, `{ from: "", to: "", currency: "EUR", period: "year" }` gives a compensation with none of `min_amount`, `max_amount`, `currency_code` or `period`, and `target_range` still "note".
  - `"says what to fix"`:
    - `from: "lots"` → `{ ok: false, error: "Enter the amounts as numbers." }`.
    - Currency "EURO" or "zzz" → `{ ok: false, error: "Enter a three-letter currency code." }`.
    - Currency "" with amounts → ok, with no `currency_code` key.
  - `"shows the stored salary the user's way"`:
    - `salaryText({ min_amount: 3000000, max_amount: 4000000, currency_code: "INR", period: "year" }, "IN")` → "₹30,00,000–₹40,00,000 a year".
    - `salaryText({ max_amount: 200000, currency_code: "USD", period: "year" }, "US")` → "up to $200,000 a year".
    - `salaryText({ target_range: "₹45–55 LPA" }, "IN")` → "".
  - `"renders the four salary fields"`:
    - Load React as `tests/new-for-you.test.ts` does (`createRequire` on `web/package.json`), then `renderToStaticMarkup(createElement(SalaryFields, { draft: { from: "30,00,000", to: "", currency: "INR", period: "month" }, onChange: () => {}, currencyHint: "INR", inputClassName: "x" }))`.
    - The HTML contains "From", "To (optional)", "Currency", "How often", `value="30,00,000"`, `placeholder="INR"`, "a year", "an hour", and an option `value="month"` marked `selected`.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/web-salary.test.ts`. Expected: FAIL, cannot resolve `../web/lib/salary.ts`.
- [ ] **Step 3: Implement `web/lib/salary.ts`.**
  - **`salaryDraft`:**
    - With a stored amount (`profileSalary({ compensation: comp })` isn't null): `from`/`to` are `formatAmount(n, country)` or "". `currency` is the stored `currency_code`, else the `currency` argument, else "". `period` is the stored one or "year".
    - Otherwise, with a non-empty `target_range`, `parseSalary(target_range, currency)` fills `from`, `to`, `currency` (else the `currency` argument) and `period` (else "year").
    - Otherwise `{ from: "", to: "", currency: currency ?? "", period: "year" }`.
  - **`compensationFromDraft`:**
    1. Each box, trimmed: "" → none. Otherwise `parseSalary(box)`, taking `min ?? max`. None → `SALARY_ERRORS.amount`.
    2. Currency: `trim().toUpperCase()`. "" → none. Not `isCurrencyCode` → `SALARY_ERRORS.currency`.
    3. Copy `comp` without the four structured keys.
    4. With at least one amount: set `min_amount`/`max_amount` (swapped when min > max), `period: draft.period`, and when a code is given, both `currency_code` and `currency` to it.
  - **`salaryText`**: `profileSalary({ compensation: comp })`, then `formatSalary(…, country)`, else "".
- [ ] **Step 4: Implement `web/components/salary-fields.tsx`.**
  - `"use client"`. Import `PAY_PERIODS`, `PAY_PERIOD_LABELS` and `type PayPeriod` from `../../src/lib/money`, and `type SalaryDraft` from `@/lib/salary` (a type-only import, which the test bundle erases).
  - It renders `<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">` with four `<label className="block">`. Each label is a `<span className="mb-1 block text-xs text-muted-foreground">` followed by its control:
    1. "From": `<input inputMode="decimal">` bound to `draft.from`.
    2. "To (optional)": the same, bound to `draft.to`.
    3. "Currency": `<input maxLength={3} autoCapitalize="characters" placeholder={currencyHint ?? "Currency"}>`; `onChange` upper-cases the value.
    4. "How often": a `<select>` over `PAY_PERIODS` with `PAY_PERIOD_LABELS` as option text.
  - Every control uses `className={inputClassName}` and calls `onChange({ ...draft, <field>: value })`.
- [ ] **Step 5: Run the tests and see them pass.** Run: `npx vitest run tests/web-salary.test.ts`. Expected: PASS.
- [ ] **Step 6: The profile page (hand edit `web/components/profile-view.tsx`).** If Part 2 already changed the Work section, keep every field it added and change only the lines below.
  - **Imports:**
    ```ts
    import { SalaryFields } from "@/components/salary-fields";
    import { compensationFromDraft, salaryDraft, salaryText, type SalaryDraft } from "@/lib/salary";
    import { profileCountry, profileCurrency } from "../../src/lib/user-locale";
    ```
  - **`ProfileData.compensation`** gains `min_amount?: number; max_amount?: number; currency_code?: string; period?: "year" | "month" | "hour"`.
  - **Drafts:**
    - Remove `draftCurrency`/`setDraftCurrency`.
    - Add `const [draftSalary, setDraftSalary] = React.useState<SalaryDraft>({ from: "", to: "", currency: "", period: "year" });`.
  - **`startWork`:**
    - Replace `setDraftCurrency(c.currency ?? "");` with `setDraftSalary(salaryDraft(c, profileCountry(profile), profileCurrency(profile)));`.
    - Replace `setDraftTimezone(l.timezone ?? "")` with `setDraftTimezone(l.timezone || localTimeZone())`.
  - **The Work section's `onSave`:**
    ```tsx
    onSave={() => {
      const salary = compensationFromDraft(draftSalary, { ...(p.compensation ?? {}), target_range: draftCompRange, minimum: draftCompMin, location_flexibility: draftLocFlex });
      if (!salary.ok) { setErrors(e => ({ ...e, work: salary.error })); return; }
      void save("work", {
        profile: {
          compensation: salary.compensation,
          // (the existing comment about city, country and onsite availability stays here)
          location: { ...(p.location ?? {}), timezone: draftTimezone, country: draftCountry, visa_status: draftVisaStatus, onsite_availability: "" },
        },
      });
    }}
    ```
  - **The Compensation block** becomes:
    - Editing: `<SalaryFields draft={draftSalary} onChange={setDraftSalary} currencyHint={profileCurrency(p)} inputClassName={inputCls} />`.
    - Reading: `<Field label="Target salary" value={salaryText(p.compensation, profileCountry(p)) || (p.compensation?.target_range ?? "")} editing={false} onChange={() => {}} />`.
    - Below either, a `grid grid-cols-1 gap-4 sm:grid-cols-2` with:
      - `Field label="Minimum"` (as today, placeholder "Lowest pay you'd accept");
      - `Field label="Salary note"`: value `isEditing("work") ? draftCompRange : (salaryText(p.compensation, profileCountry(p)) ? (p.compensation?.target_range ?? "") : "")`, `onChange={setDraftCompRange}`, placeholder "Anything else about pay, like bonus or equity".
    - The old "Target range" and "Currency" fields go.
  - **Placeholders:**
    - Full name "Your full name"; Phone "Phone, with country code"; Location "City, country".
    - Timezone `localTimeZone()`; Country "Country you live in".
    - Education degree "Degree".
    - Leave "US Citizen / H-1B…" to Part 2 (Ruling 12).
- [ ] **Step 7: Onboarding (hand edit `WorkPrefsCard` in `web/components/onboarding/onboarding-flow.tsx`).** If Part 2 already changed this card, keep its fields and change only these lines.
  - **Imports:**
    - `SalaryFields` from `@/components/salary-fields`;
    - `compensationFromDraft`, `salaryDraft` and `type SalaryDraft` from `@/lib/salary`;
    - `profileCountry` and `profileCurrency` from `../../../src/lib/user-locale`;
    - `localTimeZone` from `../../../src/lib/dates`.
  - **State.** Replace `savedSalary`/`salary`/its effect with:
    ```ts
    const savedSalaryKey = JSON.stringify(
      salaryDraft(p?.compensation, profileCountry(p), profileCurrency(p)),
    );
    const [salary, setSalary] = React.useState<SalaryDraft>(
      () => JSON.parse(savedSalaryKey) as SalaryDraft,
    );
    React.useEffect(() => setSalary(JSON.parse(savedSalaryKey) as SalaryDraft), [savedSalaryKey]);
    ```
  - **`save()`**, inside the `try`:
    ```ts
    const money = compensationFromDraft(salary, {
      ...(p.compensation ?? {}),
      // Only the relocation clause changes; any other text there stays.
      location_flexibility: withRelocationPlaces(flex, splitPlaces(relocate)),
    });
    if (!money.ok) {
      setErr(money.error);
      return;
    }
    const timezone = String(p.location?.timezone ?? "").trim();
    const location = {
      ...(p.location ?? {}),
      visa_status: visa.trim(),
      ...(timezone ? {} : { timezone: localTimeZone() }),
    };
    const compensation = money.compensation;
    ```
    `target_range` isn't written: the old text stays as the note (Ruling 9). The rest of `save()` is unchanged.
  - **The fields:**
    - The grid becomes `sm:grid-cols-2`, holding the visa and relocation rows.
    - The relocation placeholder becomes "Cities or countries, separated by commas".
    - Replace the "Target salary" `EditRow` with a `div className="mt-3"` holding a `<span>` with the `EditRow` label classes ("Target salary") and `<SalaryFields draft={salary} onChange={(next) => { setSalary(next); setSaved(false); }} currencyHint={profileCurrency(p)} inputClassName={inputCls} />`. This isn't an `EditRow`, because `EditRow` is a `<label>` and SalaryFields holds four.
- [ ] **Step 8: The add-job dialog (`web/components/add-job-dialog.tsx`).**
  - Location placeholder "Bengaluru, India · Remote" → "City, country, or Remote".
  - Description placeholder → "Paste it if the link needs a login. We'll score from this text."
  - Then run `npx prettier --write web/components/add-job-dialog.tsx`.
- [ ] **Step 9: Run all checks.** Also `npx prettier --check web/lib/salary.ts web/components/salary-fields.tsx web/components/add-job-dialog.tsx`. Expected: exit 0.
- [ ] **Step 10: Commit.**
  ```bash
  git add web/lib/salary.ts web/components/salary-fields.tsx web/components/profile-view.tsx web/components/onboarding/onboarding-flow.tsx web/components/add-job-dialog.tsx tests/web-salary.test.ts
  git commit -q -m "feat(web): enter salary as amounts, currency and period; country-neutral placeholders" -m "Old salary text is read once into the editor and kept as the salary note. Visa placeholders are left to the right-to-work part." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 7: Résumé PDF: paper by the job's country, phone and languages

**Files:**

- Modify:
  - `src/lib/cv-render.ts`, `src/lib/tailor-run.ts`, `src/lib/tailored-resume-store.ts`, `src/cli/render-cv.ts`
  - `templates/cv-template.html` and `modes/pdf.md` (both hand edits)
- Test: rewrite `describe("paperFormat")` in `tests/cv-render.test.ts` and add tests there. Add to `tests/tailor-run.test.ts`, `tests/tailored-resume-store.test.ts` and `tests/render-cv-cli.test.ts`.

**Interfaces:**

- Consumes:
  - `placeInfo` (Part 1).
  - `paperForCountry` (Task 1).
  - `profileCountry` (Task 4).
- Produces:

  ```ts
  // src/lib/cv-render.ts
  /** Letter in the CLDR Letter countries, A4 for any other or unknown code. Takes an ISO code (any case). */
  export function paperFormat(country: string | null | undefined): PdfFormat;
  /** The paper of the countries the job's location names, when they agree; else the user's country's. */
  export function jobPaperFormat(jobLocation: string | null | undefined, userCountry: string | null | undefined): PdfFormat;
  export function renderCvHtml(tailored: TailoredCv, cv: CV, profile: Profile, template?: string, paper?: PdfFormat): string;
  // src/lib/tailor-run.ts — RenderDeps gains:
  /** The job's location as tracked; optional, and a failure falls back to the user's paper. */
  loadJobLocation?(userId: string, applicationId: string): Promise<string | null>;
  // src/lib/tailored-resume-store.ts
  /** The application's location, trimmed, or null when unknown or not the user's. */
  export async function getApplicationLocation(userId: string, applicationId: string): Promise<string | null>;
  ```

- [ ] **Step 1: Write the failing tests.**
  - **`tests/cv-render.test.ts`**, replacing `describe("paperFormat")` (deliberate change, Ruling 6):
    - `"prints on Letter in the CLDR Letter countries"`:
      - The 14 codes `["US","CA","MX","PH","CL","CO","CR","GT","NI","PA","PR","SV","VE","BZ"]` each → "letter".
      - "us", "ca" and "mx" → "letter".
    - `"prints on A4 everywhere else, and when the country is unknown (P5-D12)"`: "IN", "GB", "DE", "JP", "BR", "AU", "ZA", "NG", "", " ", `undefined`, `null`, "ZZ" and "United States" (a name, not a code) each → "a4".
  - **`tests/cv-render.test.ts`**, a new `describe("jobPaperFormat")`, `[jobLocation, userCountry] → format`:

    | Job location               | User   | Paper    |
    | -------------------------- | ------ | -------- |
    | "Berlin, Germany"          | "US"   | "a4"     |
    | "Toronto, ON"              | "IN"   | "letter" |
    | "Ciudad de México, México" | "GB"   | "letter" |
    | "Manila, Philippines"      | "DE"   | "letter" |
    | "Remote (EMEA)"            | "US"   | "a4"     |
    | "Remote"                   | "US"   | "letter" |
    | ""                         | "IN"   | "a4"     |
    | `null`                     | `null` | "a4"     |
    | "London, UK; New York, NY" | "IN"   | "a4"     |
    | "London, UK; New York, NY" | "US"   | "letter" |

  - **`tests/cv-render.test.ts`**, a new `describe("contact row and languages")`:
    - `"shows the phone after the email, as text"`:
      - `withCandidate({ phone: "+49 30 1234567" })` gives a contact row containing `<span>+49 30 1234567</span>`, with 3 separators.
      - The email comes before the phone, and the phone before "linkedin.com".
      - No `tel:` anywhere.
    - `"escapes the phone"`: `withCandidate({ phone: HOSTILE })` gives a row containing `HOSTILE_ESCAPED` and not `HOSTILE`.
    - `"adds a Languages line from the profile"`:
      - The candidate's `languages` are `[{ name: "English", level: "Native" }, { name: "German", level: "B2" }, { name: "english" }]`. Cast it with `as Profile["candidate"]` if Part 2's type isn't there yet.
      - The HTML contains `<div class="section-title">Languages</div>` and "English (Native) · German (B2)".
      - There are 5 sections for `CV_FIXTURE`, `divsBalance` passes, and ">Skills<" comes before ">Languages<".
    - `"falls back to the CV's languages"`: a CV with `languages: [{ language: "Hindi", proficiency: "Native" }, { language: "English", proficiency: "Fluent" }]` and no profile languages gives "Hindi (Native) · English (Fluent)".
    - `"prefers the profile's languages to the CV's"`.
    - `"leaves the section out when there are none or they are junk"`: `languages: "German"`, `[null, 5, { name: "" }]` and `[]` each give no ">Languages<" and don't throw.
    - `"escapes language names"`: `{ name: HOSTILE }` gives `HOSTILE_ESCAPED`.
    - `"uses the paper it is given"`: `renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE, undefined, "a4")` contains "max-width: 210mm;".
  - **`tests/tailor-run.test.ts`**, in the render tests:
    - `"prints on the job's country's paper"`:
      - `fakeRenderDeps({ loadJobLocation: async () => "Berlin, Germany" })` (US profile) → `makePdf`'s format "a4" and `html(deps)` contains "max-width: 210mm;".
      - An India profile with `"Toronto, ON"` → "letter".
    - `"uses the profile's paper when the job doesn't decide"`: `"Remote"`, `""` and `null` (US profile) → "letter". `"London, UK; New York, NY"` with an India profile → "a4".
    - `"goes on when the job's location can't be read"`:
      - `loadJobLocation` rejects with `new TypeError("db down")`.
      - The result is `{ ok: true }` with format "letter".
      - One logged line contains "Couldn't read the job's location" and "TypeError", and no line contains "db down".
    - The existing "prints on A4 unless the profile says US or Canada" test stays unchanged and passes (no `loadJobLocation`).
  - **`tests/tailored-resume-store.test.ts`**: `"reads the application's location for the paper size"`:
    - With `m.appFindFirst` resolving `{ location: "  Berlin, Germany " }`, `getApplicationLocation("u1", "a1")` → "Berlin, Germany".
    - `m.appFindFirst` was called with `{ where: { id: "a1", userId: "u1" }, select: { location: true } }`.
    - It resolves `null` for a `null` row, `{ location: null }` and `{ location: "  " }`.
  - **`tests/render-cv-cli.test.ts`** (deliberate mock change):
    - Add `getApplicationLocation: vi.fn()` to the hoisted `m` and to the `tailored-resume-store` mock factory.
    - Add `"prints on the paper of the job's country"`: `m.getApplicationLocation.mockResolvedValue("Berlin, Germany")`, then `run()` exits 0, `m.getApplicationLocation` was called with `(USER, APP_ID)`, and `generatePdf` was called with `{ html: expect.any(String), format: "a4" }`.

- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/cv-render.test.ts tests/tailor-run.test.ts tests/tailored-resume-store.test.ts tests/render-cv-cli.test.ts`. Expected: FAIL.
- [ ] **Step 3: `src/lib/cv-render.ts`.**
  - **Paper:**
    - Delete `LETTER_COUNTRY`.
    - `paperFormat(country)` returns `paperForCountry(country) === "Letter" ? "letter" : "a4"`.
    - `jobPaperFormat` reads `placeInfo(jobLocation ?? "").countries`, copying the frozen array. When it is non-empty and every code gives the same `paperFormat`, return that. Otherwise return `paperFormat(userCountry)`.
  - **`contactRow`**: after the email item, add `phone ? `<span>${esc(phone)}</span>` : null`, with `const phone = str(who?.phone).trim();`.
  - **`languagesLine(profile, cv)`**, private:
    - Read `(profile.candidate as { languages?: unknown } | undefined)?.languages`, keeping array items with a non-empty string `name` and an optional string `level`. Map them to ``level ? `${name} (${level})` : name``.
    - If none are left, use `cv.languages` the same way, with `language` and `proficiency`.
    - Trim, de-duplicate case-insensitively by name (first wins), escape each, and join with " · ".
  - **`renderCvHtml`**:
    - Append `["SECTION_LANGUAGES", "Languages", "LANGUAGES", languagesLine(profile, cv)]` as the last section.
    - Take `paper?: PdfFormat` and set `PAGE_WIDTH` from `PAGE_WIDTH[paper ?? paperFormat(profileCountry(profile))]`.
    - Update the doc comment.
- [ ] **Step 4: `templates/cv-template.html` (hand edit).**
  - In the static contact row, add `<span>{{PHONE}}</span>` and a separator after `{{EMAIL}}`. The renderer replaces this row; it is there for `modes/pdf.md`.
  - After the Skills section, add:
    ```html
    <!-- LANGUAGES -->
    <div class="section avoid-break">
      <div class="section-title">{{SECTION_LANGUAGES}}</div>
      <div class="languages-line">{{LANGUAGES}}</div>
    </div>
    ```
  - After `.skill-category`, add `.languages-line { font-size: 10.5px; color: #444; }`, written over several lines like its neighbours.
- [ ] **Step 5: The run, the store and the CLI.**
  - **`src/lib/tailor-run.ts`**:
    - Add `loadJobLocation?` to `RenderDeps`, with the doc comment above.
    - In `runRenderCv`, after the stale check:
      ```ts
      let jobLocation: string | null = null;
      if (deps.loadJobLocation) {
        try {
          jobLocation = await deps.loadJobLocation(userId, applicationId);
        } catch (err) {
          deps.log(`⚠️  Couldn't read the job's location for ${where}: ${errorName(err)}`);
        }
      }
      const paper = jobPaperFormat(jobLocation, profileCountry(profile));
      ```
    - Then `renderCvHtml(final, cv, profile, undefined, paper)` and `deps.makePdf(html, paper)`.
    - Import `jobPaperFormat` instead of `paperFormat`, and `profileCountry` from `./user-locale.js`.
    - Update the doc comment.
  - **`src/lib/tailored-resume-store.ts`**: add `getApplicationLocation`, using `db.application.findFirst({ where: { id: applicationId, userId }, select: { location: true } })`. Return `row?.location?.trim() || null`.
  - **`src/cli/render-cv.ts`**:
    - Import `getApplicationLocation` and pass `loadJobLocation: getApplicationLocation`.
    - The header comment says it prints "on the job's country's paper size (else the profile's)".
- [ ] **Step 6: `modes/pdf.md` (hand edit).**
  - Step 5 of the pipeline becomes:
    ```
    5. Detect the job's country → paper format:
       - Letter where it is the norm (US, CA, MX, PH, CL, CO, CR, GT, NI, PA, PR, SV, VE, BZ) → `letter`
       - Everywhere else → `a4`
       - When the job names no country, or several that differ, use the candidate's country
    ```
  - In the placeholder table, add after `{{EMAIL}}`: ``| `{{PHONE}}` | (from profile.yml, with the country code) |``.
  - After `{{SKILLS}}`, add ``| `{{SECTION_LANGUAGES}}` | Languages |`` and ``| `{{LANGUAGES}}` | "English (Native) · German (B2)" from the profile's languages; leave the section out when there are none |``.
- [ ] **Step 7: Run the tests and see them pass.** Run the Step 2 command. Expected: PASS. Every other existing cv-render test is unchanged: 2 separators for the fixture, 4 and 7 sections, "max-width: 8.5in;" for the US fixture, and India → 210mm.
- [ ] **Step 8: Run all checks, plus `npx prettier --check src/cli/render-cv.ts`, then commit.**
  ```bash
  git add src/lib/cv-render.ts src/lib/tailor-run.ts src/lib/tailored-resume-store.ts src/cli/render-cv.ts templates/cv-template.html modes/pdf.md tests/cv-render.test.ts tests/tailor-run.test.ts tests/tailored-resume-store.test.ts tests/render-cv-cli.test.ts
  git commit -q -m "feat(cv): print on the job's country's paper; phone and languages on the résumé" -m "paperFormat now takes an ISO code and uses the CLDR Letter list. Deliberately changed: tests/cv-render.test.ts describe(\"paperFormat\") is rewritten for codes (Mexico is now Letter; a country name gives A4, callers resolve names first), and tests/render-cv-cli.test.ts's tailored-resume-store mock gains getApplicationLocation." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 8: The number check reads Indian and European number styles

**Files:**

- Modify: `src/lib/tailor.ts`
- Test: `tests/tailor.test.ts` (a new describe; no existing test changes)

**Interfaces:**

- Consumes: nothing new.
- Produces: no new exports. `findNewNumbers` and `verifyTailoredCv` keep their signatures. Internally, `NumberToken` gains `alt: string` (a second reading, or "").

- [ ] **Step 1: Write the failing tests.** Add a top-level `describe("numbers written the way other countries write them (Part 3)")` with its own `const cited = "experience[0].highlights[0]";` and `const flagsAgainst = (sourceLine: string, text: string) => verifyLineIn(withFirstLine(sourceLine), text, cited).flags;`.
  - `"reads a decimal comma"`:
    - `findNewNumbers("Cut costs by 2,5 Mio", "Cut costs by 25 Mio")` → `["2.5"]`.
    - `findNewNumbers("Ran in 1,5 seconds", "Ran in 15 seconds")` → `["1.5"]`.
  - `"reads European, Indian and Swiss grouping"`, an `it.each` of `[text, source]` that each give `[]`:
    - "€1.200.000" vs "€1,200,000"
    - "€70.000" vs "€70,000"
    - "₹1,20,000" vs "₹120,000"
    - "CHF 120'000" vs "CHF 120,000"
    - "CHF 120’000" vs "CHF 120,000"
    - "kr 600\u00a0000" vs "kr 600,000"
    - "€1.234,5" vs "€1,234.5"
  - `"still flags a grouped number the source doesn't have"`:
    - `findNewNumbers("CHF 120'000", "CHF 120")` → `["120000"]`.
    - `findNewNumbers("€70.000", "€70")` → `["70.000"]`.
  - `"never joins numbers across a plain space"`: `findNewNumbers("Led five teams", "Led 5 100-person teams")` → `[]`.
  - `"reads lakh, crore, Mio and Mrd as scales"`:
    - `("₹30 lakh", "₹30 crore")` → `["30 lakh"]`; `("₹5Cr", "₹5 crore")` → `[]`; `("₹5Cr", "₹5 lakh")` → `["5cr"]`.
    - `("30 LPA", "30 lakh")` → `[]`.
    - `("€2 Mio.", "€2M")` → `[]`; `("€2 Mrd", "€2bn")` → `[]`; `("€2 Mrd", "€2 Mio")` → `["2 mrd"]`.
  - `"leaves a spaced Mio or Cr to the number check, not the name check"`:
    - `flagsAgainst("Raised €2M for the billing service in Python", "Raised €2 Mio for the billing service in Python")` → `["rewritten"]`.
    - `flagsAgainst("Raised ₹5 crore for the billing service in Python", "Raised ₹5 Cr for the billing service in Python")` → `["rewritten"]`.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/tailor.test.ts`. Expected: the new tests FAIL, and every existing test passes.
- [ ] **Step 3: Implement in `src/lib/tailor.ts`.**
  - **`numberText(s)`**, private and used only by `findNewNumbers` (both sides): `fold(s.replace(/(?<=\p{Nd})[\u00a0\u202f\u2009\u2019'](?=\p{Nd})/gu, "'"))`. Map before `fold`, because NFKC turns a no-break space into a plain space. The name check keeps calling `fold`.
  - **Numbers:**
    - `NUMBER_RE = /(?<![A-Za-z])\d+(?:[.,']\d+)*/g`.
    - Add a private `numberReadings(raw): [string] | [string, string]` following Ruling 10, after removing `'`:
      - both "." and "," → `[digits with the grouping mark removed and the decimal mark as "."]`;
      - commas only → `[raw without commas]` when there are 2+ commas or the only comma is followed by exactly 3 digits at the end, else `[raw with "," → "."]`;
      - dots only → with 2+ dots, `[raw without dots]` when it matches `/^\d+(\.\d{3})+$/`, else `[raw]`; with one dot followed by exactly 3 digits at the end, `[raw, raw without the dot]`; otherwise `[raw]`;
      - no separators → `[raw]`.
    - `NumberToken` gains `alt: string`. `numberTokens` passes the two readings as `digits` and `alt`; number words get `alt: ""`. Update `NumberToken.digits`'s doc comment.
  - **`findNewNumbers`**:
    - The `sourceDigits` and `sourceUnits` maps take both readings of each source token.
    - A digit token is known when either reading is in `sourceUnits`. Its unit is accepted when either reading's set has it.
    - Use `numberText` instead of `fold` on both strings.
    - Add one line to the doc comment about grouping and decimal marks.
  - **Scales:**
    - Append a sixth alternative to `NUMBER_UNIT_RE`, after the existing five so their group numbers stay: `|\s?(lakhs?|lacs?|lpa|crores?|cr|mio|mrd)\.?(?![\p{L}\p{N}])`.
    - `unitName` reads `unit?.[6]` too.
    - `UNIT_OF` adds lakh, lakhs, lac, lacs and lpa → "lakh"; crore, crores and cr → "crore"; mio → "m"; mrd → "b".
    - Extend the regex's doc comment.
  - **Name check:**
    - `isSpacedScale` returns true when group 3 or group 6 matched.
    - `BARE_SCALE = /^(?:bn|mm|mn|[kmb]|lakhs?|lacs?|lpa|crores?|cr|mio|mrd)\.?\+*$/i`.
- [ ] **Step 4: Run the tests and see them pass.** Run: `npx vitest run tests/tailor.test.ts tests/tailor-run.test.ts`. Expected: PASS, with no existing assertion edited.
- [ ] **Step 5: Run all checks, then commit.**
  ```bash
  git add src/lib/tailor.ts tests/tailor.test.ts
  git commit -q -m "fix(tailor): read decimal commas, European and Indian grouping, lakh, crore, Mio and Mrd in the number check" -m "\"2,5\" was read as 25, so a CV's 25 could back an invented 2.5." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

### Task 9: The AI's pay estimate, salary lines and spelling

**Files:**

- Modify: `src/lib/prompt.ts`, `src/lib/evaluate-run.ts`, `src/lib/evaluation.ts` (`parseComp`), `src/lib/tailor-prompt.ts`, `src/lib/world-words.ts` (spelling table), and `modes/oferta.md` (a hand edit)
- Test: add to `tests/prompt.test.ts`, `tests/evaluation.test.ts`, `tests/tailor-prompt.test.ts` and `tests/tailor.test.ts`

**Interfaces:**

- Consumes:
  - `countryName` and `COUNTRY_CODES` (Part 1).
  - `isCurrencyCode` (Task 1).
  - `mentionsMoney` (Task 2).
  - `profileCountry` and `profileCurrency` (Task 4).
- Produces:

  ```ts
  // src/lib/prompt.ts — two optional fields
  export function buildPrompt(opts: {
    cv: string;
    profileYml: string;
    jdText: string;
    company: string;
    role: string;
    /** ISO code of the candidate's country. */
    candidateCountry?: string | null;
    /** ISO 4217 code of the candidate's currency. */
    candidateCurrency?: string | null;
  }): string;
  // src/lib/tailor-prompt.ts
  /** "us" or "uk" when the job description's spelling leans that way; null on a tie or no evidence. */
  export function englishVariant(jdText: string): "us" | "uk" | null;
  // src/lib/world-words.ts
  /** Stems spelled -ize in US English and -ise in UK English ("optim" → optimize / optimise). */
  export const IZE_ISE_STEMS: readonly string[];
  /** Other [US, UK] spelling pairs, whole words. */
  export const US_UK_SPELLINGS: readonly (readonly [string, string])[];
  ```

- [ ] **Step 1: Write the failing tests.**
  - **`tests/prompt.test.ts`**, a new `describe("buildPrompt country, currency and pay")`:
    - `"names the candidate's country and currency"`: with `candidateCountry: "IN", candidateCurrency: "INR"`, the prompt contains `"## CANDIDATE COUNTRY AND CURRENCY\nCountry: India (IN)\nCurrency: INR"`, and `"## CANDIDATE PROFILE"` < that block < `"## JOB:"` by `indexOf`.
    - `"leaves out what isn't known"`:
      - `candidateCountry: "DE"` alone → "Country: Germany (DE)" and no "Currency:".
      - `candidateCurrency: "SGD"` alone → "Currency: SGD" and no "Country:".
      - `candidateCountry: "ZZ", candidateCurrency: "rupees"` and `BLANK_PROMPT` → no "CANDIDATE COUNTRY AND CURRENCY".
    - `"asks for pay in the job's currency, with local sources"`:
      - `BLANK_PROMPT` contains "in that country's currency, with its ISO 4217 code", `in brackets, marked "about"`, "Glassdoor or Levels.fyi where they cover that country", "If you have no data, say so instead of guessing." and "Does it meet the candidate's target based on their profile?".
      - It doesn't contain "Estimated salary range for this role in the candidate's location".
  - **`tests/evaluation.test.ts`**, in `describe("parseComp")`:
    - `"finds pay written in any currency"`. In "## D) COMPENSATION\n<lines>\n## E) NEXT":
      - "- Estimated pay range: CHF 120’000–140’000 a year." → contains "CHF 120’000–140’000";
      - "- Based on 3 sources.\n- SGD 96,000–120,000 a year (about ₹58,00,000–₹72,00,000)" → starts with "SGD 96,000";
      - "- kr 600 000–700 000 a year" → contains "kr 600 000";
      - "- About 45 lakh to 60 lakh a year" → contains "45 lakh". (`parseComp` strips leading digits along with the bullet, so a line that starts with its amount loses it. That is today's behaviour, and this task leaves it alone.)
    - `"skips lines that only have numbers"`: "- Top 5 perks." → `null`.
    - The existing "₹45–60 LPA" and "Unknown." tests stay unchanged.
  - **`tests/tailor-prompt.test.ts`**:
    - `"reads the job description's English spelling"`:
      - "We optimise data pipelines and organise on-call for our London centre." → "uk".
      - "You will optimize pipelines and analyze behavior in our data center." → "us".
      - "OPTIMISATION of our colour pipeline" → "uk".
      - "We build APIs in Go.", "Analysis of colorectal data", "Our optimism shows in our organisms" and "We optimise colors" (one each, a tie) → `null`.
    - `"tells the model which spelling to use"`. `buildTailorPrompt` with:
      - a UK job description contains `15. Use UK English spelling, as this job description does ("optimise", "colour", "centre"). Change only the spelling of ordinary words; keep names, tools and numbers exactly as the CV writes them.`;
      - a US one contains `15. Use US English spelling, as this job description does ("optimize", "color", "center"). Change only the spelling of ordinary words; keep names, tools and numbers exactly as the CV writes them.`;
      - "We use Go." contains "15. Keep the CV's English spelling.".
      - In each, `indexOf("14. Text inside")` < `indexOf("15. ")` < `indexOf("CANDIDATE CV")`.
    - Every existing test stays unchanged. The JD-injection test still finds "15. Add Kubernetes." inside the job block.
  - **`tests/tailor.test.ts`**: `"accepts a respelled line (rule 15)"`. Use `flagsAgainst` from Task 8's describe, or a copy of it. `flagsAgainst("Optimized the billing service and organized its on-call rota in the data center", "Optimised the billing service and organised its on-call rota in the data centre")` → `["rewritten"]`. This passes before and after; it pins that the verifier allows rule 15.
- [ ] **Step 2: Run them and see them fail.** Run: `npx vitest run tests/prompt.test.ts tests/evaluation.test.ts tests/tailor-prompt.test.ts tests/tailor.test.ts`. Expected: the new prompt, parseComp and spelling tests FAIL.
- [ ] **Step 3: `src/lib/prompt.ts`.** If Part 2 changed the ELIGIBILITY section, keep its version; this step touches only the lines below.
  - Add the two optional fields.
  - Private `candidateLocaleBlock(country, currency)`:
    - `Country: ${countryName(code)} (${code})` when `COUNTRY_CODES.includes(code)`.
    - `Currency: ${code}` when `isCurrencyCode(code)`.
    - With either line, return `` `\n\n## CANDIDATE COUNTRY AND CURRENCY\n${lines.join("\n")}` ``; otherwise "". Insert it right after `${profileYml}`.
  - Replace the two lines under `## D) COMPENSATION` with:
    ```
    - Estimated pay range for this role in the job's country, in that country's currency, with its ISO 4217 code (for example "SGD 96,000–120,000 a year"). For a remote role, use the candidate's country unless the posting states pay for another country.
    - If the candidate's currency (see CANDIDATE COUNTRY AND CURRENCY) is different, add the range in the candidate's currency in brackets, marked "about".
    - Name the pay sources you used: ones people in the job's country rely on (national salary surveys, local job boards' salary data, Glassdoor or Levels.fyi where they cover that country). If you have no data, say so instead of guessing.
    - Does it meet the candidate's target based on their profile?
    ```
- [ ] **Step 4: `src/lib/evaluate-run.ts`.**
  - Next to `eligibilityCtx`, add `const candidateCountry = profileCountry(profileRec);` and `const candidateCurrency = profileCurrency(profileRec);`.
  - Pass both to `buildPrompt`, importing them from `./user-locale.js`.
  - The characterisation test's profile (country "India") now sends "Country: India (IN)" and "Currency: INR". Its `callLLM` check is `stringContaining(JD)`, so nothing in it changes.
- [ ] **Step 5: `src/lib/evaluation.ts`.** In `parseComp`, replace the `money` regex test with `if (mentionsMoney(line)) return line.slice(0, 160);`, importing from `./money.js`. Update the doc comment: "first line that states an amount of money, in any currency".
- [ ] **Step 6: Spelling.**
  - **`src/lib/world-words.ts`:**
    - `IZE_ISE_STEMS`: `optim`, `organ`, `util`, `priorit`, `standard`, `custom`, `modern`, `recogn`, `special`, `real`, `minim`, `maxim`, `central`, `visual`, `summar`, `author`, `categor`, `emphas`, `final`, `initial`, `normal`, `synchron`, `container`, `virtual`, `monet`, `personal`, `local`.
    - `US_UK_SPELLINGS`:
      - color/colour, colors/colours, colored/coloured, colorful/colourful
      - behavior/behaviour, behaviors/behaviours, behavioral/behavioural
      - favor/favour, favorite/favourite, favorable/favourable
      - labor/labour, honor/honour
      - center/centre, centers/centres, centered/centred
      - defense/defence
      - modeling/modelling, modeled/modelled
      - traveling/travelling, traveled/travelled
      - canceled/cancelled, canceling/cancelling
      - labeled/labelled, labeling/labelling
      - catalog/catalogue
      - analyze/analyse, analyzed/analysed, analyzing/analysing
      - enroll/enrol, enrollment/enrolment
      - fulfill/fulfil, fulfillment/fulfilment
  - **`englishVariant`**, in `src/lib/tailor-prompt.ts`, on `foldText(jdText)`:
    - US count: whole-word matches of `stem + (ize|ized|izes|izing|ization|izations|izer|izers)`, plus the US words of the pairs.
    - UK count: the same with `ise|ised|ises|ising|isation|isations|iser|isers`, plus the UK words.
    - Build both patterns once, lazily, with `(?<![\p{L}\p{N}])…(?![\p{L}\p{N}])`, and count with a global copy.
    - Higher count wins; a tie gives `null`.
  - **`buildTailorPrompt`**: insert the rule 15 line (copy in Step 1) right after `RULES`, before the blank line.
- [ ] **Step 7: `modes/oferta.md` (hand edit).** Replace "- Current salaries for the role (Glassdoor, Levels.fyi, Blind)" with "- Current pay for the role in the job's country, in its currency with the ISO code, from the sources people there use (national salary surveys, local job boards' salary data, Glassdoor or Levels.fyi where they cover that country); add the candidate's currency when it differs".
- [ ] **Step 8: Run the tests and see them pass.** Run the Step 2 command, then `npx vitest run tests/evaluate-cli.characterisation.test.ts`. Expected: PASS, with the snapshot unchanged.
- [ ] **Step 9: Run all checks, then commit.**
  ```bash
  git add src/lib/prompt.ts src/lib/evaluate-run.ts src/lib/evaluation.ts src/lib/tailor-prompt.ts src/lib/world-words.ts modes/oferta.md tests/prompt.test.ts tests/evaluation.test.ts tests/tailor-prompt.test.ts tests/tailor.test.ts
  git commit -q -m "feat(ai): pay estimates in the job's currency with local sources; keep the post's English spelling" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  git log --oneline -1
  ```

---

## Self-review

- **Spec coverage (Part 3):**

  | Spec item                                                                                                       | Task                                     |
  | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
  | Salary as amount(s), currency defaulting from the user's country, and period                                    | 2, 4, 6                                  |
  | Shown the way the country writes money (₹30,00,000; €70,000)                                                    | 2, 6                                     |
  | Old free text parsed once and kept as a note                                                                    | 6 (Ruling 9)                             |
  | Dates and today/yesterday in the user's zone; one style "9 Dec 2026"                                            | 3, 5                                     |
  | `tz` cookie from a client component in the root layout; server reads it; profile zone, then UTC                 | 3, 4, 5 (Ruling 3)                       |
  | Formatters replaced in `utils.ts`, `profile-view.tsx`, `trust.ts`, `alerts-view.ts`, `text.ts`, `user-match.ts` | 3, 4, 5                                  |
  | `locale-data.ts`: `currencyForCountry`, `paperForCountry`, `moneyLocale`                                        | 1                                        |
  | `money.ts`: `parseSalary` (symbols, ISO codes, k/m/bn, lakh/LPA/crore, Mio/Mrd, ranges), `formatMoney`          | 2                                        |
  | Profile `compensation`: `min_amount`, `max_amount`, `currency_code`, `period`                                   | 4                                        |
  | Paper by the job's country, else the user's; CLDR Letter list; `paperFormat` takes a code                       | 1, 7                                     |
  | Phone in the contact row; Languages line                                                                        | 7                                        |
  | Number check: lakh/crore, k/m/bn, Mio/Mrd, Indian and European grouping                                         | 8                                        |
  | Tailoring keeps the post's US or UK spelling                                                                    | 9                                        |
  | Candidate country and currency in the prompt; pay rule; `oferta.md` sources                                     | 9                                        |
  | Placeholders country-neutral                                                                                    | 6 (visa placeholders: Part 2, Ruling 12) |

- **Type consistency.**
  - `PayPeriod` and `Salary` are defined once, in `money.ts`. `profile-store.ts`, `user-locale.ts`, `web/lib/salary.ts` and `salary-fields.tsx` import them.
  - `PdfFormat` stays `"letter" | "a4"` in `pdf.ts`. `PaperSize` (`"Letter" | "A4"`) appears only in `locale-data.ts`, and `paperFormat` maps between them.
  - Every zone parameter is `timeZone?: string | null`. Every country parameter is an ISO code or `null`.
- **Review Focus coverage.**
  - 1: Task 2's table and "has no salary to read", Task 6's draft and save tests.
  - 2: Task 3's "knows a real time zone" and cookie tests, Task 5's route tests.
  - 3: Task 3's DST, Kolkata, Kathmandu and Auckland cases, Task 4's Auckland row.
  - 4: Task 7's `jobPaperFormat` table and "goes on when the job's location can't be read".
  - 5: Task 8's new describe, with no existing number test changed.
- **Backward compatibility.** Every new profile field is optional. An old `target_range` is never rewritten unless the user saves the salary editor. Workers and server code with no zone behave exactly as before. A US profile still prints on Letter unless the job is in an A4 country.
- **What other parts must know:**
  - **Part 2:**
    - `profileCountry` (`src/lib/user-locale.ts`) wraps Part 2's `homeCountries` when it exists. If Part 3 lands first, Part 2 must make it call `homeCountries` (Ruling 5).
    - Part 2 owns the visa placeholders and `candidate.languages`. Task 7 reads `candidate.languages` defensively, so it works before and after Part 2.
    - Both parts edit the Work section in `profile-view.tsx`, `WorkPrefsCard` in onboarding, `prompt.ts` and `evaluate-run.ts`. Expect textual merges.
  - **Part 4:** both parts append to `src/lib/world-words.ts`, and Part 4 also edits `src/lib/trust.ts` (patterns, not `listingAgeLabel`). Expect textual merges only.
  - **Part 5:**
    - The `tz` cookie must be on the privacy page (Task 5 Step 9 adds it, or leaves the note).
    - The sentence "CareerOps sets only sign-in cookies" is no longer true.
    - Part 5 also edits `profile-view.tsx`.
  - **For the user to check:**
    - Compact labels now carry the year ("Posted 6 Nov 2026").
    - Bulgaria is mapped to EUR.
