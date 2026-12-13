// HTTP clients for the two results sources. The background sync calls these, and so does the telemetry page
// (server/telemetry) when a visitor opens a session or a lap nobody has opened before.
//
// Both are free community services, so they are asked politely: one request at a time with a gap between them,
// a cap per sync run, and a pause after a 429 for as long as the source asks.
//  - Jolpica (Ergast's successor) publishes 4 requests a second and 500 an hour, says the limits will go down,
//    and in practice throttles well before that; a request every 4 seconds and 40 per run stay clear of it.
//  - OpenF1: 3 requests a second, 30 a minute; a session is free to read from 30 minutes after it ends.
//    Requests from the sync and the telemetry page share one queue, kept under 2 a second and 25 a minute.

const axios = require('axios');
const { JOLPICA_RESULT_KINDS } = require('./sessions');

const USER_AGENT = 'F1-Calendar/1.0 (+https://github.com/MarkVebeer/F1-Calendar)';
const PAGE_SIZE = 100;
const DEFAULT_PAUSE_MS = 15 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class SourceUnavailable extends Error {
  constructor(source, message) {
    super(message);
    this.source = source;
  }
}

// One shared client per source, so the gap and any pause hold across sync runs and page requests.
// Requests run one at a time in the order they were asked for.
function createClient({ name, baseUrl, gapMs, perMinute = Infinity }) {
  let lastRequestAt = 0;
  let pausedUntil = 0;
  let chain = Promise.resolve();
  let queued = 0;
  const recent = [];

  // Waits for the gap after the previous request and for room in the last minute's allowance.
  async function turn() {
    for (;;) {
      const now = Date.now();
      while (recent.length > 0 && recent[0] <= now - 60000) recent.shift();
      const wait = Math.max(lastRequestAt + gapMs - now, recent.length >= perMinute ? recent[0] + 60000 - now : 0);
      if (wait <= 0) break;
      await sleep(wait);
    }
    lastRequestAt = Date.now();
    recent.push(lastRequestAt);
  }

  async function send(path, emptyOn) {
    if (Date.now() < pausedUntil) {
      throw new SourceUnavailable(name, `${name} asked us to wait until ${new Date(pausedUntil).toISOString()}`);
    }
    await turn();

    let response;
    try {
      response = await axios.get(`${baseUrl()}${path}`, {
        timeout: 20000,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        validateStatus: () => true
      });
    } catch (error) {
      throw new SourceUnavailable(name, `${name} did not answer: ${error.message}`);
    }

    if (response.status === 429) {
      const seconds = Number.parseInt(response.headers?.['retry-after'], 10);
      pausedUntil = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_PAUSE_MS);
      const asked = Number.isFinite(seconds) && seconds > 0 ? `asked to wait ${seconds}s` : 'no Retry-After';
      throw new SourceUnavailable(name, `${name} rate limit reached (${asked}), pausing until ${new Date(pausedUntil).toISOString()}`);
    }
    if (emptyOn.includes(response.status)) return null;
    if (response.status >= 500) throw new SourceUnavailable(name, `${name} answered ${response.status} for ${path}`);
    if (response.status !== 200) throw new Error(`${name} answered ${response.status} for ${path}`);
    return response.data;
  }

  // emptyOn: statuses that mean "nothing here (yet)" for this call, answered with null.
  function get(path, { emptyOn = [] } = {}) {
    queued += 1;
    const result = chain.then(() => send(path, emptyOn)).finally(() => {
      queued -= 1;
    });
    chain = result.catch(() => {});
    return result;
  }

  return {
    name,
    get,
    // Requests waiting or running, and when a pause the source asked for ends (0 when none).
    pending: () => queued,
    pausedUntil: () => (Date.now() < pausedUntil ? pausedUntil : 0)
  };
}

const jolpicaClient = createClient({
  name: 'Jolpica',
  baseUrl: () => (process.env.JOLPICA_BASE_URL || 'https://api.jolpi.ca/ergast/f1').replace(/\/+$/, ''),
  gapMs: 4000
});

const openf1Client = createClient({
  name: 'OpenF1',
  baseUrl: () => (process.env.OPENF1_BASE_URL || 'https://api.openf1.org/v1').replace(/\/+$/, ''),
  gapMs: 500,
  perMinute: 25
});

const OPENF1_EMPTY = [401, 403, 404];
const query = (params) => new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString();

function raceTable(data, what) {
  const races = data?.MRData?.RaceTable?.Races;
  if (!Array.isArray(races)) throw new Error(`Unexpected Jolpica response for ${what}`);
  return races;
}

// A run's view of the sources: every request counts towards the run's cap.
function createSources({ jolpicaBudget = 40, openf1Budget = 80 } = {}) {
  const budget = { Jolpica: jolpicaBudget, OpenF1: openf1Budget };
  const counted = (client) => (path, options) => {
    if (budget[client.name] <= 0) throw new SourceUnavailable(client.name, `${client.name} request cap for this run reached`);
    budget[client.name] -= 1;
    return client.get(path, options);
  };
  const jolpica = counted(jolpicaClient);
  const openf1 = counted(openf1Client);

  return {
    jolpica: {
      async schedule(season) {
        return raceTable(await jolpica(`/${season}/races.json?limit=${PAGE_SIZE}`), `the ${season} schedule`);
      },

      // Race entries with their result rows: one round, or the whole season in pages. Jolpica pages count result
      // rows, so one round can be split over two pages; the parts are joined again here.
      async results(season, session, round = null) {
        const { path, rows } = JOLPICA_RESULT_KINDS[session];
        if (round !== null) {
          return raceTable(await jolpica(`/${season}/${round}/${path}.json?limit=${PAGE_SIZE}`), `${season} round ${round} ${path}`);
        }
        const byRound = new Map();
        for (let offset = 0, total = 1; offset < total; offset += PAGE_SIZE) {
          const data = await jolpica(`/${season}/${path}.json?limit=${PAGE_SIZE}&offset=${offset}`);
          const races = raceTable(data, `${season} ${path}`);
          total = Number.parseInt(data.MRData.total, 10) || 0;
          for (const race of races) {
            const entry = byRound.get(race.round) || { ...race, [rows]: [] };
            entry[rows].push(...(Array.isArray(race[rows]) ? race[rows] : []));
            byRound.set(race.round, entry);
          }
          if (races.length === 0) break;
        }
        return [...byRound.values()];
      },

      // The standings list after a round, or null when Jolpica has none yet.
      async standings(season, round, kind) {
        const path = kind === 'drivers' ? 'driverstandings' : 'constructorstandings';
        const data = await jolpica(`/${season}/${round}/${path}.json?limit=${PAGE_SIZE}`);
        const lists = data?.MRData?.StandingsTable?.StandingsLists;
        if (!Array.isArray(lists)) throw new Error(`Unexpected Jolpica response for ${season} round ${round} ${path}`);
        return lists.find((list) => String(list.round) === String(round)) || null;
      }
    },

    // OpenF1 answers 404 when a query matches nothing, and 401 or 403 while a session is still live
    // (live data is for its supporters); both mean "not available yet" here.
    openf1: {
      meetings: async (year) => (await openf1(`/meetings?year=${year}`, { emptyOn: OPENF1_EMPTY })) || [],
      sessions: async (year) => (await openf1(`/sessions?year=${year}`, { emptyOn: OPENF1_EMPTY })) || [],
      // by: { meeting_key } for a whole weekend, or { session_key } for one session
      results: async (by) => (await openf1(`/session_result?${query(by)}`, { emptyOn: OPENF1_EMPTY })) || [],
      drivers: async (by) => (await openf1(`/drivers?${query(by)}`, { emptyOn: OPENF1_EMPTY })) || [],
      // by: { meeting_key } or { session_key }; about one reading a minute per session
      weather: async (by) => (await openf1(`/weather?${query(by)}`, { emptyOn: OPENF1_EMPTY })) || []
    }
  };
}

module.exports = { createClient, createSources, openf1Client, OPENF1_EMPTY, SourceUnavailable };
