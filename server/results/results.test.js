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
const { roundWeather } = require('./weather');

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

// When each OpenF1 session started, for its weather readings.
const OPENF1_STARTS = {
  1011: '2026-11-27T13:30:00Z', 1012: '2026-11-27T17:30:00Z', 1013: '2026-11-28T14:00:00Z', 1014: '2026-11-28T18:00:00Z', 1015: '2026-11-29T16:00:00Z',
  1021: '2026-12-04T09:30:00Z', 1022: '2026-12-04T13:00:00Z', 1023: '2026-12-05T10:30:00Z', 1024: '2026-12-05T14:00:00Z', 1025: '2026-12-06T13:00:00Z'
};

// A reading a minute from a quarter of an hour before each session to five minutes after it, as OpenF1 tags
// them (races two hours, the rest one). Abu Dhabi qualifying (1024) gets six minutes of rain, practice 2 (1022)
// one stray rain reading, and every session one track temperature the station missed (reported as 0).
function openf1Weather(sessions = OPENF1_SESSIONS.map((session) => ({ ...session, start: OPENF1_STARTS[session.session_key] }))) {
  const rows = [];
  for (const { meeting_key, session_key, session_name, start } of sessions) {
    const startMs = Date.parse(start);
    for (let minute = -15; minute <= (session_name === 'Race' ? 125 : 65); minute += 1) {
      rows.push({
        meeting_key, session_key, date: new Date(startMs + minute * 60000 + 1234).toISOString(),
        air_temperature: 26 + minute / 60, track_temperature: minute === 30 ? 0 : 34 + minute / 10,
        humidity: 50, pressure: 1012, wind_direction: 200, wind_speed: 2 + minute / 60,
        rainfall: (session_key === 1024 && minute >= 20 && minute < 26) || (session_key === 1022 && minute === 10) ? 1 : 0
      });
    }
  }
  return rows;
}

function fakeSources({ jolpica = jolpicaData(), failJolpica = false, failWeather = false, past = null } = {}) {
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
      schedule: async (season) => jolpicaCall(['schedule', season], () => (season === 2026 ? SCHEDULE : past?.season === season ? past.schedule : [])),
      results: async (season, session, round = null) => jolpicaCall(['results', session, round], () => (season === 2026 ? jolpica[session] || [] : []).filter((entry) => round === null || Number(entry.round) === round)),
      standings: async (season, round, kind) => jolpicaCall(['standings', round, kind], () => (season === 2026 ? jolpica.standings[kind][round] || null : null))
    },
    openf1: {
      meetings: async (year) => { calls.push(['meetings', year]); return year === 2026 ? MEETINGS : past?.season === year ? past.meetings : []; },
      sessions: async (year) => { calls.push(['sessions', year]); return year === 2026 ? OPENF1_SESSIONS : past?.season === year ? past.sessions : []; },
      results: async (by) => { calls.push(['openf1 results', by]); return filterBy(openf1Results(), by); },
      drivers: async (by) => { calls.push(['openf1 drivers', by]); return filterBy(openf1Drivers(), by); },
      weather: async (by) => {
        calls.push(['weather', by]);
        if (failWeather) throw new SourceUnavailable('OpenF1', 'OpenF1 rate limit reached');
        return filterBy([...openf1Weather(), ...(past ? openf1Weather(past.sessions) : [])], by);
      }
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
  assert.deepStrictEqual(result, { sessions: 7, standings: 1, weather: 7, errors: 0, unavailable: [] });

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

const weatherCalls = (sources) => sources.calls.filter((call) => call[0] === 'weather').map((call) => call[1]);

test('the weather of a session is read once it is over: session by session during the weekend, in one go after it', async () => {
  const friday = fakeSources();
  await sync('2026-12-05T11:45:00Z', friday);
  // Abu Dhabi is still running, so its two finished practices one by one; Qatar is over: one request for it all.
  assert.deepStrictEqual(weatherCalls(friday), [{ session_key: 1021 }, { session_key: 1022 }, { meeting_key: 101 }]);
  assert.deepStrictEqual(Object.keys(await roundWeather(2026, 1)).sort(), ['fp1', 'q', 'race', 'sprint', 'sq']);

  let abuDhabi = await roundWeather(2026, 2);
  assert.deepStrictEqual(Object.keys(abuDhabi).sort(), ['fp1', 'fp2']);
  const fp2 = abuDhabi.fp2;
  // A single rain reading is not rain; the missed track temperature is left out rather than read as 0 °C.
  assert.strictEqual(fp2.rain, null);
  assert.deepStrictEqual([fp2.air, fp2.track, fp2.humidity], [{ min: 26, max: 27 }, { min: 34, max: 41 }, { min: 50, max: 50 }]);
  assert.strictEqual(fp2.start, '2026-12-04T13:00:00.000Z');
  // From the start to the end of OpenF1's readings, a reading a minute.
  assert.deepStrictEqual([fp2.series.length, fp2.series[0], fp2.series[65]], [66, [0, 26, 34, 0], [65, 27.1, 40.5, 0]]);
  assert.strictEqual(fp2.windMax, 11);

  // Practice 3 is over: only it is asked for.
  const saturday = fakeSources();
  await sync('2026-12-05T12:10:00Z', saturday);
  assert.deepStrictEqual(weatherCalls(saturday), [{ session_key: 1023 }]);

  // After the race the rest of the weekend comes in one request.
  const sunday = fakeSources();
  await sync('2026-12-06T16:00:00Z', sunday);
  assert.deepStrictEqual(weatherCalls(sunday), [{ meeting_key: 102 }]);
  abuDhabi = await roundWeather(2026, 2);
  assert.deepStrictEqual(Object.keys(abuDhabi).sort(), ['fp1', 'fp2', 'fp3', 'q', 'race']);
  assert.deepStrictEqual(abuDhabi.q.rain, { minutes: 6, from: 20, to: 25 });
  assert.strictEqual(abuDhabi.race.series.length, 126);

  // The results page gets the summary of each session, without the readings.
  const weekend = await weekendPayload(2026, 'yas_marina', Date.parse('2026-12-06T16:00:00Z'));
  const qualifying = weekend.sessions.find((session) => session.key === 'q').weather;
  assert.deepStrictEqual([qualifying.rain, qualifying.track, 'series' in qualifying], [{ minutes: 6, from: 20, to: 25 }, { min: 34, max: 41 }, false]);
  const qatar = await weekendPayload(2026, 'losail', Date.parse('2026-12-06T16:00:00Z'));
  assert.ok(qatar.sessions.every((session) => session.weather?.air));

  const later = fakeSources();
  await sync('2026-12-07T16:00:00Z', later);
  assert.deepStrictEqual(weatherCalls(later), []);
});

test('the weather history fills in over several runs, and waits while OpenF1 is unavailable', async () => {
  // A finished 2025 season of ten weekends with a race each.
  const raceDay = (round) => new Date(Date.UTC(2025, 2, 2 + 7 * round)).toISOString().slice(0, 10);
  const past = {
    season: 2025,
    schedule: Array.from({ length: 10 }, (_, index) => ({
      season: '2025', round: String(index + 1), raceName: `Round ${index + 1} Grand Prix`, ...at(raceDay(index + 1), '13:00:00Z'),
      Circuit: { circuitId: `circuit_${index + 1}`, circuitName: 'Circuit', Location: { locality: 'Town', country: 'Country' } }
    })),
    meetings: Array.from({ length: 10 }, (_, index) => ({
      meeting_key: 201 + index, meeting_name: `Round ${index + 1} Grand Prix`, is_cancelled: false,
      date_start: `${raceDay(index + 1)}T09:00:00+00:00`, date_end: `${raceDay(index + 1)}T15:00:00+00:00`
    })),
    sessions: Array.from({ length: 10 }, (_, index) => ({
      meeting_key: 201 + index, session_key: 2001 + index, session_name: 'Race', is_cancelled: false, start: `${raceDay(index + 1)}T13:00:00Z`
    }))
  };

  const unavailable = fakeSources({ past, failWeather: true });
  const refused = await sync('2026-12-10T12:00:00Z', unavailable);
  // One attempt, then OpenF1 is left alone for the run, and no weekend is marked as looked at.
  assert.strictEqual(weatherCalls(unavailable).length, 1);
  assert.deepStrictEqual(refused.unavailable, ['OpenF1']);
  assert.deepStrictEqual(await roundWeather(2026, 2), {});

  const first = fakeSources({ past });
  const result = await sync('2026-12-10T12:15:00Z', first);
  // Eight requests a run: this season's two weekends, then the newest six of 2025.
  assert.deepStrictEqual(weatherCalls(first), [
    { meeting_key: 102 }, { meeting_key: 101 },
    ...[2010, 2009, 2008, 2007, 2006, 2005].map((key) => ({ session_key: key }))
  ]);
  assert.strictEqual(result.weather, 16);
  assert.ok((await roundWeather(2025, 10)).race.air);

  const second = fakeSources({ past });
  await sync('2026-12-10T12:30:00Z', second);
  assert.deepStrictEqual(weatherCalls(second), [2004, 2003, 2002, 2001].map((key) => ({ session_key: key })));

  const third = fakeSources({ past });
  await sync('2026-12-10T12:45:00Z', third);
  assert.deepStrictEqual(weatherCalls(third), []);
});

test('a session OpenF1 has no weather for is stored as none, and not asked about again', async () => {
  const sources = fakeSources();
  sources.openf1.weather = async (by) => {
    sources.calls.push(['weather', by]);
    return openf1Weather().filter((row) => row.meeting_key === by.meeting_key && row.session_key !== 1013);
  };
  await sync('2026-12-02T12:00:00Z', sources);
  const qatar = await roundWeather(2026, 1);
  assert.strictEqual(qatar.sprint, null);
  assert.ok(qatar.race.track);

  const again = fakeSources();
  await sync('2026-12-02T14:30:00Z', again);
  assert.deepStrictEqual(weatherCalls(again), []);
});

test('an empty answer while the weekend runs is "not yet", and is asked again later', async () => {
  // OpenF1 shuts out free requests while a session is live: Saturday's qualifying is on as practice 3's weather is due.
  const live = fakeSources();
  live.openf1.weather = async (by) => {
    live.calls.push(['weather', by]);
    return by.session_key === 1023 ? [] : openf1Weather().filter((row) => (by.meeting_key ? row.meeting_key === by.meeting_key : row.session_key === by.session_key));
  };
  await sync('2026-12-05T14:30:00Z', live);
  assert.deepStrictEqual(weatherCalls(live).filter((by) => by.session_key), [{ session_key: 1021 }, { session_key: 1022 }, { session_key: 1023 }]);
  assert.deepStrictEqual(Object.keys(await roundWeather(2026, 2)).sort(), ['fp1', 'fp2']);

  const later = fakeSources();
  await sync('2026-12-05T14:45:00Z', later);
  assert.deepStrictEqual(weatherCalls(later), [{ session_key: 1023 }]);
  assert.ok((await roundWeather(2026, 2)).fp3.track);
});

test('a circuit visited twice in a season gets a key per round', () => {
  const keys = weekendKeys([{ round: 1, circuitId: 'bahrain' }, { round: 2, circuitId: 'bahrain' }, { round: 3, circuitId: 'monza' }]);
  assert.deepStrictEqual([...keys.values()], ['bahrain-1', 'bahrain-2', 'monza']);
});
