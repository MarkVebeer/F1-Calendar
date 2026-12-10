// The pit stop maths for the Strategy view and the Live page: where a car would rejoin after a stop now, which
// stops are free or cheap, who is in undercut range, and a simulator that replays the rest of a past race with a
// different plan for one car. Kept apart from the markup so it can be tested.
//
// A stop's cost is the time lost against staying out: driving through the pit lane, the stop itself and the
// slower in and out laps. MultiViewer publishes it per circuit, normally and under the Safety Car or VSC (the
// field is slow then, so a stop costs less).

import { crossings, isClean, linearFit, median, neutralLaps, orderAt, stopNeutral, tyreOn } from './telemetryModel'

// The usual cost when the circuit has none on record, and roughly how much a Safety Car or VSC saves of it.
export const TYPICAL_PIT_LOSS = { normal: 22, sc: 13, vsc: 15 }
const UNDERCUT_RANGE = 2.5
// Both cars on tyres at least this old, so both still have a stop to make.
const UNDERCUT_TYRE_AGE = 8
const TRAFFIC = 1.5

export function pitLosses(circuit) {
  const loss = circuit?.pitLoss
  if (loss && Number.isFinite(loss.normal)) {
    return {
      normal: loss.normal,
      sc: Number.isFinite(loss.sc) ? loss.sc : loss.normal * (TYPICAL_PIT_LOSS.sc / TYPICAL_PIT_LOSS.normal),
      vsc: Number.isFinite(loss.vsc) ? loss.vsc : loss.normal * (TYPICAL_PIT_LOSS.vsc / TYPICAL_PIT_LOSS.normal),
      typical: false
    }
  }
  return { ...TYPICAL_PIT_LOSS, typical: true }
}

// What a stop costs on a lap run under `neutral` ('sc', 'vsc', 'red' or null). Under a red flag the cars wait in
// the pit lane and may change tyres for nothing.
export function lossFor(losses, neutral) {
  if (neutral === 'red') return 0
  if (neutral === 'sc') return losses.sc
  if (neutral === 'vsc') return losses.vsc
  return losses.normal
}

// Where `number` rejoins if it stops at the end of the lap that gave `order` (orderAt), losing `loss` seconds:
// { position, ahead: { number, gap, laps }, behind: { number, gap }, lost: places lost, traffic: true when it
// comes out within 1.5 s behind another car, to be held up by it }. The other cars are where they crossed the
// line on the same lap. With the crossings (`ends`), ahead.laps is how many more times the car ahead had crossed
// the line by then: a lapped car's gap is written in laps, as the timing does.
export function rejoin(order, number, loss, ends = null) {
  const car = order.find((row) => row.number === number)
  if (!car || !car.running) return null
  const projected = car.end + loss
  const others = order.filter((row) => row.running && row.number !== number)
  const ahead = others.filter((row) => row.end <= projected).sort((a, b) => b.end - a.end)[0] || null
  const behind = others.filter((row) => row.end > projected).sort((a, b) => a.end - b.end)[0] || null
  const position = others.filter((row) => row.end <= projected).length + 1
  const lapsAhead = (row) => [...(ends?.get(row.number) || [])].filter(([key, end]) => key > car.done && end <= projected).length
  return {
    position,
    lost: position - car.pos,
    ahead: ahead ? { number: ahead.number, gap: projected - ahead.end, laps: lapsAhead(ahead) } : null,
    behind: behind ? { number: behind.number, gap: behind.end - projected } : null,
    traffic: Boolean(ahead && projected - ahead.end < TRAFFIC)
  }
}

// The strategy board at the end of a lap: every running car with its tyre, stops so far, where a stop now would
// put it, and its chances: a free stop (no place lost), a cheap one (Safety Car or VSC), or an undercut on the
// car ahead (within 2.5 s, both on tyres at least 8 laps old, the car ahead's at least as old).
export function strategyBoard(index, lap, losses, ends = crossings(index)) {
  const order = orderAt(index, lap, ends)
  const neutral = stopNeutral(index).get(lap) || null
  const loss = lossFor(losses, neutral)
  // Under a red flag everyone waits in the pit lane and changes tyres for nothing: no undercut, no traffic.
  const stopped = neutral === 'red'
  return {
    lap,
    neutral,
    loss,
    rows: order.map((row) => {
      const tyre = tyreOn(index, row.number, lap)
      const stops = (index.stints.get(row.number) || []).filter((stint) => stint.from > 1 && stint.from <= lap).length
      if (!row.running) return { ...row, tyre, stops, rejoin: null, chances: [] }
      const found = rejoin(order, row.number, loss, ends)
      const projected = found && stopped ? { ...found, traffic: false } : found
      const chances = []
      if (projected && projected.lost === 0) chances.push('free')
      if (neutral === 'sc' || neutral === 'vsc') chances.push('cheap')
      const ahead = order[row.pos - 2]
      const aheadTyre = ahead ? tyreOn(index, ahead.number, lap) : null
      if (!stopped && ahead?.running && row.interval !== null && row.interval <= UNDERCUT_RANGE && row.lapsDown === ahead.lapsDown && tyre && aheadTyre && tyre.age >= UNDERCUT_TYRE_AGE && aheadTyre.age >= tyre.age) {
        chances.push('undercut')
      }
      return { ...row, tyre, stops, rejoin: projected, chances, undercutOn: chances.includes('undercut') ? ahead.number : null }
    })
  }
}

// For one car, the place it would rejoin in had it stopped at the end of each lap: [{ lap, position, neutral }].
export function pitWindow(index, number, losses) {
  const ends = crossings(index)
  const neutral = stopNeutral(index)
  const result = []
  for (let lap = 1; lap < index.lapCount; lap += 1) {
    if (!ends.get(number)?.has(lap)) continue
    const order = orderAt(index, lap, ends)
    const projected = rejoin(order, number, lossFor(losses, neutral.get(lap) || null))
    if (projected) result.push({ lap, position: projected.position, now: order.find((row) => row.number === number).pos, neutral: neutral.get(lap) || null, gapBehind: projected.behind?.gap ?? null })
  }
  return result
}

// ---------- the simulator ----------

// Each car's pace on each compound in this race: a straight line through its clean laps against tyre age,
// { intercept, slope } per compound per car, and the field's median line per compound with each car's usual
// distance from the field, for compounds a car did not run.
export function paceModel(index) {
  const perCar = new Map()
  const field = new Map()
  for (const [number, stints] of index.stints) {
    const list = index.laps.get(number) || []
    const byCompound = new Map()
    for (const stint of stints) {
      const rows = list.filter((row) => row.lap >= stint.from && (stint.to === null || row.lap <= stint.to) && isClean(row))
      const best = rows.length ? Math.min(...rows.map((row) => row.time)) : null
      for (const row of rows) {
        if (row.time > best * 1.04) continue
        if (!byCompound.has(stint.compound)) byCompound.set(stint.compound, [])
        byCompound.get(stint.compound).push([stint.age + (row.lap - stint.from) + 1, row.time])
      }
    }
    const fits = new Map()
    for (const [compound, points] of byCompound) {
      const fit = points.length >= 4 ? linearFit(points) : null
      const level = median(points.map(([, time]) => time))
      const ages = median(points.map(([age]) => age))
      // Slopes are held to what tyres do, so a short or noisy stint cannot project nonsense.
      const slope = fit ? Math.min(0.25, Math.max(-0.08, fit.slope)) : 0.04
      if (level !== null) fits.set(compound, { intercept: level - slope * ages, slope, laps: points.length })
    }
    perCar.set(number, fits)
    for (const [compound, fit] of fits) {
      if (!field.has(compound)) field.set(compound, [])
      field.get(compound).push(fit)
    }
  }
  const fieldFit = new Map(
    [...field].map(([compound, fits]) => [compound, { intercept: median(fits.map((fit) => fit.intercept)), slope: median(fits.map((fit) => fit.slope)) }])
  )
  const offsets = new Map()
  for (const [number, fits] of perCar) {
    const differences = [...fits].filter(([compound]) => fieldFit.has(compound)).map(([compound, fit]) => fit.intercept - fieldFit.get(compound).intercept)
    offsets.set(number, median(differences) ?? 0)
  }
  return {
    compounds: [...fieldFit.keys()].filter((compound) => compound !== 'unknown'),
    lapTime(number, compound, age) {
      const own = perCar.get(number)?.get(compound)
      if (own) return own.intercept + own.slope * age
      const shared = fieldFit.get(compound)
      if (shared) return shared.intercept + (offsets.get(number) || 0) + shared.slope * age
      // A compound nobody ran: the car's own pace on whatever it did run.
      const any = [...(perCar.get(number)?.values() || [])][0]
      return any ? any.intercept + any.slope * age : null
    }
  }
}

// Replays a past race from the end of `fromLap` with a different plan for one car: it stops at the end of each
// lap in `stops` ([{ lap, compound }]) and at no other lap. Everyone else keeps their real lap times. The car
// keeps its own real lap times until the plan first differs from what it really did (so the real plan replays
// the race as it was); after that each lap is its real lap there, moved by what the pace model says the tyre
// difference is worth (see paceOn). Under a Safety Car, VSC or red flag nobody races: the car keeps its place
// in the queue (see queuedEnd). Nobody is held up in traffic.
//
// Returns { laps: [{ lap, position, actual, gapAhead, gapBehind, end }], finish, actualFinish } or null.
export function simulate(index, { number, fromLap, stops = [] }, losses, model = paceModel(index)) {
  const ends = crossings(index)
  const own = ends.get(number)
  if (!own?.has(fromLap)) return null
  // Stops cost what the neutralisation in force at the end of their lap allows; laps run under one, even in
  // part, are queued.
  const neutral = neutralLaps(index)
  const atStop = stopNeutral(index)
  const plan = [...stops].filter((stop) => stop.lap >= fromLap && stop.lap < index.lapCount).sort((a, b) => a.lap - b.lap)
  const startTyre = tyreOn(index, number, fromLap + 1) || tyreOn(index, number, fromLap)
  if (!startTyre) return null

  // A stop at the end of fromLap itself has already happened if it was real; a planned one there is a change.
  // After that, real and planned stops are compared in turn: the first that differ (lap or tyre) end the real laps.
  const real = actualPlan(index, number, fromLap)
  const later = plan.filter((stop) => stop.lap > fromLap)
  let realUntil = plan.some((stop) => stop.lap === fromLap) ? fromLap : Infinity
  for (let position = 0; realUntil === Infinity && position < Math.max(real.length, later.length); position += 1) {
    const a = real[position]
    const b = later[position]
    if (!(a && b && a.lap === b.lap && a.compound === b.compound)) realUntil = Math.min(a?.lap ?? Infinity, b?.lap ?? Infinity)
  }

  let compound = startTyre.compound
  // The tyre's age as the next lap starts (tyreOn gives it at the end of the lap).
  let age = tyreOn(index, number, fromLap + 1) ? startTyre.age - 1 : startTyre.age
  let end = own.get(fromLap)
  const stopNow = plan.find((stop) => stop.lap === fromLap)
  if (stopNow) {
    end += lossFor(losses, atStop.get(fromLap) || null)
    compound = stopNow.compound
    age = 0
  }
  const lapsOf = index.laps.get(number) || []
  // The real lap time while the plan is still the real one: in and out laps carry the real stops, so those cost
  // nothing more; at the first difference an in lap that the plan does not make is not used.
  const realTimeOf = (row) => (row && Number.isFinite(row.time) && (row.lap < realUntil || (row.lap === realUntil && !row.in)) ? row.time : null)
  const pitLaps = new Set()
  for (const [other, list] of index.laps) for (const row of list) if (row.in || row.out) pitLaps.add(`${other}:${row.lap}`)
  const fieldMedian = (lap) => median([...index.laps.values()].map((list) => list.find((row) => row.lap === lap)?.time).filter(Number.isFinite))

  // The car's lap time on `lap` on `tyre` at `tyreAge`: its real racing lap there (or the nearest within three
  // laps), moved by the model's difference between the planned tyre and the one it really had. The real lap
  // carries the track, the fuel load and the weather of that moment; the model only the tyres. A car that had
  // retired by then gets the model alone.
  const racingLap = (lap) => {
    const row = lapsOf.find((item) => item.lap === lap)
    return row && Number.isFinite(row.time) && !row.in && !row.out && !neutral.has(lap) && lap > 1 ? row : null
  }
  const paceOn = (lap, tyre, tyreAge) => {
    for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
      const row = racingLap(lap + offset)
      const had = row ? tyreOn(index, number, row.lap) : null
      if (had) return row.time + model.lapTime(number, tyre, tyreAge) - model.lapTime(number, had.compound, had.age)
    }
    return model.lapTime(number, tyre, tyreAge)
  }

  // Under a neutralisation the car crosses the line behind the car it followed at the end of the lap before, on
  // that car's real timing, at the gap it had: closed up to a second at most behind the Safety Car or after a red
  // flag, kept under the VSC. In the lead, ahead of the car that followed it. Cars driving through the pit lane
  // on that lap are passed over.
  const queuedEnd = (lap, previous, kind) => {
    const field = [...ends]
      .filter(([other, byLap]) => other !== number && byLap.has(lap - 1) && byLap.has(lap) && !pitLaps.has(`${other}:${lap}`))
      .map(([, byLap]) => ({ before: byLap.get(lap - 1), after: byLap.get(lap) }))
    const close = (gap) => (kind === 'vsc' ? gap : Math.min(gap, 1))
    // After a red flag everyone has come through the pit lane, so nobody is passed over then.
    if (kind === 'red') field.push(...[...ends].filter(([other, byLap]) => other !== number && byLap.has(lap - 1) && byLap.has(lap) && pitLaps.has(`${other}:${lap}`)).map(([, byLap]) => ({ before: byLap.get(lap - 1), after: byLap.get(lap) })))
    const ahead = field.filter((other) => other.before <= previous).sort((a, b) => b.before - a.before)[0]
    if (ahead) return ahead.after + close(previous - ahead.before)
    const behind = field.filter((other) => other.before > previous).sort((a, b) => a.before - b.before)[0]
    return behind ? behind.after - close(behind.before - previous) : null
  }

  const laps = []
  for (let lap = fromLap + 1; lap <= index.lapCount; lap += 1) {
    const realTime = realTimeOf(lapsOf.find((row) => row.lap === lap))
    let time
    if (realTime !== null) time = realTime
    else if (neutral.has(lap)) {
      const queued = queuedEnd(lap, end, neutral.get(lap))
      time = queued !== null && queued > end ? queued - end : fieldMedian(lap)
    } else time = paceOn(lap, compound, age + 1)
    if (!Number.isFinite(time)) return null
    age += 1
    end += time

    const stop = plan.find((item) => item.lap === lap)
    if (stop) {
      if (lap >= realUntil) end += lossFor(losses, atStop.get(lap) || null)
      compound = stop.compound
      age = 0
    }

    // Others where they really crossed the line on this lap; cars already out stay behind.
    const others = [...ends].filter(([other, byLap]) => other !== number && byLap.has(lap)).map(([other, byLap]) => ({ number: other, end: byLap.get(lap) }))
    const aheadList = others.filter((other) => other.end <= end).sort((a, b) => b.end - a.end)
    const behindList = others.filter((other) => other.end > end).sort((a, b) => a.end - b.end)
    laps.push({
      lap,
      end,
      position: aheadList.length + 1,
      actual: own.has(lap) ? orderAt(index, lap, ends).find((row) => row.number === number)?.pos ?? null : null,
      ahead: aheadList[0] ? { number: aheadList[0].number, gap: end - aheadList[0].end } : null,
      behind: behindList[0] ? { number: behindList[0].number, gap: behindList[0].end - end } : null,
      compound,
      stopped: Boolean(stop)
    })
  }
  const finish = laps[laps.length - 1] || null
  const lastReal = Math.max(...own.keys())
  const actualFinish = orderAt(index, lastReal, ends).find((row) => row.number === number) || null
  return { laps, finish, actualFinish: actualFinish ? { position: actualFinish.pos, lap: lastReal } : null }
}

// The stops a car really made after a lap, as a plan the simulator starts from: [{ lap, compound }].
export function actualPlan(index, number, fromLap) {
  return (index.stints.get(number) || [])
    .filter((stint) => stint.from > fromLap + 1 && stint.from <= index.lapCount)
    .map((stint) => ({ lap: stint.from - 1, compound: stint.compound }))
}

// ---------- live ----------

// A gap or interval as the live timing writes it: "+8.790" and "+1:02.345" in seconds, "1 L" or "+2 LAPS" in laps,
// "LAP 58" for the leader; null for anything else.
export function parseLiveGap(value) {
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  if (/^LAP\s*\d+/i.test(text)) return { leader: true }
  const laps = /^\+?(\d+)\s*L(?:APS?)?$/i.exec(text)
  if (laps) return { laps: Number(laps[1]) }
  const minutes = /^\+?(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(text)
  if (minutes) return { seconds: Number(minutes[1]) * 60 + Number(minutes[2]) }
  const seconds = /^\+?(\d+(?:\.\d+)?)$/.exec(text)
  if (seconds) return { seconds: Number(seconds[1]) }
  return null
}

// The running cars of a live race in order, with where they are on the road in seconds: [{ number, pos, group,
// time, car }]. Cars on the lead lap have their gap to the leader; lapped cars cannot be timed against the
// leader, so each lap down is its own group, timed from its first car by the intervals. time is null when the
// feed gives nothing to go on.
export function liveOrder(view) {
  const rows = []
  for (const number of view?.order || []) {
    const car = view.cars?.[number]
    if (!car || car.retired || car.stopped) continue
    const previous = rows[rows.length - 1] || null
    const gap = parseLiveGap(car.gap)
    const interval = parseLiveGap(car.interval)
    let group = 0
    let time = null
    if (!previous || gap?.leader) time = 0
    else if (gap?.seconds !== undefined) time = gap.seconds
    else if (gap?.laps) {
      group = gap.laps
      if (previous.group !== group) time = 0
      else if (previous.time !== null && interval?.seconds !== undefined) time = previous.time + interval.seconds
    } else if (interval?.seconds !== undefined && previous.time !== null) {
      group = previous.group
      time = previous.time + interval.seconds
    }
    rows.push({ number: car.number, pos: car.position ?? rows.length + 1, group, time, car })
  }
  return rows
}

// The flag that sets what a stop costs on the live page: 'sc', 'vsc', 'red', or null for a green track.
export function liveNeutral(view) {
  const flag = view?.track?.flag
  if (view?.status === 'suspended') return 'red'
  return flag === 'sc' || flag === 'vsc' || flag === 'red' ? flag : null
}

// The live pit board: where each running car would rejoin if it stopped now. The stop costs the circuit's
// figure for the flag that is out (nothing under a red flag), or for `neutral` when given (a what-if: 'sc',
// 'vsc', 'red' or null for green), plus `extra` seconds for a slow stop. Each row: { number, pos, group, time,
// car, tyre: { compound, age, fresh }, rejoin: { position, lost, ahead, behind, traffic, chaser, margin }, chances,
// undercutOn }. chaser: the car right behind on the road now; margin: how much more the stop could cost before
// it passes (minus: how much the stop is short of keeping the place).
export function liveBoard(view, losses, { extra = 0, neutral: asked } = {}) {
  const neutral = asked === undefined ? liveNeutral(view) : asked
  const loss = lossFor(losses, neutral) + (neutral === 'red' ? 0 : extra)
  const rows = liveOrder(view)
  const tyreOf = (car) => (car.tyre?.compound ? { compound: car.tyre.compound.toLowerCase(), age: car.tyre.laps ?? null, fresh: Boolean(car.tyre.fresh) } : null)
  return {
    neutral,
    loss,
    rows: rows.map((row, index) => {
      const tyre = tyreOf(row.car)
      if (row.time === null || row.car.inPit) return { ...row, tyre, rejoin: null, chances: [], undercutOn: null }
      const projected = row.time + loss
      const field = rows.filter((other) => other !== row && other.group === row.group && other.time !== null)
      const aheadList = field.filter((other) => other.time <= projected).sort((a, b) => b.time - a.time)
      const behindList = field.filter((other) => other.time > projected).sort((a, b) => a.time - b.time)
      const position = rows.filter((other) => other.group < row.group).length + aheadList.length + 1
      const next = field.filter((other) => other.time > row.time).sort((a, b) => a.time - b.time)[0] || null
      const rejoin = {
        position,
        lost: position - (index + 1),
        ahead: aheadList[0] ? { number: aheadList[0].number, gap: projected - aheadList[0].time } : null,
        behind: behindList[0] ? { number: behindList[0].number, gap: behindList[0].time - projected } : null,
        traffic: neutral !== 'red' && Boolean(aheadList[0] && projected - aheadList[0].time < TRAFFIC),
        chaser: next ? { number: next.number, gap: next.time - row.time } : null,
        margin: next ? next.time - row.time - loss : null
      }
      const chances = []
      if (rejoin.lost === 0) chances.push('free')
      if (neutral === 'sc' || neutral === 'vsc') chances.push('cheap')
      const aheadCar = index > 0 ? rows[index - 1] : null
      const aheadTyre = aheadCar ? tyreOf(aheadCar.car) : null
      if (
        neutral !== 'red' && aheadCar && aheadCar.group === row.group && aheadCar.time !== null &&
        row.time - aheadCar.time <= UNDERCUT_RANGE && tyre?.age >= UNDERCUT_TYRE_AGE && aheadTyre?.age >= tyre.age
      ) chances.push('undercut')
      return { ...row, tyre, rejoin, chances, undercutOn: chances.includes('undercut') ? aheadCar.number : null }
    })
  }
}

// ---------- live: the next laps ----------

// A lap time as the live timing writes it ("1:24.243" or "84.243") in seconds, or null.
export function lapSeconds(value) {
  const text = String(value ?? '').trim()
  const long = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(text)
  if (long) return Number(long[1]) * 60 + Number(long[2])
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : null
}

const PACE_LAPS = 5

// The laps each car has completed since the page opened, kept as they come: history is a Map number ->
// [{ lap, time, stint, clean }], and a new entry is added when a car's lap count moves on. A lap is clean when it was run
// under green, not in or out of the pits, and on the same set of tyres as the one before it.
export function recordLaps(history, view) {
  const next = new Map(history)
  let changed = false
  const green = !liveNeutral(view)
  for (const number of view?.order || []) {
    const car = view.cars?.[number]
    const time = lapSeconds(car?.lastLap?.value)
    if (!car || !Number.isFinite(car.laps) || time === null) continue
    const list = next.get(number) || []
    const last = list[list.length - 1]
    if (last && last.lap >= car.laps) continue
    const stint = car.tyre?.stint ?? null
    const clean = green && !car.inPit && !car.pitOut && (!last || last.stint === stint)
    next.set(number, [...list.slice(-(PACE_LAPS * 2)), { lap: car.laps, time, stint, clean }])
    changed = true
  }
  return changed ? next : history
}

// Each car's recent pace from its clean laps: the median of the last five within 5% of its best, and no slower
// than 8% off the field's usual best (an out lap is not a pace). Map number -> seconds.
export function recentPaces(history) {
  const bests = new Map()
  for (const [number, list] of history) {
    const times = list.filter((item) => item.clean).map((item) => item.time)
    if (times.length) bests.set(number, Math.min(...times))
  }
  if (bests.size === 0) return new Map()
  const usual = median([...bests.values()])
  const paces = new Map()
  for (const [number, list] of history) {
    const best = bests.get(number)
    if (best === undefined || best > usual * 1.08) continue
    const times = list.filter((item) => item.clean && item.time <= best * 1.05).slice(-PACE_LAPS).map((item) => item.time)
    if (times.length) paces.set(number, median(times))
  }
  return paces
}

// For one car on a green track: where a stop at the end of this lap and of each of the next `laps` would put it,
// if every car kept its recent pace (cars without one at the field's median): [{ in: laps from now, position,
// ahead: { number, gap } }]. Empty when the car or the paces are not known.
export function liveWindow(view, losses, number, paces, { extra = 0, laps = 5 } = {}) {
  const rows = liveOrder(view).filter((row) => row.time !== null)
  const self = rows.find((row) => row.number === number)
  const known = rows.map((row) => paces.get(row.number)).filter(Number.isFinite)
  if (!self || self.car.inPit || known.length === 0) return []
  const typical = median(known)
  const pace = (row) => paces.get(row.number) ?? typical
  const loss = losses.normal + extra
  const field = rows.filter((other) => other !== self && other.group === self.group)
  const before = rows.filter((other) => other.group < self.group).length
  const result = []
  for (let k = 0; k <= laps; k += 1) {
    const at = (row) => row.time + k * pace(row)
    const projected = at(self) + loss
    const ahead = field.filter((other) => at(other) <= projected).sort((a, b) => at(b) - at(a))
    result.push({ in: k, position: before + ahead.length + 1, ahead: ahead[0] ? { number: ahead[0].number, gap: projected - at(ahead[0]) } : null })
  }
  return result
}
