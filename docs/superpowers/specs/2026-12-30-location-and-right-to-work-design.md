# Location and right to work: a simpler form

Date: 2026-12-30. Status: approved. The form was changed again on 2026-12-31: see
`2026-12-31-one-question-for-where-design.md`.

## Why

The profile asks about place and work permits in ways that overlap. Work setup offers three fixed
bundles, and hybrid and on-site can't be told apart. Right to work is asked three times: the country
you live in, a visa status, and a list of every country you can work in. People have to build that
list themselves, and nothing links it to the places they picked.

The owner asked for a simpler form that loses no generality, where remote, hybrid and on-site are
each chosen on their own.

## Goals

- Remote, hybrid and on-site are three separate choices, in any combination.
- Each fact is asked once. Right to work is a yes or no for each country the user picked.
- The form always shows what the checks use. Nothing the app assumes is hidden from the user.
- Every profile saved today gives the same results until its owner changes an answer, with one
  exception: a job whose board now states a setup the user didn't choose drops out.
- Sign-up and the profile page ask the same questions with the same parts.

## Not included

- Reading the setup from job descriptions. Greenhouse and Workday lists don't state it, and a
  description that mentions "hybrid" may not be describing the job. This could come later.
- Days a week in the office, commuting distance, or asking for citizenship.
- Changes to pay, languages or time zone, apart from where languages sit on the page.

## What would make this a failure

- Hiding a job because of a guess.
- Asking the same thing twice.
- Changing which jobs an existing user sees for any reason but that exception.

## What the user sees

```
How do you want to work?          (pick any)
[✓ Remote]  [✓ Hybrid]  [  On-site ]

Where do you live?                [ India ▾ ]

Where do you want to work?
[Bengaluru ×] [Berlin ×] [Europe ×] [+ Add]

Can you work there without a visa sponsor?
  India                        (•) Yes  ( ) No
  Germany   (you chose Berlin) ( ) Yes  (•) No
  Europe    tick the countries where you can
            [All EU/EEA countries and Switzerland] [Ireland ×] [+ Add]
            Countries you don't tick count as No.
  + Another country

Anything else? (optional)         e.g. "H-1B until 2028"
```

### How do you want to work?

- Three checkboxes. At least one is needed; saving with none shows "Pick at least one." under them.
- A line under them says what the choice does, as today.

| Job's place text                                                                 | Counts as                       |
| -------------------------------------------------------------------------------- | ------------------------------- |
| says hybrid, with or without "remote"                                            | hybrid                          |
| says on-site, in office or in person                                             | on-site                         |
| remote-friendly, remote possible, remote optional, or "flexible" beside "remote" | any of the three                |
| says remote                                                                      | remote                          |
| a whole country and nothing else                                                 | any of the three                |
| any other place                                                                  | hybrid or on-site, never remote |

The first row that fits decides. A job open in several places fits when one of them fits. The last row means a remote-only search
doesn't fill up with ordinary office jobs, which is how "Remote only" works today.

"Setup not stated" appears beside a job's place only when it matters: the user picked exactly one of
hybrid and on-site, and the job is in the table's last row.

### Where do you live? Where do you want to work?

- The country box and the place chips work as they do now, with the same suggestions.
- Places stay visible when only Remote is chosen, but aren't required. A remote job limited to one
  of those countries still counts, as today. With Remote not chosen, at least one place is needed,
  as today.

### Can you work there without a visa sponsor?

Rows, in this order:

1. The country the user lives in.
2. Each country behind a picked place. A city or state counts as its country, so there is one row
   per country, with the picked place named when it isn't the country itself.
3. Each picked region ("Europe", "DACH", "APAC"), as a list of countries to tick. The shortcut "All
   EU/EEA countries and Switzerland" shows when the region contains them. A country left unticked
   counts as No once the user has answered anything in this question, and a line under the list says
   so. A country with its own row is answered there.
4. Any other country that already has an answer, and any added with "+ Another country". These can be
   removed. When all 31 countries of the EU/EEA and Switzerland are Yes, they share one row.

A place the app can't put in a country gets no row.

- **Yes:** jobs there never count as needing a sponsor.
- **No:** hides a job there only when its description says one of these. Other jobs there stay, with
  "Doesn't say whether it sponsors visas" when that is so.
  - It won't sponsor a visa.
  - Applicants must already have the right to work there. This never hides a job in the country the
    user lives in: nearly every US posting says it, and someone on an H-1B there would lose them all.
  - Its remote work is limited to that country, and the user doesn't live there.
- **Blank:** hides nothing. Such a description shows as something to check.

A country that was never asked about counts as No once the user has answered at least one row. This
keeps out a "Remote" job whose description says "must be authorized to work in the US" for someone
who never mentioned the US. With no row answered, nothing is known and nothing is hidden.

All of this is how the checks work today, except for blank, which is new. The place a board gives
("Remote - Germany") is still judged by where the user lives and the places they picked, not by these
answers.

### Anything else?

One optional box replaces "Anything else about location", "Visa status" and sign-up's "Work
authorization / visa". It is used to score a job and never hides one. It opens with what those
fields hold today, without the phrases the questions above now cover ("Remote only", "Open to
relocating to Berlin").

### On the two pages

- **Profile page:** these five questions form one "Where you'll work" group. Languages move to the
  group with pay and time zone. When not editing, right to work reads as a sentence: "Yes: India. No:
  Germany. Not answered: Ireland."
- **Sign-up:** the same five questions replace work setup, countries, visa and "Open to relocating
  to" in the "What résumés rarely say" card. Places open with what the résumé gave. The résumé
  card's own "Visa status" row goes, so it is asked once.

## Existing answers

| Saved today                                         | The form opens with                 |
| --------------------------------------------------- | ----------------------------------- |
| Remote or on site                                   | all three ticked                    |
| Remote only                                         | Remote                              |
| On site or hybrid only                              | Hybrid and On-site                  |
| A country on the "can work" list                    | Yes                                 |
| A picked country not on that list                   | No, which is how it counts today    |
| No list, but a clear visa status ("Indian citizen") | the answers that text gives today   |
| A visa needed somewhere ("need an H-1B for the US") | No for that country, in its own row |
| No list and no clear visa status                    | blank rows                          |

Opening the form changes nothing. Saving without touching these questions also leaves them as they
are stored.

## How it is built

### Work setup

- `matching.work_setups` holds any of `"remote"`, `"hybrid"`, `"on_site"`. It replaces `remote_ok`
  and `remote_only`.
- `withoutRetiredSettings` (`src/lib/retired-settings.ts`) turns the two old fields into the new one
  whenever a profile is read or saved. Every other reader then sees one format. A missing or empty
  list means all three.
- `locationMatch` (`src/lib/matching.ts`) uses the table above in place of `doneThere` and
  `doneRemotely`.
- The scoring prompt gets `work_setups` in place of the two old lines
  (`src/lib/candidate-loader.ts`).
- The résumé reader keeps its three outcomes: remote only, no remote, or all three.
- `mergeResume` can drop its special case for the two old fields, since one list can't be half
  replaced.

### Reading the setup from job boards

Boards already add "(Remote)" to a job's place text. Hybrid and on-site follow the same pattern, so
no new column is needed, and lists, cards and prompts show it without further work.

| Board           | "(Hybrid)"               | "(On-site)"                | Not stated       |
| --------------- | ------------------------ | -------------------------- | ---------------- |
| Ashby           | `workplaceType` "Hybrid" | `workplaceType` "OnSite"   | none given       |
| Lever           | `workplaceType` "hybrid" | `workplaceType` "onsite"   | anything else    |
| SmartRecruiters | `location.hybrid` true   | never: it has no such flag | both flags false |

- `boardLocation` (`src/lib/sources/shared.ts`) takes the setup instead of a yes or no for remote.
  Text that already states a setup is left alone. A job with no place at all gets no mark, except
  "Remote" as today.
- These three boards hold about 43% of listings. In a live sample of 18 boards, Lever stated a setup
  for all 718 jobs, Ashby for 66% of 931, and SmartRecruiters flagged 55% of 578 as remote or hybrid.
- The marks don't change how places are read: 5,822 distinct places gave the same countries, cities
  and matches with each mark as without.
- A card the user hasn't acted on already follows its posting's place, so existing cards get the mark
  after the next scan. A job's other places, kept on the card as `otherPlaces`, don't follow today:
  `planCards` (`src/lib/job-copies.ts`) keeps their old text and has to refresh it.

**Repost history.** A posting's repost group includes its place text, so a new mark would cut a job
off from its earlier postings. `groupKeyFor` (`src/lib/trust.ts`) leaves out "(Hybrid)" and
"(On-site)". A migration clears `groupKey` where the place text already holds one of those marks, and
the trust step after the next scan fills it in again, as the comment in that file requires.

### Right to work

- `location.work_countries` stays and holds the Yes answers. A new `location.sponsor_countries` holds
  the No answers. Both are ISO codes and are cleaned the same way on save. A country in both counts
  as Yes.
- Once `sponsor_countries` exists, the two lists alone decide. Both empty means nothing is known.
  Without it, `workRights` works exactly as today, from the old list and the visa text.
- A region's unticked countries are not stored. They count as No because they are in neither list and
  have no row of their own, so removing the region leaves nothing behind.
- `workRights` (`src/lib/work-rights.ts`) returns the blank countries as `unsaid`. This widens
  today's `homeUnsaid`, which `jobNeed` already treats as "unknown, never block". Blank countries are
  those with a row from the home country or a picked place, never a region, and in neither list. The
  form and the checks must use one shared function to work them out.
- A new `visaNeeds` returns the countries a visa text says need a sponsor, so the form can show each
  as a No row. `inferWorkRights` stays as it is.
- `workAuthorizationReason` and `remoteReason` (`src/lib/eligibility.ts`) give a "check" and not a
  "blocked" when a country they name is blank. Nothing else in them changes: the home country still
  always fits.
- The scoring prompt lists the three groups: can work without a sponsor, needs a sponsor, hasn't
  said.
- A résumé upload keeps writing `work_countries` as it does now, and never touches either list once
  the user has answered.

### Saving

- An edit to any right-to-work answer or to "Anything else?" writes all of them together: both lists,
  the note into `compensation.location_flexibility`, and empty `visa_status` and
  `onsite_availability`. Every answer the visa text gave is a row on screen and is saved as one.
- If no row has an answer, `visa_status` stays stored and keeps deciding as today. The box then shows
  its text once, not twice.
- Sign-up sends the place chips as `preferred_locations`. It must not work them out again from the
  relocation text (`matchingAfterEdit`): with that phrase gone from the note, those places would be
  dropped.
- Saving still removes untouched scanned jobs that no longer fit, and says how many.

### What goes

The country chips with their offers and visa note (`areaOffers`, `keptAreas`, `homeOffer`,
`visaNote`, `onlyFromVisa`), the visa status suggestions, sign-up's relocation box with
`withRelocationPlaces`, and `remote_ok` / `remote_only` outside the conversion of old profiles. The
country names, the EU/EEA shortcut and the free-movement tables stay.

## Testing

- **Nothing moves for existing users.** Before the old rules go, compare old and new results for the
  three old setups over the stored listings' places. The only differences allowed are jobs whose
  place states a setup the user didn't choose, such as "Germany (On-site)" for a remote-only search.
  Existing work-rights tests stay as they are and must pass.
- The same comparison with each board mark added, listing how many jobs it moves for each setup.
- Each of the seven setup combinations against each row of the setup table.
- Yes, No, blank and never asked, for the home country and for another one, each against a description
  that refuses to sponsor, one that needs an existing right to work, one that limits remote work to
  that country, and one that says nothing.
- Rows: two cities in one country, a region, a region plus a country inside it, a US state, a place
  the app doesn't know, and all 31 EU/EEA countries and Switzerland.
- Each board's reader with each setup value, and the repost group with and without a mark.
- In the browser, on a throwaway database: sign up from a résumé, change each answer on the profile
  page, reload, and check keyboard use and the "Pick at least one" message.

## Going live

One release with one small database migration (the repost groups). Profiles need none: each is
converted when read. If the release is rolled back, the older version ignores the new fields: it
treats every setup as wanted and an answered No as today's "not on the list". It shows more jobs than
the user asked for and loses nothing.

It should go out after PR 10, and only once production is healthy again.

## Approaches considered

1. **Yes or no for each picked country (chosen by the owner).** No list to build and no visa terms to
   know. A broad place such as "Europe" needs its own way to answer, which is the tick list.
2. **Ask for citizenships and permits.** The most precise, but it asks for sensitive details, and
   people must know how their permit works.
3. **Keep only the list of countries.** The smallest change, but people still build the list
   themselves.

For the job's setup, a new database column was the other option. It is tidier in principle, but it
needs a migration and changes to every reader and card, for the same result.

## Decided by whom

**The owner:** three separate setup choices; a yes or no per country; a city counts as its country;
ticks for a region with an EU/EEA shortcut; No hides only on what the description says; blank hides
nothing.

**Proposed here, open to correction:**

- A job with no stated setup counts as hybrid or on-site, never as remote.
- When a board starts stating a setup, an untouched job that doesn't match the user's saved choice is
  removed, even if they haven't opened the form.
- No also hides jobs that need an existing right to work or limit remote work to that country, as
  today.
- Unticked countries in a region, and countries never asked about, count as No once anything is
  answered, as today.
- One "Anything else?" box replaces three.
- SmartRecruiters jobs with neither flag count as "not stated", since false may only mean unfilled.

**Left to the builder:** component names and file layout, exact help texts, and how the tick list
looks on a small screen.
