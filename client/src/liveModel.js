// The Live page's data rules, kept apart from the markup so they can be tested.
// The server sends the page whole ("snapshot") and then what changed ("patch"); see server/live/api.js.

// The view after a patch, or null when the patch does not follow the view (a missed event): the page then
// waits for the next snapshot, which the stream sends on reconnect.
export function applyPatch(live, patch) {
  if (!live?.view || patch.seq !== live.seq + 1) return null
  const { seq, updatedAt, cars, ...fields } = patch
  return {
    ...live,
    seq,
    updatedAt,
    view: { ...live.view, ...fields, cars: cars ? { ...live.view.cars, ...cars } : live.view.cars }
  }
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
