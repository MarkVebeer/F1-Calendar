// Links to the calendar feed (server/calendarFeed.js) for the choices made in the settings: which sessions, and a
// reminder. Kept in the browser, so the settings show the same choice next time.

export const FEED_SESSIONS = [
  ['race', 'Race'],
  ['q', 'Qualifying'],
  ['sprint', 'Sprint'],
  ['sq', 'Sprint Qualifying'],
  ['fp', 'Practice'],
  ['testing', 'Testing']
]
export const FEED_REMINDERS = [[0, 'None'], [15, '15 min'], [30, '30 min'], [60, '1 hour']]

const STORAGE_KEY = 'f1-calendar-feed'
const ALL = FEED_SESSIONS.map(([value]) => value)

export function defaultFeedChoice() {
  return { sessions: ALL, reminder: 0 }
}

// The feed's query string: nothing for the defaults, so the plain link stays short.
export function feedQuery({ sessions = ALL, reminder = 0 } = {}) {
  const params = []
  const kept = ALL.filter((value) => sessions.includes(value))
  if (kept.length && kept.length < ALL.length) params.push(`sessions=${kept.join(',')}`)
  if (reminder > 0) params.push(`reminder=${reminder}`)
  return params.length ? `?${params.join('&')}` : ''
}

// https://… to copy, webcal://… for Apple Calendar and Outlook, and Google Calendar's own page to subscribe.
export function feedLinks(choice, origin) {
  const https = `${origin}/api/calendar.ics${feedQuery(choice)}`
  const webcal = https.replace(/^https?:\/\//, 'webcal://')
  return { https, webcal, google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}` }
}

// The file with one weekend's sessions, to add once.
export function weekendFeedLink(weekendKey) {
  return `/api/calendar.ics?weekend=${weekendKey}`
}

export function loadFeedChoice(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage?.getItem(STORAGE_KEY) || 'null')
    const sessions = Array.isArray(saved?.sessions) ? ALL.filter((value) => saved.sessions.includes(value)) : ALL
    const reminder = FEED_REMINDERS.some(([value]) => value === saved?.reminder) ? saved.reminder : 0
    return { sessions: sessions.length ? sessions : ALL, reminder }
  } catch {
    return defaultFeedChoice()
  }
}

export function saveFeedChoice(choice, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(choice))
  } catch {
    // Private mode or storage turned off: the choice lasts for this visit.
  }
}
