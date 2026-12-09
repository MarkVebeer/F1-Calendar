const { test, expect } = require('bun:test');
const { applyChange, fromSnapshot } = require('./merge');
const { buildView, diffViews, sessionStartUtc } = require('./view');
const { createLiveService } = require('./service');
const { connectFeed, SEPARATOR } = require('./feed');

// Shaped like the feed's answers, with made-up content.
function snapshot() {
  return {
    SessionInfo: {
      Meeting: { Name: 'Test Grand Prix', Circuit: { Key: 70, ShortName: 'Test Circuit' }, Country: { Name: 'Testland' } },
      Key: 1, Type: 'Race', Name: 'Race', StartDate: '2026-12-06T17:00:00', GmtOffset: '04:00:00', _kf: true
    },
    SessionStatus: { Status: 'Started' },
    TrackStatus: { Status: '1', Message: 'AllClear' },
    LapCount: { CurrentLap: 10, TotalLaps: 58 },
    ExtrapolatedClock: { Utc: '2026-12-06T13:20:00Z', Remaining: '01:40:00', Extrapolating: true },
    WeatherData: { AirTemp: '25.4', TrackTemp: '28.8', Humidity: '71', Rainfall: '0', WindSpeed: '1.3', WindDirection: '157' },
    DriverList: {
      1: { RacingNumber: '1', Tla: 'AAA', FirstName: 'Ann', LastName: 'Able', TeamName: 'Team A', TeamColour: 'FF8000', Line: 2 },
      2: { RacingNumber: '2', Tla: 'BBB', FirstName: 'Bo', LastName: 'Baker', TeamName: 'Team B', TeamColour: 'nonsense', Line: 1 }
    },
    TimingData: {
      Lines: {
        1: { Position: '2', GapToLeader: '+1.500', IntervalToPositionAhead: { Value: '+1.500' }, NumberOfLaps: 10, NumberOfPitStops: 0,
          LastLapTime: { Value: '1:30.000', PersonalFastest: true, OverallFastest: false }, BestLapTime: { Value: '1:29.900' },
          Sectors: [{ Value: '18.0' }, { Value: '37.0', OverallFastest: true }, { Value: '35.0' }] },
        2: { Position: '1', GapToLeader: 'LAP 10', IntervalToPositionAhead: { Value: 'LAP 10' }, NumberOfLaps: 10, NumberOfPitStops: 1, InPit: false }
      }
    },
    TimingAppData: {
      Lines: {
        1: { GridPos: '3', Stints: [{ Compound: 'MEDIUM', New: 'true', TotalLaps: 10 }] },
        2: { GridPos: '1', Stints: [{ Compound: 'SOFT', New: 'true', TotalLaps: 4 }, { Compound: 'HARD', New: 'false', TotalLaps: 9 }] }
      }
    },
    RaceControlMessages: { Messages: [{ Utc: '2026-12-06T13:01:00', Lap: 1, Category: 'Flag', Flag: 'GREEN', Message: 'GREEN LIGHT - PIT EXIT OPEN' }] }
  };
}

test('changes merge key by key, arrays by index, with _deleted and _kf handled', () => {
  let state = fromSnapshot(snapshot());
  expect(state.SessionInfo._kf).toBeUndefined();

  state = applyChange(state, 'TimingData', { Lines: { 1: { Sectors: { 1: { Value: '36.5' } }, LastLapTime: { Value: '1:29.500' } } } });
  expect(state.TimingData.Lines[1].Sectors.map((sector) => sector.Value)).toEqual(['18.0', '36.5', '35.0']);
  expect(state.TimingData.Lines[1].Sectors[1].OverallFastest).toBe(true);
  expect(state.TimingData.Lines[1].LastLapTime).toEqual({ Value: '1:29.500', PersonalFastest: true, OverallFastest: false });

  // A new race control message arrives as the next index of the array.
  state = applyChange(state, 'RaceControlMessages', { Messages: { 1: { Utc: '2026-12-06T13:05:00', Message: 'YELLOW IN SECTOR 2' } } });
  expect(state.RaceControlMessages.Messages).toHaveLength(2);

  // A real array replaces the old one.
  state = applyChange(state, 'TimingAppData', { Lines: { 1: { Stints: [{ Compound: 'HARD' }] } } });
  expect(state.TimingAppData.Lines[1].Stints).toEqual([{ Compound: 'HARD' }]);

  state = applyChange(state, 'DriverList', { _deleted: ['2'] });
  expect(Object.keys(state.DriverList)).toEqual(['1']);
});

test('the view lists cars in running order with tyres, laps and flags', () => {
  const view = buildView(fromSnapshot(snapshot()));
  expect(view.session).toMatchObject({ name: 'Race', kind: 'race', meeting: 'Test Grand Prix', circuitKey: 70, startsAt: '2026-12-06T13:00:00.000Z' });
  expect(view.status).toBe('running');
  expect(view.track).toMatchObject({ flag: 'green' });
  expect(view.lap).toEqual({ current: 10, total: 58 });
  expect(view.clock).toEqual({ at: '2026-12-06T13:20:00Z', remainingMs: 100 * 60 * 1000, running: true });
  expect(view.weather).toMatchObject({ airC: 25.4, rain: false });
  expect(view.order).toEqual(['2', '1']);

  const [leader, second] = view.order.map((number) => view.cars[number]);
  expect(leader).toMatchObject({ code: 'BBB', colour: null, pits: 1, grid: 1, tyre: { compound: 'HARD', laps: 9, fresh: false, stint: 2 } });
  expect(second).toMatchObject({ code: 'AAA', colour: 'FF8000', gap: '+1.500', bestLap: '1:29.900', grid: 3 });
  expect(second.lastLap).toEqual({ value: '1:30.000', personal: true, overall: false });
  expect(second.sectors[1]).toEqual({ value: '37.0', personal: false, overall: true });
  expect(view.raceControl[0]).toMatchObject({ at: '2026-12-06T13:01:00.000Z', flag: 'GREEN' });
});

test('stints run on from each other, counting only the laps of this stint on a used set', () => {
  const state = fromSnapshot({
    TimingData: { Lines: { 3: { Position: '1' } } },
    TimingAppData: {
      Lines: {
        3: { Stints: [
          { Compound: 'SOFT', New: 'false', TotalLaps: 17, StartLaps: 3 },
          { Compound: 'MEDIUM', New: 'true', TotalLaps: 20, StartLaps: 0 },
          { Compound: 'UNKNOWN', New: 'true', TotalLaps: 4 }
        ] }
      }
    }
  });
  expect(buildView(state).cars[3].stints).toEqual([
    { compound: 'SOFT', fresh: false, laps: 14, fromLap: 1, toLap: 14, ageAtStart: 3 },
    { compound: 'MEDIUM', fresh: true, laps: 20, fromLap: 15, toLap: 34, ageAtStart: 0 },
    { compound: null, fresh: true, laps: 4, fromLap: 35, toLap: 38, ageAtStart: 0 }
  ]);
});

test('qualifying reads gaps and best laps from the running part', () => {
  const state = fromSnapshot({
    SessionInfo: { Type: 'Qualifying', Name: 'Qualifying' },
    TimingData: {
      SessionPart: 2,
      Lines: { 7: { Position: '1', KnockedOut: false, Stats: [{ TimeDiffToFastest: '+0.3' }, { TimeDiffToFastest: '+0.1', TimeDifftoPositionAhead: '+0.1' }], BestLapTimes: [{ Value: '1:30.0' }, { Value: '1:29.5' }] } }
    }
  });
  const view = buildView(state);
  expect(view.part).toBe(2);
  expect(view.cars[7]).toMatchObject({ gap: '+0.1', interval: '+0.1', bestLap: '1:29.5' });
});

test('a diff holds only the fields and cars that changed', () => {
  const before = buildView(fromSnapshot(snapshot()));
  expect(diffViews(before, before)).toBeNull();
  const after = buildView(applyChange(fromSnapshot(snapshot()), 'TimingData', { Lines: { 1: { GapToLeader: '+1.200' } } }));
  const patch = diffViews(before, after);
  expect(Object.keys(patch)).toEqual(['cars']);
  expect(Object.keys(patch.cars)).toEqual(['1']);
  expect(patch.cars[1].gap).toBe('+1.200');
});

test('session start times turn the local time into UTC', () => {
  expect(sessionStartUtc({ StartDate: '2026-06-14T14:00:00', GmtOffset: '-04:00:00' })).toBe('2026-06-14T18:00:00.000Z');
  expect(sessionStartUtc({})).toBeNull();
});

// ---------- the service ----------

function fakeTimers() {
  return { setTimer: () => 0, clearTimer: () => {}, setEvery: () => ({}), clearEvery: () => {} };
}

const RACE = { name: 'Race', meeting: 'Test Grand Prix', type: 'race', startsAt: '2026-12-06T13:00:00.000Z', endsAt: '2026-12-06T15:00:00.000Z' };

function setup({ current = RACE } = {}) {
  let nowMs = Date.parse('2026-12-06T13:20:00Z');
  const sources = [];
  const calendar = { current, next: null };
  const service = createLiveService({
    ...fakeTimers(),
    now: () => nowMs,
    findSessions: async () => calendar,
    openSource: (handlers) => {
      const source = { handlers, closed: false, close() { this.closed = true; } };
      sources.push(source);
      return source;
    }
  });
  // Page changes and health reports, kept apart: health arrives on its own clock.
  const events = [];
  const health = [];
  service.subscribe((event, data) => (event === 'health' ? health : events).push([event, data]));
  return { service, sources, events, health, calendar, advance: (ms) => { nowMs += ms; } };
}

test('outside a session the service is idle and connects to nothing', async () => {
  const { service, sources } = setup({ current: null });
  await service.check();
  expect(sources).toHaveLength(0);
  expect(service.snapshot().status).toBe('idle');
});

test('in a session it connects once, shows the feed and sends only changes', async () => {
  const { service, sources, events } = setup();
  await service.check();
  await service.check();
  expect(sources).toHaveLength(1);
  expect(service.snapshot().status).toBe('connecting');

  sources[0].handlers.onSnapshot(snapshot());
  service.broadcast();
  const [event, first] = events.at(-1);
  expect(event).toBe('snapshot');
  expect(first.status).toBe('live');
  expect(first.view.order).toEqual(['2', '1']);

  sources[0].handlers.onChange('TrackStatus', { Status: '4', Message: 'SCDeployed' }, '2026-12-06T13:21:00Z');
  service.broadcast();
  const [patchEvent, patch] = events.at(-1);
  expect(patchEvent).toBe('patch');
  expect(patch.seq).toBe(first.seq + 1);
  expect(patch.track).toMatchObject({ flag: 'sc', label: 'Safety Car' });
  expect(patch.cars).toBeUndefined();

  // Nothing new, nothing sent.
  const count = events.length;
  service.broadcast();
  expect(events).toHaveLength(count);
});

test('the last session still on the feed is not shown as this one', async () => {
  const { service, sources } = setup();
  await service.check();
  const old = snapshot();
  old.SessionInfo.StartDate = '2026-12-05T17:00:00';
  sources[0].handlers.onSnapshot(old);
  service.broadcast();
  expect(service.snapshot()).toMatchObject({ status: 'waiting', view: null });
});

test('a dropped connection is reported and retried; the session ending disconnects', async () => {
  const { service, sources, calendar } = setup();
  await service.check();
  sources[0].handlers.onClose('connection closed (1006)');
  expect(service.snapshot().status).toBe('unavailable');

  calendar.current = null;
  sources[0].handlers.onSnapshot(snapshot()); // a late message from the dropped connection is ignored
  expect(service.snapshot().status).toBe('unavailable');
});

test('after the session window the service lets go once the feed says the session is over', async () => {
  const { service, sources, calendar, advance } = setup();
  await service.check();
  sources[0].handlers.onSnapshot(snapshot());
  calendar.current = null;
  advance(60 * 1000);
  await service.check();
  // Not finished on the feed yet: it stays.
  expect(sources[0].closed).toBe(false);
  sources[0].handlers.onChange('SessionStatus', { Status: 'Finalised' });
  await service.check();
  expect(sources[0].closed).toBe(true);
  expect(service.snapshot().status).toBe('idle');
});

// ---------- the feed client ----------

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    FakeSocket.last = this;
  }
  send(frame) { this.sent.push(frame); }
  close() { this.readyState = 3; }
}

test('the feed client subscribes and passes on the snapshot and the changes', () => {
  const got = [];
  const feed = connectFeed({
    url: 'wss://example.test/signalrcore',
    WebSocketImpl: FakeSocket,
    onSnapshot: (state) => got.push(['snapshot', state]),
    onChange: (topic, change) => got.push(['change', topic, change]),
    onClose: (reason) => got.push(['close', reason])
  });
  const socket = FakeSocket.last;
  socket.onopen();
  expect(socket.sent.map((frame) => JSON.parse(frame.slice(0, -1)))).toMatchObject([{ protocol: 'json' }, { type: 1, target: 'Subscribe' }]);
  expect(JSON.parse(socket.sent[1].slice(0, -1)).arguments[0]).not.toContain('Position.z');

  socket.onmessage({ data: `{}${SEPARATOR}{"type":3,"invocationId":"0","result":{"LapCount":{"CurrentLap":1}}}${SEPARATOR}` });
  socket.onmessage({ data: `{"type":1,"target":"feed","arguments":["LapCount",{"CurrentLap":2},"t"]}${SEPARATOR}{"type":6}${SEPARATOR}` });
  expect(got).toEqual([['snapshot', { LapCount: { CurrentLap: 1 } }], ['change', 'LapCount', { CurrentLap: 2 }]]);

  feed.close();
  expect(got.at(-1)).toEqual(['close', 'closed']);
  socket.onclose({ code: 1000 });
  expect(got.filter(([kind]) => kind === 'close')).toHaveLength(1);
});

test('health reports say whether the feed is connected and when it last spoke, every 5 s and on a change', async () => {
  const { service, sources, health, advance } = setup();
  await service.check();
  expect(service.snapshot().health).toMatchObject({ connected: false, lastFeedAt: null });

  sources[0].handlers.onSnapshot(snapshot());
  service.broadcast();
  expect(health.at(-1)[1]).toEqual({ connected: true, lastFeedAt: '2026-12-06T13:20:00.000Z', at: '2026-12-06T13:20:00.000Z' });

  // Only a heartbeat: the page does not change, but the feed is known to be alive.
  advance(3000);
  sources[0].handlers.onChange('Heartbeat', { Utc: '2026-12-06T13:20:03Z' });
  const reports = health.length;
  service.broadcast();
  expect(health).toHaveLength(reports);
  advance(2000);
  service.broadcast();
  expect(health.at(-1)[1]).toMatchObject({ connected: true, lastFeedAt: '2026-12-06T13:20:03.000Z', at: '2026-12-06T13:20:05.000Z' });

  // A dropped connection is reported at once.
  sources[0].handlers.onClose('connection closed (1006)');
  service.broadcast();
  expect(health.at(-1)[1].connected).toBe(false);
});

test('estimated map: cars are placed at the timing points they pass, with their pace and how far they may run on', () => {
  const { createEstimator, lapLayout, lapMsOf } = require('./estimate');
  const tracks = { 70: { lapMs: 88000, sectors: [0.2, 0.6], segments: [2, 2, 4], points: [] } };
  const estimator = createEstimator({ tracks });
  let state = fromSnapshot({
    SessionInfo: { Meeting: { Circuit: { Key: 70 } } },
    TrackStatus: { Status: '1' },
    TimingData: { Lines: { 1: { BestLapTime: { Value: '1:28.000' }, Sectors: [{ Segments: [{ Status: 0 }, { Status: 0 }] }, { Segments: [{ Status: 0 }, { Status: 0 }] }, { Segments: [{ Status: 0 }, { Status: 0 }, { Status: 0 }, { Status: 0 }] }] } } }
  });
  const see = (change, atMs) => {
    state = applyChange(state, 'TimingData', change);
    estimator.observe(state, change, atMs);
  };

  expect(lapLayout(tracks[70], state).points).toEqual([0, 0.1, 0.2, 0.4, 0.6, 0.7, 0.8, 0.9]);
  expect(lapMsOf('1:27.335')).toBe(87335);

  // The second mini-sector of sector 2 ends at 0.6.
  see({ Lines: { 1: { Sectors: { 1: { Segments: { 1: { Status: 2049 } } } } } } }, 1000);
  expect(estimator.describe(state)).toEqual({
    circuitKey: '70',
    mapped: true,
    cars: { 1: { p: 0.6, at: 1000, lapMs: 90640, until: 0.8, pit: false } }
  });

  // A repeat of a point already passed is ignored; the line resets the lap and gives the car its own pace.
  see({ Lines: { 1: { Sectors: { 1: { Value: '35.100' } } } } }, 2000);
  expect(estimator.describe(state).cars[1].at).toBe(1000);
  see({ Lines: { 1: { NumberOfLaps: 12, LastLapTime: { Value: '1:29.000' } } } }, 40000);
  expect(estimator.describe(state).cars[1]).toMatchObject({ p: 0, at: 40000, lapMs: 89000, until: 0.2 });

  // Behind the Safety Car the pace drops; in the pits the car is marked.
  state = applyChange(state, 'TrackStatus', { Status: '4' });
  see({ Lines: { 1: { InPit: true } } }, 41000);
  expect(estimator.describe(state).cars[1]).toMatchObject({ lapMs: Math.round(89000 * 1.4), pit: true });
});

test('a page playing behind starts from the page as it was then, with every change since', async () => {
  const { service, sources, events, advance } = setup();
  await service.check();
  sources[0].handlers.onSnapshot(snapshot());
  service.broadcast();
  const start = events.at(-1)[1];

  // A change of flag every 4 s for a minute.
  for (let step = 1; step <= 15; step += 1) {
    advance(4000);
    sources[0].handlers.onChange('TrackStatus', { Status: step % 2 ? '4' : '1' }, null);
    service.broadcast();
  }
  const live = service.snapshot();

  // 30 s behind: a full copy from shortly before then (copies are taken with a patch, 5 s or more apart;
  // here patches come every 4 s, so 8 s), and the patches after it, in order and unbroken.
  const { snapshot: then, events: since } = service.backlog(30 * 1000);
  expect(then.at).toBeLessThanOrEqual(live.at - 30 * 1000);
  expect(then.at).toBeGreaterThanOrEqual(live.at - 38 * 1000);
  expect(since.every(({ event }) => event === 'patch')).toBe(true);
  since.forEach(({ data }, index) => expect(data.seq).toBe(then.seq + index + 1));
  expect(since.at(-1).data.seq).toBe(live.seq);
  expect(since.at(-1).data.track.flag).toBe(live.view.track.flag);

  // Further back than kept: it starts from the oldest copy, here the very first snapshot ("connecting"),
  // and the live one follows as an event.
  const fromStart = service.backlog(10 * 60 * 1000);
  expect(fromStart.snapshot).toMatchObject({ seq: events[0][1].seq, status: 'connecting' });
  expect(fromStart.events[0]).toMatchObject({ event: 'snapshot', data: { seq: start.seq, status: 'live' } });
});

test('the header dot is on only while a session runs or is suspended', () => {
  const { onAir } = require('./api');
  const live = (status) => ({ status: 'live', view: { status, session: { meeting: 'Test Grand Prix', name: 'Race' } } });
  expect(onAir(live('running'))).toEqual({ on: true, session: 'Test Grand Prix · Race' });
  expect(onAir(live('suspended')).on).toBe(true);
  expect(onAir(live('waiting')).on).toBe(false);
  expect(onAir(live('finished'))).toEqual({ on: false, session: null });
  expect(onAir({ status: 'waiting', view: null }).on).toBe(false);
  expect(onAir(undefined).on).toBe(false);
});
