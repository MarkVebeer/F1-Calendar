// The Live page's data rules, kept apart from the markup so they can be tested.
// The server sends the page whole ("snapshot") and then what changed ("patch"); see server/live/api.js.

// The view after a patch, or null when the patch does not follow the view (a missed event): the page then
// waits for the next snapshot, which the stream sends on reconnect.
export function applyPatch(live, patch) {
  if (!live?.view || patch.seq !== live.seq + 1) return null
  const { seq, at, updatedAt, cars, ...fields } = patch
  return {
    ...live,
    seq,
    at,
    updatedAt,
    view: { ...live.view, ...fields, cars: cars ? { ...live.view.cars, ...cars } : live.view.cars }
  }
}

// Plays the stream's events in order, each once its `at` (server clock) is at or before targetMs: now on the
// server's clock less the chosen TV delay. Returns { live, queue, gap }: the page to show, the events still
// to come, and gap = true when a change was missed (the stream must start over). With nothing shown yet, the
// first snapshot is shown at once rather than leaving the page empty.
export function playQueue(live, queue, targetMs) {
  let shown = live
  let index = 0
  for (; index < queue.length; index += 1) {
    const { event, data } = queue[index]
    const due = data.at === undefined || data.at <= targetMs || (!shown && event === 'snapshot')
    if (!due) break
    if (event === 'snapshot') {
      shown = data
    } else {
      const next = applyPatch(shown, data)
      if (!next) return { live: shown, queue: [], gap: true }
      shown = next
    }
  }
  return { live: shown, queue: queue.slice(index), gap: false }
}

// The time left on the session clock at nowMs: the feed states it now and then and says whether it runs.
export function clockRemainingMs(clock, nowMs) {
  if (!clock || clock.remainingMs === null || clock.remainingMs === undefined) return null
  if (!clock.running) return clock.remainingMs
  const at = Date.parse(clock.at)
  if (!Number.isFinite(at)) return clock.remainingMs
  return Math.max(0, clock.remainingMs - Math.max(0, nowMs - at))
}

export function formatClock(ms) {
  if (ms === null || ms === undefined) return null
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (value) => String(value).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

const COMPOUNDS = {
  SOFT: { letter: 'S', name: 'Soft' },
  MEDIUM: { letter: 'M', name: 'Medium' },
  HARD: { letter: 'H', name: 'Hard' },
  INTERMEDIATE: { letter: 'I', name: 'Intermediate' },
  WET: { letter: 'W', name: 'Wet' }
}

// { key, letter, name } for a compound, or null when the feed does not know it yet.
export function compound(tyre) {
  const known = COMPOUNDS[tyre?.compound]
  return known ? { key: tyre.compound.toLowerCase(), ...known } : null
}

// What sits in the gap column: the leader's lap ("Lap 58") or gap, "+1 lap" for a lapped car.
export function gapText(car, position) {
  const value = car?.gap
  if (!value) return position === 1 ? 'Leader' : ''
  if (/^LAP\s+\d+/i.test(value)) return position === 1 ? 'Leader' : value
  return value.replace(/^(\d+)\s*L$/i, (_, laps) => `+${laps} lap${laps === '1' ? '' : 's'}`)
}

// The interval column, empty for the leader.
export function intervalText(car, position) {
  const value = car?.interval
  if (!value || position === 1 || /^LAP\s+\d+/i.test(value)) return ''
  return value.replace(/^(\d+)\s*L$/i, (_, laps) => `+${laps} lap${laps === '1' ? '' : 's'}`)
}

// A short state for a car that is not simply running: in the pit lane, out of the pits, stopped, retired, out.
export function carState(car, kind) {
  if (car.retired) return { key: 'out', label: 'Out' }
  if (car.stopped) return { key: 'stopped', label: 'Stopped' }
  if (kind === 'qualifying' && car.knockedOut) return { key: 'knocked', label: 'Knocked out' }
  if (car.inPit) return { key: 'pit', label: 'In pit' }
  if (car.pitOut) return { key: 'pitout', label: 'Pit exit' }
  return null
}

// The best and last laps read in the timing colours: overall best (purple) or the driver's own best (green).
export function lapTone(lap) {
  if (!lap?.value) return null
  if (lap.overall) return 'overall'
  if (lap.personal) return 'personal'
  return null
}

// The heading's figure: laps in a race or sprint, the clock otherwise (and the qualifying part).
export function progressLine(view, nowMs) {
  if (!view) return null
  const kind = view.session?.kind
  if (kind === 'race' && view.lap?.total) {
    return { label: 'Lap', value: `${view.lap.current ?? 0} / ${view.lap.total}` }
  }
  const remaining = formatClock(clockRemainingMs(view.clock, nowMs))
  if (!remaining) return null
  const part = kind === 'qualifying' && view.part ? `Q${view.part} · ` : ''
  return { label: `${part}Remaining`, value: remaining }
}

// The flag chip's tone.
export function trackTone(track) {
  if (!track) return null
  if (track.flag === 'green') return 'clear'
  if (track.flag === 'red') return 'red'
  return 'caution'
}

// ---------- strategy ----------

// The laps the strategy chart spans: the race distance when known, otherwise as far as any car has gone.
export function strategyLaps(view) {
  const run = Math.max(0, ...Object.values(view?.cars || {}).flatMap((car) => (car.stints || []).map((stint) => stint.toLap)))
  const total = view?.session?.kind === 'race' ? view?.lap?.total || 0 : 0
  return Math.max(total, run, 1)
}

// One sentence per car for screen readers and the bar titles: "Soft laps 1–14 (used), Medium laps 15–34".
export function stintText(stint) {
  const name = compound(stint)?.name || 'Unknown tyre'
  const range = stint.laps === 0 ? 'no laps yet' : stint.laps === 1 ? `lap ${stint.fromLap}` : `laps ${stint.fromLap}–${stint.toLap}`
  return `${name} ${range}${stint.fresh ? '' : ' (used set)'}`
}

// Every pit stop so far, newest first: a stop ends one stint and starts the next. lap is the in-lap.
export function pitStops(view) {
  const stops = []
  for (const number of view?.order || []) {
    const car = view.cars[number]
    const stints = car?.stints || []
    for (let index = 1; index < stints.length; index += 1) {
      stops.push({
        key: `${number}-${index}`,
        car,
        lap: stints[index - 1].toLap,
        stop: index,
        from: compound(stints[index - 1]),
        to: compound(stints[index]),
        fresh: stints[index].fresh
      })
    }
  }
  const place = new Map((view?.order || []).map((number, index) => [number, index]))
  return stops.sort((a, b) => b.lap - a.lap || place.get(a.car.number) - place.get(b.car.number))
}

// ---------- freshness ----------

// The server sends a health event every 5 s; this long without any event means the stream is stuck.
export const STREAM_SILENT_MS = 20 * 1000
// While a session runs the feed changes several times a second; this long without anything is a problem.
export const FEED_DELAYED_MS = 30 * 1000
export const FEED_LOST_MS = 90 * 1000

export function formatAge(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

// How fresh the page is: { level: 'ok' | 'delayed' | 'lost', title, detail }.
//  connection    the page's stream to this site ('open', 'reconnecting', ...)
//  lastEventAt   when the page last heard anything from this site (its own clock)
//  health        the last health report { connected, lastFeedAt, at } and receivedAt (the page's clock):
//                the feed's age is measured on the server's clock, then carried forward on the page's
//  running       whether the session is running, the only time a silent feed means trouble
export function liveFreshness({ connection, lastEventAt, health, nowMs, running }) {
  if (connection === 'reconnecting' || connection === 'failed') {
    return { level: 'lost', title: 'Live updates interrupted', detail: 'The connection to this site dropped. Reconnecting…' }
  }
  if (lastEventAt && nowMs - lastEventAt > STREAM_SILENT_MS) {
    return { level: 'lost', title: 'Live updates interrupted', detail: `Nothing from this site for ${formatAge(nowMs - lastEventAt)}. Reconnecting…` }
  }
  if (health && health.connected === false) {
    return { level: 'lost', title: 'Live timing feed lost', detail: 'The server lost Formula 1’s timing feed and is reconnecting.' }
  }
  const lastFeedMs = Date.parse(health?.lastFeedAt)
  const serverMs = Date.parse(health?.at)
  if (running && Number.isFinite(lastFeedMs) && Number.isFinite(serverMs)) {
    const age = serverMs - lastFeedMs + Math.max(0, nowMs - (health.receivedAt ?? nowMs))
    if (age > FEED_LOST_MS) {
      return { level: 'lost', title: 'No live timing data', detail: `Nothing from Formula 1’s timing feed for ${formatAge(age)}.` }
    }
    if (age > FEED_DELAYED_MS) {
      return { level: 'delayed', title: 'Live updates delayed', detail: `The last timing data arrived ${formatAge(age)} ago.` }
    }
  }
  return { level: 'ok', title: null, detail: null }
}

// ---------- estimated map ----------

// How far ahead `to` is of `from`, both shares of a lap: 0 up to (not including) 1.
export const lapAhead = (from, to) => (((to - from) % 1) + 1) % 1

// Where a car is estimated to be at serverNowMs, as a share of the lap: moved on from its last timing point
// (p, at) at its pace (lapMs), but not past `until`, the next timing point but one.
export function estimatedProgress(car, serverNowMs) {
  const moved = Math.max(0, serverNowMs - car.at) / car.lapMs
  return (car.p + Math.min(moved, lapAhead(car.p, car.until))) % 1
}

// The point at share p of the reference lap, on a path sampled at even times through that lap.
export function pathPoint(points, p) {
  const at = lapAhead(0, p) * points.length
  const index = Math.floor(at) % points.length
  const [x1, y1] = points[index]
  const [x2, y2] = points[(index + 1) % points.length]
  const share = at - Math.floor(at)
  return [x1 + (x2 - x1) * share, y1 + (y2 - y1) * share]
}

// Turns a point by `degrees` about the origin, as the track script turns each circuit's path.
export function rotatePoint([x, y], degrees) {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return [x * cos - y * sin, x * sin + y * cos]
}

// Fits a path into a box `width` wide, `padding` in from each edge; y grows downwards on screen.
// project() places any other point (already turned like the path) on the same box.
export function fitPath(points, width, padding) {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const minX = Math.min(...xs)
  const maxY = Math.max(...ys)
  const spanX = Math.max(...xs) - minX || 1
  const spanY = maxY - Math.min(...ys) || 1
  const scale = (width - padding * 2) / spanX
  const project = ([x, y]) => [Math.round(((x - minX) * scale + padding) * 10) / 10, Math.round(((maxY - y) * scale + padding) * 10) / 10]
  return {
    width,
    height: Math.round(spanY * scale + padding * 2),
    points: points.map(project),
    project
  }
}
