# Location and Right to Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the overlapping location and right-to-work fields with five questions: three separate work setups, where you live, where you want to work, a yes or no per country, and one note.

**Architecture:** A small pure module holds the work setups and converts the old fields, so every reader sees one format. Job boards write the setup into a job's place text, as they already do for "(Remote)". `workRights` gains stored No answers and blank countries, and both pages share one form component built on pure functions.

**Tech Stack:** TypeScript (Node 20, ESM), Next.js and React in `web/`, Prisma and Postgres, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-location-and-right-to-work-design.md`

## Global Constraints

- Branch `feat/where-you-work` from `main` (after PR 10). The first commit adds the spec and this plan.
- Don't push, open a pull request, merge or deploy without the owner's word.
- No new dependencies. One database migration, in Task 3.
- Old profiles give the same results until their owner edits the form. The only exception: a job whose place text states a setup the user didn't choose.
- Setup values are exactly `"remote"`, `"hybrid"`, `"on_site"`, always in that order. A missing or empty list means all three.
- Marks in place text are exactly ` (Remote)`, ` (Hybrid)`, ` (On-site)`.
- Files under `web/lib` that client components import stay free of Node, database and `src/lib/eligibility.ts` imports.
- `src/lib` imports use `.js` endings; `web/lib` imports of `src/lib` have none, as in the neighbouring files.
- Error text: "Pick at least one."
- Tests: `npx vitest run <file>` for one file. Whole suite in three parallel shards: `npx vitest run --shard=1/3` (and 2/3, 3/3). Never run a bare `npm run test:e2e`: it uses the local database unless `DATABASE_URL` points at a throwaway one.
- Each task ends with its tests, `npm run typecheck`, `(cd web && npx tsc --noEmit)`, `npx eslint .` and `npm run format:check` passing, then a commit ending with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. **A browser tab opened before the release** saves the old `remote_ok` / `remote_only`: they are converted, not dropped. (Task 2)
2. **A job in two cities with different setups**, "Berlin (Hybrid); Munich (On-site)": an on-site-only search finds it through Munich. (Task 1)
3. **A user who answered No everywhere uploads a new résumé** that names a citizenship: their answers stay. (Task 4)
4. **A territory as a picked place** ("Puerto Rico"): one row for its sovereign country, since the checks read it that way. (Task 4)
5. **Long old texts joined into one note** pass 1,000 characters, where a save cuts them silently: the save stops and says so instead. (Task 5)

## File map

| File                                                                                                      | Change                                                                                          |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/lib/work-setups.ts`                                                                                  | New. Setup values, reading old and new fields, reading "hybrid" and "on-site" in a text         |
| `src/lib/picked-places.ts`                                                                                | New. The countries and regions behind the picked places                                         |
| `src/lib/matching.ts`                                                                                     | The setup rule replaces `doneThere` and `doneRemotely`                                          |
| `src/lib/retired-settings.ts`, `profile-validation.ts`, `profile-store.ts`, `candidate-loader.ts`         | One stored format, cleaned on save, shown to the AI                                             |
| `src/lib/sources/{shared,ashby,lever,smartrecruiters,recruitee,workable,personio,workday}.ts`             | Write the mark                                                                                  |
| `src/lib/trust.ts`, `src/lib/job-copies.ts`, `prisma/migrations/20261230000001_regroup_setup_marks/`      | Keep repost groups; refresh other places                                                        |
| `src/lib/work-rights.ts`, `src/lib/eligibility.ts`                                                        | No answers and blank countries                                                                  |
| `web/lib/right-to-work.ts`                                                                                | New. Rows, answers and what a save sends. Replaces the country half of `work-rights-options.ts` |
| `web/lib/location-note.ts`                                                                                | New. The one note, opened from the three old texts                                              |
| `web/lib/work-setup.ts`                                                                                   | Deleted; `src/lib/work-setups.ts` takes over                                                    |
| `web/lib/{work-save,preferences-save,matching-save,matching-defaults,resume-preferences,resume-merge}.ts` | Use the new shapes                                                                              |
| `web/components/where-you-work-fields.tsx`                                                                | New. The five questions, used by both pages                                                     |
| `web/components/{work-setup-field,work-rights-fields,profile-view}.tsx`, `onboarding/onboarding-flow.tsx` | Checkboxes; languages field stays; both pages use the new block                                 |

---

### Task 1: The setup rule

**Files:**

- Create: `src/lib/work-setups.ts`, `tests/work-setups.test.ts`
- Modify: `src/lib/matching.ts:640-665` (normalising), `:855-892` (rule), `:920` (remote allowed)
- Test: `tests/matching-setups.test.ts` (new); `tests/matching*.test.ts`, `tests/remote-words.test.ts`, `tests/us-gate.test.ts` must pass unedited

**Interfaces:**

- Produces, in `work-setups.ts`:
  - `type WorkSetup = "remote" | "hybrid" | "on_site"`
  - `const WORK_SETUPS: readonly WorkSetup[]`
  - `interface StoredSetups { work_setups?: unknown; remote_ok?: unknown; remote_only?: unknown }`
  - `setupsOf(matching: StoredSetups | null | undefined): WorkSetup[]`
  - `statedThere(text: string): "hybrid" | "on_site" | null`, hybrid first
- Produces, in `matching.ts`: `placeSetups(place: string): readonly WorkSetup[]`, `setupUnstated(location: string): boolean`
- `MatchingPrefs` gains `work_setups?: WorkSetup[]`. `remote_ok` and `remote_only` stay in the type until Task 2.

- [ ] **Step 1: Create the branch and commit the spec and plan**

- [ ] **Step 2: Write the failing tests for `setupsOf` and `statedThere`**

```ts
it.each([
  [undefined, ["remote", "hybrid", "on_site"]],
  [{}, ["remote", "hybrid", "on_site"]],
  [{ remote_ok: true }, ["remote", "hybrid", "on_site"]],
  [{ remote_ok: true, remote_only: true }, ["remote"]],
  [{ remote_ok: false }, ["hybrid", "on_site"]],
  [{ remote_ok: false, remote_only: true }, ["hybrid", "on_site"]],
  [{ work_setups: ["on_site", "remote", "remote"] }, ["remote", "on_site"]],
  [{ work_setups: ["hybrid"], remote_ok: false }, ["hybrid"]],
  [{ work_setups: [] }, ["remote", "hybrid", "on_site"]],
  [{ work_setups: ["office", 5], remote_ok: false }, ["hybrid", "on_site"]],
])("reads %j", (stored, setups) => expect(setupsOf(stored)).toEqual(setups));

it.each([
  ["Berlin (Hybrid)", "hybrid"],
  ["Hybrid/Remote", "hybrid"],
  ["Pune (On-site)", "on_site"],
  ["Onsite - Austin", "on_site"],
  ["In-office, Leeds", "on_site"],
  ["Office-based, Rome", "on_site"],
  ["Berlin", null],
  ["Remote", null],
])("%s states %s", (text, setup) => expect(statedThere(text)).toBe(setup));
```

- [ ] **Step 3: Run `npx vitest run tests/work-setups.test.ts`.** Expected: FAIL, module not found.

- [ ] **Step 4: Implement `src/lib/work-setups.ts`.** On-site pattern: `/\b(?:on[- ]?site|in[- ](?:office|person)|office[- ]based)\b/i`.

- [ ] **Step 5: Run it again.** Expected: PASS.

- [ ] **Step 6: Write the failing tests for the rule in `tests/matching-setups.test.ts`**

`fits(place, setups, preferred = ["berlin", "munich"])` calls `locationMatch(place, normalizeMatchingPrefs({ preferred_locations: preferred, work_setups: setups })).eligible`.

```ts
const R = "remote",
  H = "hybrid",
  S = "on_site";
// place, then whether it fits: R only, H only, S only, R+H, R+S, H+S, all
it.each([
  ["Berlin", 0, 1, 1, 1, 1, 1, 1],
  ["Berlin (Hybrid)", 0, 1, 0, 1, 0, 1, 1],
  ["Berlin (On-site)", 0, 0, 1, 0, 1, 1, 1],
  ["Berlin (Remote)", 1, 0, 0, 1, 1, 0, 1],
  ["Berlin (Remote-friendly)", 1, 1, 1, 1, 1, 1, 1],
  ["Remote", 1, 0, 0, 1, 1, 0, 1],
  ["Berlin (Hybrid); Munich (On-site)", 0, 1, 1, 1, 1, 1, 1],
  ["Paris (Hybrid)", 0, 0, 0, 0, 0, 0, 0],
])("%s", (place, ...want) => {
  const sets = [[R], [H], [S], [R, H], [R, S], [H, S], [R, H, S]];
  expect(sets.map((set) => Number(fits(place, set)))).toEqual(want);
});
it("takes a whole country for any setup", () =>
  expect([[R], [H], [S]].map((set) => fits("Germany", set, ["germany"]))).toEqual([
    true,
    true,
    true,
  ]));
it("keeps 'flexible' beside 'remote' open to all, as before", () =>
  expect([[R], [H], [S]].map((s) => fits("Flexible - Germany (Remote)", s, ["germany"]))).toEqual([
    true,
    true,
    true,
  ]));

it.each([
  ["Berlin", true],
  ["Berlin; Munich", true],
  ["Berlin (Hybrid)", false],
  ["Berlin; Remote", false],
  ["Germany", false],
  ["", false],
])("setupUnstated(%j) is %s", (place, unstated) => expect(setupUnstated(place)).toBe(unstated));
```

- [ ] **Step 7: Run it.** Expected: FAIL.

- [ ] **Step 8: Implement the rule in `matching.ts`**

`normalizeMatchingPrefs` returns `work_setups: setupsOf(prefs)`. `placeMatch` allows remote work when `setupsOf(prefs)` includes `"remote"`. `placeSetups`, first match wins: `statedThere`; remote-friendly, possible, optional or option, or remote beside "flexible" → all three; remote → remote; `listedCountry(place) !== null` → all three; else hybrid and on-site.

The order of whole-text and per-place reading below matters. Reading every place on its own lost real jobs ("London; United Kingdom" for a remote-only search).

```ts
function fitsSetups(
  text: string,
  match: LocationMatch,
  prefs: MatchingPrefs,
  setups: readonly WorkSetup[],
): boolean {
  if (setups.length === WORK_SETUPS.length) return true;
  const stated = statedThere(text) !== null;
  const places = placesListed(text);
  if (setups.includes("remote")) {
    const remote = stated
      ? places.some((place) => {
          const read = placeMatch(place, prefs);
          return read.eligible && read.remote && placeSetups(place).includes("remote");
        })
      : match.remote || places.some((place) => listedCountry(place) !== null);
    if (remote) return true;
  }
  const there = setups.filter((setup) => setup !== "remote");
  if (there.length === 0) return false;
  if (!match.remote && (there.length === 2 || !stated)) return true;
  return places.some(
    (place) =>
      placeMatch(place, prefs).preferred && placeSetups(place).some((s) => there.includes(s)),
  );
}
```

`locationMatch` returns `match` when `fitsSetups` is true, else not eligible, as now. Delete `doneThere`, `doneRemotely` and `PARTLY_THERE`.

- [ ] **Step 9: Run the matching tests, new and old.** `npx vitest run tests/matching tests/remote-words tests/us-gate tests/same-city tests/preference-fit`. Expected: PASS with no old test edited.

- [ ] **Step 10: Compare with the old rule on the stored listings**

Write a throwaway script in the scratch folder, not the repo. It loads `git show main:src/lib/matching.ts` and the new file, and every distinct `location` of the local `Posting` table (read only). For "remote only", "no remote" and "either", with preferred places Berlin and Germany, Bengaluru, the US with Austin and Texas, Europe, and London, list each place whose `eligible` differs. Expected: only places that say on-site or hybrid, lost by a remote-only search. A prototype of this rule over 16,773 places found three: "Onsite - United States", "San Francisco - Onsite (Remote)" and "Onsite - United Kingdom".

- [ ] **Step 11: Commit** `feat(match): tell remote, hybrid and on-site jobs apart`

---

### Task 2: One stored format and three checkboxes

**Files:**

- Modify: `src/lib/retired-settings.ts`, `src/lib/profile-store.ts:76-115`, `src/lib/profile-validation.ts:102,190-222`, `src/lib/matching.ts:648-665`, `src/lib/candidate-loader.ts:239-240`
- Modify: `web/lib/matching-defaults.ts`, `matching-save.ts`, `preferences-save.ts`, `resume-preferences.ts`, `resume-merge.ts:64-76`, `work-save.ts`; `web/components/work-setup-field.tsx`, `profile-view.tsx`, `onboarding/onboarding-flow.tsx`
- Delete: `web/lib/work-setup.ts`, `tests/web-work-setup.test.ts`
- Test: `tests/retired-settings.test.ts`, `profile-validation.test.ts`, `candidate-loader.test.ts`, `matching-defaults.test.ts`, `resume-extract.test.ts`, `web-resume-merge.test.ts`, `web-preferences-save.test.ts`, `web-work-save.test.ts`, `web-options.test.ts`, `web-work-rights-fields.test.ts`

**Interfaces:**

- Consumes: Task 1's `WorkSetup`, `WORK_SETUPS`, `setupsOf`
- Produces:
  - `MatchingPrefs.work_setups?: WorkSetup[]`, with `remote_ok` and `remote_only` gone from the type
  - `buildMatchingPrefs({ titles, avoid?, locations, setups: WorkSetup[], eligibleLocations? })`
  - `MatchingDraft.setups: WorkSetup[]`; `MatchingSave` may fail with `{ ok: false, box: "setups", error: "Pick at least one." }`
  - `statedSetups(text: string | undefined): WorkSetup[]` in `resume-preferences.ts`, replacing `workSetup`
  - `WorkSetupField({ value: WorkSetup[]; onChange(next: WorkSetup[]): void; editing?: boolean; error?: string | null })`

- [ ] **Step 1: Write the failing tests**

- `withoutRetiredSettings({ matching: { remote_ok: false, preferred_locations: ["berlin"] } }).matching` equals `{ preferred_locations: ["berlin"], work_setups: ["hybrid", "on_site"] }`.
- With `remote_ok: true, remote_only: true` → `["remote"]`. With `work_setups` present, it wins and the old fields go. With none of the three fields, no `work_setups` is added, so a résumé can still fill it.
- `cleanProfilePatch({ matching: { remote_ok: true, remote_only: true } }).matching` equals `{ work_setups: ["remote"] }` (an old tab's save). `work_setups: ["remote", 5, "office"]` becomes `["remote"]`; `[]` and `"remote"` are dropped.
- `validateMatchingReadiness`: no places passes with `["remote", "hybrid"]` and fails with `["hybrid"]`.
- `profileToYaml` for `["remote", "hybrid"]` contains `  work_setups:\n    - "remote"\n    - "hybrid"`, and never `remote_ok` or `remote_only`.
- `statedSetups`: "Remote only" → `["remote"]`; "No remote work" → `["hybrid", "on_site"]`; "Remote or on site" and `undefined` → all three.
- `mergeResume`: a saved `["hybrid"]` stays when the résumé says remote only; with none saved, the résumé's fills it.
- `matchingSave` with `setups: []` returns the `"setups"` error; `preferencesSave` passes it on and sends nothing.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** `setupsOf` keeps reading the old fields: it is the only place that does, and `withoutRetiredSettings` and `normalizeMatchingPrefs` call it. `mergeResume` loses its special case for the two fields. In old tests, change only the inputs and expected fields that name the old format.

- [ ] **Step 4: Turn `WorkSetupField` into three checkboxes**

Legend "How do you want to work?", tiles "Remote", "Hybrid", "On-site", real `<input type="checkbox">` under the tiles as the radios are now. Under them, one line: remote ticked adds "Remote jobs open to where you live or to a place you picked."; hybrid or on-site ticked adds "Hybrid and on-site jobs in the places you picked." with only the ticked words. `error` replaces that line with `role="alert"`, and the fieldset gets `aria-invalid` and `aria-describedby`. Read-only shows the labels joined with ", ".

`tests/web-work-rights-fields.test.ts`: three checkboxes, ticked as `value` says; the error text shows and is tied to the fieldset.

- [ ] **Step 5: Run the listed tests, then the whole suite in shards.** Expected: PASS. `git grep -nE 'remote_ok|remote_only' src web` finds only `src/lib/work-setups.ts` and `src/lib/retired-settings.ts`.

- [ ] **Step 6: Commit** `feat(profile): choose remote, hybrid and on-site separately`

---

### Task 3: Read the setup from job boards

**Files:**

- Modify: `src/lib/sources/shared.ts:319-332` and its seven callers, `src/lib/trust.ts:36-40`, `src/lib/job-copies.ts:277-280`
- Create: `prisma/migrations/20261230000001_regroup_setup_marks/migration.sql`
- Test: `tests/sources.test.ts`, `sources-country-fields.test.ts`, `sources-smartrecruiters-workable.test.ts`, `sources-recruitee-personio.test.ts`, `trust.test.ts`, `job-copies.test.ts`

**Interfaces:**

- Consumes: `WorkSetup`, `statedThere`
- Produces: `boardLocation(places: readonly BoardPlace[], setup: WorkSetup | null): string`

- [ ] **Step 1: Write the failing tests**

```ts
it.each([
  [[{ text: "Berlin" }], "hybrid", "Berlin (Hybrid)"],
  [[{ text: "Berlin" }, { text: "Munich" }], "on_site", "Berlin (On-site); Munich (On-site)"],
  [[{ text: "Berlin (Hybrid)" }], "on_site", "Berlin (Hybrid)"],
  [[{ text: "Remote - Germany" }], "hybrid", "Remote - Germany"],
  [[{ text: "Berlin" }], "remote", "Berlin (Remote)"],
  [[{ text: "Berlin" }], null, "Berlin"],
  [[], "hybrid", ""],
  [[], "remote", "Remote"],
])("boardLocation(%j, %s)", (places, setup, text) =>
  expect(boardLocation(places, setup)).toBe(text),
);
```

- Ashby `workplaceType`: "Remote", "Hybrid" and "OnSite" give the three marks, `null` none.
- Lever `workplaceType`: "remote", "hybrid" and "onsite" give the three marks; "unspecified" none.
- SmartRecruiters `location`: `hybrid: true` → "(Hybrid)", even with `remote: true`; `remote: true` → "(Remote)"; both false → none.
- `groupKeyFor` gives one key for "Berlin", "Berlin (Hybrid)" and "Berlin (On-site)", and still a different one for "Berlin (Remote)".
- `planCards`: a card whose `others` holds `{ url, place: "Munich" }` for an open posting now at "Munich (Hybrid)" gets an update with the new place; with the same text, no update.

- [ ] **Step 2: Run them.** Expected: FAIL.

- [ ] **Step 3: Implement.** Recruitee and Workable pass `"remote"` or `null`; Personio and Workday pass `null`. `groupKeyFor` drops `/ \((?:Hybrid|On-site)\)/g` from the location first. `planCards` relabels each kept other place from `jobAndPlace(open.get(url))?.label`, else keeps its text.

Existing tests that expect an unmarked place for a hybrid or on-site job change to the marked text. No other expectation changes.

- [ ] **Step 4: Write the migration**

```sql
-- "(Hybrid)" and "(On-site)" no longer count in a repost group, so a job keeps its group when its
-- board starts stating one. Rows already holding a mark get a new key at the next trust pass
-- (backfillGroupKeys): closed ones are never written again by a scan.
UPDATE "Posting" SET "groupKey" = '' WHERE location ~ ' \((Hybrid|On-site)\)';
```

The local database has 628 such rows. Apply it to a throwaway database, seed one closed and one active marked posting, run `backfillGroupKeys` and check both keys. Add that to `tests/e2e/listing-trust.e2e.ts`.

- [ ] **Step 5: Run the listed tests.** Expected: PASS.

- [ ] **Step 6: Measure what the marks move.** Extend Task 1's script: add each mark to every unmarked Ashby, Lever and SmartRecruiters place. Expected: with all three setups, no place changes. Note the counts for the other choices in the commit message.

- [ ] **Step 7: Commit** `feat(scan): read hybrid and on-site from Ashby, Lever and SmartRecruiters`

---

### Task 4: Yes, No and blank per country

**Files:**

- Create: `src/lib/picked-places.ts`, `tests/picked-places.test.ts`, `tests/right-to-work-answers.test.ts`
- Modify: `src/lib/work-rights.ts:27-40,2032-2175`, `src/lib/eligibility.ts:1026-1060,1292-1352`, `src/lib/profile-store.ts:63-72`, `src/lib/profile-validation.ts:190-210`, `src/lib/candidate-loader.ts:145-163`, `web/app/api/profile/resume/extract/route.ts:92-114`
- Test: also `tests/candidate-loader.test.ts`, `profile-validation.test.ts`, `web-profile-routes.test.ts`

**Interfaces:**

- Produces, in `picked-places.ts`:
  - `interface PickedCountry { code: string; places: string[] }`: `places` are the picked texts that brought it, without one that names the country itself
  - `interface PickedRegion { name: string; members: string[] }`
  - `pickedPlaces(preferred: readonly string[] | undefined): { countries: PickedCountry[]; regions: PickedRegion[] }`
- Produces, in `profile-store.ts`: `LocationPrefs.sponsor_countries?: string[]`
- Produces, in `work-rights.ts`:
  - `WorkRights.unsaid?: string[]`, renaming `homeUnsaid`
  - `visaNeeds(visaStatus: string, country: string): string[]`: the countries a visa text says need a sponsor. A separate function, so `inferWorkRights` keeps its exact results

- [ ] **Step 1: Write the failing tests for `pickedPlaces`**

| Picked                                               | Countries                         | Regions              |
| ---------------------------------------------------- | --------------------------------- | -------------------- |
| `["berlin", "munich", "germany"]`                    | DE, places `["berlin", "munich"]` | none                 |
| `["austin", "texas"]`                                | US, places `["austin", "texas"]`  | none                 |
| `["puerto rico"]`                                    | US, places `["puerto rico"]`      | none                 |
| `["europe", "berlin"]`                               | DE                                | "europe", 58 members |
| `["eu"]`, `["dach"]`, `["remote - europe"]`          | none                              | 27, 3 and 58 members |
| `["xyzville", "springfield", "remote"]`, `undefined` | none                              | none                 |

- [ ] **Step 2: Implement it and run the test.** For each entry: `placeInfo(entry).namedCountries`, each as `sovereignOf(code) ?? code`; only when that is empty, a region from `regionMembers(entry)`, else from `mentionedRegions(entry)` joined.

- [ ] **Step 3: Write the failing tests for the answers in `tests/right-to-work-answers.test.ts`**

`person({ country, places, yes, no, visa })` builds a profile; `no: undefined` leaves `sponsor_countries` out.

`workRights`:

- India, places `["berlin"]`, yes `["IN"]`, no `[]` → `{ countries: ["IN"], known: true, unsaid: ["DE"] }`.
- yes `["IN"]`, no `["DE"]` → no blank country, so no `unsaid`.
- yes `[]`, no `[]` → `{ countries: [], known: false }`, even with visa "Indian citizen".
- A code in both lists counts as Yes. Places `["europe"]` add nothing to `unsaid`.
- no `undefined` → exactly today's result for the same list and visa text.

`visaNeeds`: "Need an H-1B to work in the US" → `["US"]`; "Indian citizen" → `[]`; "Need visa sponsorship" → `[]`.

`judgeEligibility`, for someone in India who picked Berlin and answered Yes for India. Each cell is what the job shows:

| Description of a job in Berlin                   | DE Yes | DE No                                          | DE blank |
| ------------------------------------------------ | ------ | ---------------------------------------------- | -------- |
| "We can't sponsor visas" (quoted)                | ok     | blocked                                        | check    |
| "must be authorized to work in Germany" (quoted) | ok     | blocked                                        | check    |
| remote, limited to Germany (quoted)              | ok     | blocked                                        | check    |
| says nothing                                     | ok     | check, "Doesn't say whether it sponsors visas" | ok       |

And:

- Lives in the US, US No: "must be authorized to work in the US" at an Austin job is not blocked; "we can't sponsor visas" there is.
- India Yes, US never asked about: a "Remote" job that must be "authorized to work in the United States" is blocked.
- Nothing answered: none of the descriptions above blocks.
- Places `["europe"]`, India Yes, Ireland Yes: a Dublin job that can't sponsor is ok; a Paris one is blocked.

- [ ] **Step 4: Run them.** Expected: FAIL.

- [ ] **Step 5: Implement**

`workRights`: when `sponsor_countries` is an array, use only the two lists; `known` when either has a code; `unsaid` = home and picked countries in neither, left out when empty. Otherwise today's code. `judgePlaces`: `blocks` is also false when a pinned country it read is in `rights.unsaid`, or its sovereign is. `jobNeed` needs only the new name.

Rename `homeUnsaid` to `unsaid` in `src` and in the two tests that name it, with no expected value changed.

- [ ] **Step 6: Clean, tell the AI, and protect the answers.** Tests first, then code:

- `cleanProfilePatch` cleans `sponsor_countries` as it does `work_countries`, drops codes also in `work_countries`, and drops a value that isn't a list.
- `profileToYaml`, when `sponsor_countries` is saved and something is answered, writes `  # The candidate's own answers. Treat a country in none of these lists as needing a sponsor.` and then `can_work_without_sponsor`, `needs_sponsor_in` and `has_not_said`, each only when not empty. An older profile's lines don't change.
- The résumé route: with `sponsor_countries` saved, both lists stay as stored, also when `work_countries` is `[]` (where `mergeResume` would fill it) and in all three upload modes.

- [ ] **Step 7: Run `npx vitest run tests/work-rights tests/eligibility tests/right-to-work-answers tests/picked-places tests/web-eligibility tests/candidate-loader tests/profile-validation tests/web-profile-routes tests/user-match-rights tests/rescore`.** Expected: PASS.

- [ ] **Step 8: Commit** `feat(eligibility): take a yes, a no or no answer for each country`

---

### Task 5: Rows, note and saving

**Files:**

- Create: `web/lib/right-to-work.ts`, `web/lib/location-note.ts`, `tests/web-right-to-work.test.ts`, `tests/web-location-note.test.ts`
- Modify: `web/lib/work-save.ts`, `preferences-save.ts`, `matching-defaults.ts:225-256`
- Test: `tests/web-work-save.test.ts`, `web-preferences-save.test.ts`

**Interfaces:**

- Consumes: Task 4's `pickedPlaces`, `workRights`, `visaNeeds`; `addCountry`, `addAllEea`, `EEA_SHORTCUT_LABEL`, `countryOptions` from `work-rights-options.ts`
- Produces, in `right-to-work.ts`:

```ts
export type Answer = "yes" | "no";
/** `added`: countries put on the form by hand and not answered yet. */
export interface Answers {
  yes: string[];
  no: string[];
  added: string[];
}
/** Where the user lives and the places picked, as the form has them now. */
export interface Where {
  country: string;
  places: readonly string[];
}
export type AnswerRow =
  | {
      kind: "country";
      code: string;
      label: string;
      because: string | null;
      answer: Answer | null;
      removable: boolean;
    }
  | {
      kind: "region";
      name: string;
      members: string[];
      ticked: string[];
      shortcut: { label: string; codes: string[] } | null;
    }
  | { kind: "eea"; label: string; codes: string[] };

export function openAnswers(profile: Profile | null): Answers;
export function answerRows(answers: Answers, where: Where): AnswerRow[];
export function setAnswer(answers: Answers, code: string, answer: Answer): Answers;
export function tickCountries(answers: Answers, codes: readonly string[], on: boolean): Answers;
export function addCountryRow(
  answers: Answers,
  input: string,
): { answers: Answers; error: string | null };
export function removeCountries(answers: Answers, codes: readonly string[]): Answers;
export function answersText(rows: readonly AnswerRow[]): string;
/** null when no row has an answer. */
export function answersToSave(
  rows: readonly AnswerRow[],
): { work_countries: string[]; sponsor_countries: string[] } | null;
```

- Produces, in `location-note.ts`: `const NOTE_MAX = 1000`, `openNote(stored: StoredWork): string`
- Produces, in `work-save.ts`:

```ts
export interface WhereDraft {
  setups: WorkSetup[];
  country: string;
  places: { value: string[]; text: string };
  answers: Answers;
  /** Typed in "Another country" but not added. */
  answerText: string;
  note: string;
  /** Country, places, answers or note edited; the setups don't count. */
  changed: boolean;
}
export function openWhere(profile: StoredWork | null): WhereDraft;
```

`ProfileWorkDraft` becomes `{ salary, languages, timezone, where }`, `OnboardingWorkDraft` `{ salary, languages, where }`. `WorkProblem.box` adds `"setups"`, `"locations"` and `"note"`.

- [ ] **Step 1: Write the failing row tests**

- Lives in India, picked `["bengaluru", "berlin", "europe"]`, yes `["IN", "IE"]`, no `["DE"]`: rows in order India (Yes, because null), Germany (No, because "you chose Berlin"), region "europe" with ticked `["IE"]` and no DE among its members.
- Two cities: because "you chose Berlin and Munich". A picked country itself: because null.
- Shortcut: "All EU/EEA countries and Switzerland" when the region holds all 31; "All of them" when every member is one of the 31 ("dach", "eu"); null otherwise ("apac").
- A Yes for Canada with nothing picked there is its own row, `removable: true`. The home and picked rows aren't removable.
- All 31 Yes, no region picked: one `eea` row for those without a row of their own.
- `addCountryRow(answers, "Canada")` adds a blank row; "EU" answers Yes for all 31; "Narnia" returns the existing country error.
- `openAnswers`: old list `["IN"]` with Berlin picked → no `["DE"]`; "Indian citizen" alone does the same; "Need an H-1B to work in the US" from India → no `["US"]`, India blank; no information → all empty. More than three countries from `visaNeeds` (a region) open as none.
- `answersToSave`: region members left unticked are in neither list; blank rows are in neither; all blank → null.
- `answersText`: "Yes: India, Ireland. No: Germany. Not answered: France."; an `eea` row and a full region read as the shortcut's label; nothing at all → "Not set".

- [ ] **Step 2: Implement `right-to-work.ts` and run the tests.** It must not import `eligibility.ts`; copy the existing test that checks this for the options module.

- [ ] **Step 3: Write the failing note tests, then implement `openNote`**

It joins, with " · ", `compensation.location_flexibility`, `location.visa_status` (else `matching.visa_status`) and `location.onsite_availability`, leaving out a part the note already contains.

- "Remote or on site; Open to relocating to Berlin, London" → "".
- "Open to relocating to Berlin with visa sponsorship; can travel" stays whole: the condition is more than a place.
- "Remote only", "No remote work", "Remote or on site" and "On site or hybrid only" go only as a whole clause between ";" marks.
- Flexibility "Can travel", visa "H-1B until 2028" → "Can travel · H-1B until 2028". Opened again after a save, it is the same text.

`withoutCovered(text: string): string` in `matching-defaults.ts` does the removal on `findRelocation`, and replaces `withRelocationPlaces`.

- [ ] **Step 4: Write the failing save tests**

- Untouched (`changed: false`): `location` sends the stored lists, `visa_status` and `onsite_availability` as they are, and `location_flexibility` unchanged.
- `changed: true` with an answered row: both lists, the note in `location_flexibility`, `visa_status: ""`, `onsite_availability: ""`, and `matching.visa_status` removed when `matching` is sent.
- `changed: true` with every row blank: no `sponsor_countries`; `visa_status` stays; the note is saved.
- An untouched text in "Another country" is added first. "Narnia" there → box `"countries"`; a place with no letters → `"locations"`; no setup → `"setups"`, "Pick at least one."
- `onboardingWorkSave` sends `work_setups` and `preferred_locations` from the draft, also when "Open to relocating to Berlin" just left the note: Berlin stays. With no stored `matching`, it starts from `deriveMatchingDefaults(stored)`.
- A note of 1,001 characters → box `"note"`, "Keep this under 1,000 characters."; 1,000 saves whole.
- Existing salary, language and time zone tests keep their expectations.

- [ ] **Step 5: Implement and run `npx vitest run tests/web-`.** Expected: PASS.

- [ ] **Step 6: Commit** `feat(profile): work out right-to-work rows from the places picked`

---

### Task 6: The form on both pages

**Files:**

- Create: `web/components/where-you-work-fields.tsx`, `tests/web-where-you-work-fields.test.ts`
- Modify: `web/components/profile-view.tsx:670-835,880-885,1000-1105`, `web/components/onboarding/onboarding-flow.tsx:1057,1127,1138-1167,1214-1216,1420-1625`, `web/components/work-rights-fields.tsx`, `web/lib/work-rights-options.ts`, `web/lib/options/built-in.ts:60-112`
- Test: `tests/web-work-rights-fields.test.ts`, `web-work-rights-options.test.ts`, `web-options.test.ts`, `work-rights-home.test.ts`

**Interfaces:**

- Consumes: everything Task 5 produces; `WorkSetupField`
- Produces: `WhereYouWorkFields({ value: WhereDraft; onChange(next: WhereDraft): void; editing: boolean; problem?: { box: string; error: string } | null })`

- [ ] **Step 1: Write the failing render tests** (server rendering, as `web-work-rights-fields.test.ts` does)

- The five questions appear in order, with these labels: "How do you want to work?", "Where do you live?", "Where do you want to work?", "Can you work there without a visa sponsor?", "Anything else? (optional)".
- Each country row is a fieldset named by its country, with two real radio inputs "Yes" and "No", neither checked when blank.
- A region row shows its ticked countries, its shortcut, and "Countries you don't tick count as No."
- Under the question: "No hides only jobs that say they won't sponsor a visa or need you to have the right to work there already. No answer hides nothing."
- The places question shows with only Remote ticked too.
- The note has the placeholder `e.g. "H-1B until 2028"`.
- Each `problem.box` shows its error at its own question, tied with `aria-describedby`.
- `editing: false` shows `answersText` and no inputs.

- [ ] **Step 2: Implement the component.** Reuse `ChipPicker` and `Combobox` for places and region countries, with the same suggestion lists as today. Any edit but the setups sets `changed: true`. A country or place added while editing adds its row at once.

- [ ] **Step 3: Put it on the profile page.** One group, "Where you'll work", replaces "Location" and "Right to work and languages". The last group becomes "Languages, pay and time zone". The missing-place warning stays, for no places without remote ticked.

- [ ] **Step 4: Put it on sign-up.** In `WorkPrefsCard` it replaces the setup, country, visa and relocation fields. It follows a changed saved profile as the current effects do, unless the user has unsaved edits. The résumé card loses its "Visa" line, "Visa status" box and `visa_status` patch.

- [ ] **Step 5: Remove what nothing uses.** `WorkCountriesField`; `areaOffers`, `keptAreas`, `homeOffer`, `visaNote`, `onlyFromVisa`, `workCountrySources`, `workCountryChips`, `removeChip`, `savedWorkCountries` and the countries half of `workPrefsPatch`; `visaList` and its helpers; `impliedWorkCountries` and `knownWorkCountries`; and the tests of only these. Check each name with `git grep` first and keep any with another user.

- [ ] **Step 6: Run the whole suite in shards, both typechecks, eslint and `(cd web && npm run build)`.** Expected: PASS.

- [ ] **Step 7: Commit** `feat(profile): ask where you'll work in five questions, on both pages`

---

### Task 7: "Setup not stated"

**Files:**

- Modify: `src/lib/eligibility.ts:1066-1080,1497-1512`, `web/lib/types.ts:38`, `web/lib/tracker.ts:210`, `web/components/dashboard.tsx:1029-1045`, `web/components/application-detail.tsx` (beside the place)
- Test: `tests/web-eligibility.test.ts`, `tests/web-tracker.test.ts`

**Interfaces:**

- Consumes: `setupUnstated(location)`, `setupsOf`
- Produces: `EligibilityContext.setups?: WorkSetup[]`, set by `eligibilityContext`; `Application.setupUnstated: boolean`

- [ ] **Step 1: Write the failing test.** `setupUnstated` is true for "Berlin" when the user's setups hold exactly one of hybrid and on-site; false with both, with neither, for "Berlin (Hybrid)" and for a job with no place.
- [ ] **Step 2: Implement it.** Show "Setup not stated" in the muted style of the place text, after the place, in the list and on the job's page.
- [ ] **Step 3: Run the tests and commit** `feat(jobs): say when a job doesn't state its setup`

---

### Task 8: Documentation and the full check

**Files:**

- Modify: `openwiki/workflows/evaluate.md:276-282`; any page `git grep -nE 'remote_ok|remote_only|Visa status' openwiki docs README.md` finds, apart from the spec and this plan

- [ ] **Step 1: Update the docs** to `work_setups`, `work_countries` and `sponsor_countries`.
- [ ] **Step 2: Run everything:** three unit shards in parallel; live tests against a throwaway database that is dropped afterwards; typechecks, eslint, format check, both builds.
- [ ] **Step 3: Repeat the comparison** of Task 1, Step 10 against `main` with the finished code. Same expectation.
- [ ] **Step 4: Check it in the browser** on a throwaway database, with pipeline runs refused:
  - Sign up from a résumé that names a citizenship; the rows open answered.
  - Four profiles in the old format (either, remote only, no remote, visa text only): open the form, compare with the spec's "Existing answers" table, save without touching it, and confirm the stored profile is unchanged apart from `work_setups`.
  - Change each answer, save, reload, and find the same answers.
  - Tick nothing: "Pick at least one." shows and takes focus.
  - Use the whole form by keyboard, and at 375 px wide.
- [ ] **Step 5: Commit, then report** the results and the count of jobs the marks move. Ask before pushing.
