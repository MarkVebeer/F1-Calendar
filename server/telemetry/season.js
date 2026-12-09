// A season's numbers for the telemetry page's Season view, from the results already stored (no source is
// asked): every round's qualifying and race order, best qualifying times, points, and the standings after each
// round. The page works out head-to-heads, pace and trends from these.

const storeModule = require('../results/store');
const { weekendKeys, seasonColours } = require('../results/api');
const { parseLapTime } = require('./process');

const SESSIONS_USED = ['q', 'sq', 'sprint', 'race'];

function bestTime(row) {
  const times = [row.q1, row.q2, row.q3].map(parseLapTime).filter((value) => value !== null);
  return times.length > 0 ? Math.min(...times) : null;
}

// The part of qualifying a driver reached: 3 with a Q3 time, 2 with a Q2 time, 1 otherwise.
function reached(row) {
  if (parseLapTime(row.q3) !== null) return 3;
  if (parseLapTime(row.q2) !== null) return 2;
  return 1;
}

function compactRow(session, row) {
  const base = { driver: row.driver.id, team: row.team?.id || null, pos: Number.isFinite(row.pos) ? row.pos : null, label: row.label || null };
  if (session === 'q' || session === 'sq') {
    return { ...base, best: bestTime(row), part: reached(row), q1: parseLapTime(row.q1), q2: parseLapTime(row.q2), q3: parseLapTime(row.q3) };
  }
  return { ...base, grid: Number.isFinite(row.grid) ? row.grid : null, points: Number.isFinite(row.points) ? row.points : 0, status: row.status || null, laps: Number.isFinite(row.laps) ? row.laps : null };
}

async function seasonNumbers(season, store = storeModule) {
  const schedule = (await store.getCache(`jolpica/schedule/${season}`))?.data || [];
  if (schedule.length === 0) return null;
  const keys = weekendKeys(schedule);
  const stored = await store.getSessions(season);
  const colours = seasonColours(stored);

  const drivers = new Map();
  const teams = new Map();
  const results = [];
  for (const item of [...stored].sort((a, b) => a.round - b.round)) {
    if (!SESSIONS_USED.includes(item.session)) continue;
    const rows = item.rows.filter((row) => row?.driver?.id);
    for (const row of rows) {
      const team = row.team ? { id: row.team.id, name: row.team.name, colour: row.team.colour || colours.get(row.team.id) || null } : null;
      // The latest round names the driver and their team.
      drivers.set(row.driver.id, { id: row.driver.id, number: row.driver.number, code: row.driver.code, first: row.driver.first, last: row.driver.last, team: team?.id || null });
      if (team) teams.set(team.id, team);
    }
    results.push({ round: item.round, session: item.session, rows: rows.map((row) => compactRow(item.session, row)) });
  }

  const standings = [];
  for (const round of await store.getStandingsRounds(season)) {
    const driverRows = (await store.getStandings(season, round, 'drivers'))?.rows || [];
    const teamRows = (await store.getStandings(season, round, 'constructors'))?.rows || [];
    standings.push({
      round,
      drivers: driverRows.filter((row) => row?.driver?.id).map((row) => ({ driver: row.driver.id, pos: row.pos ?? null, points: row.points ?? 0, wins: row.wins ?? 0 })),
      teams: teamRows.filter((row) => row?.team?.id).map((row) => ({ team: row.team.id, pos: row.pos ?? null, points: row.points ?? 0, wins: row.wins ?? 0 }))
    });
  }

  const done = new Set(results.filter((item) => item.session === 'race').map((item) => item.round));
  return {
    season,
    rounds: schedule.map((round) => ({
      round: round.round,
      key: keys.get(round.round),
      name: round.name,
      circuitId: round.circuitId,
      country: round.country,
      sprint: round.sessions.some((session) => session.key === 'sprint'),
      done: done.has(round.round)
    })),
    drivers: [...drivers.values()],
    teams: [...teams.values()],
    results,
    standings
  };
}

module.exports = { seasonNumbers, bestTime };
