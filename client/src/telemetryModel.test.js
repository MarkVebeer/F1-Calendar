import { describe, expect, test } from 'bun:test'
import {
  bestLap,
  compareLaps,
  cornerFigures,
  crossings,
  lapOffset,
  decisiveCorners,
  defaultLaps,
  formatDelta,
  formatGap,
  formatLapTime,
  headToHead,
  indexSession,
  linearFit,
  neutralLaps,
  orderAt,
  parseTelemetryRoute,
  sessionPace,
  sessionTable,
  stintPace,
  stopNeutral,
  telemetryHash,
  timeAt,
  tyreOn,
  valueAt
} from './telemetryModel'
import { actualPlan, lossFor, paceModel, pitLosses, pitWindow, rejoin, simulate, strategyBoard } from './strategyModel'

// ---------- fixtures ----------

const lapRow = (number, lap, start, time, extra = {}) => ({
  number,
  lap,
  start,
  end: Number.isFinite(time) ? start + time : null,
  time,
  s1: Number.isFinite(time) ? 30 : null,
  s2: Number.isFinite(time) ? 30 : null,
  s3: Number.isFinite(time) ? time - 60 : null,
  i1: 280,
  i2: 290,
  st: 300 + number,
  out: false,
  in: false,
  deleted: false,
  neutral: null,
  part: null,
  ...extra
})

// Three cars over ten laps. Car 1 laps in 90 s and stops at the end of lap 5 (a 110 s out lap); car 2 laps in
// 91 s on one set of softs; car 3 laps in 92 s and retires after lap 7. Lap 8 runs under the Safety Car.
function raceFixture() {
  const laps = []
  let start = 0
  for (let lap = 1; lap <= 10; lap += 1) {
    const time = lap === 6 ? 110 : 90
    laps.push(lapRow(1, lap, start, time, { in: lap === 5, out: lap === 6, neutral: lap === 8 ? 'sc' : null }))
    start += time
  }
  for (let lap = 1; lap <= 10; lap += 1) laps.push(lapRow(2, lap, (lap - 1) * 91, 91, { neutral: lap === 8 ? 'sc' : null }))
  for (let lap = 1; lap <= 7; lap += 1) laps.push(lapRow(3, lap, (lap - 1) * 92, 92))
  return {
    session: { kind: 'race' },
    drivers: [1, 2, 3].map((number) => ({ number, code: `D${number}`, first: 'Driver', last: `Number ${number}`, team: null })),
    laps,
    stints: [
      { number: 1, stint: 1, compound: 'medium', from: 1, to: 5, age: 0 },
      { number: 1, stint: 2, compound: 'hard', from: 6, to: 10, age: 0 },
      { number: 2, stint: 1, compound: 'soft', from: 1, to: 10, age: 0 },
      { number: 3, stint: 1, compound: 'medium', from: 1, to: 7, age: 2 }
    ],
    pits: [{ number: 1, lap: 5, lane: 20, stop: 2.4 }],
    periods: [{ kind: 'sc', from: 640, to: 730 }]
  }
}

const LOSSES = { normal: 22, sc: 13, vsc: 15, typical: false }

// ---------- addresses ----------

describe('addresses', () => {
  test('a comparison keeps its laps, and the hash reads back the same', () => {
    const route = parseTelemetryRoute('#/2025/yas_marina/q/compare?laps=1.17,4.18,1.17,16.2,81.3')
    expect(route).toEqual({ season: 2025, weekend: 'yas_marina', session: 'q', view: 'compare', laps: [{ number: 1, lap: 17 }, { number: 4, lap: 18 }, { number: 16, lap: 2 }], drivers: [], lap: null, car: null })
    expect(telemetryHash(route)).toBe('#/2025/yas_marina/q/compare?laps=1.17,4.18,16.2')
  })

  test('strategy and session views keep their lap, car and drivers', () => {
    const route = parseTelemetryRoute('#/2024/interlagos/race/strategy?lap=31&car=4&drivers=4,1')
    expect(route.view).toBe('strategy')
    expect(route.lap).toBe(31)
    expect(route.car).toBe(4)
    expect(route.drivers).toEqual([4, 1])
    expect(telemetryHash(route)).toBe('#/2024/interlagos/race/strategy?drivers=4,1&lap=31&car=4')
  })

  test('the season view, and addresses that are not routes', () => {
    expect(parseTelemetryRoute('#/2025/season').view).toBe('season')
    expect(telemetryHash({ season: 2025, view: 'season' })).toBe('#/2025/season')
    expect(parseTelemetryRoute('#telemetry-main').season).toBe(null)
    expect(parseTelemetryRoute('#/2025/monza/fp9/compare').session).toBe(null)
    expect(parseTelemetryRoute('#/2025/monza/race/nonsense').view).toBe('compare')
  })
})

// ---------- text ----------

test('lap times, differences and gaps read as timing screens show them', () => {
  expect(formatLapTime(83.456)).toBe('1:23.456')
  expect(formatLapTime(59.1)).toBe('59.100')
  expect(formatLapTime(125.0004)).toBe('2:05.000')
  expect(formatDelta(-0.045)).toBe('−0.045')
  expect(formatDelta(0.12)).toBe('+0.120')
  expect(formatDelta(0.0001)).toBe('0.000')
  expect(formatGap(62.3456)).toBe('+1:02.346')
  expect(formatLapTime(null)).toBe('')
})

test('a straight-line fit', () => {
  const fit = linearFit([[1, 91], [2, 91.1], [3, 91.2], [4, 91.3]])
  expect(fit.slope).toBeCloseTo(0.1, 6)
  expect(fit.intercept).toBeCloseTo(90.9, 6)
  expect(linearFit([[1, 2]])).toBe(null)
})

// ---------- a session ----------

describe('session figures', () => {
  test('best laps skip deleted times, and the ideal lap adds the best sectors', () => {
    const index = indexSession({
      session: { kind: 'qualifying' },
      drivers: [{ number: 4, code: 'NOR' }, { number: 81, code: 'PIA' }],
      laps: [
        lapRow(4, 1, 0, 80.5, { deleted: true, s1: 25.9 }),
        lapRow(4, 2, 100, 81.2, { s1: 26.4, s2: 30.1, s3: 24.7 }),
        lapRow(4, 3, 200, 81.0, { s1: 26.2, s2: 30.2, s3: 24.6 }),
        lapRow(81, 2, 120, 81.1, { part: 2 }),
        lapRow(81, 3, 240, null, { part: 3 })
      ]
    })
    const table = sessionTable(index)
    expect(table.map((row) => row.number)).toEqual([4, 81])
    expect(table[0].best.lap).toBe(3)
    expect(table[0].ideal).toBeCloseTo(26.2 + 30.1 + 24.6, 6)
    expect(table[1].gap).toBeCloseTo(0.1, 6)
    expect(table[0].st).toBe(304)
    expect(bestLap(index.laps.get(81), 3)).toBe(null)
    expect(defaultLaps(index)).toEqual([{ number: 4, lap: 3 }, { number: 81, lap: 2 }])
  })

  test('tyres: the stint a lap was on and the age at its end', () => {
    const index = indexSession(raceFixture())
    expect(tyreOn(index, 1, 5)).toEqual({ compound: 'medium', age: 5, stint: 1, fresh: true })
    expect(tyreOn(index, 1, 6)).toEqual({ compound: 'hard', age: 1, stint: 2, fresh: true })
    expect(tyreOn(index, 3, 1).age).toBe(3)
  })

  test('stint pace leaves out the first, pit and Safety Car laps', () => {
    const stints = stintPace(indexSession(raceFixture()))
    const car1Hard = stints.find((stint) => stint.number === 1 && stint.compound === 'hard')
    expect(car1Hard.points.map((point) => point.lap)).toEqual([7, 9, 10])
    expect(car1Hard.slope).toBe(null)
    const car2 = stints.find((stint) => stint.number === 2)
    expect(car2.laps).toBe(8)
    expect(car2.slope).toBeCloseTo(0, 6)
    expect(car2.median).toBe(91)
  })
})

// ---------- the race ----------

describe('race order', () => {
  test('the order at the end of a lap, with gaps and intervals', () => {
    const order = orderAt(indexSession(raceFixture()), 3)
    expect(order.map((row) => [row.number, row.pos, row.gap, row.interval])).toEqual([[1, 1, 0, null], [2, 2, 3, 3], [3, 3, 6, 3]])
  })

  test('a car that stopped racing drops behind the running cars', () => {
    const order = orderAt(indexSession(raceFixture()), 9)
    expect(order.map((row) => [row.number, row.running])).toEqual([[2, true], [1, true], [3, false]])
    expect(order[2].done).toBe(7)
  })

  test('lapped cars count the laps they are down', () => {
    const index = indexSession({
      session: { kind: 'race' },
      laps: [1, 2, 3, 4, 5].flatMap((lap) => [lapRow(1, lap, (lap - 1) * 60, 60), lapRow(2, lap, (lap - 1) * 100, 100)])
    })
    expect(orderAt(index, 3)[1].lapsDown).toBe(1)
  })

  test('neutralised laps by the leader’s count', () => {
    expect([...neutralLaps(indexSession(raceFixture()))]).toEqual([[8, 'sc']])
  })

  test('what was in force as the leader finished each lap', () => {
    const fixture = raceFixture()
    // A VSC from 150 s to 200 s and a red flag from 260 s to 400 s; car 1 leads, finishing lap n at 90n s.
    fixture.periods = [{ kind: 'vsc', from: 150, to: 200 }, { kind: 'red', from: 260, to: 400 }, { kind: 'sc', from: 640, to: 730 }]
    // A lapped car's lap 2 under the red flag does not make lap 2 a red-flag lap.
    fixture.laps.find((row) => row.number === 3 && row.lap === 2).neutral = 'red'
    const index = indexSession(fixture)
    expect([...stopNeutral(index)]).toEqual([[2, 'vsc'], [3, 'red'], [4, 'red'], [8, 'sc']])
    expect(neutralLaps(index).get(2)).toBeUndefined()
    // Without periods, the laps' own flags.
    expect([...stopNeutral(indexSession(raceFixture()))]).toEqual([[8, 'sc']])
  })
})

// ---------- head to head ----------

describe('head to head', () => {
  test('how far each car was behind the reference at the end of each lap, until one of them stopped', () => {
    const index = indexSession(raceFixture())
    const versus = headToHead(index, 2, [2, 1, 3])
    expect([...versus.keys()]).toEqual([1, 3])
    // Car 1 runs 90 s laps against car 2's 91 s, then loses 20 s with its stop on laps 5 and 6.
    expect(versus.get(1).slice(0, 4)).toEqual([[1, -1], [2, -2], [3, -3], [4, -4]])
    expect(versus.get(1)[5]).toEqual([6, 14])
    // Car 3 is a second a lap slower and stops after lap 7.
    expect(versus.get(3)[6]).toEqual([7, 7])
    expect(versus.get(3)[7]).toEqual([8, null])
  })
})

// ---------- pace over a session ----------

describe('session pace', () => {
  test('race pace: the median of the clean laps, so stops, the Safety Car and lap 1 do not count', () => {
    const pace = sessionPace(indexSession(raceFixture()))
    expect(pace.map((row) => [row.number, row.pos, row.pace, row.laps])).toEqual([[1, 1, 90, 6], [2, 2, 91, 8], [3, 3, 92, 6]])
    expect(pace[1].gap).toBe(1)
    expect(pace[0].compounds).toEqual(['medium', 'hard'])
    expect(pace[0].spread).toBe(0)
  })

  test('practice long runs: five clean laps in a row on one set, without the cool-down laps', () => {
    const laps = []
    let start = 0
    const add = (number, lap, time, extra) => {
      laps.push(lapRow(number, lap, start, time, extra))
      start += time
    }
    // Car 1: a qualifying run on softs (out, push, cool-down, in), then seven laps on mediums.
    add(1, 1, 100, { out: true })
    add(1, 2, 80)
    add(1, 3, 95)
    add(1, 4, 96, { in: true })
    add(1, 5, 100, { out: true })
    ;[86, 86.2, 86.4, 86.6, 86.8, 87, 87.2].forEach((time, offset) => add(1, 6 + offset, time))
    add(1, 13, 99, { in: true })
    // Car 2: only push laps with cool-downs between them, never five in a row.
    start = 0
    add(2, 1, 100, { out: true })
    ;[80.5, 95, 80.7, 95, 80.9, 95, 81].forEach((time, offset) => add(2, 2 + offset, time))
    const index = indexSession({
      session: { kind: 'practice' },
      drivers: [1, 2].map((number) => ({ number, code: `D${number}`, team: null })),
      laps,
      stints: [
        { number: 1, stint: 1, compound: 'soft', from: 1, to: 4, age: 0 },
        { number: 1, stint: 2, compound: 'medium', from: 5, to: 13, age: 0 },
        { number: 2, stint: 1, compound: 'soft', from: 1, to: 8, age: 0 }
      ],
      pits: [],
      periods: []
    })
    const pace = sessionPace(index)
    expect(pace[0]).toMatchObject({ number: 1, pos: 1, pace: 86.6, laps: 7, compounds: ['medium'] })
    expect(pace[1]).toMatchObject({ number: 2, pos: null, pace: null, gap: null })
  })
})

// ---------- strategy ----------

describe('strategy', () => {
  test('pit losses come from the circuit, or typical values', () => {
    expect(pitLosses({ pitLoss: { normal: 22.7, sc: 14.7, vsc: 15.6 } })).toEqual({ normal: 22.7, sc: 14.7, vsc: 15.6, typical: false })
    expect(pitLosses(null).typical).toBe(true)
    expect(lossFor(LOSSES, 'sc')).toBe(13)
    expect(lossFor(LOSSES, 'red')).toBe(0)
  })

  test('where a car rejoins after a stop now', () => {
    const order = orderAt(indexSession(raceFixture()), 3)
    expect(rejoin(order, 1, 22)).toEqual({ position: 3, lost: 2, ahead: { number: 3, gap: 16, laps: 0 }, behind: null, traffic: false })
    // A car close behind is no traffic: only one close ahead holds a car up.
    expect(rejoin(order, 2, 2)).toEqual({ position: 2, lost: 0, ahead: { number: 1, gap: 5, laps: 0 }, behind: { number: 3, gap: 1 }, traffic: false })
    const held = rejoin(order, 2, 4)
    expect(held).toMatchObject({ position: 3, lost: 1, ahead: { number: 3 }, traffic: true })
    expect(held.ahead.gap).toBeCloseTo(1, 6)
  })

  test('a car that comes out a lap down has its gap in laps', () => {
    const index = indexSession(raceFixture())
    // Car 3 ends lap 3 at 276 s; out 100 s later, car 2 has crossed the line again (lap 4 at 364 s).
    const lapped = rejoin(orderAt(index, 3), 3, 100, crossings(index))
    expect(lapped).toMatchObject({ position: 3, ahead: { number: 2, laps: 1 } })
    expect(lapped.ahead.gap).toBeCloseTo(103, 6)
    expect(rejoin(orderAt(index, 3), 3, 22, crossings(index)).ahead.laps).toBe(0)
  })

  test('the board marks free stops, cheap stops and undercut chances', () => {
    const index = indexSession(raceFixture())
    const board = strategyBoard(index, 3, LOSSES)
    expect(board.loss).toBe(22)
    expect(board.rows.find((row) => row.number === 3).chances).toEqual(['free'])
    expect(board.rows.find((row) => row.number === 1).chances).toEqual([])
    const underSc = strategyBoard(index, 8, LOSSES)
    expect(underSc.neutral).toBe('sc')
    expect(underSc.loss).toBe(13)
    expect(underSc.rows[0].chances).toContain('cheap')
    expect(underSc.rows.find((row) => row.number === 1).stops).toBe(1)
  })

  test('under a red flag every stop is free, with no undercut and no traffic', () => {
    const fixture = raceFixture()
    fixture.periods = [{ kind: 'red', from: 260, to: 400 }]
    // Car 2 right behind car 1 and both on old tyres: an undercut, were the race running.
    fixture.laps = fixture.laps.map((row) => (row.number === 2 ? { ...row, start: row.start - 2, end: row.end - 2.5 } : row))
    fixture.stints = fixture.stints.map((stint) => ({ ...stint, age: 10 }))
    const board = strategyBoard(indexSession(fixture), 3, LOSSES)
    expect(board.neutral).toBe('red')
    expect(board.loss).toBe(0)
    for (const row of board.rows.filter((item) => item.running)) {
      expect(row.chances).toEqual(['free'])
      expect(row.rejoin.traffic).toBe(false)
    }
  })

  test('an undercut needs the car ahead close and on tyres at least as old', () => {
    const fixture = raceFixture()
    // Car 2 four seconds up the road: 2 s ahead of car 1 at the end of lap 2. Car 1's tyres are 8 laps old
    // there, car 2's 9; neither has stopped.
    fixture.laps = fixture.laps.map((row) => (row.number === 2 ? { ...row, start: row.start - 4, end: row.end - 4 } : row))
    fixture.stints = fixture.stints.map((stint) => (stint.number === 1 && stint.stint === 1 ? { ...stint, age: 6 } : stint.number === 2 ? { ...stint, age: 7 } : stint))
    const index = indexSession(fixture)
    expect(strategyBoard(indexSession(raceFixture()), 2, LOSSES).rows.some((row) => row.chances.includes('undercut'))).toBe(false)
    const board = strategyBoard(index, 2, LOSSES)
    const car1 = board.rows.find((row) => row.number === 1)
    expect(car1.pos).toBe(2)
    expect(car1.chances).toContain('undercut')
    expect(car1.undercutOn).toBe(2)
  })

  test('the pit window: the place a stop at the end of each lap would give', () => {
    const window = pitWindow(indexSession(raceFixture()), 3, LOSSES)
    expect(window[0]).toEqual({ lap: 1, position: 3, now: 3, neutral: null, gapBehind: null })
    expect(window.length).toBe(7)
  })

  test('the simulator replays the real race when the plan is the real one', () => {
    const index = indexSession(raceFixture())
    const same = simulate(index, { number: 2, fromLap: 3, stops: actualPlan(index, 2, 3) }, LOSSES)
    expect(same.finish.end).toBe(910)
    expect(same.finish.position).toBe(1)
    expect(same.actualFinish).toEqual({ position: 1, lap: 10 })
  })

  test('an extra stop costs its pit loss and the pace on the new tyres comes from the race', () => {
    const index = indexSession(raceFixture())
    const model = paceModel(index)
    // Car 2 never ran hards: the field's hard line (car 1: three clean laps, so the usual 0.04 s a lap of wear).
    expect(model.lapTime(2, 'hard', 1)).toBeCloseTo(89.88, 6)
    const stopped = simulate(index, { number: 2, fromLap: 3, stops: [{ lap: 5, compound: 'hard' }] }, LOSSES, model)
    // Laps 4 and 5 as raced, the stop, laps 6 and 7 from the model; behind the Safety Car on lap 8 it closes up
    // to a second behind car 1 (740 s), then the model again.
    const lap7 = 91 * 5 + 22 + model.lapTime(2, 'hard', 1) + model.lapTime(2, 'hard', 2)
    expect(stopped.laps.find((lap) => lap.lap === 7).end).toBeCloseTo(lap7, 6)
    expect(stopped.laps.find((lap) => lap.lap === 8).end).toBeCloseTo(741, 6)
    expect(stopped.finish.end).toBeCloseTo(741 + model.lapTime(2, 'hard', 4) + model.lapTime(2, 'hard', 5), 6)
    expect(stopped.finish.position).toBe(2)
    expect(stopped.laps.find((lap) => lap.lap === 5).stopped).toBe(true)
  })

  test('a planned lap is the real lap there, moved by the tyre difference', () => {
    const fixture = raceFixture()
    // Car 2's real lap 9 was slow (95 s: traffic, rain, anything); the plan's lap 9 carries that too.
    fixture.laps = fixture.laps.map((row) => (row.number === 2 && row.lap === 9 ? { ...row, time: 95, end: row.start + 95 } : row))
    const index = indexSession(fixture)
    const model = paceModel(index)
    const planned = simulate(index, { number: 2, fromLap: 3, stops: [{ lap: 5, compound: 'hard' }] }, LOSSES, model)
    const lap8 = planned.laps.find((lap) => lap.lap === 8).end
    const lap9 = planned.laps.find((lap) => lap.lap === 9).end
    expect(lap9 - lap8).toBeCloseTo(95 + model.lapTime(2, 'hard', 4) - model.lapTime(2, 'soft', 9), 6)
  })

  test('the real plan replays the race as it was, stops and all', () => {
    const index = indexSession(raceFixture())
    const replay = simulate(index, { number: 1, fromLap: 2, stops: actualPlan(index, 1, 2) }, LOSSES)
    expect(actualPlan(index, 1, 2)).toEqual([{ lap: 5, compound: 'hard' }])
    expect(replay.laps.map((lap) => lap.end)).toEqual([270, 360, 450, 560, 650, 740, 830, 920])
    expect(replay.finish.position).toBe(replay.actualFinish.position)
  })

  test('a car that skips a stop under the Safety Car keeps its place in the queue', () => {
    const fixture = raceFixture()
    // Car 2 really stopped at the end of lap 7 for mediums; it stays out in this plan.
    fixture.stints = fixture.stints.filter((stint) => stint.number !== 2).concat([
      { number: 2, stint: 1, compound: 'soft', from: 1, to: 7, age: 0 },
      { number: 2, stint: 2, compound: 'medium', from: 8, to: 10, age: 0 }
    ])
    fixture.laps = fixture.laps.map((row) => (row.number === 2 && row.lap === 7 ? { ...row, in: true } : row.number === 2 && row.lap === 8 ? { ...row, out: true } : row))
    const index = indexSession(fixture)
    const stayOut = simulate(index, { number: 2, fromLap: 6, stops: [] }, LOSSES)
    // Lap 7 is the real in lap, which the plan does not make: a modelled lap instead, so car 2 still leads car 1
    // (650 s). Behind the Safety Car on lap 8 it stays in front, a second ahead of car 1 (740 s).
    const lap7 = stayOut.laps.find((lap) => lap.lap === 7)
    const lap8 = stayOut.laps.find((lap) => lap.lap === 8)
    expect(lap7.end).toBeLessThan(650)
    expect(lap7.position).toBe(1)
    expect(lap8.end).toBeCloseTo(739, 6)
    expect(lap8.position).toBe(1)
  })

  test('the simulator keeps a stop made at the end of the starting lap', () => {
    const index = indexSession(raceFixture())
    expect(actualPlan(index, 1, 5)).toEqual([])
    const fromStop = simulate(index, { number: 1, fromLap: 5, stops: [] }, LOSSES)
    expect(fromStop.finish.end).toBe(920)
  })
})

// ---------- laps compared ----------

// A lap of `length` metres sampled every 10 m: 250 km/h, slowing to `low` at 500 m from a braking point.
function traceFor({ length = 1000, brakeAt = 400, low = 100 } = {}) {
  const d = []
  const speed = []
  const brake = []
  for (let distance = 0; distance <= length; distance += 10) {
    d.push(distance)
    let value = 250
    if (distance >= brakeAt && distance <= 500) value = 250 - ((250 - low) * (distance - brakeAt)) / (500 - brakeAt)
    else if (distance > 500 && distance <= 600) value = low + ((250 - low) * (distance - 500)) / 100
    speed.push(value)
    brake.push(distance >= brakeAt && distance < 500 ? 100 : 0)
  }
  const t = [0]
  for (let index = 1; index < d.length; index += 1) t.push(t[index - 1] + (d[index] - d[index - 1]) / (((speed[index] + speed[index - 1]) / 2) / 3.6))
  return { length, d, t, speed, brake, throttle: speed.map(() => 100), gear: speed.map(() => 7), rpm: speed.map(() => 11000), drs: null }
}

describe('laps compared', () => {
  test('values along a lap: straight lines for speed, steps for the brake', () => {
    const trace = traceFor()
    expect(valueAt(trace, 'speed', 505)).toBeCloseTo(100 + 150 * 0.05, 6)
    expect(valueAt(trace, 'brake', 399)).toBe(0)
    expect(valueAt(trace, 'brake', 405)).toBe(100)
    expect(timeAt(trace, 0)).toBe(0)
    expect(timeAt(trace, 1000)).toBe(trace.t[trace.t.length - 1])
  })

  test('the gap along the lap ends at the lap time difference, and the later braker wins the corner', () => {
    const early = traceFor({ brakeAt: 380, low: 100 })
    const late = traceFor({ brakeAt: 420, low: 104 })
    const comparison = compareLaps([{ trace: early }, { trace: late }], { corners: [{ number: 1, letter: '', share: 0.5 }], step: 10, sectors: 10 })
    const lastGap = comparison.delta[1][comparison.delta[1].length - 1]
    expect(lastGap).toBeCloseTo(late.t[late.t.length - 1] - early.t[early.t.length - 1], 6)
    expect(lastGap).toBeLessThan(0)
    expect(comparison.miniSectors.length).toBe(10)
    expect(comparison.miniSectors[4].winner).toBe(1)
    expect(comparison.miniSectors[0].margin).toBeCloseTo(0, 3)

    const [corner] = comparison.corners
    expect(corner.label).toBe('1')
    expect(corner.distance).toBe(500)
    expect(corner.laps[0].brakeAt).toBe(380)
    expect(corner.laps[0].minSpeed).toBe(100)
    expect(corner.laps[1].minSpeed).toBe(104)
    expect(corner.laps[1].brakeLater).toBeGreaterThan(30)
    expect(corner.laps[1].delta).toBeLessThan(0)
    expect(decisiveCorners(comparison)[0].corner.number).toBe(1)
  })

  test('corner zones split halfway between corners', () => {
    const trace = traceFor()
    const [first, second] = cornerFigures([trace], [{ number: 1, distance: 300 }, { number: 2, distance: 500 }], 1000)
    expect(first.zoneFrom).toBe(150)
    expect(first.zoneTo).toBe(400)
    expect(second.zoneFrom).toBe(400)
    expect(second.zoneTo).toBe(650)
  })
})

// A lap of 5 km with corners of different speeds, as the car drives it. `dated` moves OpenF1's start that many seconds
// later than the car's crossing of the line: the trace then begins and ends that far along (the car drives the same
// lap again past the line). `stretch` makes the car slower by that share in one corner only (a driving difference).
function drivenLap({ dated = 0, stretch = 0, every = 0.25 } = {}) {
  const length = 5000
  const corners = [[600, 90], [1500, 160], [2600, 70], [3400, 210], [4300, 120]]
  const speedAt = (x) => {
    let value = 310
    for (const [at, low] of corners) {
      const distance = Math.abs(x - at)
      const slow = at === 2600 ? low * (1 - stretch) : low
      if (distance < 250) value = Math.min(value, slow + (310 - slow) * (distance / 250) ** 1.5)
    }
    return value
  }
  // Time to each metre, then position and speed at any time on the lap and the next one.
  const clock = [0]
  for (let x = 1; x <= length; x += 1) clock.push(clock[x - 1] + 1 / (((speedAt(x - 1) + speedAt(x)) / 2) / 3.6))
  const lapTime = clock[length]
  const positionAt = (time) => {
    const turns = Math.floor(time / lapTime)
    const within = time - turns * lapTime
    let low = 0
    let high = length
    while (high - low > 1) {
      const middle = (low + high) >> 1
      if (clock[middle] <= within) low = middle
      else high = middle
    }
    return turns * length + low + (within - clock[low]) / (clock[high] - clock[low])
  }
  const t = []
  const d = []
  const speed = []
  const start = positionAt(dated)
  for (let time = 0; time < lapTime; time += every) {
    const at = positionAt(dated + time)
    t.push(time)
    d.push(at - start)
    speed.push(speedAt(at % length))
  }
  const end = positionAt(dated + lapTime)
  t.push(lapTime)
  d.push(end - start)
  speed.push(speedAt(end % length))
  const flat = (value) => speed.map(() => value)
  return { length: d[d.length - 1], time: lapTime, t, d, speed, throttle: flat(100), brake: flat(0), gear: flat(7), rpm: flat(11000), drs: null, start }
}

describe('a lap dated away from its car data', () => {
  test('is moved back into step, so the gap no longer swings at the slow corners', () => {
    const reference = drivenLap()
    const late = drivenLap({ dated: 0.7 })
    // As it was drawn before: the gap at each metre, straight from the two traces.
    const before = []
    for (let x = 0; x <= reference.length; x += 5) before.push(timeAt(late, x) - timeAt(reference, x))
    expect(Math.max(...before.map(Math.abs))).toBeGreaterThan(0.5) // the swing this fixes

    const comparison = compareLaps([{ trace: reference }, { trace: late }])
    expect(comparison.shifts[0]).toBe(null)
    expect(comparison.shifts[1].metres).toBeGreaterThan(late.start - 3)
    expect(comparison.shifts[1].metres).toBeLessThan(late.start + 3)
    expect(comparison.shifts[1].seconds).toBeCloseTo(0.7, 1)
    const gap = comparison.delta[1]
    expect(Math.max(...gap.map(Math.abs))).toBeLessThan(0.05)
    expect(gap[gap.length - 1]).toBeCloseTo(late.time - reference.time, 6)
    const moved = comparison.traces[1]
    expect(moved.d[0]).toBe(0)
    expect(moved.t[0]).toBe(0)
    expect(moved.d[moved.d.length - 1]).toBe(reference.length)
    expect(moved.t[moved.t.length - 1]).toBeCloseTo(late.time, 6)
    for (let index = 1; index < moved.d.length; index += 1) expect(moved.d[index]).toBeGreaterThan(moved.d[index - 1])
  })

  test('a start dated early is moved the other way', () => {
    const reference = drivenLap()
    const early = drivenLap({ dated: -0.5 })
    const comparison = compareLaps([{ trace: reference }, { trace: early }])
    expect(comparison.shifts[1].seconds).toBeCloseTo(0.5, 1)
    expect(Math.max(...comparison.delta[1].map(Math.abs))).toBeLessThan(0.05)
  })

  test('a lap a few metres along, or slower in one corner, is left as it is', () => {
    const reference = drivenLap()
    expect(lapOffset(reference, drivenLap({ dated: 0.05 }))).toBe(null)
    const slower = drivenLap({ stretch: 0.15 })
    const comparison = compareLaps([{ trace: reference }, { trace: slower }])
    expect(comparison.shifts[1]).toBe(null)
    expect(comparison.traces[1].d).toEqual(slower.d)
    expect(comparison.delta[1][comparison.delta[1].length - 1]).toBeGreaterThan(0.3)
  })
})

