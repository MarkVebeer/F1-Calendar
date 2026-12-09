// Stored results, standings and source documents, in the races database (migration races_003_results in db.js).

const { database: db } = require('../db');

const parse = (text, fallback) => {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

async function saveCache(key, data, fetchedAt = new Date().toISOString()) {
  await db.run(
    `INSERT INTO results_cache (key, fetched_at, data) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET fetched_at = excluded.fetched_at, data = excluded.data`,
    [key, fetchedAt, JSON.stringify(data)]
  );
}

// { fetchedAt, data } or null
async function getCache(key) {
  const row = await db.get('SELECT fetched_at, data FROM results_cache WHERE key = ?', [key]);
  if (!row) return null;
  const data = parse(row.data, undefined);
  return data === undefined ? null : { fetchedAt: row.fetched_at, data };
}

// Keeps the newest `keep` entries whose key starts with the prefix ("telemetry/lap/") and drops the rest.
async function pruneCache(prefix, keep) {
  await db.run(
    `DELETE FROM results_cache WHERE key LIKE ? AND key NOT IN (
       SELECT key FROM results_cache WHERE key LIKE ? ORDER BY fetched_at DESC LIMIT ?
     )`,
    [`${prefix}%`, `${prefix}%`, keep]
  );
}

async function saveSession(season, round, session, source, rows, fetchedAt = new Date().toISOString()) {
  await db.run(
    `INSERT INTO results_sessions (season, round, session, source, fetched_at, rows) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(season, round, session) DO UPDATE SET source = excluded.source, fetched_at = excluded.fetched_at, rows = excluded.rows`,
    [season, round, session, source, fetchedAt, JSON.stringify(rows)]
  );
}

// Which sessions of a season have results, without the rows: [{ round, session, source, fetchedAt }]
async function getSessionIndex(season) {
  const rows = await db.all('SELECT round, session, source, fetched_at FROM results_sessions WHERE season = ?', [season]);
  return rows.map((row) => ({ round: row.round, session: row.session, source: row.source, fetchedAt: row.fetched_at }));
}

// [{ round, session, source, fetchedAt, rows }] for one round, or for the whole season when round is null.
async function getSessions(season, round = null) {
  const rows = round === null
    ? await db.all('SELECT round, session, source, fetched_at, rows FROM results_sessions WHERE season = ? ORDER BY round', [season])
    : await db.all('SELECT round, session, source, fetched_at, rows FROM results_sessions WHERE season = ? AND round = ?', [season, round]);
  return rows.map((row) => ({ round: row.round, session: row.session, source: row.source, fetchedAt: row.fetched_at, rows: parse(row.rows, []) }));
}

async function saveStandings(season, round, kind, rows, fetchedAt = new Date().toISOString()) {
  await db.run(
    `INSERT INTO results_standings (season, round, kind, fetched_at, rows) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(season, round, kind) DO UPDATE SET fetched_at = excluded.fetched_at, rows = excluded.rows`,
    [season, round, kind, fetchedAt, JSON.stringify(rows)]
  );
}

async function getStandings(season, round, kind) {
  const row = await db.get('SELECT fetched_at, rows FROM results_standings WHERE season = ? AND round = ? AND kind = ?', [season, round, kind]);
  return row ? { fetchedAt: row.fetched_at, rows: parse(row.rows, []) } : null;
}

// Rounds of a season with both championships stored, in order.
async function getStandingsRounds(season) {
  const rows = await db.all(
    `SELECT round FROM results_standings WHERE season = ? GROUP BY round HAVING COUNT(DISTINCT kind) = 2 ORDER BY round`,
    [season]
  );
  return rows.map((row) => row.round);
}

// Seasons with at least one stored session result, newest first.
async function getSeasons() {
  const rows = await db.all('SELECT DISTINCT season FROM results_sessions ORDER BY season DESC');
  return rows.map((row) => row.season);
}

async function markChecked(key, found, checkedAt = new Date().toISOString()) {
  await db.run(
    `INSERT INTO results_checks (key, checked_at, found) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET checked_at = excluded.checked_at, found = excluded.found`,
    [key, checkedAt, found ? 1 : 0]
  );
}

// key -> { checkedAt, found } for every check whose key starts with the prefix ("2026/").
async function getChecks(prefix) {
  const rows = await db.all('SELECT key, checked_at, found FROM results_checks WHERE key LIKE ?', [`${prefix}%`]);
  return new Map(rows.map((row) => [row.key, { checkedAt: row.checked_at, found: row.found === 1 }]));
}

module.exports = {
  getCache,
  getChecks,
  getSeasons,
  getSessionIndex,
  getSessions,
  getStandings,
  getStandingsRounds,
  markChecked,
  pruneCache,
  saveCache,
  saveSession,
  saveStandings
};
