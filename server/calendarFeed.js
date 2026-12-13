// The calendar as an iCalendar feed (RFC 5545), to subscribe to from Google Calendar, Apple Calendar or Outlook.
// Built from the stored events on every request: nothing here reaches an outside service.
//
// Each session keeps one UID for good (season, weekend and session), so when the feed moves a session or gives a
// TBC one its time, a subscribed calendar updates the entry it already has instead of adding another.

const { describeSession, isAllDay, isTimeTbc, weekendKey } = require('../client/src/sessions.js');
const { titleCaseName } = require('../client/src/format.js');

// What a visitor can choose to keep, by the session's slug.
const CATEGORIES = ['testing', 'fp', 'sq', 'sprint', 'q', 'race'];
const DEFAULT_MINUTES = { practice: 60, qualifying: 60, sprint: 60, race: 120 };
const MAX_REMINDER_MINUTES = 24 * 60;

// ---------- the format ----------

// TEXT values: backslash, semicolon, comma and line breaks are escaped (RFC 5545 3.3.11).
function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

// Lines longer than 75 octets go on in continuation lines that start with a space (RFC 5545 3.1), never splitting
// a character's UTF-8 bytes.
function foldLine(line) {
  const parts = [];
  let current = '';
  let size = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character, 'utf8');
    const limit = parts.length === 0 ? 75 : 74; // a continuation's leading space counts too
    if (size + bytes > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += character;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const pad = (value) => String(value).padStart(2, '0');

// 20270313T150000Z
function utcStamp(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

// 20270313, the UTC date: whole-day entries are stored as midnight UTC of their date (see server/icsParser.js).
function utcDate(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

// ---------- the sessions ----------

// 'fp', 'sq', 'sprint', 'q' or 'race' for a feed session, 'testing' for a pre-season test day, 'custom' for an
// event the site's admin added.
function categoryOf(event) {
  if (event.source === 'custom' || event.type === 'custom') return 'custom';
  if (/testing/i.test(event.name || '')) return 'testing';
  const { slug } = describeSession(event);
  return /^fp\d$/.test(slug) ? 'fp' : slug;
}

// The query string a visitor built in the settings: which sessions, a reminder, custom events or not, one weekend.
function parseFeedOptions(query = {}) {
  const asked = String(query.sessions || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter((value) => CATEGORIES.includes(value));
  const minutes = Number.parseInt(query.reminder, 10);
  return {
    categories: asked.length ? [...new Set(asked)] : CATEGORIES,
    reminder: Number.isFinite(minutes) && minutes > 0 && minutes <= MAX_REMINDER_MINUTES ? minutes : null,
    custom: query.custom !== '0',
    weekend: typeof query.weekend === 'string' && /^\d{4}\/[a-z0-9_-]+$/i.test(query.weekend) ? query.weekend.toLowerCase() : null
  };
}

// "Abu Dhabi Grand Prix" rather than the feed's "ETIHAD AIRWAYS ABU DHABI GRAND PRIX": the plain name from the
// season's schedule, or the circuit's name in the latest season that has one, as next season's schedule comes out
// later than its calendar. Test days and circuits never raced keep the feed's own name, re-cased.
function grandPrixName(event, namesByCircuit) {
  const feedName = String(event.name || '').trim();
  const recased = feedName === feedName.toUpperCase() ? titleCaseName(feedName) : feedName;
  if (/testing/i.test(feedName) || !event.circuit_id) return recased;
  const season = new Date(event.date).getUTCFullYear();
  const known = namesByCircuit?.get(event.circuit_id);
  if (!known?.length) return recased;
  const same = known.find((item) => item.season === season);
  if (same) return same.name;
  const earlier = known.filter((item) => item.season < season).sort((a, b) => b.season - a.season)[0];
  return earlier ? earlier.name : recased;
}

function uniqueValues(values) {
  return values.filter((value, index) => value && values.indexOf(value) === index);
}

// ---------- the feed ----------

// events: rows as stored (see /api/races). namesByCircuit: Map circuitId -> [{ season, name }] from the results
// schedules. siteUrl: the public address, for links and UIDs. syncedAt: when the calendar was last read from F1.
function buildCalendarFeed(events, { options = parseFeedOptions(), namesByCircuit = new Map(), siteUrl = 'https://f1.markveber.hu', calendarName = 'F1 Calendar', syncedAt = null } = {}) {
  const site = String(siteUrl).replace(/\/+$/, '');
  const host = (() => {
    try {
      return new URL(site).host;
    } catch {
      return 'f1-calendar';
    }
  })();

  const chosen = (Array.isArray(events) ? events : [])
    .filter((event) => event && event.date && Number.isFinite(new Date(event.date).getTime()))
    .map((event) => {
      const season = new Date(event.date).getUTCFullYear();
      return { event, season, category: categoryOf(event), weekend: weekendKey(season, event.circuit_id, event.name) };
    })
    .filter(({ category, weekend }) => (category === 'custom' ? options.custom : options.categories.includes(category)) && (!options.weekend || weekend === options.weekend))
    .sort((a, b) => new Date(a.event.date) - new Date(b.event.date));

  // Every entry is as of the last read of F1's calendar, so the file (and its ETag) stays the same between syncs
  // and a moved session carries a newer stamp. Without a sync on record, the newest stored row stands in.
  const stored = (value) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${String(value).replace(' ', 'T')}Z`);
  const stamps = chosen.map(({ event }) => stored(event.created_at || '')).filter(Number.isFinite);
  const synced = syncedAt ? Date.parse(syncedAt) : NaN;
  const dtstamp = utcStamp(Number.isFinite(synced) ? synced : stamps.length ? Math.max(...stamps) : Date.UTC(2023, 0, 1));

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//F1 Calendar//Session feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(calendarName)}`,
    `X-WR-CALDESC:${escapeText(`Formula 1 sessions from ${site}`)}`,
    // How often a subscribed calendar should look again. Google Calendar keeps its own pace whatever this says.
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
    'X-PUBLISHED-TTL:PT6H'
  ];

  const usedUids = new Set();
  for (const { event, category, weekend } of chosen) {
    const session = describeSession(event);
    const custom = category === 'custom';
    const tbc = !custom && isTimeTbc(event);
    const wholeDay = isAllDay(event) || tbc;

    let uid = custom ? `custom-${event.id}@${host}` : `${weekend.replace('/', '-')}-${session.slug}@${host}`;
    if (usedUids.has(uid)) uid = uid.replace('@', `-${event.id}@`);
    usedUids.add(uid);

    const gp = custom ? null : grandPrixName(event, namesByCircuit);
    const summary = custom ? session.name : `${gp} · ${session.name}${tbc ? ' (time TBC)' : ''}`;
    const link = custom ? site : `${site}/#/${weekend}${session ? `/${session.slug}` : ''}`;
    const place = uniqueValues([event.circuit_name, event.city, event.location]).join(', ');

    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${dtstamp}`);
    if (wholeDay) {
      // A date with no time yet: one whole day, ending the next (DTEND is exclusive).
      const start = new Date(event.date);
      const day = isAllDay(event) ? start : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
      lines.push(`DTSTART;VALUE=DATE:${utcDate(day)}`, `DTEND;VALUE=DATE:${utcDate(day.getTime() + 24 * 60 * 60 * 1000)}`);
    } else {
      const start = new Date(event.date).getTime();
      const end = event.end_date && new Date(event.end_date).getTime() > start ? new Date(event.end_date).getTime() : start + (DEFAULT_MINUTES[event.type] || 60) * 60 * 1000;
      lines.push(`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`);
    }
    lines.push(`SUMMARY:${escapeText(summary)}`);
    if (place) lines.push(`LOCATION:${escapeText(place)}`);
    if (Number.isFinite(event.lat) && Number.isFinite(event.lon)) lines.push(`GEO:${event.lat};${event.lon}`);
    const about = custom
      ? [event.description, link]
      : [tbc ? 'The start time is not announced yet. This entry updates when it is.' : null, `Schedule, results and live timing: ${link}`];
    lines.push(`DESCRIPTION:${escapeText(about.filter(Boolean).join('\n\n'))}`, `URL:${link}`);
    lines.push(`CATEGORIES:${escapeText(custom ? 'Event' : session.name)}`);
    lines.push(`STATUS:${tbc ? 'TENTATIVE' : 'CONFIRMED'}`);
    // Watching a session does not make anyone busy for meetings.
    lines.push('TRANSP:TRANSPARENT');
    if (options.reminder && !wholeDay) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(summary)}`, `TRIGGER:-PT${options.reminder}M`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

// Map circuitId -> [{ season, name }] from the results schedules kept in the database.
async function scheduleNames(store, seasons) {
  const names = new Map();
  for (const season of seasons) {
    const schedule = (await store.getCache(`jolpica/schedule/${season}`))?.data || [];
    for (const round of schedule) {
      if (!round?.circuitId || !round?.name) continue;
      if (!names.has(round.circuitId)) names.set(round.circuitId, []);
      names.get(round.circuitId).push({ season, name: round.name });
    }
  }
  return names;
}

module.exports = { CATEGORIES, buildCalendarFeed, parseFeedOptions, categoryOf, grandPrixName, scheduleNames, escapeText, foldLine };
