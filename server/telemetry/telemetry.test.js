const { test } = require('bun:test');
const assert = require('node:assert');
const express = require('express');
const { circuitFromMultiviewer, lapTrace, parseLapTime, raceControl, sessionLaps, settlePeriods, stintRows } = require('./process');
const { createTelemetry, Busy, NotYet, NotFound, Limited } = require('./service');
const { telemetryRouter } = require('./api');

const START = Date.parse('2025-12-07T13:00:00Z');
const iso = (seconds) => new Date(START + seconds * 1000).toISOString();

// ---------- race control ----------

const MESSAGES = [
  { date: iso(10), flag: 'GREEN', scope: 'Track', message: 'GREEN LIGHT - PIT EXIT OPEN', lap_number: 1 },
  { date: iso(300), category: 'Other', message: 'CAR 44 (HAM) TIME 1:31.858 DELETED - TRACK LIMITS AT TURN 12 LAP 3 13:05:45', lap_number: 4 },
  { date: iso(500), category: 'SafetyCar', message: 'VIRTUAL SAFETY CAR DEPLOYED', lap_number: 6 },
  { date: iso(560), category: 'SafetyCar', message: 'VIRTUAL SAFETY CAR ENDING', lap_number: 6 },
  { date: iso(575), flag: 'CLEAR', scope: 'Track', message: 'TRACK CLEAR', lap_number: 7 },
  { date: iso(900), category: 'SafetyCar', message: 'SAFETY CAR DEPLOYED', lap_number: 10 },
  { date: iso(1100), category: 'SafetyCar', message: 'SAFETY CAR IN THIS LAP', lap_number: 12 },
  { date: iso(1200), flag: 'CLEAR', scope: 'Track', message: 'TRACK CLEAR', lap_number: 13 },
  { date: iso(1300), flag: 'RED', scope: 'Track', message: 'RED FLAG', lap_number: 14 },
  { date: iso(1250), flag: 'YELLOW', scope: 'Sector', message: 'YELLOW IN TRACK SECTOR 3', sector: 3, lap_number: 14 },
  { date: iso(2000), flag: 'CLEAR', scope: 'Track', message: 'TRACK CLEAR', lap_number: 14 },
  { date: iso(2500), category: 'SafetyCar', message: 'SAFETY CAR DEPLOYED', lap_number: 20 },
  { date: iso(2600), category: 'SafetyCar', message: 'SAFETY CAR IN THIS LAP', lap_number: 21 }
];

test('race control gives the neutralised periods in order, and an unfinished one stays open', () => {
  const { periods } = raceControl(MESSAGES, START);
  assert.deepStrictEqual(periods, [
    { kind: 'vsc', from: 500, to: 560, fromLap: 6, toLap: 6 },
    { kind: 'sc', from: 900, to: 1200, fromLap: 10, toLap: 13 },
    { kind: 'red', from: 1300, to: 2000, fromLap: 14, toLap: 14 },
    { kind: 'sc', from: 2500, to: null, fromLap: 20, toLap: 21 }
  ]);
});

test('race control finds deleted and reinstated lap times by car and time', () => {
  const { deleted } = raceControl([
    ...MESSAGES,
    { date: iso(3000), message: 'CAR 18 (STR) TIME 1:59.687 DELETED - TRACK LIMITS AT TURN 16 (NEXT LAP)' },
    { date: iso(3100), message: 'CAR 44 (HAM) TIME 1:31.858 LAP 3 REINSTATED' }
  ], START);
  assert.deepStrictEqual(deleted, [
    { number: 44, time: 91.858, lap: 3, reinstated: false },
    { number: 18, time: 119.687, lap: null, reinstated: false },
    { number: 44, time: 91.858, lap: 3, reinstated: true }
  ]);
});

test('qualifying parts end at each chequered flag', () => {
  const { parts } = raceControl([
    { date: iso(0), flag: 'GREEN', scope: 'Track', message: 'GREEN LIGHT - PIT EXIT OPEN' },
    { date: iso(1080), flag: 'CHEQUERED', scope: 'Track', message: 'CHEQUERED FLAG' },
    { date: iso(1500), flag: 'GREEN', scope: 'Track', message: 'GREEN LIGHT - PIT EXIT OPEN' },
    { date: iso(2400), flag: 'CHEQUERED', scope: 'Track', message: 'CHEQUERED FLAG' }
  ], START);
  assert.deepStrictEqual(parts, [1080, 2400]);
});

test('lap times parse with and without minutes', () => {
  assert.strictEqual(parseLapTime('1:24.468'), 84.468);
  assert.strictEqual(parseLapTime('59.5'), 59.5);
  assert.strictEqual(parseLapTime(null), null);
  assert.strictEqual(parseLapTime('+1 lap'), null);
});

// ---------- a session's laps ----------

const lapEntry = (number, lap, start, duration, extra = {}) => ({
  driver_number: number,
  lap_number: lap,
  date_start: start === null ? null : iso(start),
  lap_duration: duration,
  duration_sector_1: duration ? 20 : null,
  duration_sector_2: duration ? 30 : null,
  duration_sector_3: duration ? duration - 50 : null,
  i1_speed: 280,
  i2_speed: 290,
  st_speed: 310,
  is_pit_out_lap: false,
  ...extra
});

test('session laps mark pit laps, neutralised laps, deleted times and the line crossing', () => {
  const laps = [
    lapEntry(1, 1, 100, 90),
    lapEntry(1, 2, 190, 91.858),
    lapEntry(1, 3, 281.858, 95),
    lapEntry(1, 4, 376.858, null, { is_pit_out_lap: true }),
    lapEntry(1, 5, 490, 92),
    lapEntry(44, 1, 100, 91.858)
  ];
  const rows = sessionLaps({
    laps,
    pits: [{ driver_number: 1, lap_number: 3, pit_duration: 22.1 }],
    periods: [{ kind: 'vsc', from: 300, to: 320 }, { kind: 'sc', from: 310, to: 330 }],
    deleted: [{ number: 1, time: 91.858, reinstated: false }],
    startMs: START
  });
  const byLap = (number, lap) => rows.find((row) => row.number === number && row.lap === lap);
  assert.strictEqual(rows.length, 6);
  assert.deepStrictEqual(byLap(1, 1), { number: 1, lap: 1, start: 100, end: 190, time: 90, s1: 20, s2: 30, s3: 40, i1: 280, i2: 290, st: 310, out: false, in: false, deleted: false, neutral: null, part: null });
  assert.strictEqual(byLap(1, 2).deleted, true);
  assert.strictEqual(byLap(44, 1).deleted, false, 'the same time from another car stays');
  assert.strictEqual(byLap(1, 3).in, true);
  assert.strictEqual(byLap(1, 3).neutral, 'sc', 'the Safety Car outranks the VSC in the same lap');
  assert.strictEqual(byLap(1, 4).out, true);
  assert.strictEqual(byLap(1, 4).end, 490, 'a lap without a time ends when the next one starts');
  assert.strictEqual(byLap(1, 5).end, 582);
});

test('qualifying laps belong to the part they started in', () => {
  const rows = sessionLaps({
    laps: [lapEntry(1, 1, 100, 90), lapEntry(1, 2, 1100, 90), lapEntry(1, 3, 2500, 90)],
    pits: [],
    parts: [1080, 2400],
    startMs: START,
    qualifying: true
  });
  assert.deepStrictEqual(rows.map((row) => row.part), [1, 2, 3]);
});

test('an open Safety Car period ends when the leader completes the lap it came in on', () => {
  const rows = [
    { lap: 21, end: 2700 },
    { lap: 21, end: 2702.5 },
    { lap: 20, end: 2600 }
  ];
  const settled = settlePeriods([{ kind: 'sc', from: 2500, to: null, fromLap: 20, toLap: 21 }, { kind: 'vsc', from: 10, to: 20, fromLap: 1, toLap: 1 }], rows);
  assert.strictEqual(settled[0].to, 2700);
  assert.strictEqual(settled[1].to, 20);
});

test('stints read compounds and tyre age', () => {
  assert.deepStrictEqual(stintRows([
    { driver_number: 4, stint_number: 2, compound: 'HARD', lap_start: 20, lap_end: 57, tyre_age_at_start: 0 },
    { driver_number: 4, stint_number: 1, compound: 'MEDIUM', lap_start: 1, lap_end: 19, tyre_age_at_start: 3 },
    { driver_number: 4, stint_number: 3, compound: 'TEST_UNKNOWN', lap_start: 58, lap_end: null, tyre_age_at_start: null }
  ]), [
    { number: 4, stint: 1, compound: 'medium', from: 1, to: 19, age: 3 },
    { number: 4, stint: 2, compound: 'hard', from: 20, to: 57, age: 0 },
    { number: 4, stint: 3, compound: 'unknown', from: 58, to: null, age: 0 }
  ]);
});

// ---------- one lap's car data ----------

// Car data every 0.25 s at a steady 180 km/h (50 m/s), from 2 s before the lap to 2 s after.
function steadyCarData(lapTime, extra = () => ({})) {
  const entries = [];
  for (let t = -2; t <= lapTime + 2; t += 0.25) {
    entries.push({ date: iso(1000 + t), speed: 180, throttle: 100, brake: 0, n_gear: 7, rpm: 11000, drs: 12, ...extra(t) });
  }
  return entries;
}

test('a lap trace integrates the speed into distance from the line to the line', () => {
  const trace = lapTrace(steadyCarData(30.1), { startMs: START + 1000 * 1000, lapTime: 30.1 });
  assert.strictEqual(trace.t[0], 0);
  assert.strictEqual(trace.t[trace.t.length - 1], 30.1);
  assert.strictEqual(trace.d[0], 0);
  assert.strictEqual(trace.length, 1505);
  assert.strictEqual(trace.gaps, false);
  assert.ok(trace.drs.every((value) => value === 1), 'DRS 12 is open');
  assert.ok(trace.throttle.every((value) => value === 100));
  for (let index = 1; index < trace.d.length; index += 1) assert.ok(trace.d[index] >= trace.d[index - 1]);
});

test('a lap trace caps throttle, reads the brake as on or off and has no DRS for 2026 cars', () => {
  const trace = lapTrace(steadyCarData(20, (t) => ({ throttle: 104, brake: t > 5 && t < 6 ? 1 : 0, drs: null })), { startMs: START + 1000 * 1000, lapTime: 20 });
  assert.ok(trace.throttle.every((value) => value === 100));
  assert.ok(trace.brake.includes(100));
  assert.ok(trace.brake.every((value) => value === 0 || value === 100));
  assert.strictEqual(trace.drs, null);
});

test('a lap with a hole in its car data says so, and one with almost none is not drawn', () => {
  const holed = steadyCarData(30).filter((entry) => {
    const t = (Date.parse(entry.date) - START) / 1000 - 1000;
    return t < 10 || t > 13;
  });
  assert.strictEqual(lapTrace(holed, { startMs: START + 1000 * 1000, lapTime: 30 }).gaps, true);
  assert.strictEqual(lapTrace(steadyCarData(30).slice(0, 15), { startMs: START + 1000 * 1000, lapTime: 30 }), null);
  assert.strictEqual(lapTrace([], { startMs: START, lapTime: 0 }), null);
});

// ---------- the circuit ----------

test('MultiViewer corners are placed by their share of the outline', () => {
  const x = Array.from({ length: 11 }, (_, index) => index * 100);
  const y = Array.from({ length: 11 }, () => 0);
  const shape = circuitFromMultiviewer({
    x,
    y,
    rotation: 90,
    corners: [{ number: 2, length: 750, angle: 0 }, { number: 1, letter: 'a', length: 250, angle: 0 }],
    pitLoss: { normal: '21.5', sc: '12.0', vsc: '14.2' }
  });
  assert.deepStrictEqual(shape.corners, [{ number: 1, letter: 'a', share: 0.25 }, { number: 2, letter: '', share: 0.75 }]);
  assert.deepStrictEqual(shape.pitLoss, { normal: 21.5, sc: 12, vsc: 14.2 });
  assert.strictEqual(shape.rotation, 90);
  assert.strictEqual(circuitFromMultiviewer({ x: [1, 2], y: [1, 2] }), null);
});

// ---------- the service ----------

const NOW = Date.parse('2026-12-09T22:00:00Z');
const ROUND = {
  round: 24,
  name: 'Abu Dhabi Grand Prix',
  circuitId: 'yas_marina',
  circuitName: 'Yas Marina Circuit',
  country: 'UAE',
  shootout: false,
  sessions: [
    { key: 'q', start: '2025-12-06T14:00:00.000Z', timeKnown: true },
    { key: 'race', start: '2025-12-07T13:00:00.000Z', timeKnown: true }
  ]
};
const RECENT = { ...ROUND, round: 25, name: 'Late Grand Prix', circuitId: 'late', sessions: [{ key: 'race', start: '2026-12-09T21:00:00.000Z', timeKnown: true }] };

function fakeStore() {
  const cache = new Map([
    ['jolpica/schedule/2025', { fetchedAt: '2026-12-01T00:00:00Z', data: [ROUND, RECENT] }],
    ['openf1/season/2025', {
      fetchedAt: '2026-12-01T00:00:00Z',
      data: {
        meetings: [{ meeting_key: 1276, meeting_name: 'Abu Dhabi Grand Prix', date_start: '2025-12-05T09:30:00+00:00', date_end: '2025-12-07T15:00:00+00:00' }],
        sessions: [
          { session_key: 9835, meeting_key: 1276, session_name: 'Qualifying', date_start: '2025-12-06T14:00:00+00:00', date_end: '2025-12-06T15:00:00+00:00', circuit_key: 70 },
          { session_key: 9839, meeting_key: 1276, session_name: 'Race', date_start: '2025-12-07T13:00:00+00:00', date_end: '2025-12-07T15:00:00+00:00', circuit_key: 70 }
        ]
      }
    }]
  ]);
  return {
    cache,
    getCache: async (key) => cache.get(key) || null,
    saveCache: async (key, data, fetchedAt) => {
      cache.set(key, { fetchedAt, data: JSON.parse(JSON.stringify(data)) });
    },
    getSessions: async () => [{ round: 24, session: 'race', source: 'jolpica', rows: [{ driver: { id: 'max_verstappen', number: 1, code: 'VER', first: 'Max', last: 'Verstappen' }, team: { id: 'red_bull', name: 'Red Bull', colour: null } }] }],
    pruneCache: async () => {}
  };
}

const RACE_START = Date.parse('2025-12-07T13:00:00Z');
const raceIso = (seconds) => new Date(RACE_START + seconds * 1000).toISOString();

function fakeOpenf1({ pending = 0 } = {}) {
  const calls = [];
  const answers = {
    laps: [
      { driver_number: 1, lap_number: 1, date_start: raceIso(200), lap_duration: 90, is_pit_out_lap: false },
      { driver_number: 1, lap_number: 2, date_start: raceIso(290), lap_duration: 89, is_pit_out_lap: false }
    ],
    stints: [{ driver_number: 1, stint_number: 1, compound: 'MEDIUM', lap_start: 1, lap_end: 2, tyre_age_at_start: 0 }],
    pit: [],
    race_control: [],
    drivers: [{ driver_number: 1, session_key: 9839, name_acronym: 'VER', first_name: 'Max', last_name: 'Verstappen', team_name: 'Red Bull Racing', team_colour: '4781D7' }],
    car_data: Array.from({ length: 400 }, (_, index) => ({ date: raceIso(289 + index * 0.25), speed: 200, throttle: 100, brake: 0, n_gear: 7, rpm: 11000, drs: 0 }))
  };
  return {
    calls,
    pending: () => pending,
    pausedUntil: () => 0,
    get: async (path) => {
      calls.push(path);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return answers[path.slice(1).split('?')[0]];
    }
  };
}

const multiviewer = async () => ({ x: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], y: Array(11).fill(0), rotation: 0, corners: [], pitLoss: { normal: '22.7', sc: '14.7', vsc: '15.6' } });

test('a session is read from OpenF1 once and then served from the cache', async () => {
  const store = fakeStore();
  const openf1 = fakeOpenf1();
  const telemetry = createTelemetry({ store, openf1, multiviewer, now: () => NOW, log: { warn() {} } });

  const first = await telemetry.session(2025, 'yas_marina', 'race');
  assert.deepStrictEqual(openf1.calls, ['/laps?session_key=9839', '/stints?session_key=9839', '/pit?session_key=9839', '/race_control?session_key=9839', '/drivers?session_key=9839']);
  assert.strictEqual(first.session.name, 'Race');
  assert.strictEqual(first.weekend.key, 'yas_marina');
  assert.strictEqual(first.laps.length, 2);
  assert.deepStrictEqual(first.drivers[0], { number: 1, id: 'max_verstappen', code: 'VER', first: 'Max', last: 'Verstappen', team: { id: 'red_bull', name: 'Red Bull', colour: '4781D7' } });
  assert.strictEqual(first.circuit.pitLoss.normal, 22.7);
  assert.strictEqual(first.settled, true);

  const second = await telemetry.session(2025, '24', 'race');
  assert.strictEqual(openf1.calls.length, 5, 'the second visitor is served from the cache');
  assert.deepStrictEqual(second.laps, first.laps);
  // No weather stored for it yet.
  assert.strictEqual(second.weather, null);
});

test('a session comes with the weather the results sync stored for it, reading by reading', async () => {
  const store = fakeStore();
  const race = { start: '2025-12-07T13:00:00.000Z', air: { min: 25, max: 26 }, track: { min: 30, max: 33 }, humidity: { min: 60, max: 64 }, windMax: 12, rain: null, series: [[0, 25.6, 32.9, 0], [1, 25.6, 32.8, 0]] };
  await store.saveCache('weather/2025/24', { q: null, race }, '2025-12-07T16:00:00Z');
  const telemetry = createTelemetry({ store, openf1: fakeOpenf1(), multiviewer, now: () => NOW, log: { warn() {} } });
  assert.deepStrictEqual((await telemetry.session(2025, 'yas_marina', 'race')).weather, race);
  assert.strictEqual((await telemetry.session(2025, 'yas_marina', 'q')).weather, null);
});

test('a session stored by an older version of the page is read again', async () => {
  const store = fakeStore();
  const openf1 = fakeOpenf1();
  const telemetry = createTelemetry({ store, openf1, multiviewer, now: () => NOW, log: { warn() {} } });
  await store.saveCache('telemetry/session/9839', { settled: true, laps: [], stints: [{ compound: 'inter' }] }, new Date(NOW).toISOString());

  const fresh = await telemetry.session(2025, 'yas_marina', 'race');
  assert.strictEqual(openf1.calls.length, 5);
  assert.strictEqual(fresh.laps.length, 2);
  assert.strictEqual(fresh.version, 2);
  await telemetry.session(2025, 'yas_marina', 'race');
  assert.strictEqual(openf1.calls.length, 5, 'and then it is current');
});

test('two visitors asking for the same lap at once share one download', async () => {
  const store = fakeStore();
  const openf1 = fakeOpenf1();
  const telemetry = createTelemetry({ store, openf1, multiviewer, now: () => NOW, log: { warn() {} } });
  await telemetry.session(2025, 'yas_marina', 'race');

  const [a, b] = await Promise.all([telemetry.lap(2025, 'yas_marina', 'race', 1, 2), telemetry.lap(2025, 'yas_marina', 'race', 1, 2)]);
  const carDataCalls = openf1.calls.filter((path) => path.startsWith('/car_data'));
  assert.strictEqual(carDataCalls.length, 1);
  assert.match(carDataCalls[0], /^\/car_data\?session_key=9839&driver_number=1&date>=2025-12-07T13:04:48\.500Z&date<=2025-12-07T13:06:20\.500Z$/);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.time, 89);
  assert.ok(Math.abs(a.length - (200 / 3.6) * 89) < 1);

  await telemetry.lap(2025, 'yas_marina', 'race', 1, 2);
  assert.strictEqual(openf1.calls.filter((path) => path.startsWith('/car_data')).length, 1, 'then it comes from the cache');
  await assert.rejects(telemetry.lap(2025, 'yas_marina', 'race', 1, 9), NotFound);
});

test('sessions that are running or just ended are not asked for, and a long queue turns new work away', async () => {
  const quiet = { warn() {} };
  const recent = createTelemetry({ store: fakeStore(), openf1: fakeOpenf1(), multiviewer, now: () => NOW, log: quiet });
  await assert.rejects(recent.session(2025, 'late', 'race'), NotYet);
  await assert.rejects(recent.session(2025, 'nowhere', 'race'), NotFound);
  await assert.rejects(recent.session(2022, 'yas_marina', 'race'), NotFound);

  const busy = fakeOpenf1({ pending: 30 });
  const crowded = createTelemetry({ store: fakeStore(), openf1: busy, multiviewer, now: () => NOW, log: quiet });
  await assert.rejects(crowded.session(2025, 'yas_marina', 'race'), Busy);
  assert.strictEqual(busy.calls.length, 0);
});

// ---------- the API ----------

async function request(router, path) {
  const app = express();
  app.set('trust proxy', true);
  app.use('/api', router);
  const server = app.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`);
    return { status: response.status, body: await response.json(), headers: response.headers };
  } finally {
    server.close();
  }
}

test('the API answers bad addresses with 404 and maps the service errors', async () => {
  const telemetry = {
    session: async (season, weekend) => {
      if (weekend === 'busy') throw new Busy('busy', 40);
      if (weekend === 'soon') throw new NotYet('later');
      return { settled: true, laps: [] };
    },
    lap: async () => ({ t: [0] })
  };
  const router = telemetryRouter({ telemetry, seasons: async () => null, now: () => NOW });
  assert.strictEqual((await request(router, '/api/telemetry/2025/yas_marina/fp9')).status, 404);
  assert.strictEqual((await request(router, '/api/telemetry/1999/yas_marina/race')).status, 404);
  assert.strictEqual((await request(router, '/api/telemetry/2025/yas_marina/race/lap/x/1')).status, 404);
  const ok = await request(router, '/api/telemetry/2025/yas_marina/race');
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.headers.get('cache-control'), 'public, max-age=3600');
  const busy = await request(router, '/api/telemetry/2025/busy/race');
  assert.strictEqual(busy.status, 503);
  assert.strictEqual(busy.body.code, 'busy');
  assert.strictEqual(busy.headers.get('retry-after'), '40');
  assert.strictEqual((await request(router, '/api/telemetry/2025/soon/race')).body.code, 'not-yet');
  assert.strictEqual((await request(router, '/api/telemetry/season/2025')).status, 404);
  assert.strictEqual((await request(router, '/api/telemetry/2025/yas_marina/race/lap/1/7')).status, 200);
});

test('the circuit answer gives the Live page its pit stop costs', async () => {
  const asked = [];
  const telemetry = {
    circuit: async (key, season) => {
      asked.push([key, season]);
      return key === 14 ? { pitLoss: { normal: 21.8, sc: 14.2, vsc: 15.1 }, corners: [{ number: 1, letter: null, share: 0.1 }] } : null;
    }
  };
  const router = telemetryRouter({ telemetry, now: () => NOW });
  const known = await request(router, '/api/telemetry/circuit/14?season=2024');
  assert.strictEqual(known.status, 200);
  assert.deepStrictEqual(known.body.pitLoss, { normal: 21.8, sc: 14.2, vsc: 15.1 });
  assert.strictEqual(known.headers.get('cache-control'), 'public, max-age=86400');
  const unknown = await request(router, '/api/telemetry/circuit/999');
  assert.strictEqual(unknown.body.pitLoss, null);
  assert.deepStrictEqual(asked, [[14, 2024], [999, 2026]], 'the season defaults to this year');
  assert.strictEqual((await request(router, '/api/telemetry/circuit/abc')).status, 404);
  assert.strictEqual((await request(router, '/api/telemetry/circuit/14?season=1999')).status, 404);
});

test('a circuit MultiViewer does not know is not asked again for hours', async () => {
  let clock = NOW;
  let calls = 0;
  const telemetry = createTelemetry({
    store: fakeStore(),
    openf1: fakeOpenf1(),
    multiviewer: async () => {
      calls += 1;
      return null;
    },
    now: () => clock,
    log: { warn() {} }
  });
  assert.strictEqual(await telemetry.circuit(999, 2025), null);
  assert.strictEqual(calls, 2, 'this season and the one before');
  assert.strictEqual(await telemetry.circuit(999, 2025), null);
  assert.strictEqual(calls, 2);
  clock += 7 * 60 * 60 * 1000;
  await telemetry.circuit(999, 2025);
  assert.strictEqual(calls, 4);
});

test('one visitor can start only so many downloads in ten minutes, and stored answers do not count', async () => {
  const stored = new Set(['2025/yas_marina/race']);
  // A stand-in service: stored sessions answer at once, the rest ask the gate as a download would.
  const telemetry = {
    session: async (season, weekend, session, { gate }) => {
      if (!stored.has(`${season}/${weekend}/${session}`) && !gate()) throw new Limited('Too many downloads');
      return { settled: true };
    },
    lap: async () => ({})
  };
  const router = telemetryRouter({ telemetry, now: () => NOW });
  const app = express();
  app.use('/api', router);
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/telemetry/2025`;
    const statuses = [];
    for (let index = 0; index < 61; index += 1) statuses.push((await fetch(`${base}/abu_dhabi/race`)).status);
    assert.strictEqual(statuses.filter((status) => status === 200).length, 60);
    const refused = await fetch(`${base}/abu_dhabi/race`);
    assert.strictEqual(refused.status, 429);
    assert.strictEqual((await refused.json()).code, 'limit');
    assert.strictEqual(refused.headers.get('retry-after'), '120');
    assert.strictEqual((await fetch(`${base}/yas_marina/race`)).status, 200, 'a stored session is still served');
  } finally {
    server.close();
  }
});

test('the gate is asked only when a download has to start', async () => {
  const store = fakeStore();
  const openf1 = fakeOpenf1();
  const telemetry = createTelemetry({ store, openf1, multiviewer, now: () => NOW, log: { warn() {} } });
  let asked = 0;
  const gate = () => {
    asked += 1;
    return asked <= 2;
  };
  await telemetry.session(2025, 'yas_marina', 'race', { gate });
  assert.strictEqual(asked, 1, 'the session download asked once');
  await telemetry.session(2025, 'yas_marina', 'race', { gate });
  assert.strictEqual(asked, 1, 'the stored session did not ask');
  await telemetry.lap(2025, 'yas_marina', 'race', 1, 2, { gate });
  assert.strictEqual(asked, 2);
  await telemetry.lap(2025, 'yas_marina', 'race', 1, 2, { gate });
  assert.strictEqual(asked, 2, 'the stored lap did not ask');
  await assert.rejects(telemetry.lap(2025, 'yas_marina', 'race', 1, 1, { gate }), Limited);
  assert.strictEqual(openf1.calls.filter((path) => path.startsWith('/car_data')).length, 1, 'the refused lap was not downloaded');
});
