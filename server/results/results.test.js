const { test, beforeEach } = require('bun:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-results-'));
Object.assign(process.env, { DATA_DIR: dataDir, TRACK_DATA_DIR: path.join(dataDir, 'tracks') });

const db = require('../db');
const { syncResults, checkInterval } = require('./sync');
const { SourceUnavailable } = require('./sources');
const { seasonPayload, standingsPayload, weekendPayload, weekendKeys } = require('./api');

const quiet = { log() {}, warn() {}, error() {} };

// ---------- a two-weekend season, shaped like the real sources ----------

const at = (date, time) => ({ date, time });
const SCHEDULE = [
  {
    season: '2026', round: '1', raceName: 'Qatar Grand Prix', ...at('2026-11-29', '16:00:00Z'),
    Circuit: { circuitId: 'losail', circuitName: 'Lusail International Circuit', Location: { locality: 'Lusail', country: 'Qatar' } },
    FirstPractice: at('2026-11-27', '13:30:00Z'), SprintQualifying: at('2026-11-27', '17:30:00Z'),
    Sprint: at('2026-11-28', '14:00:00Z'), Qualifying: at('2026-11-28', '18:00:00Z')
  },
  {
    season: '2026', round: '2', raceName: 'Abu Dhabi Grand Prix', ...at('2026-12-06', '13:00:00Z'),
    Circuit: { circuitId: 'yas_marina', circuitName: 'Yas Marina Circuit', Location: { locality: 'Abu Dhabi', country: 'UAE' } },
    FirstPractice: at('2026-12-04', '09:30:00Z'), SecondPractice: at('2026-12-04', '13:00:00Z'),
    ThirdPractice: at('2026-12-05', '10:30:00Z'), Qualifying: at('2026-12-05', '14:00:00Z')
  }
];

const DRIVERS = {
  VER: { number: 3, Driver: { driverId: 'max_verstappen', code: 'VER', givenName: 'Max', familyName: 'Verstappen', permanentNumber: '3' }, Constructor: { constructorId: 'red_bull', name: 'Red Bull' }, colour: '4781D7' },
  NOR: { number: 1, Driver: { driverId: 'norris', code: 'NOR', givenName: 'Lando', familyName: 'Norris', permanentNumber: '1' }, Constructor: { constructorId: 'mclaren', name: 'McLaren' }, colour: 'F47600' },
  PIA: { number: 81, Driver: { driverId: 'piastri', code: 'PIA', givenName: 'Oscar', familyName: 'Piastri', permanentNumber: '81' }, Constructor: { constructorId: 'mclaren', name: 'McLaren' }, colour: 'F47600' }
};

const raceRow = (code, position, points, time) => ({
  number: String(DRIVERS[code].number), position: String(position), positionText: String(position), points: String(points),
  Driver: DRIVERS[code].Driver, Constructor: DRIVERS[code].Constructor, grid: String(position), laps: '57', status: 'Finished',
  Time: { time }
});
const qualiRow = (code, position) => ({
  number: String(DRIVERS[code].number), position: String(position), Driver: DRIVERS[code].Driver, Constructor: DRIVERS[code].Constructor,
  Q1: '1:23.000', Q2: '1:22.500', Q3: `1:22.${position}00`
});
const race = (round, rowsKey, rows) => ({ season: '2026', round: String(round), [rowsKey]: rows });

function driverStandings(order, points) {
  return { DriverStandings: order.map((code, index) => ({ position: String(index + 1), positionText: String(index + 1), points: String(points[index]), wins: '0', Driver: DRIVERS[code].Driver, Constructors: [DRIVERS[code].Constructor] })) };
}
function constructorStandings(order, points) {
  return { ConstructorStandings: order.map((code, index) => ({ position: String(index + 1), positionText: String(index + 1), points: String(points[index]), wins: '0', Constructor: DRIVERS[code].Constructor })) };
}

function jolpicaData() {
  return {
    race: [
      race(1, 'Results', [raceRow('NOR', 1, 25, '1:30:00.000'), raceRow('VER', 2, 18, '+1.500'), raceRow('PIA', 3, 15, '+3.000')]),
      race(2, 'Results', [raceRow('VER', 1, 25, '1:27:36.635'), raceRow('PIA', 2, 18, '+1.672'), raceRow('NOR', 3, 15, '+2.315')])
    ],
    q: [
      race(1, 'QualifyingResults', [qualiRow('NOR', 1), qualiRow('PIA', 2), qualiRow('VER', 3)]),
      race(2, 'QualifyingResults', [qualiRow('VER', 1), qualiRow('NOR', 2), qualiRow('PIA', 3)])
    ],
    sprint: [race(1, 'SprintResults', [raceRow('PIA', 1, 8, '30:00.000'), raceRow('NOR', 2, 7, '+0.400'), raceRow('VER', 3, 6, '+0.900')])],
    standings: {
      drivers: { 1: driverStandings(['NOR', 'VER', 'PIA'], [40, 30, 29]), 2: driverStandings(['VER', 'NOR', 'PIA'], [55, 55, 47]) },
      constructors: { 1: constructorStandings(['NOR', 'VER'], [69, 30]), 2: constructorStandings(['NOR', 'VER'], [102, 55]) }
    }
  };
}

const MEETINGS = [
  { meeting_key: 101, meeting_name: 'Qatar Grand Prix', date_start: '2026-11-27T13:30:00+00:00', date_end: '2026-11-29T18:00:00+00:00', is_cancelled: false },
  { meeting_key: 102, meeting_name: 'Abu Dhabi Grand Prix', date_start: '2026-12-04T09:30:00+00:00', date_end: '2026-12-06T15:00:00+00:00', is_cancelled: false }
];
const OPENF1_SESSIONS = [
  [101, 1011, 'Practice 1'], [101, 1012, 'Sprint Qualifying'], [101, 1013, 'Sprint'], [101, 1014, 'Qualifying'], [101, 1015, 'Race'],
  [102, 1021, 'Practice 1'], [102, 1022, 'Practice 2'], [102, 1023, 'Practice 3'], [102, 1024, 'Qualifying'], [102, 1025, 'Race']
].map(([meeting_key, session_key, session_name]) => ({ meeting_key, session_key, session_name, is_cancelled: false }));

// Every OpenF1 session has the same three cars: practice and race rows, or qualifying parts.
function openf1Results() {
  const rows = [];
  for (const { meeting_key, session_key, session_name } of OPENF1_SESSIONS) {
    ['VER', 'NOR', 'PIA'].forEach((code, index) => {
      const qualifying = /Qualifying/.test(session_name);
      rows.push({
        meeting_key, session_key, driver_number: DRIVERS[code].number, position: index + 1, number_of_laps: 20,
        duration: qualifying ? [80 + index, 79 + index, 78 + index] : /Race|Sprint/.test(session_name) && index === 0 ? 5400 : 80 + index / 10,
        gap_to_leader: qualifying ? [0, 0, 0] : index / 10,
        points: session_name === 'Race' ? [25, 18, 15][index] : undefined
      });
    });
  }
  return rows;
}
function openf1Drivers() {
  return OPENF1_SESSIONS.flatMap(({ meeting_key, session_key }) => Object.entries(DRIVERS).map(([code, entry]) => ({
    meeting_key, session_key, driver_number: entry.number, name_acronym: code, first_name: entry.Driver.givenName,
    last_name: entry.Driver.familyName, team_name: entry.Constructor.name, team_colour: entry.colour
  })));
}

function fakeSources({ jolpica = jolpicaData(), failJolpica = false } = {}) {
  const calls = [];
  const filterBy = (rows, by) => rows.filter((row) => (by.meeting_key ? row.meeting_key === by.meeting_key : row.session_key === by.session_key));
  const jolpicaCall = (entry, answer) => {
    calls.push(entry);
    if (failJolpica) throw new SourceUnavailable('Jolpica', 'Jolpica rate limit reached');
    return answer();
  };
  return {
    calls,
    jolpica: {
      schedule: async (season) => jolpicaCall(['schedule', season], () => (season === 2026 ? SCHEDULE : [])),
      results: async (season, session, round = null) => jolpicaCall(['results', session, round], () => (jolpica[session] || []).filter((entry) => round === null || Number(entry.round) === round)),
      standings: async (season, round, kind) => jolpicaCall(['standings', round, kind], () => jolpica.standings[kind][round] || null)
    },
    openf1: {
      meetings: async (year) => { calls.push(['meetings', year]); return MEETINGS; },
      sessions: async (year) => { calls.push(['sessions', year]); return OPENF1_SESSIONS; },
      results: async (by) => { calls.push(['openf1 results', by]); return filterBy(openf1Results(), by); },
      drivers: async (by) => { calls.push(['openf1 drivers', by]); return filterBy(openf1Drivers(), by); }
    }
  };
}

const sync = (now, sources) => syncResults({ now: new Date(now), sources, log: quiet });
const stored = async () => (await db.database.all('SELECT round, session, source FROM results_sessions ORDER BY round, session')).map((row) => `${row.round}/${row.session}/${row.source}`);

beforeEach(async () => {
  await db.initDatabase();
  await db.database.exec('DELETE FROM results_sessions; DELETE FROM results_standings; DELETE FROM results_cache; DELETE FROM results_checks;');
});

test('a run asks only for sessions that have ended, and a second run asks for nothing', async () => {
  const sources = fakeSources();
  // Saturday of the second weekend: practice 3 ended a quarter of an hour ago, qualifying has not started.
  const result = await sync('2026-12-05T11:45:00Z', sources);

  assert.deepStrictEqual(await stored(), [
    '1/fp1/openf1', '1/q/jolpica', '1/race/jolpica', '1/sprint/jolpica', '1/sq/openf1',
    '2/fp1/openf1', '2/fp2/openf1'
  ]);
  assert.deepStrictEqual(result, { sessions: 7, standings: 1, errors: 0, unavailable: [] });

  const asked = sources.calls.map((call) => JSON.stringify(call));
  // The weekend in progress is read session by session; the finished one in one go.
  assert.ok(asked.includes('["openf1 results",{"session_key":1021}]'));
  assert.ok(asked.includes('["openf1 results",{"session_key":1022}]'));
  assert.ok(asked.includes('["openf1 results",{"meeting_key":101}]'));
  assert.ok(!asked.some((call) => call.includes('1023') || call.includes('"meeting_key":102')));
  assert.ok(!asked.includes('["results","race",2]'));
  assert.ok(asked.includes('["standings",1,"drivers"]'));

  const again = fakeSources();
  await sync('2026-12-05T11:50:00Z', again);
  assert.deepStrictEqual(again.calls, []);
});

test('after the race the weekend is completed and its standings follow', async () => {
  await sync('2026-12-05T11:45:00Z', fakeSources());
  const sources = fakeSources();
  await sync('2026-12-06T16:00:00Z', sources);

  assert.deepStrictEqual((await stored()).filter((item) => item.startsWith('2/')), [
    '2/fp1/openf1', '2/fp2/openf1', '2/fp3/openf1', '2/q/jolpica', '2/race/jolpica'
  ]);
  const asked = sources.calls.map((call) => JSON.stringify(call));
  assert.ok(asked.includes('["results","race",2]'));
  assert.ok(asked.includes('["openf1 results",{"meeting_key":102}]'));
  assert.ok(asked.includes('["standings",2,"constructors"]'));
});

test('OpenF1 stands in until Jolpica has the race, and never replaces Jolpica', async () => {
  await sync('2026-12-05T11:45:00Z', fakeSources());

  const late = jolpicaData();
  late.race = late.race.filter((entry) => entry.round !== '2');
  await sync('2026-12-06T16:00:00Z', fakeSources({ jolpica: late }));
  assert.ok((await stored()).includes('2/race/openf1'));

  let weekend = await weekendPayload(2026, 'yas_marina', Date.parse('2026-12-06T16:00:00Z'));
  let raceSession = weekend.sessions.find((session) => session.key === 'race');
  assert.deepStrictEqual([raceSession.available, raceSession.provisional, raceSession.source], [true, true, 'openf1']);
  assert.strictEqual(raceSession.rows[0].time, '1:30:00.000');

  // 15 minutes later Jolpica has it.
  await sync('2026-12-06T16:20:00Z', fakeSources());
  assert.ok((await stored()).includes('2/race/jolpica'));
  weekend = await weekendPayload(2026, '2', Date.parse('2026-12-06T16:20:00Z'));
  raceSession = weekend.sessions.find((session) => session.key === 'race');
  assert.deepStrictEqual([raceSession.provisional, raceSession.rows[0].time, raceSession.rows[0].points], [false, '1:27:36.635', 25]);
});

test('a source that is rate limited is left alone for the rest of the run and nothing is marked as checked', async () => {
  const sources = fakeSources({ failJolpica: true });
  const result = await sync('2026-12-05T11:45:00Z', sources);
  assert.deepStrictEqual(result.unavailable, ['Jolpica']);
  // One attempt, then no more Jolpica calls; without a schedule there is nothing else to do.
  assert.deepStrictEqual(sources.calls, [['schedule', 2026]]);
  assert.deepStrictEqual(await db.database.all('SELECT key FROM results_checks'), []);
});

test('checks thin out as a session gets older, and stop once it has settled', () => {
  const MINUTE = 60 * 1000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  assert.strictEqual(checkInterval(30 * MINUTE, false, false), 15 * MINUTE);
  assert.strictEqual(checkInterval(2 * DAY, false, false), HOUR);
  assert.strictEqual(checkInterval(30 * DAY, false, false), 7 * DAY);
  assert.strictEqual(checkInterval(2 * HOUR, true, false), 20 * MINUTE);
  assert.strictEqual(checkInterval(5 * DAY, true, false), DAY);
  assert.strictEqual(checkInterval(11 * DAY, true, false), Infinity);
  assert.strictEqual(checkInterval(3 * HOUR, true, true), Infinity);
});

test('the season payload lists weekends with session states and the latest podium in team colours', async () => {
  await sync('2026-12-05T11:45:00Z', fakeSources());
  await sync('2026-12-06T16:00:00Z', fakeSources());

  const season = await seasonPayload(2026, Date.parse('2026-12-06T16:00:00Z'));
  assert.deepStrictEqual(season.seasons, [2026]);
  assert.deepStrictEqual(season.weekends.map((weekend) => [weekend.round, weekend.key, weekend.sprint]), [[1, 'losail', true], [2, 'yas_marina', false]]);

  const abuDhabi = season.weekends[1];
  assert.deepStrictEqual(abuDhabi.sessions.map((session) => `${session.code}:${session.status}:${session.available}`), [
    'FP1:done:true', 'FP2:done:true', 'FP3:done:true', 'Q:done:true', 'Race:done:true'
  ]);
  assert.strictEqual(abuDhabi.latest.session, 'race');
  assert.deepStrictEqual(abuDhabi.latest.podium.map((row) => row.driver.code), ['VER', 'PIA', 'NOR']);
  // Jolpica rows get their colour from OpenF1's entries of the same season.
  assert.strictEqual(abuDhabi.latest.podium[0].team.colour, '4781D7');

  const missing = await weekendPayload(2026, 'monaco');
  assert.strictEqual(missing, null);
});

test('standings after a round show places gained and points scored that weekend', async () => {
  await sync('2026-12-05T11:45:00Z', fakeSources());
  await sync('2026-12-06T16:00:00Z', fakeSources());

  const latest = await standingsPayload(2026);
  assert.strictEqual(latest.round, 2);
  assert.strictEqual(latest.final, true);
  assert.deepStrictEqual(latest.rounds.map((round) => [round.round, round.key]), [[1, 'losail'], [2, 'yas_marina']]);
  const ver = latest.drivers.find((row) => row.driver.code === 'VER');
  assert.deepStrictEqual([ver.pos, ver.change, ver.gained], [1, 1, 25]);
  const nor = latest.drivers.find((row) => row.driver.code === 'NOR');
  assert.deepStrictEqual([nor.change, nor.gained], [-1, 15]);
  assert.strictEqual(latest.constructors[0].team.colour, 'F47600');

  const first = await standingsPayload(2026, 1);
  assert.deepStrictEqual([first.round, first.final, first.drivers[0].change, first.drivers[0].gained], [1, false, null, 40]);
});

test('a circuit visited twice in a season gets a key per round', () => {
  const keys = weekendKeys([{ round: 1, circuitId: 'bahrain' }, { round: 2, circuitId: 'bahrain' }, { round: 3, circuitId: 'monza' }]);
  assert.deepStrictEqual([...keys.values()], ['bahrain-1', 'bahrain-2', 'monza']);
});
