// The telemetry page's data rules (Telemetry.jsx, TelemetryCharts.jsx), kept apart from the markup so they can
// be tested: addresses, lap and session figures, the race order lap by lap, and two or three laps compared
// along the distance. The server's shapes are described in server/telemetry/service.js.

export const VIEWS = ['compare', 'session', 'season', 'strategy']
export const MAX_LAPS = 3
export const MAX_DRIVERS = 3
const SESSION_KEYS = new Set(['fp1', 'fp2', 'fp3', 'sq', 'sprint', 'q', 'race'])

// ---------- addresses ----------
//
// #/2025/yas_marina/q/compare?laps=1.17,4.18   two laps of qualifying compared (car.lap)
// #/2025/yas_marina/race/session?drivers=1,4    the race's laps, with two drivers picked out
// #/2025/yas_marina/race/strategy?lap=30&car=1  the strategy at the end of lap 30, for car 1
// #/2025/season (or with a weekend and session before /season, kept for the way back)

const EMPTY_ROUTE = { season: null, weekend: null, session: null, view: 'compare', laps: [], drivers: [], lap: null, car: null }

const intList = (value, pattern = /^\d{1,3}$/) =>
  String(value || '')
    .split(',')
    .filter((item) => pattern.test(item))
    .map(Number)

export function parseTelemetryRoute(hash) {
  const raw = String(hash || '').replace(/^#\/?/, '')
  const [path, query = ''] = raw.split('?')
  const parts = path.split('/').filter(Boolean).map((part) => part.toLowerCase())
  if (!/^\d{4}$/.test(parts[0] || '')) return { ...EMPTY_ROUTE }
  const route = { ...EMPTY_ROUTE, season: Number(parts[0]) }
  if (parts[1] === 'season') return { ...route, view: 'season' }

  if (parts[1] && /^[a-z0-9_-]{1,40}$/.test(parts[1])) route.weekend = parts[1]
  if (route.weekend && SESSION_KEYS.has(parts[2])) route.session = parts[2]
  if (route.session && VIEWS.includes(parts[3])) route.view = parts[3]

  const params = new URLSearchParams(query)
  const seen = new Set()
  route.laps = String(params.get('laps') || '')
    .split(',')
    .map((item) => /^(\d{1,2})\.(\d{1,3})$/.exec(item))
    .filter(Boolean)
    .map((match) => ({ number: Number(match[1]), lap: Number(match[2]) }))
    .filter((item) => item.lap > 0 && !seen.has(`${item.number}.${item.lap}`) && seen.add(`${item.number}.${item.lap}`))
    .slice(0, MAX_LAPS)
  route.drivers = [...new Set(intList(params.get('drivers'), /^\d{1,2}$/))].slice(0, MAX_DRIVERS)
  const lap = Number.parseInt(params.get('lap'), 10)
  route.lap = Number.isFinite(lap) && lap > 0 ? lap : null
  const car = Number.parseInt(params.get('car'), 10)
  route.car = Number.isFinite(car) && car > 0 ? car : null
  return route
}

export function telemetryHash(route) {
  if (!route?.season) return ''
  if (!route.weekend || !route.session) return route.view === 'season' ? `#/${route.season}/season` : `#/${route.season}`
  const params = []
  if (route.view === 'compare' && route.laps?.length) params.push(`laps=${route.laps.map((item) => `${item.number}.${item.lap}`).join(',')}`)
  if ((route.view === 'session' || route.view === 'strategy') && route.drivers?.length) params.push(`drivers=${route.drivers.join(',')}`)
  if (route.view === 'strategy' && route.lap) params.push(`lap=${route.lap}`)
  if (route.view === 'strategy' && route.car) params.push(`car=${route.car}`)
  return `#/${route.season}/${route.weekend}/${route.session}/${route.view || 'compare'}${params.length ? `?${params.join('&')}` : ''}`
}

export function telemetryHref(route) {
  return `/telemetry${telemetryHash(route)}`
}

export function sameTelemetryRoute(a, b) {
  return telemetryHash(a) === telemetryHash(b) && a.view === b.view
}

// ---------- numbers as text ----------

const MINUS = '−'

// 83.456 -> "1:23.456"; 59.1 -> "59.100".
export function formatLapTime(seconds, digits = 3) {
  if (!Number.isFinite(seconds)) return ''
  const sign = seconds < 0 ? MINUS : ''
  const value = Math.abs(seconds)
  const minutes = Math.floor(value / 60)
  const rest = (value - minutes * 60).toFixed(digits)
  if (minutes === 0) return `${sign}${rest}`
  return `${sign}${minutes}:${rest.padStart(digits + 3, '0')}`
}

// A difference: "+0.123", "−0.045", "0.000".
export function formatDelta(seconds, digits = 3) {
  if (!Number.isFinite(seconds)) return ''
  const fixed = Math.abs(seconds).toFixed(digits)
  if (Number(fixed) === 0) return (0).toFixed(digits)
  return `${seconds < 0 ? MINUS : '+'}${fixed}`
}

// A gap behind: "+12.345", or "+1:02.345" past a minute.
export function formatGap(seconds, digits = 3) {
  if (!Number.isFinite(seconds)) return ''
  return `+${formatLapTime(Math.max(0, seconds), digits)}`
}

export function formatDistance(metres) {
  return Number.isFinite(metres) ? `${Math.round(metres).toLocaleString('en-GB')} m` : ''
}

export const COMPOUND_NAMES = { soft: 'Soft', medium: 'Medium', hard: 'Hard', intermediate: 'Intermediate', wet: 'Wet', unknown: 'Unknown' }
export const COMPOUND_LETTERS = { soft: 'S', medium: 'M', hard: 'H', intermediate: 'I', wet: 'W', unknown: '?' }

// ---------- small statistics ----------

export function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (sorted.length === 0) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function standardDeviation(values) {
  const list = values.filter(Number.isFinite)
  if (list.length < 2) return null
  const mean = list.reduce((sum, value) => sum + value, 0) / list.length
  return Math.sqrt(list.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (list.length - 1))
}

// Least squares: { intercept, slope } of y on x, or null with fewer than two distinct x.
export function linearFit(points) {
  const list = points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
  if (list.length < 2) return null
  const meanX = list.reduce((sum, [x]) => sum + x, 0) / list.length
  const meanY = list.reduce((sum, [, y]) => sum + y, 0) / list.length
  const sxx = list.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0)
  if (sxx === 0) return null
  const slope = list.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0) / sxx
  return { intercept: meanY - slope * meanX, slope }
}

// ---------- a session ----------

// The session payload with lookups: drivers by number, each car's laps in order, stints, and the race length.
export function indexSession(payload) {
  const drivers = new Map((payload?.drivers || []).map((driver) => [driver.number, driver]))
  const laps = new Map()
  for (const row of payload?.laps || []) {
    if (!laps.has(row.number)) laps.set(row.number, [])
    laps.get(row.number).push(row)
    // A car that is in the laps but not in the entry list still gets a name.
    if (!drivers.has(row.number)) drivers.set(row.number, { number: row.number, id: `car_${row.number}`, code: String(row.number), first: '', last: `Car ${row.number}`, team: null })
  }
  for (const list of laps.values()) list.sort((a, b) => a.lap - b.lap)
  const stints = new Map()
  for (const stint of payload?.stints || []) {
    if (!stints.has(stint.number)) stints.set(stint.number, [])
    stints.get(stint.number).push(stint)
  }
  const lapCount = Math.max(0, ...[...laps.values()].map((list) => list[list.length - 1]?.lap || 0))
  return { payload, drivers, laps, stints, lapCount, kind: payload?.session?.kind || 'practice' }
}

export function lapOf(index, number, lap) {
  return index.laps.get(number)?.find((row) => row.lap === lap) || null
}

// The stint a lap was driven in, and the tyre's age at the end of that lap.
export function tyreOn(index, number, lap) {
  const stint = (index.stints.get(number) || []).find((item) => lap >= item.from && (item.to === null || lap <= item.to)) || null
  if (!stint) return null
  return { compound: stint.compound, age: stint.age + (lap - stint.from) + 1, stint: stint.stint, fresh: stint.age === 0 }
}

// A lap that counts for a best time: timed and not deleted by the stewards.
export const isTimed = (row) => Number.isFinite(row?.time) && !row.deleted

// A lap that shows race pace: timed, not the first lap, not in or out of the pits and not under a Safety Car,
// VSC or red flag.
export const isClean = (row) => isTimed(row) && row.lap > 1 && !row.in && !row.out && !row.neutral

export function bestLap(rows, part = null) {
  let best = null
  for (const row of rows || []) {
    if (!isTimed(row) || (part !== null && row.part !== part)) continue
    if (!best || row.time < best.time) best = row
  }
  return best
}

// Per car: best lap, its gap, best sectors and the ideal lap they add up to, top speeds, laps driven, and how
// consistent the clean laps were. Sorted by best lap; cars without one at the end.
export function sessionTable(index) {
  const rows = []
  for (const [number, list] of index.laps) {
    const timed = list.filter(isTimed)
    const best = bestLap(list)
    const sector = (key) => {
      const values = timed.map((row) => row[key]).filter(Number.isFinite)
      return values.length ? Math.min(...values) : null
    }
    const s1 = sector('s1')
    const s2 = sector('s2')
    const s3 = sector('s3')
    const speeds = (key) => {
      const values = list.map((row) => row[key]).filter(Number.isFinite)
      return values.length ? Math.max(...values) : null
    }
    // Consistency: the spread of clean laps within 107% of the car's best, as a standard deviation.
    const clean = best ? list.filter((row) => isClean(row) && row.time <= best.time * 1.07).map((row) => row.time) : []
    rows.push({
      number,
      driver: index.drivers.get(number),
      best,
      s1,
      s2,
      s3,
      ideal: s1 !== null && s2 !== null && s3 !== null ? s1 + s2 + s3 : null,
      i1: speeds('i1'),
      i2: speeds('i2'),
      st: speeds('st'),
      laps: list.length,
      clean: clean.length,
      spread: clean.length >= 5 ? standardDeviation(clean) : null,
      parts: [1, 2, 3].map((part) => bestLap(list, part))
    })
  }
  rows.sort((a, b) => (a.best?.time ?? Infinity) - (b.best?.time ?? Infinity) || a.number - b.number)
  const leader = rows[0]?.best?.time ?? null
  return rows.map((row, position) => ({ ...row, pos: row.best ? position + 1 : null, gap: row.best && leader !== null ? row.best.time - leader : null }))
}

// The fastest value of each column, for marking the best sector or speed in a table.
export function columnBests(rows, keys) {
  const best = {}
  for (const key of keys) {
    const values = rows.map((row) => (typeof row[key] === 'object' ? row[key]?.time : row[key])).filter(Number.isFinite)
    best[key] = values.length ? (['i1', 'i2', 'st'].includes(key) ? Math.max(...values) : Math.min(...values)) : null
  }
  return best
}

// ---------- the race, lap by lap ----------

// When each car crossed the line at the end of each lap: Map number -> Map lap -> seconds from the session start.
export function crossings(index) {
  const result = new Map()
  for (const [number, list] of index.laps) {
    const byLap = new Map()
    for (const row of list) if (Number.isFinite(row.end)) byLap.set(row.lap, row.end)
    result.set(number, byLap)
  }
  return result
}

// The order at the end of a lap: cars that completed it by the time they crossed the line, then the cars that
// stopped before it, by laps completed. gap: behind the leader at the line (s); interval: behind the car ahead;
// lapsDown: how many times the leader had lapped the car by then.
export function orderAt(index, lap, ends = crossings(index)) {
  const leaderEnds = []
  const running = []
  const out = []
  for (const [number, byLap] of ends) {
    if (byLap.has(lap)) running.push({ number, end: byLap.get(lap) })
    else {
      const done = Math.max(0, ...[...byLap.keys()].filter((key) => key < lap))
      out.push({ number, done, end: byLap.get(done) ?? null })
    }
  }
  running.sort((a, b) => a.end - b.end)
  const leader = running[0] ? ends.get(running[0].number) : null
  if (leader) for (const [key, value] of leader) leaderEnds.push([key, value])

  const rows = running.map((car, position) => {
    const ahead = running[position - 1]
    const lapsDown = leaderEnds.filter(([key, value]) => key > lap && value < car.end).length
    return {
      number: car.number,
      pos: position + 1,
      end: car.end,
      gap: car.end - running[0].end,
      interval: ahead ? car.end - ahead.end : null,
      lapsDown,
      running: true,
      done: lap
    }
  })
  out.sort((a, b) => b.done - a.done || (a.end ?? Infinity) - (b.end ?? Infinity))
  return [
    ...rows,
    ...out.map((car, position) => ({ number: car.number, pos: rows.length + position + 1, end: car.end, gap: null, interval: null, lapsDown: 0, running: false, done: car.done }))
  ]
}

// Every car's place and gap to the leader at the end of every lap: [{ lap, order }] from lap 1.
export function raceHistory(index) {
  const ends = crossings(index)
  const history = []
  for (let lap = 1; lap <= index.lapCount; lap += 1) history.push({ lap, order: orderAt(index, lap, ends) })
  return history
}

// Head to head over a race: how far each car was behind `reference` as both crossed the line at the end of each
// lap (minus: ahead), whatever their places. Map number -> [[lap, seconds or null]], null once either is out.
export function headToHead(index, reference, numbers, ends = crossings(index)) {
  const own = ends.get(reference) || new Map()
  const result = new Map()
  for (const number of numbers) {
    if (number === reference) continue
    const theirs = ends.get(number) || new Map()
    const points = []
    for (let lap = 1; lap <= index.lapCount; lap += 1) {
      points.push([lap, own.has(lap) && theirs.has(lap) ? theirs.get(lap) - own.get(lap) : null])
    }
    result.set(number, points)
  }
  return result
}

// The first car to finish each lap: Map lap -> that row. A lapped car's lap 31 can run while the leader is on
// lap 32, so "lap 31" is the leader's.
function leaderLaps(index) {
  const result = new Map()
  for (const list of index.laps.values()) {
    for (const row of list) {
      if (!Number.isFinite(row.end)) continue
      const current = result.get(row.lap)
      if (!current || row.end < current.end) result.set(row.lap, row)
    }
  }
  return result
}

// The laps the leader drove under a neutralisation, even in part: Map lap -> 'sc' | 'vsc' | 'red'. Their times
// are not racing pace.
export function neutralLaps(index) {
  const result = new Map()
  for (const [lap, row] of leaderLaps(index)) if (row.neutral) result.set(lap, row.neutral)
  return result
}

// The neutralisation in force as the leader finished each lap: Map lap -> 'sc' | 'vsc' | 'red'. That is what a
// stop at the end of the lap would have cost: a lap that started under the VSC but ended green does not count.
// Without the session's periods, the laps' own flags.
export function stopNeutral(index) {
  const periods = index.payload?.periods
  if (!periods?.length) return neutralLaps(index)
  const rank = { vsc: 1, sc: 2, red: 3 }
  const result = new Map()
  for (const [lap, row] of leaderLaps(index)) {
    let kind = null
    for (const period of periods) {
      const until = Number.isFinite(period.to) ? period.to : Infinity
      if (period.from <= row.end && row.end < until && (!kind || rank[period.kind] > rank[kind])) kind = period.kind
    }
    if (kind) result.set(lap, kind)
  }
  return result
}

// The pace of each stint: clean laps within 4% of the stint's best, their median, and the change per lap of tyre
// age from a straight-line fit (fuel burning off is in it too, so it can be negative).
export function stintPace(index) {
  const result = []
  for (const [number, stints] of index.stints) {
    const list = index.laps.get(number) || []
    for (const stint of stints) {
      const rows = list.filter((row) => row.lap >= stint.from && (stint.to === null || row.lap <= stint.to) && isClean(row))
      const best = rows.length ? Math.min(...rows.map((row) => row.time)) : null
      const kept = best === null ? [] : rows.filter((row) => row.time <= best * 1.04)
      const fit = kept.length >= 4 ? linearFit(kept.map((row) => [stint.age + (row.lap - stint.from) + 1, row.time])) : null
      result.push({
        number,
        stint: stint.stint,
        compound: stint.compound,
        from: stint.from,
        to: stint.to ?? list[list.length - 1]?.lap ?? stint.from,
        ageAtStart: stint.age,
        laps: kept.length,
        median: median(kept.map((row) => row.time)),
        best,
        slope: fit ? fit.slope : null,
        intercept: fit ? fit.intercept : null,
        points: kept.map((row) => ({ lap: row.lap, age: stint.age + (row.lap - stint.from) + 1, time: row.time }))
      })
    }
  }
  return result.sort((a, b) => a.number - b.number || a.from - b.from)
}

const PACE_LAPS = 5

// Each car's pace over the session as a whole rather than over its best lap: the median of its clean laps within
// 107% of its best clean one. In practice only long runs count, five or more clean laps in a row on one set, each
// within 4% of that set's best, which is how teams try race pace on a Friday: qualifying runs and cool-down laps
// do not. [{ number, driver, pace, gap, spread, laps, compounds, pos }], fastest first; a car with fewer than five
// such laps has no pace and comes last, without a pos.
export function sessionPace(index) {
  const longRuns = index.kind === 'practice'
  const rows = []
  for (const [number, list] of index.laps) {
    const clean = list.filter(isClean)
    const stints = index.stints.get(number) || []
    const inStint = (row, stint) => row.lap >= stint.from && (stint.to === null || row.lap <= stint.to)
    let kept = []
    if (longRuns) {
      for (const stint of stints) {
        const laps = clean.filter((row) => inStint(row, stint))
        if (laps.length === 0) continue
        const best = Math.min(...laps.map((row) => row.time))
        let run = []
        const close = () => {
          if (run.length >= PACE_LAPS) kept.push(...run)
          run = []
        }
        for (const row of laps) {
          const quick = row.time <= best * 1.04
          if (!quick || (run.length > 0 && row.lap !== run[run.length - 1].lap + 1)) close()
          if (quick) run.push(row)
        }
        close()
      }
    } else {
      const best = clean.length ? Math.min(...clean.map((row) => row.time)) : null
      kept = best === null ? [] : clean.filter((row) => row.time <= best * 1.07)
    }
    const times = kept.map((row) => row.time)
    const enough = times.length >= PACE_LAPS
    const compounds = stints.filter((stint) => kept.some((row) => inStint(row, stint))).map((stint) => stint.compound)
    rows.push({
      number,
      driver: index.drivers.get(number),
      pace: enough ? median(times) : null,
      spread: enough ? standardDeviation(times) : null,
      laps: times.length,
      compounds: [...new Set(compounds)]
    })
  }
  rows.sort((a, b) => (a.pace ?? Infinity) - (b.pace ?? Infinity) || a.number - b.number)
  const leader = rows[0]?.pace ?? null
  return rows.map((row, position) => ({ ...row, pos: row.pace !== null ? position + 1 : null, gap: row.pace !== null && leader !== null ? row.pace - leader : null }))
}

// ---------- laps compared along the distance ----------

// The index of the last sample at or before `value` in an ascending list.
function floorIndex(list, value) {
  let low = 0
  let high = list.length - 1
  if (value <= list[0]) return 0
  if (value >= list[high]) return high
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (list[middle] <= value) low = middle
    else high = middle
  }
  return low
}

const STEPPED = new Set(['gear', 'brake', 'drs'])

// A channel's value at a distance along a lap: straight-line between samples, or the last sample for gear,
// brake and DRS.
export function valueAt(trace, key, distance) {
  const series = key === 't' ? trace.t : trace[key]
  if (!series) return null
  const index = floorIndex(trace.d, distance)
  if (STEPPED.has(key) || index >= trace.d.length - 1) return series[index]
  const span = trace.d[index + 1] - trace.d[index]
  const share = span > 0 ? Math.min(1, Math.max(0, (distance - trace.d[index]) / span)) : 0
  return series[index] + (series[index + 1] - series[index]) * share
}

export const timeAt = (trace, distance) => valueAt(trace, 't', distance)

// A lap stretched or shrunk to `length` metres, so laps of slightly different measured lengths line up.
export function scaleTrace(trace, length) {
  const factor = trace.length > 0 ? length / trace.length : 1
  return { ...trace, d: trace.d.map((value) => value * factor), length }
}

// Where each corner sits on a lap of `length` metres, from its share of the lap.
export function cornerDistances(corners, length) {
  return (corners || []).map((corner) => ({ ...corner, label: `${corner.number}${corner.letter || ''}`, distance: corner.share * length }))
}

// OpenF1 now and then dates a lap's start a few tenths away from its car data (2026 Abu Dhabi FP3: Lindblad's
// lap 8, by 0.7 s). The whole trace then sits tens of metres along from where the car was, and its gap to another
// lap swings by a second or more at every slow corner, where those metres take longest. Its speed curve gives it
// away: it fits the reference's best when moved by the same distance all round the lap. A real difference in
// driving (a later braker, more speed through one corner) moves only the stretches around it, so the windows
// disagree and the lap is left as it is.
const OFFSET = { every: 100, half: 150, reach: 150, minSpread: 12, minWindows: 10, minShift: 15, maxDisagreement: 8 }

// How far along `trace` sits from `reference` (both on the same length): the shift in metres that best fits its
// speed to the reference's, over windows all round the lap. Null unless the windows agree on a clear shift.
export function lapOffset(reference, trace, options = {}) {
  const { every, half, reach, minSpread, minWindows, minShift, maxDisagreement } = { ...OFFSET, ...options }
  const length = reference.length
  if (!(length > 2 * half) || !trace?.d?.length || !reference?.d?.length) return null
  // The trace's speed every metre, from `reach` before the line to `reach` past the end.
  const speeds = new Float64Array(Math.ceil(length) + 2 * reach + 1)
  for (let index = 0; index < speeds.length; index += 1) speeds[index] = valueAt(trace, 'speed', index - reach)
  const last = speeds.length - 1

  const shifts = []
  const count = Math.floor((2 * half) / 5) + 1
  const values = new Float64Array(count)
  const places = new Int32Array(count) // where each point sits in `speeds`, unshifted
  for (let centre = half; centre <= length - half; centre += every) {
    let mean = 0
    for (let point = 0; point < count; point += 1) {
      const distance = centre - half + point * 5
      values[point] = valueAt(reference, 'speed', distance)
      places[point] = Math.round(distance) + reach
      mean += values[point] / count
    }
    let spread = 0
    for (let point = 0; point < count; point += 1) spread += (values[point] - mean) ** 2 / count
    if (Math.sqrt(spread) < minSpread) continue // a straight at one speed fits any shift
    const errorAt = (shift) => {
      let error = 0
      for (let point = 0; point < count; point += 1) {
        const place = places[point] + shift
        const difference = speeds[place < 0 ? 0 : place > last ? last : place] - values[point]
        error += difference * difference
      }
      return error
    }
    // Every 5 m first, then metre by metre around the best of those.
    let best = 0
    let bestError = Infinity
    for (let shift = -reach; shift <= reach; shift += 5) {
      const error = errorAt(shift)
      if (error < bestError) [best, bestError] = [shift, error]
    }
    const coarse = best
    for (let shift = Math.max(-reach, coarse - 4); shift <= Math.min(reach, coarse + 4); shift += 1) {
      const error = errorAt(shift)
      if (error < bestError) [best, bestError] = [shift, error]
    }
    if (Math.abs(best) < reach) shifts.push(best)
  }
  if (shifts.length < minWindows) return null
  const shift = median(shifts)
  const disagreement = median(shifts.map((value) => Math.abs(value - shift)))
  if (Math.abs(shift) < minShift || disagreement > maxDisagreement) return null
  return { shift, disagreement, windows: shifts.length }
}

const CHANNELS = ['speed', 'throttle', 'brake', 'gear', 'rpm', 'drs']

// The trace moved back by `shift` metres (from lapOffset: it fits the reference at distance + shift), with its
// clock restarted where it crosses the line. The stretch pushed past one end wraps round to the other, as the car
// crosses the line at the same place each lap. Keeps the lap time, so the gap still ends at the lap time difference.
// Also returns `seconds`, how far OpenF1's start was from the line: positive when it was dated late.
export function shiftTrace(trace, shift) {
  const length = trace.length
  const lapTime = trace.t[trace.t.length - 1]
  // Where the car crosses the line, on the trace's own distance; its clock there reads lapTime at the end, 0 at the start.
  const line = shift < 0 ? length + shift : shift
  const offset = shift < 0 ? lapTime - timeAt(trace, line) : -timeAt(trace, line)
  const rows = trace.d
    .map((distance, index) => {
      let at = distance - shift
      let time = trace.t[index] + offset
      if (at > length) {
        at -= length
        time -= lapTime
      } else if (at < 0) {
        at += length
        time += lapTime
      }
      return { at, time, index }
    })
    .filter((row) => row.at > 0 && row.at < length)
    .sort((a, b) => a.at - b.at)
    // The trace's first and last samples are the same place a lap apart: once wrapped, one of them is enough.
    .filter((row, index, list) => index === 0 || row.at - list[index - 1].at > 0.01)
  const result = { ...trace, d: [0, ...rows.map((row) => row.at), length], t: [0, ...rows.map((row) => row.time), lapTime] }
  for (const key of CHANNELS) {
    if (!trace[key]) continue
    const atLine = valueAt(trace, key, line)
    result[key] = [atLine, ...rows.map((row) => trace[key][row.index]), atLine]
  }
  return { trace: result, seconds: offset }
}

// laps: [{ trace, ...anything }] with the reference first. Returns the laps scaled to the reference's length (and,
// if one sits along from the reference, moved back into step: `shifts`), the gap to the reference along the lap
// (sampled every `step` metres), the mini-sectors with who was fastest in each, and corner-by-corner figures.
export function compareLaps(laps, { corners = [], step = 5, sectors = 25 } = {}) {
  if (!laps.length) return null
  const length = laps[0].trace.length
  const scaled = laps.map((lap) => scaleTrace(lap.trace, length))
  const shifts = scaled.map((trace, index) => {
    if (index === 0) return null
    const found = lapOffset(scaled[0], trace)
    if (!found) return null
    const { trace: moved, seconds } = shiftTrace(trace, found.shift)
    return { metres: Math.abs(found.shift), seconds: Math.abs(seconds), moved }
  })
  const traces = scaled.map((trace, index) => shifts[index]?.moved || trace)
  const grid = []
  for (let distance = 0; distance < length; distance += step) grid.push(distance)
  grid.push(length)

  const reference = traces[0]
  const delta = traces.map((trace, index) => (index === 0 ? null : grid.map((distance) => timeAt(trace, distance) - timeAt(reference, distance))))

  const miniSectors = []
  for (let index = 0; index < sectors; index += 1) {
    const from = (length * index) / sectors
    const to = (length * (index + 1)) / sectors
    const times = traces.map((trace) => timeAt(trace, to) - timeAt(trace, from))
    const fastest = Math.min(...times)
    miniSectors.push({ from, to, times, winner: times.indexOf(fastest), margin: [...times].sort((a, b) => a - b)[1] - fastest })
  }

  return {
    length,
    traces,
    shifts: shifts.map((item) => (item ? { metres: Math.round(item.metres), seconds: item.seconds } : null)),
    grid,
    delta,
    miniSectors,
    corners: cornerFigures(traces, cornerDistances(corners, length), length)
  }
}

// For each corner and lap: the lowest speed and where, where the braking started, the speed going in and coming
// out, and the time spent from halfway after the previous corner to halfway to the next one.
export function cornerFigures(traces, corners, length) {
  return corners.map((corner, position) => {
    const previous = corners[position - 1]
    const next = corners[position + 1]
    const zoneFrom = previous ? (previous.distance + corner.distance) / 2 : Math.max(0, corner.distance - 150)
    const zoneTo = next ? (corner.distance + next.distance) / 2 : Math.min(length, corner.distance + 150)
    const lowFrom = Math.max(zoneFrom, corner.distance - 120)
    const lowTo = Math.min(zoneTo, corner.distance + 120)

    const laps = traces.map((trace) => {
      let minSpeed = Infinity
      let minAt = corner.distance
      let minIndex = floorIndex(trace.d, corner.distance)
      for (let index = 0; index < trace.d.length; index += 1) {
        const distance = trace.d[index]
        if (distance < lowFrom || distance > lowTo) continue
        if (trace.speed[index] < minSpeed) {
          minSpeed = trace.speed[index]
          minAt = distance
          minIndex = index
        }
      }
      if (!Number.isFinite(minSpeed)) minSpeed = valueAt(trace, 'speed', corner.distance)

      // Braking: the first application in the 400 m before the slowest point, not reaching back past the
      // previous corner.
      let brakeAt = null
      const searchFrom = Math.max(previous ? previous.distance : 0, minAt - 400)
      for (let index = 0; index <= minIndex; index += 1) {
        if (trace.d[index] < searchFrom) continue
        if (trace.brake[index] > 0) {
          brakeAt = trace.d[index]
          break
        }
      }
      const time = timeAt(trace, zoneTo) - timeAt(trace, zoneFrom)
      return {
        minSpeed: Math.round(minSpeed),
        minAt,
        brakeAt,
        entrySpeed: brakeAt !== null ? Math.round(valueAt(trace, 'speed', brakeAt)) : null,
        exitSpeed: Math.round(valueAt(trace, 'speed', zoneTo)),
        time
      }
    })
    const reference = laps[0]
    return {
      ...corner,
      zoneFrom,
      zoneTo,
      laps: laps.map((lap) => ({
        ...lap,
        delta: lap.time - reference.time,
        brakeLater: lap.brakeAt !== null && reference.brakeAt !== null ? lap.brakeAt - reference.brakeAt : null
      }))
    }
  })
}

// Where the lap was won: the corners with the biggest time difference between the first two laps.
export function decisiveCorners(comparison, count = 3) {
  if (!comparison || comparison.traces.length < 2) return []
  return [...comparison.corners]
    .map((corner) => ({ corner, gain: corner.laps[1].delta }))
    .sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain))
    .slice(0, count)
}

// The laps a comparison opens with when none were picked: the best laps of the two fastest cars.
export function defaultLaps(index, count = 2) {
  return sessionTable(index)
    .filter((row) => row.best)
    .slice(0, count)
    .map((row) => ({ number: row.number, lap: row.best.lap }))
}

// The cars a session or strategy view picks out when none were chosen: the first three of the order.
export function defaultDrivers(index) {
  if (index.kind === 'race' && index.lapCount > 0) {
    return orderAt(index, index.lapCount).slice(0, MAX_DRIVERS).map((row) => row.number)
  }
  return sessionTable(index).filter((row) => row.best).slice(0, MAX_DRIVERS).map((row) => row.number)
}

export function driverLabel(driver) {
  return driver?.code || (driver ? String(driver.number) : '')
}

export function driverFullName(driver) {
  return [driver?.first, driver?.last].filter(Boolean).join(' ') || driver?.code || 'Unknown driver'
}
