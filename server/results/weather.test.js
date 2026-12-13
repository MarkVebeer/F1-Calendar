const { test } = require('bun:test');
const assert = require('node:assert');
const { summarizeWeather, bySession, withoutSeries } = require('./weather');

const START = '2026-05-24T13:00:00Z';
const END = '2026-05-24T14:00:00Z';
// A reading a minute from `from` to `to` minutes after the start; `change` adjusts each one.
function readings(from, to, change = () => ({})) {
  const rows = [];
  for (let minute = from; minute <= to; minute += 1) {
    rows.push({
      session_key: 9000, date: new Date(Date.parse(START) + minute * 60000 + 3500).toISOString().replace('Z', '+00:00'),
      air_temperature: 21.4, track_temperature: 33.2, humidity: 61, wind_speed: 2.5, rainfall: 0, ...change(minute)
    });
  }
  return rows;
}

test('a session is summed up from its own readings, a reading a minute', () => {
  const summary = summarizeWeather(readings(-15, 69, (minute) => ({ track_temperature: 30 + minute / 10 })), { start: START, end: END });
  // From the start on: the quarter of an hour before it is the pit lane opening, not the session.
  assert.deepStrictEqual(summary.series.map((point) => point[0]), Array.from({ length: 70 }, (_, minute) => minute));
  assert.deepStrictEqual(withoutSeries(summary), {
    start: '2026-05-24T13:00:00.000Z',
    air: { min: 21, max: 21 },
    track: { min: 30, max: 37 },
    humidity: { min: 61, max: 61 },
    windMax: 9,
    rain: null
  });
  assert.deepStrictEqual(summary.series[5], [5, 21.4, 30.5, 0]);
});

test('a session that runs over keeps its readings to the end', () => {
  // An hour of qualifying that red flags stretched to an hour and three quarters.
  const summary = summarizeWeather(readings(-15, 110, (minute) => ({ rainfall: minute >= 0 && minute <= 104 ? 1 : 0 })), { start: START, end: END });
  assert.deepStrictEqual(summary.rain, { minutes: 105, from: 0, to: 104 });
  assert.strictEqual(summary.series.at(-1)[0], 110);
  // Readings far past any overrun are not this session's.
  assert.strictEqual(summarizeWeather(readings(200, 260), { start: START, end: END }), null);
});

test('a temperature the station missed is left out, not read as 0 °C', () => {
  const summary = summarizeWeather(readings(0, 60, (minute) => (minute % 10 === 0 ? { air_temperature: 0, track_temperature: 0 } : {})), { start: START, end: END });
  assert.deepStrictEqual([summary.air, summary.track], [{ min: 21, max: 21 }, { min: 33, max: 33 }]);
  assert.deepStrictEqual(summary.series[10], [10, null, null, 0]);

  const blank = summarizeWeather(readings(0, 60, () => ({ air_temperature: 0, humidity: null, wind_speed: undefined })), { start: START, end: END });
  assert.deepStrictEqual([blank.air, blank.humidity, blank.windMax], [null, null, null]);
});

test('rain needs three readings; one or two are the station, not the sky', () => {
  const twice = summarizeWeather(readings(0, 60, (minute) => ({ rainfall: minute === 12 || minute === 40 ? 1 : 0 })), { start: START, end: END });
  assert.strictEqual(twice.rain, null);
  // The readings still say so, for the moment they were taken.
  assert.strictEqual(twice.series[12][3], 1);

  const shower = summarizeWeather(readings(0, 60, (minute) => ({ rainfall: minute >= 31 && minute <= 44 ? 1 : 0 })), { start: START, end: END });
  assert.deepStrictEqual(shower.rain, { minutes: 14, from: 31, to: 44 });
});

test('too few readings, or no times to place them, say nothing', () => {
  assert.strictEqual(summarizeWeather(readings(0, 3), { start: START, end: END }), null);
  assert.strictEqual(summarizeWeather(readings(-20, -1), { start: START, end: END }), null);
  assert.strictEqual(summarizeWeather(readings(0, 60), { start: 'soon', end: END }), null);
  assert.strictEqual(summarizeWeather(null, { start: START, end: END }), null);
  assert.strictEqual(withoutSeries(null), null);
});

test('a meeting\'s readings are split by session', () => {
  const split = bySession([{ session_key: 1, date: 'a' }, { session_key: 2, date: 'b' }, { session_key: 1, date: 'c' }, { date: 'd' }, null]);
  assert.deepStrictEqual([...split.keys()], [1, 2]);
  assert.deepStrictEqual(split.get(1).map((row) => row.date), ['a', 'c']);
});
