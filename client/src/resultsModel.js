// Routes, session kinds and display rules for the results page (Results.jsx, ResultsTables.jsx).

// #/2026                  the 2026 weekends
// #/2026/standings        standings after the latest round; #/2026/standings/12 after round 12
// #/2026/yas_marina       a weekend's results in the sheet; #/2026/yas_marina/q opens qualifying
const ROUTE_PATTERN = /^#\/(\d{4})(?:\/([a-z0-9_-]+))?(?:\/([a-z0-9]+))?\/?$/i
const EMPTY_ROUTE = { season: null, view: 'races', round: null, weekend: null, session: null }

export function parseResultsRoute(hash) {
  const match = String(hash || '').match(ROUTE_PATTERN)
  if (!match) return EMPTY_ROUTE
  const season = Number(match[1])
  const second = match[2] ? match[2].toLowerCase() : null
  const third = match[3] ? match[3].toLowerCase() : null
  if (second === 'standings') {
    return { ...EMPTY_ROUTE, season, view: 'standings', round: third && /^\d+$/.test(third) ? Number(third) : null }
  }
  return { ...EMPTY_ROUTE, season, weekend: second, session: second ? third : null }
}

export function sameRoute(a, b) {
  return a.season === b.season && a.view === b.view && a.round === b.round && a.weekend === b.weekend && a.session === b.session
}

export function resultsHash({ season, view = 'races', round = null, weekend = null, session = null }) {
  if (!season) return ''
  if (view === 'standings') return `#/${season}/standings${round ? `/${round}` : ''}`
  if (weekend) return `#/${season}/${weekend}${session ? `/${session}` : ''}`
  return `#/${season}`
}

// A link to a results address. A whole address, not a bare #/… fragment, so it reads as a page in its own right
// (data-nav links take it over in navigation.js).
export function resultsHref(route) {
  return `/results${resultsHash(route)}`
}

const KINDS = { fp1: 'practice', fp2: 'practice', fp3: 'practice', sq: 'qualifying', q: 'qualifying', sprint: 'race', race: 'race' }

export function sessionKind(key) {
  return KINDS[key] || 'practice'
}

// The session a weekend opens on: the one asked for, else the newest with a classification, else the first.
export function pickSession(sessions, requested) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null
  return sessions.find((session) => session.key === requested)
    || [...sessions].reverse().find((session) => session.available)
    || sessions[0]
}

export function driverName(driver) {
  return [driver?.first, driver?.last].filter(Boolean).join(' ') || driver?.code || 'Unknown driver'
}

// The part of qualifying a driver reached and their time in it: { part: 'Q3', time: '1:23.956' }.
// Sprint qualifying names its parts SQ1 to SQ3.
export function qualifyingBest(row, sessionKey = 'q') {
  const prefix = sessionKey === 'sq' ? 'SQ' : 'Q'
  for (const part of ['q3', 'q2', 'q1']) {
    if (row?.[part]) return { part: `${prefix}${part[1]}`, time: row[part] }
  }
  return { part: null, time: null }
}

// The figure a row is judged by: race time or gap, best qualifying time, best practice lap.
export function rowMark(kind, row, sessionKey) {
  if (kind === 'qualifying') return qualifyingBest(row, sessionKey).time
  if (kind === 'practice') return row?.best || null
  return row?.time || null
}

// Places gained (positive) or lost from the grid, or against the previous round in the standings.
export function describeChange(change) {
  if (!Number.isFinite(change) || change === 0) return null
  const places = Math.abs(change)
  return { direction: change > 0 ? 'up' : 'down', places, label: `${change > 0 ? 'Up' : 'Down'} ${places} ${places === 1 ? 'place' : 'places'}` }
}

export function gridChange(row) {
  if (!row?.classified || !Number.isFinite(row.grid) || row.grid <= 0 || !Number.isFinite(row.pos)) return null
  return row.grid - row.pos
}

export function formatPoints(points) {
  if (!Number.isFinite(points)) return ''
  return Number.isInteger(points) ? String(points) : points.toFixed(1)
}

// Weekends of a season that belong on the results page, newest first: any with a classification or a finished session.
export function listedWeekends(weekends) {
  return (Array.isArray(weekends) ? weekends : [])
    .filter((weekend) => weekend.sessions.some((session) => session.available || session.status !== 'upcoming'))
    .sort((a, b) => b.round - a.round)
}

// The seasons on offer, newest first: every season from the first one with results, including any still
// downloading on a fresh install (their page says so).
export function seasonOptions(seasons, firstSeason, selected) {
  const newest = Math.max(0, ...(Array.isArray(seasons) ? seasons : []), selected || 0)
  if (!newest) return []
  const oldest = Math.min(newest, firstSeason || newest)
  const options = []
  for (let year = newest; year >= oldest; year -= 1) options.push(year)
  return options
}

// Planned length of each session, as the server assumes it (server/results/sessions.js).
const SESSION_MINUTES = { fp1: 60, fp2: 60, fp3: 60, sq: 45, sprint: 60, q: 60, race: 120 }
const PENDING_MS = 6 * 60 * 60 * 1000

export function sessionEndMs(session) {
  return Date.parse(session.start) + (SESSION_MINUTES[session.key] || 60) * 60 * 1000
}

// The server works a status out when it answers; the page keeps it current while it stays open.
// A session without a confirmed time counts as done two days after its date, as on the server.
export function sessionStatus(session, nowMs) {
  const start = Date.parse(session.start)
  if (!session.timeKnown) return nowMs >= start + 2 * 24 * 60 * 60 * 1000 ? 'done' : 'upcoming'
  if (nowMs >= sessionEndMs(session)) return 'done'
  return nowMs >= start ? 'live' : 'upcoming'
}

export function withStatuses(weekends, nowMs) {
  return (Array.isArray(weekends) ? weekends : []).map((weekend) => ({
    ...weekend,
    sessions: weekend.sessions.map((session) => ({ ...session, status: sessionStatus(session, nowMs) }))
  }))
}

// True while a weekend is still moving: a session is running, a classification is due, or an order is provisional.
export function awaitingResults(sessions, nowMs) {
  return sessions.some((session) => session.status === 'live'
    || session.provisional
    || (!session.available && session.status === 'done' && missingReason(session, nowMs) === 'pending'))
}

// Why a session has no classification to show: it has not started, it is running, it ended a short while ago
// (the classification is on its way), or none was published (cancelled, or never timed).
export function missingReason(session, nowMs) {
  if (session.status === 'upcoming') return 'upcoming'
  if (session.status === 'live') return 'live'
  return nowMs - sessionEndMs(session) < PENDING_MS ? 'pending' : 'missing'
}

export function locationLine(weekend) {
  const place = [weekend?.locality, weekend?.country].filter(Boolean)
  const unique = place.filter((value, index) => place.indexOf(value) === index)
  return [weekend?.circuitName, unique.join(', ')].filter(Boolean).join(' · ')
}
