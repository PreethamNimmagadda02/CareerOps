# Profile View – User Interface Documentation

This document describes the **Profile View** page (`web/components/profile-view.tsx`) in the CareerOps web dashboard. It explains the UI layout, the sections presented to the user, the data model they edit, and the interaction flow.

---

## Overview

- **Entry point**: `/profile/page.tsx` renders `ProfileView`.
- **Purpose**: Let the user manage personal data, career information, job preferences, and CV details.
- **Key UI features**:
  - Profile‑completeness banner with a progress bar.
  - Sticky quick‑section navigation bar.
  - Inline edit mode per section with **Save** / **Cancel** actions.
  - Automatic résumé upload → extraction → populate fields.
  - Deterministic matching defaults via `buildMatchingPrefs` (see `web/lib/matching-defaults.ts`).
  - Server‑side validation via `src/lib/profile-validation.ts` (still the source of truth for scan eligibility).

---

## Sections & Fields

| Section ID | Title | Core Fields (display / edit) | Notable UI Elements |
|------------|-------|-----------------------------|----------------------|
| `section-account` | Account | Display name (editable), email (read‑only) | Avatar display, **Edit** button |
| `section-resume` | Résumé / CV file | Upload/replace/delete PDF/Word, auto‑fill button | Drag‑and‑drop area, status notices, download link |
| `section-personal` | Personal Info | Full name, phone, location, LinkedIn, GitHub, portfolio URL | The home country read from the location is named under it while editing |
| `section-career` | Career Profile | Headline, professional summary, target roles, superpowers, role archetypes, proof points | Chips input for roles & superpowers, repeatable cards for archetypes & proof points |
| `section-preferences` | Job preferences | **Roles**: job titles wanted, titles to avoid. **Where you'll work**: remote, hybrid and on‑site (each on its own), and one question for the places wanted: a row for each country, with its places and a yes or no on working there without a visa sponsor; a free‑text note (used for scoring only). **Languages, pay and time zone**: languages, target salary (from, to, currency, a year / month / hour), time zone | Automatic matching switch above it, *“Required for scans”* beside Roles or Where you'll work while a scan still needs something there, **Save** / **Cancel** at both ends of the form |
| `section-experience` | Work Experience | Company, role, location, period, bullet‑point highlights (repeatable) |
| `section-education` | Education | Institution, degree, field, location, period |
| `section-skills` | Skills | Category + list of items (repeatable) |
| `section-certLang` | Certifications & Languages | Certification name/issuer/date, language + proficiency |
| `section-data` | Your data | “Download my data” and “Delete my account” (type DELETE to confirm) | Link to `/privacy` |

### Profile Completeness Banner

- Computed from `buildChecklist(profile, cv, resumeKey)`.
- Shows **completed / total** items and a percentage bar.
- Clicking a missing item scrolls to that section.

### Quick Section Navigation

- Sticky bar (`<nav>`) lists all section anchors (`SECTION_NAV`).
- Highlights the section currently in the viewport via an `IntersectionObserver`.
- Clicking a button scrolls smoothly to the target.

### Auto‑Fill from Résumé

1. User uploads a résumé file.
2. If a name or anything on the CV is saved, the page asks what the file should do. **Replace my details** makes the name, contact details, headline, summary and every CV section what the résumé says, and leaves the job preferences alone. **Only fill empty boxes** adds what is missing and keeps the rest.
3. Backend extracts profile + CV data (`/api/profile/resume/extract`) and merges it (`web/lib/resume-merge.ts`).
4. `onExtracted` updates UI state, populating fields such as:
   - `headline`
   - `professional summary` (`exit_story` ↔ `cv.summary`)
   - Target roles, location, etc. (only while they are empty)
5. Users can re‑run the extractor at any time via the **Auto‑fill** button, which asks the same question.

In onboarding, choosing another file always replaces what the one before it filled in, job titles and home included.

### Matching Defaults (`buildMatchingPrefs`)

- Consolidates user‑entered titles, avoid list, preferred locations, and work setups into the `matching` object.
- Handles legacy fields (`exclude_titles`, `seniority_exclusions`) by merging them.
- Guarantees deterministic output used by the scanner.
- *Job preferences* sends `matching` only when a role or place box changed (`web/lib/preferences-save.ts`), so saving a new salary never rebuilds these lists.

### Dropdowns

Every box with a known set of answers opens a list as the user clicks or types (`web/components/ui/combobox.tsx`). The box still takes any text, except a country, a language, a currency and a time zone, where only the list's entries mean something. In a box of chips, Enter adds the entry the text is the start of; text left in the box is added when the form is saved (`web/lib/typed-chips.ts`).

| Box | List | Where it comes from |
|-----|------|---------------------|
| Preferred locations; Location (Basics); a job's location | `places`, `homes`, `workplaces` | `web/lib/options/places.ts`: countries, regions, states and cities (GeoNames), each written the way `src/lib/matching.ts` reads it best |
| Job titles you want; Avoid these roles; Headline; a job's role | `titles`, `avoid` | `web/lib/options/title-search.ts`: our common titles, O*NET and ESCO, then today's listings |
| Skills; skill group | `skills`, `skill-groups` | `web/lib/options/lists.ts` and `common.ts`. The group's heading decides which skills come first: `skill-headings.ts` reads it ("Databases & Cloud"), and `SKILL_GROUPS` in `common.ts` says what each kind lists. When the heading doesn't say ("Core Skills"), the kinds of the skills already in the group come first |
| Institution; Degree; Field of study | `schools`, `degrees`, `fields` | ROR, our own list, CIP 2020 |
| Company | `companies` (schools too) | Wikidata and our own list |
| Certification; Issuer; Year | `certificates`, `issuers`, years | our own list and the Microsoft Learn catalog; picking a certificate fills its issuer |
| Time zone | `zones` | `web/lib/options/zones.ts`, found by zone, country or city |
| Country; Currency; countries to work in; languages | made in the browser | `web/lib/options/built-in.ts`, from the app's own tables |

- The long lists are searched on the server by `GET /api/options?list=…&q=…&near=…` (at most 60 entries, the user's country first). They are files inside the app (`web/lib/options/*-data.json`), so nothing typed is sent to another service.
- `scripts/build-place-options.ts` and `scripts/build-profile-options.ts` rebuild those files from the public sources, which `/privacy` credits (`LIST_SOURCES` in `web/lib/privacy.ts`).
- Highlights, periods, project names and notes have no list: they are the user's own words.

### Removed / Consolidated Fields

- **Work Preferences** and **Job Matching** are one section, *Job preferences*. Links to `#section-work` and `#section-matching` open it (`web/lib/profile-sections.ts`).
- **Twitter** field removed from `candidate` (no longer displayed).
- **Archetype `level`** and **fit** UI collapsed; only `name` and a simplified `fit` selection remain.
- Duplicate location fields merged – *Personal Info* has the only one, shown on the CV, and the home country is read from it (`src/lib/home-country.ts`, `web/lib/home-location.ts`); onsite availability merged into the free‑text location note.

---

## Data Flow

- **Load**: `GET /api/profile` → populates `user`, `profile`, and `cv` state.
- **Save**: `PATCH /api/profile` with a JSON body containing the edited slice, e.g. `{ profile: { candidate: { … } } }` or `{ cv: { experience: [...] } }`.
- **Resume upload**: `POST /api/profile/resume` (multipart) → returns `resumeKey` and timestamp.
- **Resume delete**: `DELETE /api/profile/resume`.

All saves trigger a toast notification (`useToast`) and refresh the in‑memory state.

---

## Extending / Maintaining

- To add a new field, extend the corresponding `ProfileData` / `CvData` type and update:
  1. Draft state variables.
  2. `start*` helper to seed drafts.
  3. UI component (e.g., `Field` or `ChipsField`).
  4. `save` call payload.
- Keep UI changes in sync with backend validation (`src/lib/profile-validation.ts`).
- Update this OpenWiki page to reflect any UI/field changes.

---

*Generated by OpenCode after completing the profile UI refactor.*