# One Question For Where You'll Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove "Where do you live?" and ask where the user wants to work and whether they can work there without a visa sponsor in one question.

**Architecture:** The home country is worked out from the Location in the personal details whenever a profile is read, so every reader of `location.country` stays as it is. The rows of the combined question are worked out in `web/lib/right-to-work.ts` from the picked places and the answers; the form only draws them.

**Tech Stack:** TypeScript, React 19, Next.js 15, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-one-question-for-where-design.md`

## Global Constraints

- No saved answer is lost or hidden by opening or saving the form.
- An unanswered country hides nothing; the home country is never asked about unless picked or answered.
- Sign-up and the profile page use the same part (`WhereYouWorkFields`).
- `web/components` is indented by hand; eslint and prettier skip it.

## Review Focus

- A place no table knows ("Atlantis"), and two names of one region ("EU", "European Union"): each keeps a chip that can be removed.
- Removing Berlin while Europe is picked: a Yes for Germany stays ticked in Europe, a No goes.
- A Location that names no country, or two: the saved country stands until the Location is edited.
- A profile with a country and no Location: clearing the Location stays cleared.
- A place typed but not added when Save is pressed: it is saved, without an answer.

---

### Task 1: The home country comes from the Location

**Files:** Create `src/lib/home-country.ts`, `tests/home-country.test.ts`. Modify `src/lib/profile-store.ts` (`getProfile`), `web/app/api/profile/resume/extract/route.ts`, `web/components/profile-view.tsx` (personal section).

**Interfaces — Produces:**

- `countryOfAddress(address: unknown): string | null` — the English name of the one country the text names, else null.
- `withHome<T extends object>(profile: T): T` — `location.country` and `candidate.location` made to agree.
- `movedTo(location, address): Partial<LocationPrefs>` — the location part to save with a changed Location.

- [ ] Tests, in `tests/home-country.test.ts`:
  - `countryOfAddress`: "Hyderabad, India" → "India"; "Berlin" → "Germany"; "", "Remote", "Atlantis", "Berlin or Paris" → null.
  - `withHome`: Location "Pune, India" + country "United States" → "India"; + "IN", + "India, Germany" → unchanged; + "" → "India". Location "Remote" + "India" → "India". Location "" + "India" → Location "India". Nothing at all → unchanged. The profile passed in isn't changed.
  - `movedTo({ country: "India", city: "Pune" }, "Berlin, Germany")` → country "Germany", city ""; with "" → country "".
  - `getProfile` returns the profile with its home (in `tests/profile-cv-stores.test.ts`).
- [ ] Run them: they fail. Implement. Run them: they pass.
- [ ] The personal section sends `location: movedTo(...)` only when the Location changed, and shows under it, when it names no country: "Add your country, so we can hide jobs that rule you out."
- [ ] Commit `feat(profile): read the home country from the Location`.

### Task 2: One row per country, with its places

**Files:** Modify `web/lib/right-to-work.ts`, `web/lib/work-save.ts`, `tests/web-right-to-work.test.ts`, `tests/web-work-save.test.ts`.

**Interfaces — Produces:**

- `Answers = { yes: string[]; no: string[] }`; `addCountryRow` and `Answers.added` are gone.
- `AnswerRow` = `{ kind: "country"; code; label; places: PlaceChip[]; answer }` | `{ kind: "region"; name; places: PlaceChip[]; members; ticked; shortcut }` | `{ kind: "place"; places: PlaceChip[] }` | `{ kind: "eea"; label; codes }`, with `PlaceChip = { key: string; label: string }`.
- `answerRows(answers: Answers, places: readonly string[]): AnswerRow[]`.
- `removePlace(answers: Answers, places: readonly string[], place: string): { answers: Answers; places: string[] }`.
- `WhereDraft` loses `country` and `answerText`.

- [ ] Tests:
  - "bengaluru", "hyderabad", "germany" → rows India [Bengaluru, Hyderabad], Germany [Anywhere].
  - Every picked place is in exactly the rows of its countries, and none is missing ("atlantis", "eu" + "european union").
  - A saved answer with no picked place has a row with no places; all 31 on Yes share one.
  - `removePlace`: last place of a country drops its answer; another place keeps it; Yes stays inside a picked region, No goes; removing a region drops its ticks but not those of a country picked itself.
  - A save keeps `location.country`, sends the same two lists as before for an untouched profile, and adds a place still typed.
- [ ] Run them: they fail. Implement. Run them: they pass.
- [ ] Commit with Task 3, since the form reads these types.

### Task 3: The form

**Files:** Modify `web/components/where-you-work-fields.tsx`, `web/components/profile-view.tsx`, `web/components/onboarding/onboarding-flow.tsx`, `web/lib/matching-hints.ts`, `tests/web-where-you-work-fields.test.ts`, `tests/web-where-you-work-adding.test.ts`.

- [ ] Tests: three questions in order, without "Where do you live?", "Can you work there without a visa sponsor?" and "Another country"; a row's group is named "Can you work in Germany without a visa sponsor?"; chips have "Remove Berlin", a country picked itself "Remove Germany"; not editing, each country shows its places and "No sponsor needed", "Needs a sponsor" or "Not answered".
- [ ] Run them: they fail. Implement. Run them: they pass.
- [ ] Commit `feat(profile): ask where you'll work and the right to work there in one question`.

### Task 4: Check it

- [ ] Whole unit suite, gates, live tests, web production build.
- [ ] In a browser: sign-up card and profile page; light, dark, phone; keyboard only; add, answer, remove, save, reload.
- [ ] README and the older design's status line name the change.
