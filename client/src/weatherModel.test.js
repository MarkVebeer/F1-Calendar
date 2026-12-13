import { test } from 'bun:test'
import assert from 'node:assert'
import { conditionsAt, lapConditions, rainText, weatherFacts } from './weatherModel'

const DRY = { start: '2026-12-06T13:00:00.000Z', air: { min: 25, max: 27 }, track: { min: 28, max: 33 }, humidity: { min: 64, max: 71 }, windMax: 12, rain: null }

test('a session line says dry or when it rained, then the temperatures and the wind', () => {
  assert.deepStrictEqual(weatherFacts(DRY), {
    wet: false,
    condition: 'Dry',
    facts: [
      { key: 'air', label: 'Air', value: '25–27 °C' },
      { key: 'track', label: 'Track', value: '28–33 °C' },
      { key: 'wind', label: 'Wind', value: 'up to 12 km/h' }
    ]
  })
  // A temperature that held steady is one figure; a reading the station never gave is left out.
  const steady = weatherFacts({ ...DRY, air: { min: 25, max: 25 }, track: null, windMax: null })
  assert.deepStrictEqual(steady.facts, [{ key: 'air', label: 'Air', value: '25 °C' }])

  assert.strictEqual(rainText({ minutes: 87, from: 0, to: 105 }), 'Rain for 87 min from the start')
  assert.strictEqual(rainText({ minutes: 16, from: 48, to: 63 }), 'Rain for 16 min, starting 48 min in')
  assert.strictEqual(weatherFacts({ ...DRY, rain: { minutes: 6, from: 20, to: 25 } }).wet, true)
})

test('no weather, or none worth a line, shows nothing', () => {
  assert.strictEqual(weatherFacts(null), null)
  assert.strictEqual(weatherFacts({ start: DRY.start, air: null, track: null, windMax: null, rain: null }), null)
})

test('a lap gets the reading nearest its halfway point', () => {
  const weather = { ...DRY, rain: { minutes: 3, from: 41, to: 43 }, series: [[0, 25.1, 33, 0], [1, 25.2, 32.9, 0], [40, 26, null, 0], [42, 26.1, 30.5, 1]] }
  // Started 39 min 10 s in, a 1:40 lap: halfway is exactly 40 min. The track reading missed there comes from the
  // next one, two minutes on.
  assert.deepStrictEqual(lapConditions(weather, DRY.start, { start: 2350, time: 100 }), { air: 26, track: 30.5, rain: false })
  assert.deepStrictEqual(conditionsAt(weather, Date.parse(DRY.start) + 42.4 * 60000), { air: 26.1, track: 30.5, rain: true })
  // Too far from any reading: nothing rather than a guess.
  assert.strictEqual(conditionsAt(weather, Date.parse(DRY.start) + 20 * 60000), null)
  assert.strictEqual(lapConditions({ ...DRY }, DRY.start, { start: 60, time: 90 }), null)

  // A stray rain reading in a dry session does not make a lap wet.
  const dry = { ...DRY, series: [[5, 25, 33, 1]] }
  assert.strictEqual(conditionsAt(dry, Date.parse(DRY.start) + 5 * 60000).rain, false)
})
