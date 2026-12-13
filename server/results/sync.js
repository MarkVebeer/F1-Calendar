// Background job that keeps the stored results and standings up to date.
//
// Every run works out what is due from the season schedules and what is already stored, so a run with nothing
// due makes no requests at all. A session is asked for shortly after it ends, then again for a few days while
// stewards can still change the classification, and never again once it has settled. The first run fills the
// history from FIRST_SEASON on, newest first, spread over several runs by each source's per-run cap.

const store = require('./store');
const { summarizeWeather, bySession, roundWeather, saveRoundWeather } = require('./weather');
const { createSources, SourceUnavailable } = require('./sources');
const { JOLPICA_RESULT_KINDS, SESSIONS } = require('./sessions');
const {
  jolpicaConstructorStandings,
  jolpicaDriverStandings,
  jolpicaSessionRows,
  matchMeeting,
  meetingSessionKeys,
  openf1DriverInfo,
  openf1SessionRows,
  rosterFromRows,
  scheduleFromJolpica
} = require('./normalize');

// OpenF1, the only source of practice and sprint qualifying results, starts in 2023.
const FIRST_SEASON = 2023;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const JOLPICA_SESSIONS = ['race', 'q', 'sprint'];
const OPENF1_SESSIONS = ['fp1', 'fp2', 'fp3', 'sq'];
// OpenF1 serves a session for free from 30 minutes after it ends; Jolpica is usually updated within the hour.
const FIRST_ASK_AFTER = { jolpica: 20 * MINUTE, openf1: 35 * MINUTE };
// Weather requests per run, on top of the results' own: the history (about 100 weekends) fills in over a few
// hours of runs, and a weekend in progress takes one or two.
const WEATHER_PER_RUN = 8;

function sessionEndMs(session) {
  return Date.parse(session.start) + (SESSIONS[session.key]?.minutes || 60) * MINUTE;
}

// How long to wait between two checks of one item, given how long ago its session ended and whether
// the authoritative classification is stored already.
function checkInterval(sinceEndMs, have, settlesQuickly) {
  if (have) {
    // Practice classifications do not change once published.
    if (settlesQuickly) return sinceEndMs < 2 * HOUR ? 30 * MINUTE : Infinity;
    // Race, sprint and qualifying can: stewards' penalties, a late disqualification.
    if (sinceEndMs < 6 * HOUR) return 20 * MINUTE;
    if (sinceEndMs < 3 * DAY) return 3 * HOUR;
    if (sinceEndMs < 10 * DAY) return DAY;
    return Infinity;
  }
  if (sinceEndMs < 6 * HOUR) return 15 * MINUTE;
  if (sinceEndMs < 3 * DAY) return HOUR;
  if (sinceEndMs < 14 * DAY) return 6 * HOUR;
  // A session that never got results (cancelled, or missing at the source) is looked at once a week.
  return 7 * DAY;
}

function isDue({ endMs, nowMs, check, have, source, settlesQuickly = false }) {
  if (!Number.isFinite(endMs) || nowMs < endMs + FIRST_ASK_AFTER[source]) return false;
  if (!check) return true;
  return nowMs - Date.parse(check.checkedAt) >= checkInterval(nowMs - endMs, have, settlesQuickly);
}

// A schedule is refreshed twice a day until a copy taken after its season ended is stored.
function scheduleIsCurrent(cached, nowMs) {
  const fetchedMs = Date.parse(cached.fetchedAt);
  const starts = cached.data.flatMap((round) => round.sessions.map((session) => Date.parse(session.start)));
  const settled = starts.length > 0 && fetchedMs > Math.max(...starts) + 7 * DAY;
  return settled || nowMs - fetchedMs < 12 * HOUR;
}

function createRun({ now, sources, log }) {
  const nowMs = now.getTime();
  const stamp = now.toISOString();
  const unavailable = new Map();
  const summary = { sessions: 0, standings: 0, weather: 0, errors: 0 };
  let weatherLeft = WEATHER_PER_RUN;

  // A source that is down, rate limited or out of requests for this run is left alone until the next run.
  async function ask(sourceName, request) {
    if (unavailable.has(sourceName)) return { skipped: true };
    try {
      return { value: await request() };
    } catch (error) {
      if (error instanceof SourceUnavailable) {
        unavailable.set(sourceName, error.message);
        log.warn(`Results: ${error.message}; trying again in a later run`);
      } else {
        summary.errors += 1;
        log.warn(`Results: ${error.message}`);
      }
      return { failed: true };
    }
  }

  async function loadSchedule(season) {
    const key = `jolpica/schedule/${season}`;
    const cached = await store.getCache(key);
    if (cached && scheduleIsCurrent(cached, nowMs)) return cached.data;
    const answer = await ask('Jolpica', async () => scheduleFromJolpica(await sources.jolpica.schedule(season), season));
    if (answer.value) {
      await store.saveCache(key, answer.value, stamp);
      return answer.value;
    }
    return cached?.data || [];
  }

  // ---------- Jolpica: race, qualifying and sprint classifications ----------

  async function syncJolpicaSessions(season, schedule, checks, index) {
    const missing = [];
    for (const session of JOLPICA_SESSIONS) {
      const due = schedule.filter((round) => {
        const entry = round.sessions.find((item) => item.key === session);
        if (!entry || !entry.timeKnown) return false;
        return isDue({
          endMs: sessionEndMs(entry),
          nowMs,
          check: checks.get(`${season}/${round.round}/${session}`),
          have: index.get(`${round.round}/${session}`) === 'jolpica',
          source: 'jolpica'
        });
      });
      if (due.length === 0) continue;

      // A backfill reads the season in pages; a weekend in progress asks for its own round only.
      // Only rounds that were actually asked about are recorded as checked.
      const races = [];
      const asked = [];
      if (due.length > 2) {
        const answer = await ask('Jolpica', () => sources.jolpica.results(season, session));
        if (!answer.value) continue;
        races.push(...answer.value);
        asked.push(...due);
      } else {
        for (const round of due) {
          const answer = await ask('Jolpica', () => sources.jolpica.results(season, session, round.round));
          if (!answer.value) break;
          races.push(...answer.value);
          asked.push(round);
        }
      }

      const byRound = new Map(races.map((race) => [Number.parseInt(race.round, 10), race]));
      const rowsKey = JOLPICA_RESULT_KINDS[session].rows;
      for (const round of asked) {
        const rows = jolpicaSessionRows(session, byRound.get(round.round)?.[rowsKey], season);
        if (rows.length > 0) {
          await store.saveSession(season, round.round, session, 'jolpica', rows, stamp);
          index.set(`${round.round}/${session}`, 'jolpica');
          summary.sessions += 1;
        } else {
          missing.push({ round, session });
        }
        await store.markChecked(`${season}/${round.round}/${session}`, rows.length > 0, stamp);
      }
    }
    return missing;
  }

  async function syncStandings(season, schedule, checks, index) {
    const stored = new Set(await store.getStandingsRounds(season));
    const due = schedule
      .filter((round) => index.get(`${round.round}/race`) === 'jolpica')
      .filter((round) => isDue({
        endMs: sessionEndMs(round.sessions.find((item) => item.key === 'race')),
        nowMs,
        check: checks.get(`${season}/${round.round}/standings`),
        have: stored.has(round.round),
        source: 'jolpica'
      }))
      .reverse();

    for (const round of due) {
      // A null value is an answer too: Jolpica has no standings after this round yet.
      const drivers = await ask('Jolpica', () => sources.jolpica.standings(season, round.round, 'drivers'));
      if (drivers.skipped || drivers.failed) break;
      const constructors = await ask('Jolpica', () => sources.jolpica.standings(season, round.round, 'constructors'));
      if (constructors.skipped || constructors.failed) break;

      const driverRows = jolpicaDriverStandings(drivers.value, season);
      const constructorRows = jolpicaConstructorStandings(constructors.value, season);
      const found = driverRows.length > 0 && constructorRows.length > 0;
      if (found) {
        await store.saveStandings(season, round.round, 'drivers', driverRows, stamp);
        await store.saveStandings(season, round.round, 'constructors', constructorRows, stamp);
        summary.standings += 1;
      }
      await store.markChecked(`${season}/${round.round}/standings`, found, stamp);
    }
  }

  // ---------- OpenF1: practice and sprint qualifying, and a stand-in until Jolpica has the rest ----------

  // OpenF1's meetings and sessions of a season. Refetched when a weekend that is due cannot be found in them.
  async function loadOpenf1Season(season, needFresh) {
    const key = `openf1/season/${season}`;
    const cached = await store.getCache(key);
    const age = cached ? nowMs - Date.parse(cached.fetchedAt) : Infinity;
    if (cached && (!needFresh(cached.data) || age < HOUR)) return cached.data;

    const meetings = await ask('OpenF1', () => sources.openf1.meetings(season));
    if (!meetings.value) return cached?.data || null;
    const sessions = await ask('OpenF1', () => sources.openf1.sessions(season));
    if (!sessions.value) return cached?.data || null;
    const data = { meetings: meetings.value, sessions: sessions.value };
    await store.saveCache(key, data, stamp);
    return data;
  }

  async function syncOpenf1(season, schedule, checks, index, missing) {
    if (season < FIRST_SEASON) return;

    // Per round: the sessions to read from OpenF1 and the check key each one is recorded under.
    const work = new Map();
    const add = (round, session, checkKey) => {
      if (!work.has(round.round)) work.set(round.round, { round, items: [] });
      work.get(round.round).items.push({ session, checkKey });
    };

    for (const round of schedule) {
      for (const session of OPENF1_SESSIONS) {
        const entry = round.sessions.find((item) => item.key === session);
        if (!entry || !entry.timeKnown) continue;
        const checkKey = `${season}/${round.round}/${session}`;
        if (isDue({ endMs: sessionEndMs(entry), nowMs, check: checks.get(checkKey), have: index.get(`${round.round}/${session}`) === 'openf1', source: 'openf1', settlesQuickly: true })) {
          add(round, session, checkKey);
        }
      }
    }
    // Race, qualifying or sprint that Jolpica does not have yet: OpenF1's provisional classification meanwhile.
    for (const { round, session } of missing) {
      const entry = round.sessions.find((item) => item.key === session);
      const checkKey = `${season}/${round.round}/${session}/openf1`;
      if (isDue({ endMs: sessionEndMs(entry), nowMs, check: checks.get(checkKey), have: false, source: 'openf1' })) {
        add(round, session, checkKey);
      }
    }
    if (work.size === 0) return;

    const findMeeting = (data, round) => (data ? matchMeeting(round, data.meetings) : null);
    const openf1Season = await loadOpenf1Season(season, (data) => [...work.values()].some(({ round, items }) => {
      const meeting = findMeeting(data, round);
      if (!meeting) return true;
      const keys = meetingSessionKeys(meeting.meeting_key, data.sessions);
      return items.some((item) => !keys[item.session]);
    }));
    if (!openf1Season) return;

    // Names come from Jolpica where it knows the car number, so a driver reads the same in every session.
    const jolpicaRows = (await store.getSessions(season)).filter((stored) => stored.source === 'jolpica');

    for (const { round, items } of [...work.values()].sort((a, b) => b.round.round - a.round.round)) {
      if (unavailable.has('OpenF1')) break;
      const meeting = findMeeting(openf1Season, round);
      const keys = meeting ? meetingSessionKeys(meeting.meeting_key, openf1Season.sessions) : {};

      // A finished weekend is read in two requests; while it is still running, OpenF1 refuses whole-meeting
      // queries that touch the live session, so each finished session is read on its own.
      const raceEntry = round.sessions.find((item) => item.key === 'race');
      const weekendOver = raceEntry && nowMs > sessionEndMs(raceEntry) + FIRST_ASK_AFTER.openf1;
      const fetched = new Map();
      if (meeting && weekendOver && items.some((item) => keys[item.session])) {
        const results = await ask('OpenF1', () => sources.openf1.results({ meeting_key: meeting.meeting_key }));
        const drivers = await ask('OpenF1', () => sources.openf1.drivers({ meeting_key: meeting.meeting_key }));
        if (!results.value || !drivers.value) continue;
        for (const item of items) {
          const sessionKey = keys[item.session];
          if (sessionKey) fetched.set(item.session, { sessionKey, results: results.value.filter((row) => row.session_key === sessionKey), drivers: drivers.value });
        }
      } else if (meeting) {
        for (const item of items) {
          const sessionKey = keys[item.session];
          if (!sessionKey) continue;
          const results = await ask('OpenF1', () => sources.openf1.results({ session_key: sessionKey }));
          const drivers = await ask('OpenF1', () => sources.openf1.drivers({ session_key: sessionKey }));
          if (!results.value || !drivers.value) break;
          fetched.set(item.session, { sessionKey, results: results.value, drivers: drivers.value });
        }
      }
      if (unavailable.has('OpenF1') && fetched.size === 0) break;

      const roster = rosterFromRows(jolpicaRows.filter((stored) => stored.round <= round.round).map((stored) => stored.rows));
      for (const item of items) {
        const data = fetched.get(item.session);
        const rows = data ? openf1SessionRows(item.session, data.results, openf1DriverInfo(data.drivers, data.sessionKey), roster, season) : [];
        // Jolpica may have arrived meanwhile; its classification is never replaced by OpenF1's.
        if (rows.length > 0 && index.get(`${round.round}/${item.session}`) !== 'jolpica') {
          await store.saveSession(season, round.round, item.session, 'openf1', rows, stamp);
          index.set(`${round.round}/${item.session}`, 'openf1');
          summary.sessions += 1;
        }
        await store.markChecked(item.checkKey, rows.length > 0, stamp);
      }
    }
  }

  // ---------- OpenF1: the weather each session was run in ----------

  async function syncWeather(season, schedule, checks) {
    if (season < FIRST_SEASON || weatherLeft <= 0) return;
    const stored = new Map();
    const due = [];
    for (const round of [...schedule].reverse()) {
      const finished = round.sessions.filter((entry) => entry.timeKnown && nowMs >= sessionEndMs(entry) + FIRST_ASK_AFTER.openf1);
      if (finished.length === 0) continue;
      const have = await roundWeather(season, round.round);
      stored.set(round.round, have);
      const complete = finished.every((entry) => Object.hasOwn(have, entry.key));
      const endMs = Math.max(...finished.map(sessionEndMs));
      if (isDue({ endMs, nowMs, check: checks.get(`${season}/${round.round}/weather`), have: complete, source: 'openf1', settlesQuickly: true })) {
        due.push({ round, finished, complete });
      }
    }
    if (due.length === 0) return;

    const findMeeting = (data, round) => (data ? matchMeeting(round, data.meetings) : null);
    const openf1Season = await loadOpenf1Season(season, (data) => due.some(({ round }) => !findMeeting(data, round)));
    if (!openf1Season) return;

    for (const { round, finished } of due) {
      if (weatherLeft <= 0 || unavailable.has('OpenF1')) break;
      const meeting = findMeeting(openf1Season, round);
      const keys = meeting ? meetingSessionKeys(meeting.meeting_key, openf1Season.sessions) : {};
      const times = new Map(openf1Season.sessions.map((session) => [session.session_key, session]));
      const have = { ...stored.get(round.round) };
      const wanted = finished.filter((entry) => keys[entry.key] && !Object.hasOwn(have, entry.key));

      // A finished weekend in one request; while it is still running, OpenF1 refuses whole-meeting queries that
      // touch the live session, so each finished session is read on its own.
      const raceEntry = round.sessions.find((item) => item.key === 'race');
      const weekendOver = raceEntry && nowMs > sessionEndMs(raceEntry) + FIRST_ASK_AFTER.openf1;
      // An empty answer can mean "not now" (OpenF1 shuts out free requests while a session is live): it only
      // means "no weather" for a weekend that ended days ago.
      const emptyMeansNone = raceEntry && nowMs > sessionEndMs(raceEntry) + 3 * DAY;
      const readings = new Map();
      let failed = false;
      if (meeting && wanted.length > 1 && weekendOver) {
        weatherLeft -= 1;
        const answer = await ask('OpenF1', () => sources.openf1.weather({ meeting_key: meeting.meeting_key }));
        if (!answer.value || (answer.value.length === 0 && !emptyMeansNone)) failed = true;
        else {
          const split = bySession(answer.value);
          for (const entry of wanted) readings.set(keys[entry.key], split.get(keys[entry.key]) || []);
        }
      } else if (meeting) {
        for (const entry of wanted) {
          if (weatherLeft <= 0) break;
          weatherLeft -= 1;
          const answer = await ask('OpenF1', () => sources.openf1.weather({ session_key: keys[entry.key] }));
          if (!answer.value) {
            failed = true;
            break;
          }
          if (answer.value.length > 0 || emptyMeansNone) readings.set(keys[entry.key], answer.value);
        }
      }
      if (failed && readings.size === 0) continue;

      let added = 0;
      for (const entry of wanted) {
        const sessionKey = keys[entry.key];
        if (!readings.has(sessionKey)) continue;
        const session = times.get(sessionKey);
        // Null when OpenF1 has no readings for it: asked, and nothing to show.
        have[entry.key] = summarizeWeather(readings.get(sessionKey), { start: session?.date_start || entry.start, end: session?.date_end || new Date(sessionEndMs(entry)).toISOString() });
        added += 1;
      }
      // A session OpenF1 does not list at all, once its weekend is over, has no weather to wait for either.
      if (meeting && weekendOver) {
        for (const entry of finished) {
          if (!keys[entry.key] && !Object.hasOwn(have, entry.key)) {
            have[entry.key] = null;
            added += 1;
          }
        }
      }
      if (added > 0) {
        await saveRoundWeather(season, round.round, have, stamp);
        summary.weather += added;
      }
      // A weekend OpenF1 does not know (yet) is not done: it is looked at again later, without asking for weather.
      const complete = Boolean(meeting) && finished.every((entry) => Object.hasOwn(have, entry.key));
      await store.markChecked(`${season}/${round.round}/weather`, complete, stamp);
    }
  }

  async function syncSeason(season) {
    const schedule = await loadSchedule(season);
    if (schedule.length === 0) return;
    const checks = await store.getChecks(`${season}/`);
    const index = new Map((await store.getSessionIndex(season)).map((item) => [`${item.round}/${item.session}`, item.source]));

    const missing = await syncJolpicaSessions(season, schedule, checks, index);
    await syncStandings(season, schedule, checks, index);
    await syncOpenf1(season, schedule, checks, index, missing);
    await syncWeather(season, schedule, checks);
  }

  return {
    async run() {
      const currentYear = now.getUTCFullYear();
      for (let season = currentYear; season >= FIRST_SEASON; season -= 1) {
        try {
          await syncSeason(season);
        } catch (error) {
          summary.errors += 1;
          log.error(`Results sync for ${season} failed: ${error.message}`);
        }
      }
      return { ...summary, unavailable: [...unavailable.keys()] };
    }
  };
}

let running = null;

// Starts a sync unless one is running, in which case that run's promise is returned.
function syncResults({ now = new Date(), sources = createSources(), log = console } = {}) {
  if (!running) {
    running = createRun({ now, sources, log })
      .run()
      .finally(() => {
        running = null;
      });
  }
  return running;
}

module.exports = { FIRST_SEASON, syncResults, checkInterval, isDue, sessionEndMs };
