# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **The owner's Discord community (primary).** Hungarian friends and server members who arrive from a Discord reminder or the site link and want to know when the next session starts.
- **Any F1 fan.** The site is public. Visitors check a race weekend's schedule in their own timezone, with no account.
- **Self-hosters.** People who deploy the open-source project (MIT) on their own server or Pelican panel, under their own domain.

The audience is Hungarian, but the interface stays in English: F1 terminology reads naturally in English. Hungarian appears where the owner configures it, for example the Discord website button label ("F1 oldal") and the page `lang`.

## Product Purpose

F1 Calendar follows the official F1 calendar feed and shows every race weekend with its sessions, a live countdown to the next one, and a drawing of the circuit. Its results page keeps the classification of every session and the championship standings since 2023, its Live page follows every session as it happens, and its Telemetry page compares laps, sessions, race strategies and seasons from the timing and car data. The same app posts session reminders and weather forecasts to Discord servers. Success: a fan can see what is next and when in their own timezone at a glance, can see who won soon after a session, and a Discord community is reminded in time without anyone posting it by hand.

## Positioning

Unlike the official F1 app or a Google Calendar import, it meets the community where it already is and stays in its owner's hands:

- Session reminders and role pings arrive in your own Discord server, with several reminders per server, filtered by session type.
- A fast, clean overview: the next weekend with a countdown, in your timezone, with no ads and no app to install.
- Every weekend shows its own circuit drawing, plus weekend and race-day weather forecasts.
- Fully self-hosted: your own domain, your own custom events (a watch party, for example), and one process with no external service to depend on at request time.

## Operating Context

- Visitors usually open the site from a Discord reminder or a shared link, often on a phone, close to the start of a session, or right after one to see the result.
- Discord server admins sign in with Discord and set up channels, reminder lead times, role mentions per session type and the weather channel on the Discord dashboard.
- The site owner uses the admin panel to add custom events, force a calendar refresh, and choose how many finished weekends stay listed.
- The project runs as a single Bun process with SQLite. On Pelican it deploys every push to `main` automatically without downtime and reports build status to GitHub. The site footer shows the build number and commit.

## Capabilities and Constraints

- **Calendar:** practice, qualifying, sprint and race sessions synced hourly from the official F1 calendar feed, grouped into race weekends and seasons, with the current or next weekend highlighted with a countdown. Finished weekends appear dimmed. Search covers Grand Prix, country, city and circuit. Each visitor's timezone is remembered in their browser. Visitors can subscribe to the sessions in their own calendar app (an iCalendar feed with a choice of sessions and a reminder) or add one weekend from its sheet.
- **Results:** the classification of every session since 2023 (practice, sprint qualifying, sprint, qualifying, race) with points, and the drivers' and teams' standings after any round with places gained and points scored, by season and race weekend. A background job downloads them from Jolpica F1 and OpenF1 into the local database; OpenF1's provisional order stands in until the official race, sprint or qualifying classification is published. Each session also says the conditions it was run in (dry, or when and how long it rained; air and track temperature; wind), from the track's weather station via OpenF1. Each weekend and session has a shareable link.
- **Live:** during a session, a Live page with the timing tower (gaps, laps, tyre compound and age, pit stops, places gained), a tyre strategy chart and a pit stop list, a track map with estimated car positions (worked out from the timing and labelled as estimates), the flag, lap count or clock, weather and race control, and a TV delay slider that plays the whole page up to two minutes behind to match the TV picture. The server holds one connection to F1's public live timing feed only while a session is on and passes changes to visitors over Server-Sent Events. Only data readable without an account is used; F1 TV data (car positions, telemetry) is never fetched or passed on by the server. Visitors can connect their own F1 TV account in their own browser (a short script pasted into the browser console on F1 TV hands the sign-in token to the page after the #); the browser then gets real car positions and car data straight from Formula 1. The token never reaches the server. In a race, a pit board (**If they stopped now**) shows where each car would rejoin after a stop at that moment, priced by the circuit's pit lane loss for the flag that is out, with a what-if flag, a slow-stop allowance, and for a picked driver where a stop on each of the next laps would put them.
- **Telemetry:** a page for every session since 2023 with four views: **Compare** (up to three laps: speed, throttle, brake, gear, engine speed and DRS along the lap, the time delta, mini-sectors on the track map, sector and speed trap figures, the track and air temperature on each lap, corner by corner figures and a sentence naming the corners that decided it), **Session** (lap by lap gaps, places and lap times, a Versus chart between drivers, race pace over the clean laps or practice long runs, fastest laps with sectors and the ideal lap, stints and tyre fall-off), **Strategy** (the pit board at the end of any lap, a driver's pit window, and a simulator that replays the rest of the race with another plan) and **Season** (points, team qualifying pace by round, teammates head to head). A session's laps and car data are read from OpenF1 the first time anyone opens it and kept in the database; circuit corners and pit lane times come from MultiViewer.
- **Tracks:** every circuit is drawn as its own SVG and PNG, generated from bacinger/f1-circuits GeoJSON, Jolpica and OpenStreetMap, and served from the app. If a source fails, the last good copy stays.
- **Discord:** OAuth sign-in, per-server configuration, several reminders per server, role mentions per session type, and weekend and race-day weather via Meteoblue.
- **Admin:** custom events, a forced sync, site settings, and an admin password synced from the panel.
- **Constraints:** requests are served from local data. External sources are used by background jobs (live timing is a background connection too: visitors never reach F1 through the site). The one exception is the Telemetry page's first read of a session from OpenF1, which goes one request at a time, within a per-visitor limit, and is kept from then on, so OpenF1 is asked once per session however many people look. Database migrations must be additive (expand-only), because two releases share the database during a deploy. Nothing in the project claims to be official or affiliated with Formula 1, and future work must not imply it.
- **Terminology:** Grand Prix, race weekend, session (practice, qualifying, sprint, race), custom event, season, round, classification, standings (drivers and teams), provisional, lap, stint, pit stop, pit lane loss, undercut, Safety Car, VSC, reference lap, mini-sector.

## Brand Commitments

- Name: **F1 Calendar**. Public instance: `f1.markveber.hu`.
- Interface copy is in English. Hungarian is limited to owner-configured strings.
- **The category standard, played straight** (chosen in the 2026-11 redesign round): the familiar look of an F1 schedule product, clean and simple, executed at full craft, without novelty worlds or quirks.
- **Light and dark themes are both first-class.** The site follows the visitor's system setting by default and offers a manual switch that is remembered.
- **Quality bar:** the craft level of the official F1 app and F1 TV, Apple Sports, Discord, and Linear or Vercel. These set the finish level, not a look to copy.
- **Motion must be good or absent:** purposeful, smooth animation on every device. Cheap or low-effort animation is worse than none, and nothing may make the site slow or cluttered on a phone.
- No other voice or logo commitments are confirmed yet.

## Evidence on Hand

- Circuit drawings: `server/data/seed/tracks/*.svg` and `*.png`, with the circuit list in `server/data/seed/circuits.json`.
- Credits and licences: OpenStreetMap attribution (shown in the footer when relevant), `server/data/seed/f1-circuits.LICENSE.md`, and the project `LICENSE` (MIT).
- Live data: the real F1 calendar, synced hourly (around 147 events in the current feed).
- Live data: Formula 1's public live timing feed, credited in the Live page footer.
- Results data: Jolpica F1 (classifications, points, standings) and OpenF1 (practice, sprint qualifying, team colours, provisional order), credited in the results page footer.
- Telemetry data: OpenF1 (laps, stints, pit stops, car data), MultiViewer (corners, pit lane times) and Jolpica F1 (season results), credited in the Telemetry page footer; MultiViewer's pit lane times are credited in the Live page footer too.
- No testimonials, user counts, server counts or press exist. Future work must not invent them.

## Product Principles

1. **The next session first.** The most important answer on any visit is what is next and when, in my timezone.
2. **Meet the community where it is.** Discord is a first-class channel, not an add-on to the website.
3. **Never break on someone else's outage.** External data only refreshes local copies; the site and the reminders keep working on the last good data.
4. **Owned, not rented.** Everything runs on the owner's server and domain, can be self-hosted by anyone, and deploys without downtime.
5. **Honest data.** Show what the feed and the sources actually say. Missing track or weather data is labelled, never faked.
