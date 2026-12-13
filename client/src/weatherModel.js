// The conditions a session was run in, from the summary the results sync keeps (server/results/weather.js):
// { start, air: { min, max }, track: { min, max }, humidity, windMax (km/h), rain: { minutes, from, to } | null,
//   series: [[minute, air, track, rain], ...] (on the telemetry page only) }

// A no-break space keeps a figure and its unit on one line.
const NBSP = ' '

function spread(range, unit) {
  if (!range) return null
  return range.min === range.max ? `${range.min}${unit}` : `${range.min}–${range.max}${unit}`
}

export function rainText(rain) {
  if (!rain) return 'Dry'
  const minutes = `${rain.minutes}${NBSP}min`
  return rain.from <= 1 ? `Rain for ${minutes} from the start` : `Rain for ${minutes}, starting ${rain.from}${NBSP}min in`
}

// { wet, condition, facts: [{ key, label, value }] } for the line under a session's name, or null with nothing to say.
export function weatherFacts(weather) {
  if (!weather) return null
  const facts = []
  if (weather.air) facts.push({ key: 'air', label: 'Air', value: spread(weather.air, `${NBSP}°C`) })
  if (weather.track) facts.push({ key: 'track', label: 'Track', value: spread(weather.track, `${NBSP}°C`) })
  if (Number.isFinite(weather.windMax) && weather.windMax > 0) facts.push({ key: 'wind', label: 'Wind', value: `up to ${weather.windMax}${NBSP}km/h` })
  if (facts.length === 0 && !weather.rain) return null
  return { wet: Boolean(weather.rain), condition: rainText(weather.rain), facts }
}

// The conditions at a moment of the session (ms): { air, track, rain } from the readings within three minutes of
// it, each figure from the nearest reading that has it (the station misses one now and then), or null.
// Rain only counts when the session had rain at all: one stray reading is the station, not the sky.
export function conditionsAt(weather, atMs) {
  const series = weather?.series
  const startMs = Date.parse(weather?.start)
  if (!Array.isArray(series) || series.length === 0 || !Number.isFinite(startMs) || !Number.isFinite(atMs)) return null
  const minute = (atMs - startMs) / 60000
  const near = series
    .map((point) => ({ distance: Math.abs(point[0] - minute), point }))
    .filter((item) => item.distance <= 3)
    .sort((a, b) => a.distance - b.distance)
  if (near.length === 0) return null
  const nearest = (index) => near.find((item) => Number.isFinite(item.point[index]))?.point[index] ?? null
  return { air: nearest(1), track: nearest(2), rain: Boolean(weather.rain) && near[0].point[3] === 1 }
}

// The conditions halfway round a lap. sessionStart: the session's start (ISO); row: { start (s from it), time (s) }.
export function lapConditions(weather, sessionStart, row) {
  const startMs = Date.parse(sessionStart)
  if (!row || !Number.isFinite(startMs) || !Number.isFinite(row.start)) return null
  const halfway = row.start + (Number.isFinite(row.time) ? row.time / 2 : 0)
  return conditionsAt(weather, startMs + halfway * 1000)
}
