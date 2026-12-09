---
version: 1
slug: "client-src-telemetry-jsx"
primary_target: "client/src/Telemetry.jsx"
related_targets: ["client/src/telemetry.css","client/src/TelemetryCharts.jsx","client/src/telemetryModel.js","client/src/strategyModel.js","client/src/Live.jsx","client/src/SiteHeader.jsx"]
---

# Surface: Telemetry (lap comparison, session and season analysis, strategy simulator)

Mode: Operate. A fan who has just watched qualifying or a race wants to see where one driver found the time on another: whose lap was faster, in which corner, braking later or carrying more speed. Then the wider picture: how the session's pace developed, who was consistent, how the tyres faded, how teammates compare over a season. During a race, the same fan wants to know what a pit stop would do: where a car would come out, who can undercut whom, and whether a Safety Car makes stopping cheap. Usually on a phone, often on a laptop beside the TV.

Proof and content come from public, account-free sources:
- OpenF1 (2023 onwards): laps, sectors, mini-sectors, speed traps, stints, pit stops, race control, and per-lap car data (speed, throttle, brake, gear, RPM, DRS) with car positions.
- Results already stored by the app: classifications, quali times, points, standings.
- MultiViewer's circuit info: official corner numbers and positions, pit-lane time loss.

Interface in English.

Scope (asked for 2026-12-09, decided by me as asked: "mindent dönts el magadtól"):
- a Telemetry page reached from the header switch, with four views: Compare, Session, Season, Strategy.
- Compare: up to three laps from any drivers of any session since 2023, aligned by distance:
  - delta line;
  - speed, throttle, brake, gear, RPM and (before 2026) DRS traces;
  - track map coloured by who is faster per mini-sector, with corner numbers;
  - corner-by-corner table;
  - sectors and speed traps;
  - a shared cursor across charts and map;
  - a link to share.
- Session: lap-time evolution, best and ideal laps, sectors, speed traps, consistency, and for races positions, stints and tyre degradation.
- Season: teammate head-to-heads, team pace per round, and drivers compared across the season.
- Strategy: on a past race at any lap, and live on the Live page:
  - where every car would rejoin after a stop now;
  - undercut threats;
  - cheap stops under Safety Car or VSC;
  - a simulator for any car's stops, with a pit-window chart.

Ranges and states:
- 20–22 cars; 1 to 3 laps compared.
- Sessions with no laps yet, and laps without telemetry (OpenF1 gaps).
- The first download of a session or lap (several seconds, rate-limited), and the source down or busy.
- 2026 cars without DRS; wet races; Safety Car laps; lapped cars; retirements; red flags.
- Overlong names.

Memorable moment: two laps on top of each other, the map painted in two colours, and the exact corner where the lap was won.

## Direction contract

THESIS: The timing column grown into an engineer's screen without losing the Paddock Standard: the same flat cards, segmented switches and tabular figures, with charts that read like the timing tower, quiet and exact. It refuses the neon telemetry dashboard (glow, gradients, gauges, dark-only racing HUD) and the spreadsheet dump.

OWN-WORLD:
- The Paddock Standard unchanged: tinted neutral grounds in both themes, flat 16px cards, segmented controls, system UI type in tabular figures, hairline axes and gridlines.
- Series colours for compared laps are a validated three-slot categorical palette, blue, orange and aqua, with their own dark-mode steps. Each lap keeps its colour when others are removed.
- A team stays the 8px dot beside the name (the One Data Colour Rule holds).
- Every other mark is grey; Racing Red fills only the primary action.

STORY: The visitor picks a session, sees the fastest laps compared at once, swaps drivers or laps in two taps, reads where the time went (delta, corners, map), opens the session's and season's numbers, and in a race tries a pit stop to see where it would land.

FIRST VIEWPORT:
- Header with the Calendar / Results / Live / Telemetry switch.
- Pickers for season, weekend and session, and a Compare / Session / Season / Strategy segmented control.
- In Compare, the lap chips (team dot, code, lap number, time, gap) with an Add lap action.
- Then the delta and speed charts on a shared distance axis, with corner numbers along the top.
- On desktop the track map sits beside the charts; on phones it follows the speed chart.

FORM: seed: none (pinned). In the user's words:
- "Éló stratégia box kiállás szimulátor, illetve a telemetria összehasonlítás (ezt dolgozd ki nagyon, teljes értékű funkció legyen fullba sok módon lehessen össz teljesítményt is, mindent nézni)"
- "mindent dönts el magadtól"

Signature move: the shared cursor. One distance on the lap is pointed at everywhere at once: every chart's hairline, the dot on the map, and the readout of each lap's speed, gear and delta.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
