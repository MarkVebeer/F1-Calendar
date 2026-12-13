// Telemetry for the site's pages: a session's laps and one lap's car data, read from OpenF1 the first time a
// visitor asks and kept in the results cache from then on, and each circuit's shape from MultiViewer.
//
// OpenF1 is asked through the same queue as the results sync (server/results/sources.js), so the two together
// stay inside OpenF1's free allowance. When the queue is long, new work is turned away with Busy rather than
// left waiting for minutes; two visitors asking for the same thing share one download.

const axios = require('axios');
const storeModule = require('../results/store');
const { openf1Client: sharedOpenf1, OPENF1_EMPTY, SourceUnavailable } = require('../results/sources');
const { matchMeeting, meetingSessionKeys, openf1DriverInfo, rosterFromRows, identifyOpenf1Driver, teamsByOpenf1Name } = require('../results/normalize');
const { SESSIONS, sessionName } = require('../results/sessions');
const { FIRST_SEASON } = require('../results/sync');
const { weekendKeys } = require('../results/api');
const { roundWeather } = require('../results/weather');
const { circuitFromMultiviewer, lapTrace, pitRows, raceControl, sessionLaps, settlePeriods, stintRows } = require('./process');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const USER_AGENT = 'F1-Calendar/1.0 (+https://github.com/MarkVebeer/F1-Calendar)';

// OpenF1 opens a session to everyone about 30 minutes after it ends; its laps settle within a few hours.
const OPEN_AFTER = 35 * MINUTE;
const SETTLED_AFTER = 6 * HOUR;
// Raise when process.js changes what a session document holds: stored documents of other versions are read
// again from OpenF1 (and still served while that cannot happen).
const SESSION_VERSION = 2;
const CIRCUIT_MISSING_RETRY = 6 * HOUR;
const CIRCUIT_FAILED_RETRY = 10 * MINUTE;
const RECHECK_UNSETTLED = 10 * MINUTE;
// More waiting requests than this and new downloads are refused until the queue drains.
const MAX_QUEUE = 24;
// Lap traces kept; the oldest go first when there are more.
const MAX_LAP_TRACES = 6000;
const LAP_PADDING_MS = 1500;
// A circuit's shape is fetched again after this long, in case MultiViewer corrected it.
const CIRCUIT_REFRESH = 30 * 24 * HOUR;

class NotFound extends Error {}
class NotYet extends Error {}
// The visitor has started too many downloads lately (see api.js); cached answers are still given.
class Limited extends Error {}
class Busy extends Error {
  constructor(message, retryAfter = 30) {
    super(message);
    this.retryAfter = retryAfter;
  }
}

const isoQuery = (ms) => new Date(ms).toISOString();

async function fetchMultiviewer(circuitKey, year) {
  const base = (process.env.MULTIVIEWER_BASE_URL || 'https://api.multiviewer.app/api/v1').replace(/\/+$/, '');
  const response = await axios.get(`${base}/circuits/${circuitKey}/${year}`, {
    timeout: 15000,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    validateStatus: () => true
  });
  if (response.status === 200 && response.data && typeof response.data === 'object') return response.data;
  if (response.status === 404) return null;
  throw new SourceUnavailable('MultiViewer', `MultiViewer answered ${response.status} for circuit ${circuitKey}/${year}`);
}

function createTelemetry({ store = storeModule, openf1 = sharedOpenf1, multiviewer = fetchMultiviewer, now = () => Date.now(), log = console } = {}) {
  const inflight = new Map();
  let lapSaves = 0;

  // One download per key at a time; later askers wait for the same result.
  function once(key, work) {
    if (inflight.has(key)) return inflight.get(key);
    const promise = Promise.resolve()
      .then(work)
      .finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  }

  // A download is about to start for this visitor: the gate (api.js) may refuse it. Joining a download that is
  // already running, or reading the cache, never asks.
  function admit(gate) {
    if (gate && !gate()) throw new Limited('Too many downloads; try again in a few minutes.');
  }

  // Asks OpenF1 for a list, or refuses when the shared queue is already long or OpenF1 asked us to pause.
  async function ask(path, needed = 1) {
    const paused = openf1.pausedUntil?.() || 0;
    if (paused) throw new Busy('OpenF1 asked us to slow down; try again in a minute.', Math.ceil((paused - now()) / 1000));
    if ((openf1.pending?.() || 0) + needed > MAX_QUEUE) throw new Busy('Many downloads are waiting for OpenF1; try again in a minute.');
    return (await openf1.get(path, { emptyOn: OPENF1_EMPTY })) || [];
  }

  // ---------- which session is meant ----------

  async function openf1Season(season, round, needSession, gate) {
    const key = `openf1/season/${season}`;
    const cached = await store.getCache(key);
    const has = (data) => {
      const meeting = data ? matchMeeting(round, data.meetings) : null;
      return Boolean(meeting && meetingSessionKeys(meeting.meeting_key, data.sessions)[needSession]);
    };
    if (cached && (has(cached.data) || now() - Date.parse(cached.fetchedAt) < HOUR)) return cached.data;
    admit(gate);

    const meetings = await ask(`/meetings?year=${season}`, 2);
    const sessions = await ask(`/sessions?year=${season}`);
    if (meetings.length === 0 || sessions.length === 0) return cached?.data || null;
    const data = { meetings, sessions };
    await store.saveCache(key, data, new Date(now()).toISOString());
    return data;
  }

  // { season, round, weekendKey, entry, meeting, session (OpenF1's) } or NotFound / NotYet.
  async function findSession(season, weekend, sessionKey, gate) {
    if (!Number.isInteger(season) || season < FIRST_SEASON || !SESSIONS[sessionKey]) throw new NotFound('No telemetry for this session');
    const schedule = (await store.getCache(`jolpica/schedule/${season}`))?.data || [];
    const keys = weekendKeys(schedule);
    const round = schedule.find((item) => String(item.round) === String(weekend) || keys.get(item.round) === weekend);
    const entry = round?.sessions.find((item) => item.key === sessionKey);
    if (!round || !entry) throw new NotFound('No such session');

    const startMs = Date.parse(entry.start);
    if (!entry.timeKnown || !Number.isFinite(startMs) || now() < startMs + (SESSIONS[sessionKey].minutes * MINUTE) + OPEN_AFTER) {
      throw new NotYet('Telemetry for this session arrives about half an hour after it ends.');
    }

    const data = await openf1Season(season, round, sessionKey, gate);
    const meeting = data ? matchMeeting(round, data.meetings) : null;
    const openf1Key = meeting ? meetingSessionKeys(meeting.meeting_key, data.sessions)[sessionKey] : null;
    const session = openf1Key ? data.sessions.find((item) => item.session_key === openf1Key) : null;
    if (!session) throw new NotFound('OpenF1 has no data for this session');
    if (now() < Date.parse(session.date_end) + OPEN_AFTER) throw new NotYet('Telemetry for this session arrives about half an hour after it ends.');

    return { season, round, weekendKey: keys.get(round.round), entry, meeting, session };
  }

  // ---------- the circuit ----------

  // The Live page asks for every visitor during a race, so a circuit MultiViewer does not know, or a failed
  // answer, is not asked again for a while.
  const circuitMissing = new Map();

  async function circuit(circuitKey, season) {
    if (!Number.isFinite(circuitKey)) return null;
    const key = `multiviewer/circuit/${circuitKey}/${season}`;
    const cached = await store.getCache(key);
    if (cached && now() - Date.parse(cached.fetchedAt) < CIRCUIT_REFRESH) return cached.data;
    if ((circuitMissing.get(key) || 0) > now()) return cached?.data || null;

    return once(key, async () => {
      try {
        let info = await multiviewer(circuitKey, season);
        if (!info) info = await multiviewer(circuitKey, season - 1);
        const shape = info ? circuitFromMultiviewer(info) : null;
        if (shape) await store.saveCache(key, shape, new Date(now()).toISOString());
        else circuitMissing.set(key, now() + CIRCUIT_MISSING_RETRY);
        return shape || cached?.data || null;
      } catch (error) {
        log.warn?.(`Telemetry: circuit ${circuitKey}/${season}: ${error.message}`);
        circuitMissing.set(key, now() + CIRCUIT_FAILED_RETRY);
        return cached?.data || null;
      }
    });
  }

  // ---------- a session ----------

  async function drivers(found, openf1Drivers) {
    const sessionKey = found.session.session_key;
    const info = openf1DriverInfo(openf1Drivers, sessionKey);
    // Named as the results pages name them: the season's Jolpica rows know the drivers by number.
    const stored = await store.getSessions(found.season);
    const roster = rosterFromRows(stored.filter((item) => item.source === 'jolpica' && item.round <= found.round.round).map((item) => item.rows));
    const teamByName = teamsByOpenf1Name(info, roster);
    return [...info.keys()].sort((a, b) => a - b).map((number) => {
      const { driver, team } = identifyOpenf1Driver(number, info, roster, teamByName, found.season);
      return { number, id: driver.id, code: driver.code, first: driver.first, last: driver.last, team: { id: team.id, name: team.name, colour: team.colour || null } };
    });
  }

  async function downloadSession(found) {
    const key = found.session.session_key;
    const laps = await ask(`/laps?session_key=${key}`, 5);
    if (laps.length === 0) throw new NotFound('OpenF1 has no laps for this session');
    const stints = await ask(`/stints?session_key=${key}`, 4);
    const pits = await ask(`/pit?session_key=${key}`, 3);
    const messages = await ask(`/race_control?session_key=${key}`, 2);
    const entrants = await ask(`/drivers?session_key=${key}`, 1);

    const startMs = Date.parse(found.session.date_start);
    const kind = SESSIONS[found.entry.key].kind;
    const control = raceControl(messages, startMs);
    const rows = sessionLaps({ laps, pits, periods: control.periods, parts: control.parts, deleted: control.deleted, startMs, qualifying: kind === 'qualifying' });
    const periods = settlePeriods(control.periods, rows);
    // A period that was only settled now also marks the laps it covered.
    const settled = periods.some((period, index) => period.to !== control.periods[index].to)
      ? sessionLaps({ laps, pits, periods, parts: control.parts, deleted: control.deleted, startMs, qualifying: kind === 'qualifying' })
      : rows;

    return {
      openf1: { sessionKey: key, meetingKey: found.session.meeting_key, circuitKey: found.session.circuit_key },
      start: found.session.date_start,
      end: found.session.date_end,
      drivers: await drivers(found, entrants),
      laps: settled,
      stints: stintRows(stints),
      pits: pitRows(pits),
      periods,
      parts: kind === 'qualifying' ? control.parts : []
    };
  }

  // The session document, from the cache when it is there and settled.
  async function sessionDocument(found, gate) {
    const key = `telemetry/session/${found.session.session_key}`;
    const cached = await store.getCache(key);
    const settledAt = Date.parse(found.session.date_end) + SETTLED_AFTER;
    const current = cached && cached.data.version === SESSION_VERSION;
    if (current && (cached.data.settled || now() - Date.parse(cached.fetchedAt) < RECHECK_UNSETTLED)) return cached.data;
    if (!inflight.has(key)) {
      try {
        admit(gate);
      } catch (error) {
        // A recheck can wait for the next visitor.
        if (cached) return cached.data;
        throw error;
      }
    }

    return once(key, async () => {
      try {
        const document = { ...(await downloadSession(found)), settled: now() > settledAt, version: SESSION_VERSION };
        await store.saveCache(key, document, new Date(now()).toISOString());
        return document;
      } catch (error) {
        // An older copy is better than nothing while OpenF1 is busy.
        if (cached && (error instanceof Busy || error instanceof SourceUnavailable)) return cached.data;
        throw error;
      }
    });
  }

  // gate: () => boolean, asked before a download starts for this visitor (see admit).
  async function session(season, weekend, sessionKey, { gate } = {}) {
    const found = await findSession(season, weekend, sessionKey, gate);
    const document = await sessionDocument(found, gate);
    const shape = await circuit(found.session.circuit_key, season);
    // The results sync reads the weather; with its reading a minute, for the conditions on each lap.
    const weather = (await roundWeather(season, found.round.round, store))[sessionKey] || null;
    return {
      season,
      weekend: {
        round: found.round.round,
        key: found.weekendKey,
        name: found.round.name,
        circuitId: found.round.circuitId,
        circuitName: found.round.circuitName,
        country: found.round.country
      },
      session: {
        key: sessionKey,
        code: SESSIONS[sessionKey].code,
        name: sessionName(sessionKey, { shootout: found.round.shootout }),
        kind: SESSIONS[sessionKey].kind,
        start: document.start,
        end: document.end
      },
      ...document,
      circuit: shape,
      weather
    };
  }

  // ---------- one lap ----------

  async function pruneLaps() {
    lapSaves += 1;
    if (lapSaves % 50 !== 1 || typeof store.pruneCache !== 'function') return;
    await store.pruneCache('telemetry/lap/', MAX_LAP_TRACES);
  }

  async function lap(season, weekend, sessionKey, number, lapNumber, { gate } = {}) {
    const found = await findSession(season, weekend, sessionKey, gate);
    const document = await sessionDocument(found, gate);
    const row = document.laps.find((item) => item.number === number && item.lap === lapNumber);
    if (!row || row.start === null || row.time === null) throw new NotFound('No timed lap with this number');

    const key = `telemetry/lap/${found.session.session_key}/${number}/${lapNumber}`;
    const cached = await store.getCache(key);
    const describe = (trace) => ({ number, lap: lapNumber, time: row.time, s1: row.s1, s2: row.s2, s3: row.s3, i1: row.i1, i2: row.i2, st: row.st, ...trace });
    if (cached) return describe(cached.data);
    if (!inflight.has(key)) admit(gate);

    return once(key, async () => {
      const startMs = Date.parse(found.session.date_start) + row.start * 1000;
      const from = isoQuery(startMs - LAP_PADDING_MS);
      const to = isoQuery(startMs + row.time * 1000 + LAP_PADDING_MS);
      const carData = await ask(`/car_data?session_key=${found.session.session_key}&driver_number=${number}&date>=${from}&date<=${to}`);
      const trace = lapTrace(carData, { startMs, lapTime: row.time });
      if (!trace) throw new NotFound('OpenF1 has no car data for this lap');
      await store.saveCache(key, trace, new Date(now()).toISOString());
      await pruneLaps();
      return describe(trace);
    });
  }

  return { session, lap, circuit, findSession };
}

module.exports = { createTelemetry, NotFound, NotYet, Busy, Limited, MAX_QUEUE };
