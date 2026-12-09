import { expect, test } from 'bun:test'
import { applyPatch, playQueue, estimatedProgress, rotatePoint, fitPath, lapAhead, pathPoint, carState, clockRemainingMs, compound, formatAge, formatClock, gapText, intervalText, liveFreshness, pitStops, progressLine, stintText, strategyLaps } from './liveModel'

const live = {
  status: 'live',
  seq: 4,
  view: { track: { flag: 'green' }, order: ['1', '2'], cars: { 1: { number: '1', gap: null }, 2: { number: '2', gap: '+1.0' } } }
}

test('a patch that follows the view is merged in; a gap in the sequence is refused', () => {
  const next = applyPatch(live, { seq: 5, updatedAt: 't', track: { flag: 'sc' }, cars: { 2: { number: '2', gap: '+0.4' } } })
  expect(next.seq).toBe(5)
  expect(next.view.track.flag).toBe('sc')
  expect(next.view.cars['2'].gap).toBe('+0.4')
  expect(next.view.cars['1']).toBe(live.view.cars['1'])
  expect(applyPatch(live, { seq: 7 })).toBeNull()
  expect(applyPatch({ seq: 0, view: null }, { seq: 1 })).toBeNull()
})

test('the session clock counts down from what the feed last said while it runs', () => {
  const clock = { at: '2026-12-06T13:00:00Z', remainingMs: 60_000, running: true }
  expect(clockRemainingMs(clock, Date.parse('2026-12-06T13:00:15Z'))).toBe(45_000)
  expect(clockRemainingMs({ ...clock, running: false }, Date.parse('2026-12-06T13:00:15Z'))).toBe(60_000)
  expect(clockRemainingMs(clock, Date.parse('2026-12-06T14:00:00Z'))).toBe(0)
  expect(formatClock(3_725_000)).toBe('1:02:05')
  expect(formatClock(65_000)).toBe('01:05')
})

test('gaps read as the timing tower writes them', () => {
  expect(gapText({ gap: 'LAP 58' }, 1)).toBe('Leader')
  expect(gapText({ gap: null }, 1)).toBe('Leader')
  expect(gapText({ gap: '+8.790' }, 4)).toBe('+8.790')
  expect(gapText({ gap: '1L' }, 18)).toBe('+1 lap')
  expect(gapText({ gap: '2 L' }, 19)).toBe('+2 laps')
  expect(intervalText({ interval: '+0.643' }, 3)).toBe('+0.643')
  expect(intervalText({ interval: 'LAP 58' }, 1)).toBe('')
})

test('tyres, states and the heading figure', () => {
  expect(compound({ compound: 'MEDIUM' })).toEqual({ key: 'medium', letter: 'M', name: 'Medium' })
  expect(compound({ compound: 'UNKNOWN' })).toBeNull()
  expect(carState({ retired: true, inPit: true }, 'race')).toEqual({ key: 'out', label: 'Out' })
  expect(carState({ knockedOut: true }, 'race')).toBeNull()
  expect(carState({ knockedOut: true }, 'qualifying').key).toBe('knocked')
  expect(progressLine({ session: { kind: 'race' }, lap: { current: 12, total: 58 } }, 0)).toEqual({ label: 'Lap', value: '12 / 58' })
  expect(progressLine({ session: { kind: 'qualifying' }, part: 2, clock: { remainingMs: 300_000, running: false } }, 0))
    .toEqual({ label: 'Q2 · Remaining', value: '05:00' })
})

test('pit stops come from where one stint ends and the next begins, newest first', () => {
  const view = {
    session: { kind: 'race' },
    lap: { current: 40, total: 58 },
    order: ['3', '81'],
    cars: {
      3: { number: '3', stints: [{ compound: 'SOFT', fresh: false, laps: 14, fromLap: 1, toLap: 14 }, { compound: 'MEDIUM', fresh: true, laps: 20, fromLap: 15, toLap: 34 }, { compound: 'SOFT', fresh: true, laps: 6, fromLap: 35, toLap: 40 }] },
      81: { number: '81', stints: [{ compound: 'SOFT', fresh: false, laps: 34, fromLap: 1, toLap: 34 }, { compound: 'MEDIUM', fresh: true, laps: 6, fromLap: 35, toLap: 40 }] }
    }
  }
  expect(pitStops(view).map((stop) => [stop.car.number, stop.lap, stop.from.letter, stop.to.letter, stop.stop])).toEqual([
    ['3', 34, 'M', 'S', 2],
    ['81', 34, 'S', 'M', 1],
    ['3', 14, 'S', 'M', 1]
  ])
  expect(strategyLaps(view)).toBe(58)
  expect(strategyLaps({ ...view, session: { kind: 'practice' } })).toBe(40)
  expect(stintText(view.cars[3].stints[0])).toBe('Soft laps 1–14 (used set)')
  expect(stintText({ compound: 'HARD', fresh: true, laps: 1, fromLap: 41, toLap: 41 })).toBe('Hard lap 41')
})

test('freshness: the page says when updates are delayed or lost, and only then', () => {
  const nowMs = Date.parse('2026-12-06T13:10:00Z')
  const healthy = { connected: true, at: '2026-12-06T13:09:58Z', lastFeedAt: '2026-12-06T13:09:57Z', receivedAt: nowMs - 2000 }
  const base = { connection: 'open', lastEventAt: nowMs - 2000, health: healthy, nowMs, running: true }
  expect(liveFreshness(base).level).toBe('ok')

  expect(liveFreshness({ ...base, connection: 'reconnecting' })).toMatchObject({ level: 'lost', title: 'Live updates interrupted' })
  expect(liveFreshness({ ...base, lastEventAt: nowMs - 25_000 }).detail).toContain('25 s')
  expect(liveFreshness({ ...base, health: { ...healthy, connected: false } }).title).toBe('Live timing feed lost')

  // The feed's age is the server's own measure plus the time since that report reached the page.
  const quiet = { ...healthy, lastFeedAt: '2026-12-06T13:09:25Z' }
  expect(liveFreshness({ ...base, health: quiet })).toMatchObject({ level: 'delayed', detail: 'The last timing data arrived 35 s ago.' })
  expect(liveFreshness({ ...base, health: { ...healthy, lastFeedAt: '2026-12-06T13:08:00Z' } })).toMatchObject({ level: 'lost', title: 'No live timing data' })

  // A quiet feed outside a running session (before the start, after the flag) is no cause for alarm.
  expect(liveFreshness({ ...base, health: quiet, running: false }).level).toBe('ok')
  expect(formatAge(125_000)).toBe('2 min')
})

test('estimated map: a car moves on from its last timing point at its pace, but not past the next point but one', () => {
  const car = { p: 0.9, at: 1_000_000, lapMs: 100_000, until: 0.05 }
  expect(estimatedProgress(car, 1_000_000)).toBeCloseTo(0.9)
  expect(estimatedProgress(car, 1_005_000)).toBeCloseTo(0.95)
  // Across the line, and held at `until` when the next timing is late.
  expect(estimatedProgress(car, 1_012_000)).toBeCloseTo(0.02)
  expect(estimatedProgress(car, 1_040_000)).toBeCloseTo(0.05)
  expect(lapAhead(0.95, 0.05)).toBeCloseTo(0.1)

  const square = [[0, 0], [10, 0], [10, 10], [0, 10]]
  expect(pathPoint(square, 0.125)).toEqual([5, 0])
  expect(pathPoint(square, 0.875)).toEqual([0, 5])
  const fitted = fitPath(square, 120, 10)
  expect(fitted).toMatchObject({ width: 120, height: 120 })
  expect(fitted.project([5, 5])).toEqual([60, 60])
  expect(rotatePoint([10, 0], 90).map((value) => Math.round(value))).toEqual([0, 10])
  // North up: the path's top edge (largest y) is drawn at the top.
  expect(fitted.points[2]).toEqual([110, 10])
})

test('playing behind: events are shown once their time comes, in order, and a missed one starts over', () => {
  const view = { cars: {}, order: [], track: { flag: 'green' } }
  const snapshot = { at: 1000, seq: 5, status: 'live', view }
  const patch = (seq, at, flag) => ({ event: 'patch', data: { seq, at, updatedAt: 'x', track: { flag } } })
  const queue = [{ event: 'snapshot', data: snapshot }, patch(6, 2000, 'sc'), patch(7, 3000, 'green')]

  // Nothing shown yet: the snapshot at once, the patches when due.
  let played = playQueue(null, queue, 500)
  expect(played.live.seq).toBe(5)
  expect(played.queue).toHaveLength(2)
  played = playQueue(played.live, played.queue, 2500)
  expect(played.live).toMatchObject({ seq: 6, at: 2000, view: { track: { flag: 'sc' } } })
  expect(played.live.view.at).toBeUndefined()
  played = playQueue(played.live, played.queue, 9999)
  expect(played).toMatchObject({ live: { seq: 7 }, queue: [], gap: false })

  // A gap in seq: start over.
  expect(playQueue(played.live, [patch(9, 4000, 'red')], 9999).gap).toBe(true)
})
