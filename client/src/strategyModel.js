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
// { position, ahead: { number, gap }, behind: { number, gap }, lost: places lost, traffic: true when it comes out
// within 1.5 s of another car }. The other cars are where they crossed the line on the same lap.
export function rejoin(order, number, loss) {
  const car = order.find((row) => row.number === number)
  if (!car || !car.running) return null
  const projected = car.end + loss
  const others = order.filter((row) => row.running && row.number !== number)
  const ahead = others.filter((row) => row.end <= projected).sort((a, b) => b.end - a.end)[0] || null
  const behind = others.filter((row) => row.end > projected).sort((a, b) => a.end - b.end)[0] || null
  const position = others.filter((row) => row.end <= projected).length + 1
  return {
    position,
    lost: position - car.pos,
    ahead: ahead ? { number: ahead.number, gap: projected - ahead.end } : null,
    behind: behind ? { number: behind.number, gap: behind.end - projected } : null,
    traffic: Boolean((ahead && projected - ahead.end < TRAFFIC) || (behind && behind.end - projected < TRAFFIC))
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
      const found = rejoin(order, row.number, loss)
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
// keeps its real lap times while it is still on the tyres it really had; after that its laps come from the pace
// model. Laps under a Safety Car, VSC or red flag take the field's real median time.
//
// Returns { laps: [{ lap, position, actual, gapAhead, gapBehind, end }], finish, actualFinish } or null.
export function simulate(index, { number, fromLap, stops = [] }, losses, model = paceModel(index)) {
  const ends = crossings(index)
  const own = ends.get(number)
  if (!own?.has(fromLap)) return null
  const neutral = neutralLaps(index)
  const plan = [...stops].filter((stop) => stop.lap >= fromLap && stop.lap < index.lapCount).sort((a, b) => a.lap - b.lap)
  // A stop at the end of fromLap itself has already happened; the ones after it are the plan's to replace.
  const realStops = (index.stints.get(number) || []).filter((stint) => stint.from > fromLap + 1).map((stint) => stint.from - 1)
  const firstReal = realStops.length ? Math.min(...realStops) : Infinity
  const firstPlanned = plan.length ? plan[0].lap : Infinity
  const startTyre = tyreOn(index, number, fromLap + 1) || tyreOn(index, number, fromLap)
  if (!startTyre) return null

  let compound = startTyre.compound
  // The tyre's age as the next lap starts (tyreOn gives it at the end of the lap).
  let age = tyreOn(index, number, fromLap + 1) ? startTyre.age - 1 : startTyre.age
  let end = own.get(fromLap)
  const stopNow = plan.find((stop) => stop.lap === fromLap)
  if (stopNow) {
    end += lossFor(losses, neutral.get(fromLap) || null)
    compound = stopNow.compound
    age = 0
  }
  const realUntil = Math.min(firstReal, firstPlanned)
  const lapsOf = index.laps.get(number) || []
  const laps = []
  for (let lap = fromLap + 1; lap <= index.lapCount; lap += 1) {
    const real = lapsOf.find((row) => row.lap === lap)
    const realTime = real && Number.isFinite(real.time) && lap <= realUntil && !real.in ? real.time : null
    let time
    if (realTime !== null) time = realTime
    else if (neutral.has(lap)) time = median([...index.laps.values()].map((list) => list.find((row) => row.lap === lap)?.time).filter(Number.isFinite))
    else time = model.lapTime(number, compound, age + 1)
    if (!Number.isFinite(time)) return null
    age += 1
    end += time

    const stop = plan.find((item) => item.lap === lap)
    if (stop) {
      end += lossFor(losses, neutral.get(lap) || null)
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
