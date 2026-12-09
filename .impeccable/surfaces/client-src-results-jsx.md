---
version: 1
slug: "client-src-results-jsx"
primary_target: "client/src/Results.jsx"
related_targets: ["client/src/results.css","client/src/App.jsx","client/src/SiteHeader.jsx","client/src/Calendar.jsx"]
---

# Surface: Results (session results, points and standings)

Mode: Operate. A fan, usually on a phone and often arriving from the Discord community right after a session, wants to know who won or who is on pole, then checks the championship. Second job: look back at any weekend since 2023, session by session. Proof and content: real classifications from Jolpica F1 (race, qualifying, sprint, points, standings) and OpenF1 (practice, sprint qualifying, and a provisional order until Jolpica catches up), stored locally by a background job. Constraints: everything in PRODUCT.md; interface in English.

Scope (approved plan, 2026-12-08): a /results page reached from a Calendar / Results switch in the shared header; season choice; a Races view and a Standings view; a weekend opens in the sheet with a switch per session (FP1, FP2, FP3, Q, Race; FP1, SQ, Sprint, Q, Race on sprint weekends) and its classification; standings after any round with places gained and points scored that weekend; deep links (#/2026/yas_marina/race) that Discord can share; a link from a finished weekend in the calendar sheet to its results.

Ranges and states: 1 to 24 weekends a season, 20 to 22 cars, 2023 to now; a weekend in progress (some sessions done, one live, some to come); provisional order from OpenF1; a session without a classification (cancelled, or not published yet); first install while the history is still downloading; no results at all; the API failing; overlong names (Andrea Kimi Antonelli, "Bahrain Grand Prix in Malaysia"); DNF, DSQ, DNS, lapped cars, pit-lane starts.

Memorable moment: opening Results and reading the latest podium at once, in the same card language as the calendar's next weekend, then one tap to the full order.

Unresolved for the builder: none; the documenter records the additions (page switch, results table, standings) in DESIGN.md at finish.

## Direction contract

THESIS: The calendar's own language turned around: where the calendar leads with what is next, Results leads with what just happened, then lets you walk back through the season. It refuses a stats dashboard (hero numbers, charts, tiles) and the dense spreadsheet of a timing site.

OWN-WORLD: The Paddock Standard unchanged: tinted neutral grounds in both themes, flat 16px cards, 10px rows, the segmented control for every switch, system UI type in tabular figures, the circuit drawing as the only illustration, one Racing Red fill per view (the featured card's Full results button). New here: an 8px team-colour dot beside each team name, the only data colour, and quiet up/down chevrons for places gained or lost, never green or red.

STORY: The visitor sees the latest weekend and its podium, opens the full classification of any session, switches session with one tap, steps back through earlier weekends, and checks the drivers' and teams' standings after any round.

FIRST VIEWPORT: Header (wordmark, Discord reminders, theme, settings) with the Calendar / Results switch under it on phones and beside the wordmark from 720px. A control row: season select and a Races / Standings segmented control. Then the featured card: Grand Prix name in headline type, round, dates and circuit; the session the podium comes from; the top three in timing-column rows (position, team dot, driver, team, time or gap right-aligned); the red Full results button with session shortcuts; the circuit drawing (right column from 960px). The season's other weekends follow as calendar rows with a podium line.

FORM: seed: none (pinned) "Évadválasztó és egy kapcsoló két nézet között: Standings és Weekends" · "a hétvégék listája ugyanolyan sorokkal, mint a naptár évadlistája (dátumblokk, pályarajz). Megnyitva a hétvége sessionjei egy kapcsolóval válthatók" · "Navigáció: kapcsoló a fejlécben, nem alsó menüsor". Signature move: the timing column, one rhythm for every classification (position, team dot, driver, then the time or gap right-aligned on tabular figures), shared by the podium, the sheet and the standings.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
