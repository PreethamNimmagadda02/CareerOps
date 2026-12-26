# Works anywhere: design

Status: decided by Claude on the user's instruction "take autonomous decisions
and get it done" (2026-12-23). The user picked the scope: an English interface,
usable from any country. Everything else below is Claude's call and is listed
under "Calls I made".

## Why

The user asked for CareerOps to be "location agnostic, anybody in any part of
the world can use it equally effectively and keep everything generalised".
Today the app quietly assumes a US job seeker:

- The visa check knows only US terms (H-1B, OPT, green card) and gives the user
  one "needs sponsorship" answer for every country. A user who writes "Indian
  citizen; need sponsorship abroad" sees a Bangalore job that says "Indian
  citizens only" blocked as "Can't sponsor visas", and every home-country job
  gets "Doesn't say whether it sponsors visas". London jobs show US H-1B counts.
- Matching uses ASCII word boundaries, so "Malmö", "Łódź" and "東京" never
  match; "Bengaluru" doesn't match "Bangalore"; "remoto" and "Homeoffice" aren't
  remote; "Remote - México" reads as "M".
- Only Greenhouse, Lever and Ashby on their US hosts are read, and the browser
  fallback keeps only English job titles.
- Salary and currency are free text with US placeholders; dates are shown in
  UTC; résumés pick Letter paper only for "US"/"Canada"; there is no phone or
  languages line on the résumé.
- There is no privacy notice, no data export and no way to delete an account,
  and résumés go to AI providers without saying so.

The full sweep, with file and line references, is in the session's recon notes;
the parts that matter are repeated in each part below.

## Goals

1. Any place name, in any language or script, is understood: a job or a user
   location resolves to ISO 3166-1 alpha-2 country codes (and a city when it
   names one) without a network call.
2. Eligibility is judged per job country: the user says where they can already
   work, and sponsorship only matters for jobs outside those countries.
3. Employer sponsor data works for any country that publishes it, and only shows
   for jobs in that country.
4. Money, dates and résumés follow the user's (or the job's) country.
5. Job boards used outside the US are read, and non-English listings are kept.
6. Every user can see how their data is handled, download it, and delete it.

## Non-goals (this round)

- A translated interface, AI answers in other languages, or résumés written in
  other languages (the user chose English interface, any country).
- Hosting data in more than one region (stays in ap-southeast-2).
- Email or phone sign-in (needs an email provider; see "Steps that need you").
- Reading LinkedIn, Indeed, Naukri, StepStone, Seek or other aggregators: their
  terms forbid scraping and they offer no open job API.
- Photo, date of birth, marital status or nationality on the résumé.
- Currency conversion between currencies.

## Anti-goals (a failure even if it works)

- Blocking a job the user can actually get. When a country, a right or a quote
  can't be pinned down, the job is "check" at most, never "blocked".
- Hard-coding one country's rules in logic. Country knowledge lives in data
  tables in one place (`src/lib/geo/`) or comes from `Intl` (Node ships full
  ICU); logic reads it the same way for every country.
- Any regression for a US user: everything that works for them today keeps
  working (the existing tests stay green unless a test pinned US-only behaviour
  that this design deliberately changes, and then the change is named in the
  commit).
- A network call per job location (no bulk geocoding).

## Build order

| #   | Part                                      | Depends on |
| --- | ----------------------------------------- | ---------- |
| 1   | Places: understand any place name         | —          |
| 2   | Right to work, per country                | 1          |
| 3   | Money, dates and résumé conventions       | 1          |
| 4   | Job boards used worldwide                 | 1          |
| 5   | Your data: privacy notice, export, delete | —          |

One branch, `feat/location-agnostic`, cut from `feat/tracker-truth` (PR #3)
because part 2 rewrites the eligibility code that PR adds. One plan per part,
written just before that part is built, so each plan reads the code as the
earlier parts left it.

## Rules every part follows

- No new npm dependencies and nothing downloaded. Country, region and language
  names come from `Intl.DisplayNames` (full ICU is present: Node reports ICU
  77.1). Anything Intl doesn't have (cities, regions, demonyms, currencies,
  paper sizes, subdivisions, multilingual words) is a typed data table in the
  repo.
- Unknown never blocks (see Anti-goals). Unknown resolves to today's behaviour
  or to "check".
- Matching text is folded the same way everywhere: Unicode NFKD, combining marks
  removed, lower case, "ß" → "ss", dashes and quotes normalised, spaces
  collapsed. Word boundaries are Unicode-aware; for Han, Hiragana, Katakana and
  Thai, which don't put spaces between words, no boundary is required.
- Interface copy is plain English, short, no jargon, same tone as today.
  Country names shown to users are the English names from Intl.
- Stored data stays backward compatible: old profiles, old eligibility facts
  and old postings keep working without a backfill. New profile fields are
  optional.
- Tests: vitest, test-first. No real LLM calls, no scan or evaluate CLIs, no
  worker. End-to-end tests use the isolated database guard in
  `tests/e2e/setup/isolated-db.ts`. Never `vitest -u`.
- Migrations: new Prisma migration folders only, applied to local test
  databases only. Never against production.
- Formatting: run Prettier on files you create or touch, except these files,
  which already fail Prettier at HEAD and are hand-edited only:
  `web/components/dashboard.tsx`, `web/components/profile-view.tsx`,
  `web/components/site-header.tsx`, `web/components/user-menu.tsx`,
  `web/app/api/profile/route.ts`, `web/lib/tracker.ts`.
- Commit messages end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Part 1 — Places: understand any place name

### What the user sees

- A user who prefers "Bengaluru" gets jobs listed as "Bangalore", "Bengaluru,
  Karnataka" or "Bangalore, IN"; "München" matches "Munich"; "Malmö" matches
  "Malmo"; "東京" matches "Tokyo, Japan" and "東京都".
- A user who lists a country ("Germany") gets jobs in any German city, written
  in any language ("Berlin", "Köln", "Allemagne").
- A user who lists a region ("Europe", "EMEA", "DACH", "LATAM") gets jobs in
  its countries.
- "Remoto - México", "Télétravail (France)", "Homeoffice, Deutschland" and
  "Remote (EMEA)" are read as remote and limited to the right countries.
- Nothing visible changes for places that already matched.

### Design

New module `src/lib/geo/` (pure, synchronous, no I/O, cached lazily):

- `fold.ts` — `foldText(text: string): string` (the folding rule above) and
  `unicodeWordPattern(words: readonly string[]): RegExp` (Unicode-aware
  boundaries, longest alternative first, matches folded text). Replaces the
  ASCII `\b` patterns in `src/lib/matching.ts`.
- `countries.ts` — `COUNTRY_CODES: readonly string[]` (every ISO alpha-2 code
  Intl names, minus private-use and grouping codes, as
  `eligibility.ts:NOT_A_COUNTRY_CODE` does today), `countryName(code): string`
  (English), `countryFromName(text): string | null`. Names come from
  `Intl.DisplayNames` in a fixed list of about 40 locales (at least: en, de, fr,
  es, pt, it, nl, sv, da, no, fi, pl, cs, hu, ro, tr, ru, uk, el, he, ar, fa,
  hi, bn, ta, te, ur, id, ms, vi, th, zh, ja, ko), plus a small alias table
  ("usa", "u.s.", "america", "uk", "great britain", "england", "scotland",
  "wales", "uae", "ksa", "holland", "czech republic", "turkey", "south korea",
  "korea"…), alpha-3 codes for the countries job boards use (USA, GBR, IND, DEU,
  FRA, CAN, AUS, NLD, ESP, BRA, MEX, SGP, IRL, ARE, POL, ISR, JPN, CHN), and a
  demonym table (`demonymCountry("Indian") === "IN"`) covering every country
  for parts 2 and 3. Two-letter codes count only as a whole, upper-case segment
  ("Berlin, DE"), never inside prose ("in", "us").
- `regions.ts` — `regionMembers(name): string[] | null` for Europe, EU, EEA,
  EMEA, APAC, Asia, LATAM, Latin America, South America, Central America,
  Caribbean, North America, Americas, Africa, Middle East, MENA, GCC, Oceania,
  ANZ, DACH, Nordics, Scandinavia, Benelux, CEE, Baltics, SEA / Southeast Asia.
  Moves the `REGIONS` set out of `eligibility.ts`.
- `subdivisions.ts` — first-level subdivisions (names and the usual short codes)
  for the countries whose job posts write "City, ST": United States, Canada,
  Australia, India, Brazil, Mexico, Germany, plus the UK nations.
  `subdivisionCountry(text): string | null`. "CA" after a US city is
  California; "CA" alone or after a Canadian city is Canada.
- `cities.ts` — a curated table of about 500 cities that appear in job posts
  worldwide, every continent, each `{ key, country, names[] }` with the English
  name, the local name(s) and common old or alternate spellings (Bengaluru /
  Bangalore, Gurugram / Gurgaon, Mumbai / Bombay, München / Munich, Köln /
  Cologne, Kraków / Krakow, Zürich / Zurich, Lisboa / Lisbon, São Paulo / Sao
  Paulo, 東京 / Tokyo, Ho Chi Minh City / Saigon…). Key format `"<folded
english name>|<CC>"`.
- `places.ts` —
  ```ts
  export interface PlaceInfo {
    /** ISO alpha-2 codes of every country the text names or implies through a city, a subdivision or a region, de-duplicated, in order of appearance. */
    countries: string[];
    /** Keys of every city the text names. */
    cities: string[];
    /** True when the text marks the role remote, in any supported language. */
    remote: boolean;
    /** For a remote role: "anywhere" when unrestricted, else the ISO codes it is limited to ([] when the limit names nothing recognisable). null when not remote. */
    remoteCountries: "anywhere" | string[] | null;
  }
  export function placeInfo(text: string): PlaceInfo;
  ```
  It splits multi-place strings (";", "|", " / ", " or ", newlines), and keeps
  the existing remote-qualifier shapes of `matching.ts:remoteRestriction`
  ("Remote (US / India)", "Remote - US only", "US Remote", "United States
  (Remote)") with any letters, not `[a-z]`.
- `src/lib/world-words.ts` — one home for the multilingual word lists: remote
  words (remote, remoto, à distance, télétravail, teletrabajo, home office,
  homeoffice, mobiles arbeiten, telewerk, zdalnie, distans, etätyö, uzaktan,
  удалённо/удаленно, リモート, 远程, 원격, wfh, work from home, distributed,
  anywhere), "worldwide" words, and the lists parts 3 and 4 add.

Matching (`src/lib/matching.ts`, `web/lib/matching-defaults.ts`):

- Title and location keywords use `unicodeWordPattern` on folded text.
- `locationMatch` first resolves the job location and each preferred location
  with `placeInfo`: it matches on a shared city key, on a preferred country the
  job is in, or on a preferred region containing the job's country. Remote jobs
  follow `remote_ok` and `remoteCountries` (anywhere, or a limit that includes
  a preferred or eligible country). When neither side resolves, the existing
  keyword match runs unchanged, so nothing that matched before stops matching.
- The country alias groups in `matching.ts` and `COUNTRY_ALIASES` in
  `eligibility.ts` go; both use `countryFromName`.
- `matching-defaults.ts` keeps letters from any script when splitting a target
  title, and also adds the whole title as a phrase, so noun-first titles
  ("Ingeniero de software", "Développeur backend") and compounds
  ("Softwareentwickler") match.
- `web/app/api/job-titles/route.ts` stops dropping non-ASCII suggestions.

Postings: when a board gives a structured country that the location text
doesn't already name (part 4 wires the sources), the stored location gets
", <English country name>" appended, so every later reader sees it. No schema
change.

## Part 2 — Right to work, per country

### What the user sees

- Onboarding and the profile ask "Where can you already work without a visa
  sponsor?" — a country picker with an "All EU/EEA countries" shortcut —
  pre-filled from the résumé and the user's country. And "Languages you can
  work in", pre-filled from the résumé.
- A job in a country on that list never shows a sponsorship reason. A job
  elsewhere shows "Can't sponsor visas" (blocked, with the quote) or "Doesn't
  say whether it sponsors visas" (check), as today.
- A job that needs existing work rights or citizenship in a country the user
  can't work in ("Indian citizens only", "Must be authorized to work in the
  US") is blocked with the quote; in a country they can work in, it says
  nothing.
- Employer sponsor history shows only for jobs in the country the data covers:
  US H-1B counts on US jobs, the UK register on UK jobs, and any other country
  the operator imports.
- "Needs German" appears only when the user hasn't listed German; a job that
  requires English shows "Needs English" only when the user hasn't listed
  English and has listed languages.

### Design

Profile (`src/lib/profile-store.ts`, optional fields, no migration):

- `location.work_countries?: string[]` — ISO codes where the user can work
  without sponsorship (citizenship, permanent residence, an open work permit).
- `candidate.languages?: { name: string; level?: string }[]` — `name` in
  English or any language; compared via `languageCode(name)` (Intl language
  display names across the part 1 locale list, plus ISO 639-1 codes).

`src/lib/work-rights.ts`:

```ts
export interface WorkRights {
  /** ISO codes where the user can work without sponsorship. */
  countries: string[];
  /** False when the profile doesn't say enough; then nothing blocks on sponsorship. */
  known: boolean;
}
export function workRights(profile: Profile | null): WorkRights;
```

`work_countries` when set and non-empty → known. Otherwise inferred from the
free-text visa status and country, for profiles saved before this change:
citizenship / permanent residence / green card / passport of a named country or
demonym → that country; "authorized"/"no sponsorship needed" with no named
country → the profile country; a named work-visa type (H-1B, OPT, CPT, F-1, J-1,
L-1, TN, Blue Card, Skilled Worker, Tier 2, ICT, TSS/482, Employment Pass,
S Pass, work permit, iqama…) → not the profile country; "needs sponsorship"
with "abroad/outside/elsewhere/other countries", or with no visa type at all →
the profile country is a work country; nothing usable → `known: false`.
`sponsorshipNeed` stays exported for callers that still use it, built on the
same word lists.

Eligibility (`src/lib/eligibility.ts`):

- `EligibilityContext` becomes `{ rights: WorkRights; languages: string[] }`
  (`languages` = ISO 639-1 codes; empty = not stated).
- `judgeEligibility(facts, ctx, jobLocation: string | null)`. The job's
  countries come from `placeInfo(jobLocation)` and the remote scope fact
  (country names and regions resolved with part 1). Per job, the need is:
  `unknown` when `!rights.known` or no job country resolves; `no_need` when the
  role is remote anywhere or any job country is in `rights.countries`; else
  `needs`. The existing rules then run with that per-job need.
- `WORK_AUTHORIZATION` is now judged: required countries resolved to codes; any
  not in `rights.countries` with a verified quote and `rights.known` → blocked
  ("Needs existing right to work in <country>"); unresolvable → nothing.
- Remote limits block only when every listed entry resolves to countries, none
  is a work country, `rights.known`, and the quote was verified. Otherwise check.
- Languages: the prompt's LANGUAGES line becomes "every language the posting
  requires, including English". Required languages missing from
  `ctx.languages` → check. When `ctx.languages` is empty, English is assumed
  (the interface is English), so stored facts written under the old prompt
  ("never contains English") judge as they do today.
- All callers pass the job location: `src/lib/tracker.ts:rejudgeEligibility`
  (select `location`), `src/lib/evaluate-run.ts`, `web/lib/eligibility-view.ts`.

Employer sponsor data (`prisma/schema.prisma`, `src/lib/sponsorship.ts`,
`src/cli/sponsors-import.ts`):

- `EmployerSponsorship` gains `country String @default("US")` and
  `source String @default("uscis-h1b")`; the unique key becomes
  `[country, source, employerKey, fiscalYear]`. Existing rows keep working.
- `sponsorHistoryFor(companies, country)` reads only that country's rows; the
  tracker passes the job's first resolved country and shows the line only when
  the per-job need is `needs`.
- `sponsorHistoryLine` words each source: US: today's H-1B wording; register
  sources: "On the <country> register of licensed visa sponsors (<year>)".
- Importer presets: `--source uscis` (today's default), `--source uk-register`
  (gov.uk "Register of licensed sponsors: workers" CSV: Organisation Name,
  Town/City, County, Type & Rating, Route), and `--source generic --country CC
--name-column "<header>" [--year N]` for any other country's published list.

Résumé extraction (`web/lib/resume-extract.ts`) also extracts languages and the
countries the résumé says the person is a citizen or permanent resident of.
Onboarding and the profile show the two new fields; saving them re-judges
eligibility as today.

## Part 3 — Money, dates and résumé conventions

### What the user sees

- Salary is entered as amount(s), currency (defaulting from the user's country)
  and period, and is shown the way that country writes money (₹30,00,000 for
  India, €70,000 for Germany). Old free text is parsed once and kept as a note.
- Dates and "today/yesterday" follow the user's own time zone; one date style
  everywhere ("9 Dec 2026").
- Résumé PDFs use the job's country's paper size when tailoring for a job (else
  the user's country; Letter for the CLDR Letter countries: US, CA, MX, PH, CL,
  CO, CR, GT, NI, PA, PR, SV, VE, BZ; A4 otherwise). The contact line includes
  the phone number; a Languages line appears when languages are known.
- Placeholders and examples are country-neutral or follow the user's country.
- The AI's pay estimate is in the job's local currency with its ISO code (and
  the user's currency when different), using pay sources for that country.

### Design

- `src/lib/geo/locale-data.ts`: `currencyForCountry(cc): string | null`
  (ISO 4217 for every country code), `paperForCountry(cc): "Letter" | "A4"`,
  `moneyLocale(cc): string` (`en-<CC>`, falling back to `en`).
- `src/lib/money.ts`: `parseSalary(text, defaultCurrency?)` →
  `{ min?: number; max?: number; currency?: string; period?: "year" | "month" | "hour" } | null`
  — symbols ($ € £ ₹ ¥ ₩ ₦ R$ …), ISO codes, k/m/bn, lakh/LPA/crore, Mio/Mrd,
  ranges with -, –, "to"; `formatMoney(amount, currency, cc)` via
  `Intl.NumberFormat`.
- Profile `compensation` gains optional `min_amount`, `max_amount`,
  `currency_code`, `period`; free-text fields stay for the AI and for display
  when the structured ones are empty.
- `src/lib/dates.ts`: `formatDay(date, timeZone?)`,
  `calendarDaysAgo(date, now, timeZone?)`; the browser sets a `tz` cookie from
  `Intl.DateTimeFormat().resolvedOptions().timeZone` (small client component in
  the root layout); server code reads it, falling back to the profile time zone,
  then UTC. Replaces the `en-GB`/`en-US`/UTC formatters in `web/lib/utils.ts`,
  `web/components/profile-view.tsx`, `src/lib/trust.ts`,
  `web/lib/alerts-view.ts`, `src/lib/text.ts`, `src/lib/user-match.ts`.
- `src/lib/cv-render.ts`: `paperFormat` takes an ISO code (callers resolve with
  `placeInfo` / `countryFromName`); `tailor-run.ts` passes the job's country
  first. Phone in the contact row; Languages line from
  `candidate.languages`.
- `src/lib/tailor.ts` number check also reads lakh/crore, k/m/bn, Mio/Mrd and
  Indian/European digit grouping; `src/lib/tailor-prompt.ts` keeps the post's
  English spelling variant (US or UK).
- `src/lib/prompt.ts`: user's country and currency in the candidate block; pay
  estimate rule as above. `modes/oferta.md` pay sources made country-neutral.

## Part 4 — Job boards used worldwide

### What the user sees

- Companies whose careers pages run on SmartRecruiters, Workable, Recruitee,
  Personio or Workday, and EU-hosted Greenhouse and Lever boards, are read
  through their public job APIs (faster and more complete than the browser).
- The browser fallback keeps non-English job titles.
- The company list includes verified employers across Europe, the UK, India,
  Southeast Asia, Latin America, the Middle East, Africa and Oceania.
- Sign-in walls and open-ended "talent pool" listings are recognised in common
  languages.

### Design

- `src/lib/sources/` — one adapter per board type with a shared shape
  `{ id, slugFrom(url): string | null, fetchJobs(slug, company): Promise<Job[]> }`;
  `scanner.ts` keeps its exported functions and delegates. Existing Greenhouse,
  Lever and Ashby logic moves into adapters unchanged, plus EU hosts
  (`job-boards.eu.greenhouse.io`, `jobs.eu.lever.co` → `api.eu.lever.co`).
- New adapters: SmartRecruiters (`api.smartrecruiters.com/v1/companies/{id}/postings`),
  Workable (public widget API), Recruitee (`{company}.recruitee.com/api/offers/`),
  Personio (`{company}.jobs.personio.de|.com/xml`, parsed without a new
  dependency), Workday (career site `cxs` JSON endpoint, paged). Each maps the
  structured country into the location (part 1 rule) and the publish date into
  `postedAt` where given. Tests use hand-built fixtures that follow each API's
  documented shape; adapters may be checked against the documentation with web
  reads, and fetched responses are not saved into the repo.
- `scanner.ts:scanCompanyBrowser` keeps links whose text or URL matches the
  multilingual role and job-path words in `world-words.ts`.
- `src/lib/jd.ts` and `src/lib/trust.ts` take their sign-in-wall, job-text and
  open-ended phrases from `world-words.ts`, adding the main European languages.
- `scripts/portals.json` gains verified non-US companies (target about 100,
  spread over the regions above), each checked by reading its board's public
  API once and confirming it lists jobs.

## Part 5 — Your data

### What the user sees

- A "Privacy" link in the footer and on the résumé upload step opens `/privacy`:
  what is stored, where (AWS, Sydney, Australia), which AI providers read
  résumé and job text (named from `src/lib/llm.ts`), what cookies are set, how
  long data is kept, and how to export or delete it.
- Profile → "Your data": "Download my data" (one JSON file) and "Delete my
  account" (type DELETE to confirm; then signed out).

### Design

- `web/app/privacy/page.tsx` — static, public (add to the auth allow-list).
- `GET /api/account/export` — JSON attachment: the user's Postgres rows
  (applications, notes, outcomes, events, alerts state, tailored résumés,
  queued jobs) plus the DynamoDB profile and CV; stored file keys listed, files
  not embedded. Shared tables (postings, portals, sponsor data) excluded.
- `POST /api/account/delete` with `{ confirm: "DELETE" }` — deletes the user's
  S3 objects, DynamoDB items and Postgres rows (cascade from `User`), never a
  shared table; idempotent; then the client signs out.
- Résumé upload step: one line naming the AI providers, linking to `/privacy`.

## Approaches considered

1. **Offline place tables plus Intl (chosen).** Deterministic, free, fast, no
   policy risk; cost: a curated city table that can miss small towns (those fall
   back to today's keyword matching).
2. **Geocode every location with Nominatim.** Accurate, but bulk geocoding is
   against its usage policy and adds a network call per new location string.
3. **Ask the AI for each job's country.** Already reads the job text, but only
   for scored jobs (matching runs before scoring), costs tokens and isn't
   deterministic.

For eligibility, a per-country "where can you already work" list (chosen) beat
keeping one global "needs sponsorship" flag with more visa words: the flag can't
express "free to work in India, needs sponsorship elsewhere", which is the
common case outside the US.

## Calls I made (please check)

- English interface, any country (the user's choice); everything else here.
- Unknown never blocks; old profiles get inferred work countries until the user
  fills in the new field.
- No new dependencies and no downloaded datasets; a curated ~500-city table
  instead of GeoNames.
- One date style ("9 Dec 2026") for everyone; time zone from the browser.
- Paper size follows the job's country when tailoring.
- No photo or date of birth on résumés, anywhere.
- No regional aggregators; five more board types instead.
- Data stays in Sydney; the privacy page says so.
- Privacy page is a factual notice drafted from what the code does, not legal
  advice; it needs the user's review before relying on it.

## Steps that need you

- Read `/privacy` before deploying and add a contact address you want to use.
- Optional: download and import other countries' sponsor registers with
  `npm run sponsors:import -- --source uk-register <file>` (or `--source
generic …`).
- Later: an email provider if you want email sign-in (Google is blocked in
  China; GitHub works there).

## Risks

- The city table will miss places; misses fall back to keyword matching, so
  they're no worse than today.
- Inferred work countries can be wrong for old profiles; the new profile field
  fixes it and the onboarding asks it directly.
- Workday's job endpoint is undocumented; if it changes, those companies fall
  back to the browser scan.
