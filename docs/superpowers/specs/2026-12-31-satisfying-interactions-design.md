# Satisfying interactions

Date: 2026-12-31. Status: approved and built on 2026-12-31.

## Why

The app already arrives well: pages, windows and menus come in on one shared spring. It leaves and
changes badly. Closing an opened job removes 685 px of the page in one frame. A job whose status
changes waits for the server, then jumps to another group. On a phone, windows are small desktop
cards. The owner asked for more satisfying animation and small interactions in the Apple style the
app has now, and chose option B: smooth everywhere, and windows on phones that rise from the bottom
and can be swiped away.

## Goals

- Nothing on the list below appears, disappears or changes place in a single frame.
- A change shows at once. The server confirms it in the background, and a slip can be undone.
- On a phone, a window follows the finger and closes with a swipe.
- Every movement can be interrupted: a new action starts from where things are on the screen.
- The app stays as light as it is: no animation library, and at most 6 kB more script (compressed)
  on the dashboard.

## Not included

- Sounds, vibration and more confetti (option C). The confetti for big milestones stays as it is.
- Movement on what is used all the time: tabs, search, sorting, moving between pages, and moving the
  keyboard's focus. (What is on the list moves the same way by touch, mouse and keyboard.)
- The order of the dashboard's parts on a phone, where the job list starts 1.5 screens down. The
  platform test that follows looks at that.
- Shrinking the page behind an open window.

## What would make it a failure

- Waiting for an animation before the next click works.
- Text that moves while someone reads it.
- A slower list with 500 jobs.

## Approaches

| Way                                                          | For                                                                              | Against                                                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A. The browser's own animations, plus a small spring of ours | Light, starts from the current position, uses the curves the app has. **Chosen** | We write and test the swipe                                                                               |
| B. A library (Motion, Vaul)                                  | The swipe comes ready-made                                                       | 15–40 kB on every page; a second set of curves beside ours                                                |
| C. The browser's page transitions (`startViewTransition`)    | Very little code to move rows                                                    | The page takes no clicks while it moves, and each row needs a picture of itself: too slow for a long list |

The owner chose the experience (option B of the first question). The way it is built is the
builder's call, made here.

## What the user sees

### 1. Windows on phones

Applies to the report, the tailored résumé, milestones and "Track a job you found", when the page
is narrower than 640 px. Wider pages keep today's centred card.

```
┌──────────────────────┐
│   (page, dimmed)     │
│╭────────────────────╮│
││        ━━━━        ││  ← handle
││ Northwind — Backend││
││ View job posting  ✕││
││────────────────────││
││ report…            ││
└┴────────────────────┴┘
```

- It rises from the bottom edge, full width, at most 92% of the screen high, with round top corners
  and a small handle. It leaves the same way.
- Pulling down moves it with the finger, from the spot that was touched. The dimming fades with it.
- A pull can start on the handle or the title at any time, and on the content only when that is
  scrolled to its top. Otherwise the content scrolls as usual. A pull starts after 10 px, and only
  when it goes more down than sideways.
- Letting go: the speed of the finger is projected to where the window would come to rest. Past half
  of the window's height it closes, continuing at the finger's speed. Otherwise it springs back, and
  a finger that was moving up always brings it back.
- Pulling up stretches it a little, with growing resistance. No gap shows under it.
- Catching it while it moves takes hold of it where it is.
- The tailored résumé asks before it drops a line being edited, after a swipe too. It keeps the
  browser's own question, and "Cancel" springs the window back.
- "Track a job you found" keeps what was typed when it closes, however it is closed, until the job is
  added or the page is left. Today it starts empty each time, and a swipe would make that loss common.
- Every window takes the keyboard's focus when it opens and gives it back to the button that opened it.
  Today only the tailored résumé does.
- The ✕, Escape and a tap outside work as before. Swiping is an extra, never the only way.

### 2. Jobs that change place

- Changing a status shows at once, without a spinner. The job glides to its new group and the others
  close the gap. If its new place is off the screen, it leaves in that direction. An opened job moves
  together with its details; if its new place is below the rows that are drawn ("Show more"), it closes.
- The keyboard's focus stays with the job while it is on the screen. If the job left the screen or the
  list, the focus goes to the job that took its place, so the next one can be handled at once.
- If the save fails, the job glides back and the notice says why.
- "Show 5 new scores in order" and "Group by status" glide in the same way. So does the list while
  scores arrive and nobody is using it. (Rows still stay put under someone who is using it.)
- Only rows on or near the screen move. The page itself doesn't scroll.

### 3. Undo

- The notice after a status change reads "Moved to Applied", with the company, the role and an
  **Undo** button. It stays for 8 seconds, and longer while the pointer or the keyboard is on it.
- Undo puts the job back exactly as it was: status, applied date and points. Today, setting a
  mistaken "Applied" back leaves its date behind, so a later real application would carry the wrong
  day. The mistaken change also leaves the job's history.
- While the notice is there, Ctrl+Z or ⌘Z does the same, except in a text box. The notice comes after
  the whole page for the Tab key, too far to reach in 8 seconds.
- Only the last change of a job can be undone. If the job was changed elsewhere since, the notice says
  so and the list shows how it is now. For this the server's answer to a save names the change it wrote
  and the job's status now. Today it answers "saved" also when another change won.
- Two quick changes to one job are saved in the order they were made.

### 4. What closes, closes the way it opened

- An opened job folds shut in 200 ms (it opens in 260 ms). So do the referral message and the
  "delete my account" form.
- Opening another job while one is open: the row that was clicked stays where it is on the screen, as
  far as the page can scroll.
- "New for you" folds away after "Mark all as seen", and what is below moves up with it.
- Notices leave through the edge they came from, and the others slide into the free place.
- The status menu fades back into its button. It is drawn outside the row, so a gliding row neither
  moves nor clips it.

### 5. Scores that land

- A score that arrives while the page is open counts up to its value in half a second, and its verdict
  fades in. Several at once follow each other by 40 ms, for 400 ms at most.
- Scores that were there when the page opened never count. Nothing changes width while counting.
- One counting part serves the whole app. The three copies of it go.

### 6. Faults fixed along the way

| Today                                                                   | After                                                                                                                                                    |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| On a phone the report is twice as wide as its window                    | It fits. A table with three or more columns becomes one block per row there: the first cell as its heading, the others under it with their column's name |
| The report has a link, "Open report file", that leads nowhere           | The link goes                                                                                                                                            |
| The report starts with the AI service's name, the raw link and a number | It starts with "Written on 30 Dec 2026". Stored reports aren't changed, only what is shown                                                               |
| "New for you" cuts the role's name on phones                            | The role has its own line under the company, two lines at most                                                                                           |
| A scan that found roles says "Your roles are up to date."               | "Found 12 new roles". With none: "No new roles this time."                                                                                               |
| "Score 1 role" comes back for half a second when scoring ends           | The button waits for the new count                                                                                                                       |
| Yes and No don't line up between a country with a × and one without     | They line up                                                                                                                                             |
| With new matches waiting, the page is wider than a phone under 354 px   | The app's name makes room for the bell on those phones                                                                                                   |

## Motion values

| What                                | Value                                                     |
| ----------------------------------- | --------------------------------------------------------- |
| Rows gliding, a phone window rising | the app's `--spring`, 0.4 s                               |
| Letting go of a window              | spring from the finger's speed, no bounce, response 0.3 s |
| Something closing                   | 180–200 ms, along the way it came                         |
| Menu closing                        | 120 ms                                                    |
| Stretch when pulling up             | resistance 0.55                                           |

Someone who asked their device for less motion gets short fades instead: no gliding, rising, folding
or counting. A window still follows their finger, because they move it themselves.

## Constraints

- An animation that has ended leaves no transform, filter or opacity behind, and nothing that is
  placed against the window (menus, windows) is drawn inside something that moves. It would be placed
  wrong.
- Rows are table rows. They stay table rows, for screen readers.
- Screen readers hear the notice and its Undo button once. Keyboard focus stays on the job whose status
  changed, and returns to the button that opened a window.
- Works in current Chrome and Safari, phones included. Where the browser can't animate, the change
  simply happens.

## How we know it works

- Unit tests for the decisions: when a pull starts, close or spring back, the stretch, undo on the
  server (status, date, points, history, changed elsewhere), the order of quick changes, where the
  focus goes, the scan's message, the report's phone layout and heading.
- In a browser, in Chrome and in Safari's engine, at 390 px and 1280 px, light and dark: each item
  above, by touch, by mouse and by keyboard, and with less motion asked for.
- Measured with 500 jobs loaded, 200 of them drawn, and the processor slowed four times: no frame over 50 ms while rows glide or
  a window follows the finger, and the report fits at 320, 390 and 430 px.
- A real phone can't be tested from here. The owner tries the swipe once on their own phone before
  this counts as done.

## Left to the builder

- How the parts are split into files, and the names.
- Whether several notices stack or replace each other on a phone.
- How the row that leaves a filtered list goes, as long as the others close the gap smoothly.

## As built

- **Frames.** With 500 jobs and the processor slowed four times, no frame is over 50 ms while rows
  glide or a window follows the finger. The change itself takes one long frame, when the list is drawn
  anew: 68 to 98 ms, against 65 to 79 ms before this work.
- **Script on the dashboard:** 6,122 bytes more, compressed.
- **Not tried yet:** a real phone. The swipe was tested with touch events in Chrome. Safari's engine
  was checked for everything but the swipe.
