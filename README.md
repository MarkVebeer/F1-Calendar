# F1 Calendar

A self-hosted Formula 1 calendar with a web frontend and Discord notifications. It follows the official F1 calendar feed, shows every weekend with its own track drawing, keeps the results and championship standings of every session since 2023, follows every session live, compares laps and race strategies from the telemetry, and can post session reminders and weather forecasts to your Discord servers.

The website, API, background jobs and Discord bot all run in a single [Bun](https://bun.sh) process backed by SQLite, so there is nothing else to host.

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start (local development)](#quick-start-local-development)
- [Configuration](#configuration)
- [Deploy on Pelican Panel](#deploy-on-pelican-panel)
- [Automatic deploys](#automatic-deploys)
- [Deploy on your own server](#deploy-on-your-own-server)
- [Set up Discord](#set-up-discord)
- [Set up weather forecasts](#set-up-weather-forecasts)
- [Using the app](#using-the-app)
- [Track data and drawings](#track-data-and-drawings)
- [Data, backups and migrations](#data-backups-and-migrations)
- [API overview](#api-overview)
- [Project layout](#project-layout)
- [Development commands](#development-commands)
- [Troubleshooting](#troubleshooting)
- [Credits and licences](#credits-and-licences)

## Features

**Calendar**
- Syncs practice, qualifying, sprint and race sessions from the official F1 calendar feed every hour.
- Groups sessions into race weekends and separates seasons with a labelled divider.
- Highlights the current or next weekend with a live countdown.
- Shows finished weekends in a dimmed style. An admin setting controls how many stay in the list.
- Search by Grand Prix, country, city or circuit, including weekends hidden from the list.
- Each visitor can pick a display timezone, remembered in their browser.
- **Subscribe in your calendar app**: Settings → *Your calendar app* gives a feed for Apple Calendar, Google Calendar or Outlook, with the kinds of session and an optional reminder to choose. Sessions arrive in each calendar's own timezone, a session with no time yet is a whole-day entry, and a moved session updates the entry already there. A weekend's sheet also offers its sessions as a file to add once.

**Results**
- The classification of every session since 2023: practice, sprint qualifying, sprint, qualifying and race, with points, grid positions, gaps, lapped cars and retirements.
- The drivers' and teams' standings after any round, with places gained or lost and the points each round added.
- The conditions each session was run in: dry, or when and for how long it rained, the air and track temperature and the strongest wind, from the track's own weather station.
- Choose a season, open any weekend and switch between its sessions. Every weekend and session has its own link to share, for example `/results#/2026/yas_marina/race`.
- During a weekend the latest classification appears within about half an hour of a session. A provisional order from live timing fills in until the official race, sprint or qualifying result is published.
- A finished weekend in the calendar links straight to its results.

**Live timing**
- During every practice, qualifying, sprint and race, a **Live** page shows the timing tower as it happens: position, gap, interval, last and best laps, the tyre on each car and how many laps it has done, pit stops and places gained.
- A tyre strategy chart with every car's stints (compound, new or used set, laps on it) and a list of pit stops with the tyres before and after.
- A track map with estimated car positions, clearly labelled as estimates (see below).
- With the visitor's own F1 TV connected in their browser: real car positions on the map, and each car's speed, gear, throttle, brake and RPM.
- The session's flag (green, yellow, Safety Car, VSC, red), the lap count or the session clock, the weather, and race control messages.
- In a race, **If they stopped now**: where each car would rejoin after a pit stop at that moment, the gap to the car ahead then, how much room it has to the car behind, and who could stop for free or undercut the car ahead. The stop costs the circuit's pit lane loss for the flag that is out; a what-if switch prices it under a Safety Car or VSC instead, and a slow stop adds seconds. A picked driver's stop is said in words, with where a stop on each of the next five laps would put them at every car's recent pace.
- While a session runs, the Live switch in the header carries a pulsing dot on every page.
- A TV delay slider (up to 2 minutes, kept in the browser): the timing runs ahead of the TV picture, so the whole page (timing, clock, map, F1 TV data) can be played that far behind to give nothing away early. The server keeps the last two minutes of changes, so a delayed page starts at once.
- The server keeps one connection to Formula 1's public live timing feed and passes changes on to every visitor, so the number of visitors does not change what is asked of F1. It only connects from 15 minutes before a session until it is over.
- Only the data anyone can read without an account is used. Live car positions and live car data need an F1 TV subscription, and this server never uses one.

**Telemetry**
- A **Telemetry** page for every session since 2023: pick a weekend and a session, then up to three laps by any drivers. Every view has its own link to share, for example `/telemetry#/2024/interlagos/race/strategy?lap=31&car=4`.
- **Compare**: speed, throttle, brake, gear, engine speed and DRS along the lap, the time gained or lost against the reference lap metre by metre, the track map coloured by who was quicker in each mini-sector, sector and speed trap figures, the track and air temperature on each lap, and corner by corner minimum speed, braking point and time. A sentence up top names the corners that decided it. Drag across a chart with the mouse to zoom.
- **Session**: in a race, the gaps, places and lap times lap by lap with Safety Cars and red flags marked, and a **Versus** chart of two or three drivers against each other at every line; in practice and qualifying, every lap time through the session. Then **Race pace** (the median of each driver's clean laps; in practice, **Long runs** of five or more laps in a row on one set), the fastest laps with sectors, the ideal lap, speed traps and consistency, and each driver's stints with how much the tyres fell off per lap.
- **Strategy** (races): at the end of any lap, where every car would rejoin after a stop and who could stop for free or undercut the car ahead; one driver's pit window over the whole race; and a simulator that replays the rest of the race with another plan for that driver. It uses the driver's own laps, moved by what the tyres were worth in that race, and keeps the car's place in the queue behind a Safety Car. Run with the real plan, it gives the real result.
- **Season**: points through the season, each team's qualifying pace round by round as a heat map, and teammates head to head in qualifying, races and points.
- A session's laps and car data come from OpenF1 the first time anyone opens it (a few seconds), and from the database after that. Each visitor can start 60 such downloads per 10 minutes, and no more than one request goes to OpenF1 at a time; anything already stored is always served.

**Tracks**
- Draws every circuit as its own SVG and PNG, served from the app itself.
- Picks up new circuits automatically. If an external source goes away, existing tracks keep working.

**Discord**
- Sign in with Discord and configure every server you own or administer.
- Several reminders per server, for example 60, 10 and 0 minutes before a session, each limited to chosen session types.
- A separate role mention for each session type.
- Weekend and race-day weather forecasts in their own channel.

**Administration**
- Add your own custom events alongside the F1 sessions.
- Trigger a calendar refresh and change list settings from an admin panel.
- Versioned database migrations with an automatic backup before they run.
- A ready-made [Pelican](https://pelican.dev) egg, configured entirely from the panel.

## How it works

```text
F1 calendar feed ──── hourly ───▶ events matched to circuits ──▶ SQLite ──┐
                                            ▲                             ├─▶ website
Jolpica API ──────┐                         │                             └─▶ Discord
bacinger GeoJSON ─┼── daily ───▶ circuit list + SVG/PNG drawings ──▶ /api/tracks
OpenStreetMap ────┘

Jolpica API ──┬── every 15 min ──▶ classifications + standings ──▶ SQLite ──▶ /api/results, /api/standings
OpenF1 API ───┘                    + session weather

F1 live timing ── during sessions ──▶ one feed connection ──▶ memory ──▶ /api/live, /api/live/stream (to every visitor)

OpenF1 API ──── first visit to a session ──▶ laps, stints, car data ──▶ SQLite ──▶ /api/telemetry/...
MultiViewer ─── once a day per circuit ────▶ corners, pit lane loss ──▶ SQLite ──▶ /api/telemetry/..., the Live pit board
```

| Job | When | What it does |
|---|---|---|
| Calendar sync | Startup and every hour | Downloads the feed, matches events to circuits and updates the races table |
| Track sync | Startup and daily at 04:15 server time | Refreshes the circuit list and generates new or changed drawings |
| Notifications | Every minute | Sends due session reminders and weather forecasts |
| Results sync | Startup and every 15 minutes | Downloads classifications, standings and session weather that are due, within a small request budget per run |
| Live timing | Checks the calendar every 30 seconds | From 15 minutes before a session to 30 minutes after it (longer if the session overruns), keeps one connection to F1's live timing feed and records it under `data/live/` |

Requests are served from local data. External sources are used by the background jobs, and when one fails the app keeps its last good copy. The one exception is the Telemetry page: a session nobody has opened yet is read from OpenF1 when someone first asks for it, one request at a time and within a per-visitor limit, and kept from then on.

**Stack:** Bun, Express, SQLite (`bun:sqlite`), React, Vite, `node-cron`, `node-ical` and `resvg`.

## Quick start (local development)

You need [Bun](https://bun.sh) 1.3 or newer and Git.

```bash
git clone https://github.com/MarkVebeer/F1-Calendar.git
cd F1-Calendar
bun install
(cd client && bun install)
bun run dev
```

Open <http://localhost:3001>. The frontend runs on port 3001 and proxies `/api` to the backend on port 3002.

No configuration is needed for the calendar itself. In development the admin login defaults to `admin` / `admin123`, and databases are created in `data/`.

To try Discord or weather features locally, create a `.env` file in the project root:

```env
DISCORD_CLIENT_ID=your_client_id
DISCORD_CLIENT_SECRET=your_client_secret
DISCORD_BOT_TOKEN=your_bot_token
DISCORD_REDIRECT_URI=http://localhost:3001/api/discord/callback
METEOBLUE_API_KEY=your_api_key
```

## Configuration

Settings come from environment variables. A `.env` file in the project root is also read, but values already set in the environment take priority over it. [`.env.example`](.env.example) is a starting point.

### Core settings

| Variable | Required in production | Default | Description |
|---|---|---|---|
| `PUBLIC_URL` | Yes, or set `FRONTEND_URL` | | Public address of the site, for example `https://f1.example.com` |
| `ADMIN_USERNAME` | Yes | `admin` in development | Admin login. Production refuses to start with `admin` |
| `ADMIN_PASSWORD` | Yes | `admin123` in development | Admin password, applied again on every start. Production refuses to start with `admin123` |
| `SERVER_PORT` / `PORT` | Yes, one of them | `3000` | Web port. `SERVER_PORT` wins when both are set |
| `DATA_DIR` | No | `./data` | Folder for databases, backups and generated tracks |

### Discord and weather

These are optional. The features that need them are unavailable until they are set.

| Variable | Default | Description |
|---|---|---|
| `DISCORD_CLIENT_ID` | | Application ID |
| `DISCORD_CLIENT_SECRET` | | OAuth2 client secret |
| `DISCORD_BOT_TOKEN` | | Bot token |
| `DISCORD_BOT_STATUS` | `online` | `online`, `idle`, `dnd` or `invisible` |
| `DISCORD_BOT_ACTIVITY_TYPE` | `WATCHING` | `PLAYING`, `STREAMING`, `LISTENING`, `WATCHING` or `COMPETING` |
| `DISCORD_BOT_ACTIVITY_TEXT` | `f1.markveber.hu` | Text shown on the bot's profile |
| `PUBLIC_APP_BUTTON_LABEL` | `Open F1 calendar` | Label of the website button on notifications |
| `METEOBLUE_API_KEY` | | Needed for weather forecasts |

### Advanced settings

You rarely need these. On Pelican they go in a `.env` file.

| Variable | Default | Description |
|---|---|---|
| `FRONTEND_URL` | `PUBLIC_URL` | Site address used for redirects and allowed origins |
| `PUBLIC_APP_URL` | `PUBLIC_URL` | Address used in Discord links and thumbnails |
| `DISCORD_REDIRECT_URI` | `<PUBLIC_URL>/api/discord/callback` | OAuth callback address |
| `CORS_ORIGIN` | `*` in production | Comma-separated allowed origins |
| `COOKIE_SECURE` | Automatic | Forces the `Secure` cookie flag on or off |
| `TRACK_DATA_DIR` | `<DATA_DIR>/tracks` | Where generated tracks are stored |
| `JOLPICA_BASE_URL` | `https://api.jolpi.ca/ergast/f1` | Season schedules, results and standings |
| `OPENF1_BASE_URL` | `https://api.openf1.org/v1` | Practice and sprint qualifying classifications, team colours, and the provisional order before an official result |
| `TRACK_GEOJSON_URL` | bacinger/f1-circuits on GitHub | Track geometry source |
| `LIVE_TIMING` | `true` | `false` turns off live timing; the Live page then always says nothing is live |
| `MULTIVIEWER_BASE_URL` | `https://api.multiviewer.app/api/v1` | Circuit corners and pit lane times for the Telemetry page and the Live pit board |
| `LIVE_RECORD` | `true` | `false` stops keeping each session's raw feed in `data/live/` (the 40 newest are kept) |
| `LIVE_REPLAY` | | Development only: plays a recording from `data/live/` as if it were live |
| `LIVE_REPLAY_SPEED` | `1` | Development only: how many times faster the recording plays |

## Deploy on Pelican Panel

The repository ships an egg in [`pelican/egg-f1calendar.json`](pelican/egg-f1calendar.json). It uses the `ghcr.io/pelican-eggs/yolks:bun_latest` image and starts with `bun deploy/supervisor.js`, which deploys every push to `GIT_BRANCH` without downtime. See [Automatic deploys](#automatic-deploys).

**Coming from the Node.js egg?** Import the updated egg, then on each existing server open **Startup** and switch the Docker image to **Bun Latest** before you reinstall. Pelican does not change the image of existing servers on its own. Your databases carry over unchanged.

### 1. Import the egg

In the admin area open **Eggs → Import**, then upload the file or paste its raw URL:

```text
https://raw.githubusercontent.com/MarkVebeer/F1-Calendar/main/pelican/egg-f1calendar.json
```

### 2. Create the server

1. Go to **Servers → Create** and choose the **F1 Calendar** egg.
2. Assign one port. The app listens on it automatically.
3. Allow at least 1.5 GB of RAM. During a deploy the live site, the frontend build and the new release run side by side.
4. Fill in `PUBLIC_URL`, `ADMIN_USERNAME` and `ADMIN_PASSWORD`. Add the Discord and Meteoblue values if you want those features.
5. Create the server. When the installer has finished, press **Start**. The first start builds and tests the app, which takes a minute or two. The console prints `Server running on port` when the site is up.

### 3. Add a domain

Put a reverse proxy with HTTPS in front of the port and use that address as `PUBLIC_URL`. See the [Caddy example](#reverse-proxy).

### Updating

Push to `GIT_BRANCH`. The server picks it up on its own, see [Automatic deploys](#automatic-deploys).

**Settings → Reinstall Server** is only needed to reset the checkout. It leaves `data`, `releases` and `.env` alone. It does not update the egg itself: if a release adds a new panel variable, update the egg in the admin area first.

**Coming from an egg that started `bun startprod.js`?** Update the egg, then reinstall once so the startup command and the new variables apply.

### Do I need a `.env` file?

No. The **Startup** tab covers everything needed to run. Create a `.env` in the server root only for the [advanced settings](#advanced-settings). If a variable is set in both places, the panel wins.

### Moving existing data

Stop the server and copy `f1calendar.db`, `f1calendar-admin.db` and `f1calendar-discord.db` into the `data` folder. They are upgraded automatically on the next start.

## Automatic deploys

On Pelican, [`deploy/supervisor.js`](deploy/supervisor.js) owns the allocation port and forwards every request to the live release, which listens on a private loopback port. When a commit lands on `GIT_BRANCH`:

1. The commit is unpacked into `releases/<commit>` and gets `bun install`, `bun run build` and `bun run test`.
2. The new release starts next to the live one, with the same `data` folder.
3. Once it answers on `/` and `/api/site-settings`, traffic switches to it.
4. The old release finishes its open requests and exits. Only then does the new one start the calendar sync, the cron jobs and the Discord bot, so notifications are never sent twice.

If any step fails, the live release keeps running and the console shows `[deploy] deploy of <commit> failed: ...`. The same commit is not retried by polling; push a fix, or redeliver the webhook to retry. The last three releases are kept.

The console prefixes lines with `[deploy]`, `[install]`, `[build]`, `[test]` and `[app <commit>]`.

### Trigger deploys from GitHub

Polling checks the branch every `DEPLOY_POLL_SECONDS` (120 by default). For deploys within seconds, add a webhook:

1. Pick a long random secret and set it as **Deploy Webhook Secret** (`DEPLOY_WEBHOOK_SECRET`) in Pelican, then restart the server.
2. In GitHub open the repository's **Settings → Webhooks → Add webhook**.
3. **Payload URL:** `<PUBLIC_URL>/__deploy/github`, for example `https://f1.example.com/__deploy/github`.
4. **Content type:** `application/json`. **Secret:** the same value. **Events:** *Just the push event*.

GitHub's **Recent Deliveries** should show `202` for pushes and `200` for the ping. A `401` means the secrets differ.

### Build status on GitHub

Like Vercel, the supervisor can report every deploy back to GitHub: a status next to each commit (pending while it builds, a check mark once it is live, a cross if it failed) and a **production** deployment in the repository sidebar with a link to the site.

1. On GitHub open **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Under **Repository access** choose **Only select repositories** and pick this repository.
3. Under **Permissions → Repository permissions** set **Commit statuses** and **Deployments** to **Read and write**. Nothing else is needed.
4. Paste the token into **GitHub Status Token** (`GITHUB_STATUS_TOKEN`) in Pelican and restart the server once no deploy is running.

The console then shows `github status on`, and the next push appears as **F1 Calendar** in the commit's checks. If a deploy fails, **Details** opens `<PUBLIC_URL>/__deploy/status`, which names the failed step; the full log stays in the Pelican console. Reporting never blocks or fails a deploy: when the token has expired or lacks a permission, the console shows `[github] ... answered 401` or `403` and the site deploys as usual.

### Rolling back

Revert the commit and push. To go back without a commit, stop the server, write an older commit from `releases/` into `releases/current`, set **Automatic Deploys** to `false`, and start it again.

### Things to keep in mind

- For a few seconds both releases use the same databases, and the new one runs its migrations while the old one still serves. Keep migrations additive: add tables and columns, but do not rename or drop them in the same release that stops using them.
- A change to `deploy/` itself is deployed for the app, but the running supervisor keeps its old code until the server restarts. The console says so.
- Set **Automatic Deploys** to `false` to stay on the current commit.

## Deploy on your own server

You need Bun 1.3 or newer and enough memory to build the frontend (about 1 GB).

```bash
git clone https://github.com/MarkVebeer/F1-Calendar.git
cd F1-Calendar
cp .env.example .env    # then fill in real values
bun install --production --frozen-lockfile
bun run build
bun run start
```

`bun run start` runs [`startprod.js`](startprod.js), which checks the configuration and starts the server. It does not build anything. Use a process manager such as systemd or pm2 to keep it running.

To update:

```bash
git pull
bun install --production --frozen-lockfile
bun run build
```

Then restart the app. Migrations run on startup.

### Reverse proxy

The app expects exactly one reverse proxy in front of it and should be served over HTTPS. With [Caddy](https://caddyserver.com):

```text
f1.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

## Set up Discord

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. On the **General Information** page, copy the **Application ID** into `DISCORD_CLIENT_ID`.
3. On the **OAuth2** page, copy the **Client Secret** into `DISCORD_CLIENT_SECRET`.
4. On the same page, add this redirect, using your own address:
   ```text
   https://f1.example.com/api/discord/callback
   ```
5. On the **Bot** page, create a token and put it in `DISCORD_BOT_TOKEN`.
6. Restart the app, open `https://f1.example.com/discord`, sign in, and use **Invite bot** to add it to a server.

The invite requests permission to view channels, send messages, manage messages, read message history, mention roles and use application commands.

Track thumbnails in notifications are loaded by Discord from your site, so they only appear when `PUBLIC_URL` is reachable from the internet over HTTPS.

## Set up weather forecasts

Create an API key at [meteoblue](https://www.meteoblue.com/en/weather-api) and set `METEOBLUE_API_KEY`. Forecasts are then enabled per server from the Discord dashboard.

## Using the app

### Calendar

The home page shows the current or next weekend at the top, followed by the list grouped by season. Select a card to see all of its sessions. The timezone is under **Settings**.

### Results

Open **Results** in the header, or `/results`. The page starts with the latest weekend and its podium; **Full results** and the session shortcuts open the whole classification. Below it are the season's other weekends. The season menu goes back to 2023, and **Standings** shows the drivers' and teams' championship after any round. In the calendar, a finished weekend has a **Results and points** link.

### Live

Open **Live** in the header, or `/live`. While a session is on it shows the timing tower, the flag, the lap count or clock, the weather and race control, updated as they change. Between sessions it says so, with the next session and a countdown once its time is known.

The page is usually a little ahead of the TV picture, so it can show an overtake before you see it.

### If they stopped now

During a race the Live page has a pit board under the map. For every car it works out where a stop right now would put it: the car's gap to the leader plus what a stop costs at this circuit (MultiViewer's pit lane loss, lower under a Safety Car or VSC, nothing under a red flag), against the other cars' gaps as the timing screen shows them. Lapped cars are timed from the first car a lap down.

- **Flag** prices the stop under another flag than the one out: what would a Safety Car change? It goes back to the real flag as soon as that changes.
- **Slow stop** adds seconds to the stop.
- **Rejoins** is the place after the stop and the gap to the car ahead then; **Room** is how much longer the stop could take before the car behind gets by (minus: how much it is short).
- Pick a driver to have their stop said in words, with the place a stop at the end of each of the next five laps would give if every car kept the pace of its last clean laps. The pick is kept in the browser.

It is a rule of thumb from the timing screen, not a race engineer: it does not know about tyre warm-up, traffic in the pit lane or what the other teams will do.

### Telemetry

Open **Telemetry** in the header, or `/telemetry`. Pick a season, weekend and session; the page opens on **Compare** with the session's two fastest drivers. Add laps from the lap list (up to three), make any of them the reference, and switch between **Compare**, **Session**, **Strategy** and **Season**. In **Strategy**, move to any lap of the race, pick a driver in the board to see their pit window, and change their stops under **Plan the rest of the race** to see where they would have finished.

### The estimated map

The free feed does not say where the cars are; that (Position.z) needs an F1 TV account, which the server never uses. The map instead places each car from the timing: the feed says when a car finishes each mini-sector, sector and lap, and the page moves the car on from there at its own pace, never further than the next timing point but one. The page says above the map that these are estimates, not live positions.

The circuit paths are in `server/live/tracks.json`: for each circuit, where one car was every 250 ms of a fast race lap, with the lap's sector split, from [OpenF1](https://openf1.org)'s free historical data. Circuits are keyed by Formula 1's circuit key, as the feed sends it. A circuit without a path simply has no map. When a new circuit joins the calendar, after its first race:

```bash
bun scripts/live-tracks.js --missing
```

### F1 TV, in the visitor's own browser

Car positions and car data need an F1 TV subscription. The server never has one and never passes such data on; each visitor can connect their own, and it stays in their browser:

1. The F1 TV sheet on the Live page shows a short script, in full, with a Copy button.
2. The visitor signs in to F1 TV on a computer, opens the browser's developer console there and pastes the script. It reads their sign-in token from the `login-session` cookie and opens `/live#f1tv=<token>`. The part after the `#` is never sent to a server.
3. Before the app renders, the page takes the token out of the address and keeps it in `localStorage`.
4. While a session is shown, the page connects from the browser to Formula 1's live timing with that token and subscribes to `Position.z` and `CarData.z` only. Positions are played 1.5 seconds behind so they move smoothly.

Phones and tablets cannot run a console script, so the sheet has a second one for them: run on F1 TV on a computer the same way, it copies (with the console's own `copy()`, and prints) the link `/live#f1tv=<token>` instead of opening it. The visitor sends it to themselves and opens it on the phone, or pastes it into the sheet there; the sheet warns that the link lets anyone who has it use their F1 TV account until it runs out.

No password is ever asked for. The sheet also accepts the cookie's value pasted in. Disconnecting removes the token from the browser. The code is in `client/src/f1tv.js` (token) and `client/src/f1tvFeed.js` (connection).

Whether Formula 1 accepts the token from a browser this way (as `access_token` on the WebSocket address) is checked by connecting, not known in advance. If it does not, the page says so and keeps showing the estimated map.

If updates stop coming, the page says so: an amber note when the timing data is more than 30 seconds old, and a red one, with the last data dimmed and its time shown, when the connection to the site or the server's connection to F1 is lost. It reconnects by itself.

### Admin panel

Open `/admin` on your site, for example `https://f1.example.com/admin`. There is no link to it on the page.

| Section | Purpose |
|---|---|
| Site settings | How many finished weekends stay in the list before the next one (0 to 24, default 1) |
| Admin actions | Refresh the calendar now, or sign out |
| Create custom event | Add an event of your own to the calendar |
| Custom events | Review and delete your events |
| Change password | Change the password until the next restart |

`ADMIN_PASSWORD` is applied on every start, so make permanent changes there. Sessions last 12 hours and end when the app restarts.

### Discord dashboard

Open `/discord` or use the **Discord dashboard** button. You can manage servers that you own or have the Administrator permission on.

| Section | Purpose |
|---|---|
| Notification settings | Channel, timezone and a role to mention for each session type |
| Notification timing | Reminders at any number of minutes before a session, each for selected session types. `0` means at the start |
| Weather notifications | Channel, optional role and on/off switch. Sends a forecast on the first day of a race weekend, plus a race-day forecast the chosen number of minutes before that day's first session |

## Track data and drawings

Drawings are built by the app and stored locally. The daily sync in [`server/tracks/trackSync.js`](server/tracks/trackSync.js) works like this:

1. It reads the season schedules from the [Jolpica F1 API](https://github.com/jolpica/jolpica-f1) to learn circuit names, cities and coordinates.
2. For each circuit it looks for a track line in this order:
   1. A manual file at `server/data/overrides/<circuitId>.geojson`.
   2. The [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) GeoJSON, within 1 km of the circuit.
   3. OpenStreetMap, for circuits in the current or next season, and only when the raceway data gives one unambiguous lap.
3. Each line must be closed, 2.5 to 9 km long, have at least 30 points and lie close to the circuit before it is used.
4. A placeholder is shown when no valid line exists, and a warning is logged. The lookup is retried on later syncs.

Calendar events are matched to circuits in [`server/tracks/matchEvent.js`](server/tracks/matchEvent.js). Published seasons match by race date. For seasons not published yet, the country and Grand Prix name are used until the schedule appears.

A starter set of circuits and drawings is committed in `server/data/seed/`, so a fresh install works immediately. Runtime results go to `<DATA_DIR>/tracks` and take priority over the seed. To rebuild the seed:

```bash
bun run tracks:build
```

To supply a track by hand, save a GeoJSON `LineString` (or a `FeatureCollection` containing one) as `server/data/overrides/<circuitId>.geojson`. Circuit ids are listed in `server/data/seed/circuits.json`.

## Data, backups and migrations

Everything that must survive an update lives in `DATA_DIR`:

```text
data/
├── f1calendar.db           races, custom events, results and standings
├── f1calendar-admin.db     admin users and site settings
├── f1calendar-discord.db   Discord users, server settings and send logs
├── backups/                automatic backups taken before migrations
└── tracks/                 generated circuit list and drawings
```

The calendar feed only reaches back a few weeks. The app keeps finished races it has already seen, so a new install starts with a short history that grows over time.

Results work the other way: on its first start the app downloads every classification and standing since 2023 in the background. The sources allow only a few requests at a time, so this takes one to two hours, newest season first. The results page says so while a season is still downloading. The weather of past sessions follows over a few hours, a few weekends every run.

### Migrations

Migrations run on startup and are tracked per database in a `schema_migrations` table. Each one runs in a transaction. If any are pending, a backup is written to `data/backups/` first, keeping the latest five per database. If a migration fails, the change is rolled back and the app refuses to start, with the reason in the log.

To change a schema, append a new entry with a new stable id to the `migrations` array in [`server/db.js`](server/db.js), [`server/discordDb.js`](server/discordDb.js) or [`server/adminDb.js`](server/adminDb.js). Never rename or edit a migration that has already shipped.

### Restoring a backup

1. Stop the app.
2. Copy the file from `data/backups/` over the matching database in `data/`. For example, `discord-<timestamp>.db` replaces `f1calendar-discord.db`.
3. Start the app.

## API overview

All routes are under `/api`. Admin routes need an admin session, and Discord routes need a Discord session. Sign-in routes are limited to 30 requests per 15 minutes in production.

| Method and path | Access | Purpose |
|---|---|---|
| `GET /races` | Public | All sessions and custom events |
| `GET /calendar.ics` | Public | The sessions as an iCalendar feed to subscribe to (`webcal://<site>/api/calendar.ics`). `?sessions=` any of `race,q,sprint,sq,fp,testing`; `?reminder=<minutes>` adds an alarm; `?custom=0` leaves custom events out; `?weekend=<season>/<key>` gives one weekend as a file to save |
| `GET /site-settings` | Public | Public list settings |
| `GET /tracks/<id>.svg`, `GET /tracks/<id>.png` | Public | Track drawing |
| `GET /tracks/meta` | Public | Track data attribution info |
| `GET /results` | Public | The newest season with results: its weekends, their sessions and each weekend's latest top three |
| `GET /results/:season` | Public | The same for one season |
| `GET /results/:season/:weekend` | Public | Every session of one weekend with its classification and the weather it was run in. `:weekend` is the round number or the weekend key, for example `yas_marina` |
| `GET /standings/:season?round=N` | Public | Drivers' and teams' standings after a round, the latest by default |
| `GET /live` | Public | The live session as it stands: status (`idle`, `connecting`, `waiting`, `live`, `unavailable`), the scheduled and next sessions, and the timing view |
| `GET /live/now` | Public | Whether a session is running right now, for the header's live dot: `{ on, session }`; cached for 15 seconds |
| `GET /live/track/:key` | Public | A circuit's path for the estimated map, by Formula 1's circuit key; 404 when there is none |
| `GET /telemetry/:season/:weekend/:session` | Public | A session's laps, stints, pit stops, Safety Car and red flag periods, drivers, circuit and weather (a reading a minute), read from OpenF1 the first time. 429 with `Retry-After` when a visitor has started too many downloads, 503 when OpenF1 is busy |
| `GET /telemetry/:season/:weekend/:session/lap/:driver/:lap` | Public | One lap's car data along its distance: speed, throttle, brake, gear, engine speed and DRS |
| `GET /telemetry/season/:season` | Public | A season's stored qualifying, sprint and race results and the standings after each round, for the Season view |
| `GET /telemetry/circuit/:circuitKey?season=` | Public | A circuit's pit lane loss (normal, Safety Car, VSC) and corners from MultiViewer, by Formula 1's circuit key |
| `GET /live/stream` | Public | Server-Sent Events: a `snapshot` event, then `patch` events with what changed, and a `health` event every 5 seconds (feed connected, last feed message). With `?delay=<seconds>` (up to 120) it starts from the page as it was that long ago and sends every change since; each event carries `at`, the server time it happened |
| `POST /admin/login`, `POST /admin/logout`, `GET /admin/me` | Admin session | Admin sign-in and status |
| `POST /admin/change-password` | Admin | Change the password |
| `PUT /admin/site-settings` | Admin | Update list settings |
| `POST /admin/sync` | Admin | Refresh the calendar, and the results in the background |
| `GET`, `POST /admin/custom-events`, `DELETE /admin/custom-events/:id` | Admin | Manage custom events |
| `GET /discord/login`, `GET /discord/callback`, `POST /discord/logout`, `GET /discord/me` | Discord session | Discord sign-in and status |
| `GET /discord/admin-guilds` | Discord | Servers you can manage |
| `GET /discord/guilds/:guildId/channels`, `GET /discord/guilds/:guildId/roles` | Discord | Channels and roles of a server |
| `GET /discord/config/:guildId`, `POST /discord/config` | Discord | Notification settings |
| `GET /discord/weather-config/:guildId`, `POST /discord/weather-config` | Discord | Weather settings |
| `GET /discord/notifications/:guildId`, `POST /discord/notifications`, `DELETE /discord/notifications/:id` | Discord | Reminder timings |

## Project layout

```text
client/                 React frontend (Vite)
  src/App.jsx           pages: calendar, results, live timing, Discord dashboard and admin panel
  src/Results.jsx       results and standings page
  src/Live.jsx          live timing page, with the pit board
  src/Telemetry.jsx     telemetry page: compare, session, strategy and season views
  src/TelemetryCharts.jsx  the SVG charts: lap traces, lap times, the track map and stints
  src/telemetryModel.js    lap comparison, corners, mini-sectors, lap and stint figures
  src/strategyModel.js     pit stop maths: rejoins, pit windows, the race simulator and the live pit board
  src/seasonModel.js       season figures: points, team pace, teammates
  src/weekends.js       weekend timeline and season grouping
deploy/                 zero-downtime deploy supervisor
pelican/                Pelican egg
scripts/                maintenance scripts
server/
  index.js              Express app and API routes
  env.js                configuration loading
  migrate.js            migration runner
  db.js                 races and custom events
  adminDb.js            admin users and site settings
  discordDb.js          Discord data
  icsParser.js          calendar sync
  scheduler.js          cron jobs
  discordWorker.js      session reminders
  discordService.js     Discord REST calls
  discordPresence.js    bot gateway connection
  weatherWorker.js      weather forecasts
  meteoblueService.js   meteoblue client
  tracks/               circuit list and drawing generation
  results/              results and standings: sources, sync job, storage and API
  live/                 live timing: feed client, session state, the service and its API
  telemetry/            telemetry: OpenF1 and MultiViewer downloads, the stored documents and the API
  data/seed/            committed circuits and drawings
  data/overrides/       optional manual track lines
startprod.js            production entry point
```

## Development commands

| Command | Purpose |
|---|---|
| `bun run dev` | Start the backend and frontend with reload |
| `bun run test` | Run the test suite |
| `bun run build` | Build the frontend into `client/dist` |
| `bun run start` | Start in production mode |
| `bun run tracks:build` | Regenerate the committed track seed |

## Troubleshooting

| Problem | What to check |
|---|---|
| `Missing required environment variables` | Set the listed values. `PUBLIC_URL` covers `FRONTEND_URL` |
| `Refusing to start in production with default admin credentials` | Use a username other than `admin` and a password other than `admin123` |
| The site shows a blank page or a 404 in production | Run `bun run build`. On Pelican, read the `[build]` lines in the console |
| A push was not deployed | Look for `[deploy]` lines in the console. A failed build or test keeps the old release live |
| The site answers `The site is updating` | The first release is still building. Wait for `Server running on port` |
| `Track layout unavailable` on a card | No valid line exists for that circuit yet. Check the log, or add an [override](#track-data-and-drawings) |
| A weekend has no circuit name | The event could not be matched yet. A track sync is triggered automatically, at most every 6 hours |
| Discord says the redirect URI is invalid | The redirect in the Developer Portal must match `<PUBLIC_URL>/api/discord/callback` exactly |
| Notifications arrive without a track image | `PUBLIC_URL` must be reachable from the internet over HTTPS |
| A server is missing from the Discord dashboard | You must own it or have the Administrator permission, then invite the bot |
| The results page says results are on their way | The first download of the results history is still running. Look for console lines that start with `Results` |
| The admin password changed back | `ADMIN_PASSWORD` is applied on every start. Update it there |
| A new panel variable is missing on Pelican | Update the egg in the admin area, then check the **Startup** tab |
| The app stops with `Migration ... failed` | Read the logged reason. The failed migration was rolled back, and a backup is in `data/backups/` |

## Credits and licences

- Season schedules, results and standings from the [Jolpica F1 API](https://github.com/jolpica/jolpica-f1).
- Practice and sprint qualifying classifications and team colours from [OpenF1](https://openf1.org).
- Circuit paths for the Live map, from one race lap per circuit in [OpenF1](https://openf1.org)'s historical location data.
- Laps, stints, pit stops and car data for the Telemetry page from [OpenF1](https://openf1.org).
- Circuit corners and pit lane times from [MultiViewer](https://multiviewer.app).
- Track geometry from [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits), MIT licence, included at [`server/data/seed/f1-circuits.LICENSE.md`](server/data/seed/f1-circuits.LICENSE.md).
- Fallback track geometry from [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, ODbL. The site shows this credit whenever such a track is in use.
- Weather data from [meteoblue](https://www.meteoblue.com).
- Live timing from Formula 1's public live timing feed.

This project's own code is released under the [MIT License](LICENSE). The third-party data above stays under its own terms.

This is an unofficial project and is not affiliated with Formula 1 or its companies.
