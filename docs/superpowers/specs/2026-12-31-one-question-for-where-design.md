# One question for where you'll work

Date: 2026-12-31. Status: released on 2026-12-31.

## Why

"Where do you live?" repeats the Location in the personal details, and the two are saved apart, so they
can disagree. "Where do you want to work?" and "Can you work there without a visa sponsor?" ask about
the same places in two lists. The owner asked to remove the first and combine the other two. This
changes `2026-12-30-location-and-right-to-work-design.md`.

## Goals

- Five questions become three: how you want to work, where (with the right to work there), and the note.
- The home country is read from the Location in the personal details. Nothing else asks for it.
- Every saved answer stays, and stays visible.
- Results change only for a user who gave no home country, or once they change their Location.

## Not included

- New animation. That is the next project.
- Changes to how a yes, a no or a blank is judged.
- A way to answer for a country without looking for jobs there. "Another country" goes.

## Approaches

| Way                                                       | What it means                      | Trade-off                                               |
| --------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------- |
| A. One row per country, holding its places and its answer | Berlin and Munich share one answer | Chosen                                                  |
| B. A yes or no on every place                             | simplest to draw                   | asks the same thing twice for two cities in one country |
| C. Two lists in one box                                   | least change                       | still two questions                                     |

## What the user sees

    Where do you want to work?
    Add cities, regions or countries, and say if you can work there without a visa sponsor.
    [ Search cities, regions and countries…  ] [Add]

    India     [Bengaluru ×] [Hyderabad ×]    Without a visa sponsor?  [Yes] [No]
    Germany   [Anywhere ×]                   Without a visa sponsor?  [Yes] [No]
    Europe ×  Tick the countries where you can: [Ireland ×] [+ Add]

- One row per country, in the order picked. A country picked itself shows as "Anywhere".
- A region has a row with the countries to tick, as today. A country with its own row isn't in it.
- A place no table puts in a country keeps a chip, with no question.
- An answer saved for a country with no picked place has a row that says so, with a button to remove it.
  All EU/EEA countries and Switzerland on Yes still share one such row.
- Removing the last place of a country removes its row and its answer. A Yes stays when a picked region
  still holds the country, and so does an answer that had no place when the form opened.
- Not editing: each country with its places and "No visa sponsor needed", "Needs a visa sponsor" or "Not answered".
- Sign-up and the profile page use the same part.

## Where the home country comes from

- A country they gave stands until the Location is changed. (Changed after the review: the Location
  was to overrule it on every read, but "Birmingham" or a résumé's old address then replaced a right
  country without a word.)
- A profile without one gets it from its Location when it is read.
- An older profile with a country and no Location shows the country as its Location, so it is seen.
- Saving a changed Location, on the profile page or in sign-up, also saves the country it names, or
  none. A résumé that replaces the one before does the same. What an older visa status ("Citizen")
  says for the country before is saved as answers first.
- Under Location, while editing: the home country read from it, or one line that asks for it and says
  what for.
- With no home country known, nothing is hidden over the right to work, as today.
- The home country isn't asked about unless it is picked or has a saved answer. Unanswered it still
  counts as blank, never as a no.

## Testing

- Unit tests for the rows, the removals, the save and the home country; the form rendered as today.
- In a browser: sign-up and profile page, light, dark and phone, keyboard only.
