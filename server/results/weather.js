// The weather each session was run in, from OpenF1's weather readings (about one a minute, from the track's own
// weather station, in the live timing). The results sync reads them once a session is over and keeps a summary
// per round; the Results and Telemetry pages only read that copy.

const store = require('./store');

const MINUTE = 60 * 1000;
// OpenF1 tags its readings with the session from a quarter of an hour before the start to a few minutes after the
// session actually ended, which can be well past the scheduled end: 2024 São Paulo qualifying, held up by red
// flags in the rain, ran 1 h 45 min of its hour. The readings before the start are left out; the end is the
// tagging's, with a bound in case a session's readings ever run on.
const AFTER_END_MS = 2 * 60 * MINUTE;
// One reading of rain is a station's hiccup more often than rain (2026 Abu Dhabi FP2 had one); three are rain.
const RAIN_READINGS = 3;
const MIN_READINGS = 5;

const storeKey = (season, round) => `weather/${season}/${round}`;

// A reading's value, or null when the station gave none: it reports a missing temperature as exactly 0.
function reading(value, low, high) {
  const number = typeof value === 'string' ? Number.parseFloat(value) : value;
  if (!Number.isFinite(number) || number === 0 || number < low || number > high) return null;
  return number;
}

const range = (values) => {
  const kept = values.filter((value) => value !== null);
  return kept.length ? { min: Math.round(Math.min(...kept)), max: Math.round(Math.max(...kept)) } : null;
};

// rows: OpenF1 /weather entries of one session. start, end: the session's times (ISO). Returns null when the
// session has too few readings to say anything.
//   { start, air: { min, max }, track: { min, max }, humidity: { min, max }, windMax (km/h),
//     rain: { minutes, from, to } (minutes after the start) or null,
//     series: [[minute, air, track, rain 0/1], ...] for the conditions at a given moment, such as a lap }
function summarizeWeather(rows, { start, end }) {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  const readings = (Array.isArray(rows) ? rows : [])
    .map((row) => ({ at: Date.parse(row?.date), row }))
    .filter(({ at }) => Number.isFinite(at) && at >= startMs && at <= endMs + AFTER_END_MS)
    .sort((a, b) => a.at - b.at)
    .map(({ at, row }) => ({
      minute: Math.round((at - startMs) / MINUTE),
      air: reading(row.air_temperature, -20, 60),
      track: reading(row.track_temperature, -10, 80),
      humidity: reading(row.humidity, 0, 100),
      // m/s in OpenF1
      wind: Number.isFinite(row.wind_speed) && row.wind_speed >= 0 && row.wind_speed < 60 ? row.wind_speed * 3.6 : null,
      rain: row.rainfall === 1 || row.rainfall === true || row.rainfall === '1' ? 1 : 0
    }));
  if (readings.length < MIN_READINGS) return null;

  const wet = readings.filter((item) => item.rain);
  const winds = readings.map((item) => item.wind).filter((value) => value !== null);
  const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);
  return {
    start: new Date(startMs).toISOString(),
    air: range(readings.map((item) => item.air)),
    track: range(readings.map((item) => item.track)),
    humidity: range(readings.map((item) => item.humidity)),
    windMax: winds.length ? Math.round(Math.max(...winds)) : null,
    rain: wet.length >= RAIN_READINGS ? { minutes: wet.length, from: wet[0].minute, to: wet[wet.length - 1].minute } : null,
    series: readings.map((item) => [item.minute, round1(item.air), round1(item.track), item.rain])
  };
}

// OpenF1's weather for one meeting or session, split by OpenF1 session key.
function bySession(rows) {
  const split = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Number.isFinite(row?.session_key)) continue;
    if (!split.has(row.session_key)) split.set(row.session_key, []);
    split.get(row.session_key).push(row);
  }
  return split;
}

// { fp1: summary, q: summary, ... } for a round, or {} when none is stored. from: the results store (or a stand-in).
async function roundWeather(season, round, from = store) {
  return (await from.getCache(storeKey(season, round)))?.data || {};
}

async function saveRoundWeather(season, round, sessions, stamp) {
  await store.saveCache(storeKey(season, round), sessions, stamp);
}

// The summary without the per-minute series, for the pages that only show the line about it.
function withoutSeries(summary) {
  if (!summary) return null;
  const { series, ...rest } = summary;
  return rest;
}

module.exports = { summarizeWeather, bySession, roundWeather, saveRoundWeather, withoutSeries, RAIN_READINGS };
