// Read-only results API. Everything here comes from the local database; the sync job is the only writer.
//
//   GET /api/results                    the newest season with results (same shape as below)
//   GET /api/results/:season            the season's weekends, their sessions and the latest result of each
//   GET /api/results/:season/:weekend   every session of one weekend with its classification (:weekend is the
//                                       round number or the weekend key, e.g. "yas_marina")
//   GET /api/standings/:season?round=N  driver and team standings after a round (the latest by default)

const express = require('express');
const store = require('./store');
const { SESSIONS, sessionName } = require('./sessions');
const { sessionEndMs, FIRST_SEASON } = require('./sync');
const { roundWeather, withoutSeries } = require('./weather');

const WEEKEND_KEY_PATTERN = /^[a-z0-9_-]+$/;

async function scheduleFor(season) {
  return (await store.getCache(`jolpica/schedule/${season}`))?.data || [];
}

// The weekend's address in links: its circuit, or circuit and round when a season visits a circuit twice.
function weekendKeys(schedule) {
  const counts = new Map();
  for (const round of schedule) counts.set(round.circuitId, (counts.get(round.circuitId) || 0) + 1);
  return new Map(schedule.map((round) => [round.round, counts.get(round.circuitId) > 1 ? `${round.circuitId}-${round.round}` : round.circuitId]));
}

function sessionStatus(session, nowMs) {
  const start = Date.parse(session.start);
  if (!session.timeKnown) return nowMs >= start + 2 * 24 * 60 * 60 * 1000 ? 'done' : 'upcoming';
  if (nowMs >= sessionEndMs(session)) return 'done';
  return nowMs >= start ? 'live' : 'upcoming';
}

// Team colours come with OpenF1's entries; Jolpica rows and standings borrow them from the same season.
function seasonColours(storedSessions) {
  const colours = new Map();
  const ordered = [...storedSessions].sort((a, b) => a.round - b.round);
  for (const stored of ordered) {
    for (const row of stored.rows) {
      if (row.team?.id && row.team.colour) colours.set(row.team.id, row.team.colour);
    }
  }
  return colours;
}

const paint = (colours) => (row) => (row.team ? { ...row, team: { ...row.team, colour: row.team.colour || colours.get(row.team.id) || null } } : row);

// A Jolpica session shown from OpenF1 is provisional: OpenF1's order before the official classification.
const isProvisional = (key, source) => SESSIONS[key]?.source === 'jolpica' && source !== 'jolpica';

function describeRound(round, key) {
  const raceEntry = round.sessions.find((session) => session.key === 'race');
  return {
    round: round.round,
    key,
    name: round.name,
    circuitId: round.circuitId,
    circuitName: round.circuitName,
    locality: round.locality,
    country: round.country,
    sprint: round.sessions.some((session) => session.key === 'sprint'),
    start: round.sessions[0]?.start || null,
    end: raceEntry ? new Date(sessionEndMs(raceEntry)).toISOString() : null
  };
}

function describeSession(round, session, stored, nowMs) {
  return {
    key: session.key,
    code: SESSIONS[session.key]?.code || session.key,
    name: sessionName(session.key, { shootout: round.shootout }),
    start: session.start,
    timeKnown: session.timeKnown,
    status: sessionStatus(session, nowMs),
    available: Boolean(stored),
    provisional: stored ? isProvisional(session.key, stored.source) : false,
    source: stored?.source || null,
    updatedAt: stored?.fetchedAt || null
  };
}

async function seasonPayload(season, nowMs = Date.now()) {
  const [schedule, storedSessions, seasons] = await Promise.all([scheduleFor(season), store.getSessions(season), store.getSeasons()]);
  const colours = seasonColours(storedSessions);
  const keys = weekendKeys(schedule);

  const weekends = schedule.map((round) => {
    const stored = new Map(storedSessions.filter((item) => item.round === round.round).map((item) => [item.session, item]));
    const sessions = round.sessions.map((session) => describeSession(round, session, stored.get(session.key), nowMs));
    // The newest session with a classification, with its top three, for the list and the featured weekend.
    const latest = [...round.sessions].reverse().find((session) => stored.get(session.key)?.rows.length > 0);
    return {
      ...describeRound(round, keys.get(round.round)),
      sessions,
      latest: latest
        ? {
            session: latest.key,
            podium: stored.get(latest.key).rows.filter((row) => row.classified).slice(0, 3).map(paint(colours))
          }
        : null
    };
  });

  const updated = storedSessions.map((item) => item.fetchedAt).sort();
  return { season, seasons, firstSeason: FIRST_SEASON, weekends, updatedAt: updated[updated.length - 1] || null };
}

async function weekendPayload(season, weekend, nowMs = Date.now()) {
  const schedule = await scheduleFor(season);
  const keys = weekendKeys(schedule);
  const round = schedule.find((item) => String(item.round) === weekend || keys.get(item.round) === weekend);
  if (!round) return null;

  const [storedSessions, weather] = await Promise.all([store.getSessions(season), roundWeather(season, round.round)]);
  const colours = seasonColours(storedSessions);
  const stored = new Map(storedSessions.filter((item) => item.round === round.round).map((item) => [item.session, item]));

  return {
    season,
    ...describeRound(round, keys.get(round.round)),
    sessions: round.sessions.map((session) => {
      const item = stored.get(session.key);
      return {
        ...describeSession(round, session, item, nowMs),
        rows: item ? item.rows.map(paint(colours)) : null,
        // The conditions it was run in (see weather.js), or null while unknown.
        weather: withoutSeries(weather[session.key] || null)
      };
    })
  };
}

// Change against the previous round: places gained (positive) or lost, and points scored that weekend.
function withChange(rows, previous, idOf) {
  const before = new Map((previous || []).map((row) => [idOf(row), row]));
  return rows.map((row) => {
    const earlier = before.get(idOf(row));
    return {
      ...row,
      change: previous && earlier && Number.isFinite(earlier.pos) && Number.isFinite(row.pos) ? earlier.pos - row.pos : null,
      gained: Math.round((row.points - (earlier?.points || 0)) * 10) / 10
    };
  });
}

async function standingsPayload(season, requestedRound = null) {
  const [rounds, schedule, storedSessions] = await Promise.all([store.getStandingsRounds(season), scheduleFor(season), store.getSessions(season)]);
  const keys = weekendKeys(schedule);
  const names = new Map(schedule.map((round) => [round.round, round.name]));
  const listed = rounds.map((round) => ({ round, key: keys.get(round) || String(round), name: names.get(round) || `Round ${round}` }));
  if (rounds.length === 0) {
    return { season, round: null, rounds: [], totalRounds: schedule.length, final: false, drivers: [], constructors: [] };
  }

  const round = rounds.includes(requestedRound) ? requestedRound : rounds[rounds.length - 1];
  const previousRound = rounds[rounds.indexOf(round) - 1] ?? null;
  const [drivers, constructors, previousDrivers, previousConstructors] = await Promise.all([
    store.getStandings(season, round, 'drivers'),
    store.getStandings(season, round, 'constructors'),
    previousRound === null ? null : store.getStandings(season, previousRound, 'drivers'),
    previousRound === null ? null : store.getStandings(season, previousRound, 'constructors')
  ]);

  const colours = seasonColours(storedSessions);
  const lastRound = schedule.length > 0 ? schedule[schedule.length - 1].round : null;
  return {
    season,
    round,
    rounds: listed,
    totalRounds: schedule.length,
    final: round === lastRound,
    updatedAt: drivers?.fetchedAt || null,
    drivers: withChange(drivers?.rows || [], previousRound === null ? null : previousDrivers?.rows || [], (row) => row.driver?.id).map(paint(colours)),
    constructors: withChange(constructors?.rows || [], previousRound === null ? null : previousConstructors?.rows || [], (row) => row.team?.id).map(paint(colours))
  };
}

function parseSeason(value) {
  const season = Number.parseInt(value, 10);
  const latest = new Date().getUTCFullYear() + 1;
  return String(season) === String(value) && season >= FIRST_SEASON && season <= latest ? season : null;
}

function resultsRouter() {
  const router = express.Router();

  // Results change a few times a weekend; a minute of caching keeps repeat visits cheap.
  const send = (res, payload) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(payload);
  };
  const fail = (res, error, what) => {
    console.error(`Error reading ${what}:`, error);
    res.status(500).json({ error: `Failed to read ${what}` });
  };

  router.get('/results', async (req, res) => {
    try {
      const [newest] = await store.getSeasons();
      if (!newest) return send(res, { season: null, seasons: [], firstSeason: FIRST_SEASON, weekends: [], updatedAt: null });
      return send(res, await seasonPayload(newest));
    } catch (error) {
      return fail(res, error, 'results');
    }
  });

  router.get('/results/:season', async (req, res) => {
    const season = parseSeason(req.params.season);
    if (!season) return res.status(404).json({ error: 'No results for that season' });
    try {
      return send(res, await seasonPayload(season));
    } catch (error) {
      return fail(res, error, 'results');
    }
  });

  router.get('/results/:season/:weekend', async (req, res) => {
    const season = parseSeason(req.params.season);
    const weekend = String(req.params.weekend).toLowerCase();
    if (!season || !WEEKEND_KEY_PATTERN.test(weekend)) return res.status(404).json({ error: 'No such weekend' });
    try {
      const payload = await weekendPayload(season, weekend);
      if (!payload) return res.status(404).json({ error: 'No such weekend' });
      return send(res, payload);
    } catch (error) {
      return fail(res, error, 'results');
    }
  });

  router.get('/standings/:season', async (req, res) => {
    const season = parseSeason(req.params.season);
    if (!season) return res.status(404).json({ error: 'No standings for that season' });
    const round = req.query.round === undefined ? null : Number.parseInt(req.query.round, 10);
    try {
      return send(res, await standingsPayload(season, Number.isFinite(round) ? round : null));
    } catch (error) {
      return fail(res, error, 'standings');
    }
  });

  return router;
}

module.exports = { resultsRouter, seasonColours, seasonPayload, standingsPayload, weekendPayload, weekendKeys };
