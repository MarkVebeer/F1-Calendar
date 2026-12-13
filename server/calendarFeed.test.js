const { describe, expect, test } = require('bun:test');
const { buildCalendarFeed, parseFeedOptions, categoryOf, grandPrixName, escapeText, foldLine } = require('./calendarFeed');

const row = (id, summary, date, end, extra = {}) => ({
  id,
  name: 'GULF AIR BAHRAIN GRAND PRIX',
  location: 'Bahrain',
  city: 'Sakhir',
  circuit_name: 'Bahrain International Circuit',
  circuit_id: 'bahrain',
  lat: 26.0325,
  lon: 50.5106,
  timezone: 'Asia/Bahrain',
  date,
  end_date: end,
  type: /race/i.test(summary) && !/sprint/i.test(summary) ? 'race' : /qualif/i.test(summary) ? 'qualifying' : /sprint/i.test(summary) ? 'sprint' : 'practice',
  raw_summary: `🏁 FORMULA 1 GULF AIR BAHRAIN GRAND PRIX 2027 - ${summary}`,
  created_at: '2026-12-08 23:17:18',
  source: 'race',
  ...extra
});

const weekend = [
  row(1, 'Practice 1', '2027-03-12T11:30:00.000Z', '2027-03-12T12:30:00.000Z'),
  row(2, 'Sprint Qualification', '2027-03-12T15:30:00.000Z', '2027-03-12T16:14:00.000Z'),
  row(3, 'Sprint Race', '2027-03-13T11:00:00.000Z', '2027-03-13T12:00:00.000Z'),
  row(4, 'Qualifying', '2027-03-13T15:00:00.000Z', '2027-03-13T16:00:00.000Z'),
  row(5, 'Race (TBC)', '2027-03-14T00:00:00.000Z', '2027-03-15T00:00:00.000Z')
];
const names = new Map([['bahrain', [{ season: 2025, name: 'Bahrain Grand Prix' }, { season: 2026, name: 'Bahrain Grand Prix' }]]]);

// The feed's lines with continuation lines put back together.
const unfold = (text) => text.replace(/\r\n /g, '').split('\r\n');
const eventsOf = (text) => unfold(text).join('\n').split('BEGIN:VEVENT').slice(1).map((block) => Object.fromEntries(
  block.split('\n').filter((line) => line && !line.startsWith('END:') && !line.startsWith('BEGIN:')).map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)])
));

describe('calendar feed format', () => {
  test('text is escaped', () => {
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
  });

  test('long lines fold at 75 octets without splitting a character', () => {
    const line = `SUMMARY:${'São Paulo Grande Prêmio · '.repeat(8)}`;
    const folded = foldLine(line);
    for (const part of folded.split('\r\n')) expect(Buffer.byteLength(part, 'utf8')).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
  });

  test('a whole calendar: CRLF lines, one VEVENT per session, times in UTC', () => {
    const text = buildCalendarFeed(weekend, { namesByCircuit: names, siteUrl: 'https://f1.example.com' });
    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    const events = eventsOf(text);
    expect(events.length).toBe(5);
    const quali = events.find((event) => event.UID === '2027-bahrain-q@f1.example.com');
    expect(quali.SUMMARY).toBe('Bahrain Grand Prix · Qualifying');
    expect(quali.DTSTART).toBe('20270313T150000Z');
    expect(quali.DTEND).toBe('20270313T160000Z');
    expect(quali.LOCATION).toBe('Bahrain International Circuit\\, Sakhir\\, Bahrain');
    expect(quali.URL).toBe('https://f1.example.com/#/2027/bahrain/q');
    expect(quali.STATUS).toBe('CONFIRMED');
    expect(events.map((event) => event.UID.split('@')[0])).toEqual(['2027-bahrain-fp1', '2027-bahrain-sq', '2027-bahrain-sprint', '2027-bahrain-q', '2027-bahrain-race']);
  });

  test('a session with no time yet is a whole day, and keeps its UID once it has one', () => {
    const tbc = eventsOf(buildCalendarFeed(weekend, { namesByCircuit: names })).find((event) => event.UID.startsWith('2027-bahrain-race@'));
    expect(tbc['DTSTART;VALUE=DATE']).toBe('20270314');
    expect(tbc['DTEND;VALUE=DATE']).toBe('20270315');
    expect(tbc.SUMMARY).toBe('Bahrain Grand Prix · Race (time TBC)');
    expect(tbc.STATUS).toBe('TENTATIVE');

    const timed = [...weekend.slice(0, 4), row(5, 'Race', '2027-03-14T15:00:00.000Z', '2027-03-14T17:00:00.000Z')];
    const race = eventsOf(buildCalendarFeed(timed, { namesByCircuit: names })).find((event) => event.UID === tbc.UID);
    expect(race.DTSTART).toBe('20270314T150000Z');
    expect(race.SUMMARY).toBe('Bahrain Grand Prix · Race');
  });

  test('the file stays the same between requests (stable DTSTAMP)', () => {
    expect(buildCalendarFeed(weekend)).toBe(buildCalendarFeed(weekend));
  });
});

describe('calendar feed options', () => {
  test('parsing: known sessions only, a sane reminder, one weekend', () => {
    expect(parseFeedOptions({}).categories).toEqual(['testing', 'fp', 'sq', 'sprint', 'q', 'race']);
    expect(parseFeedOptions({ sessions: 'race, Q,nonsense,race' }).categories).toEqual(['race', 'q']);
    expect(parseFeedOptions({ reminder: '30' }).reminder).toBe(30);
    expect(parseFeedOptions({ reminder: '-5' }).reminder).toBe(null);
    expect(parseFeedOptions({ reminder: '99999' }).reminder).toBe(null);
    expect(parseFeedOptions({ custom: '0' }).custom).toBe(false);
    expect(parseFeedOptions({ weekend: '2027/Bahrain' }).weekend).toBe('2027/bahrain');
    expect(parseFeedOptions({ weekend: '../../etc' }).weekend).toBe(null);
  });

  test('only the chosen sessions, with a reminder on the timed ones', () => {
    const text = buildCalendarFeed(weekend, { options: parseFeedOptions({ sessions: 'q,race', reminder: '30' }), namesByCircuit: names });
    const events = eventsOf(text);
    expect(events.map((event) => event.UID.split('@')[0])).toEqual(['2027-bahrain-q', '2027-bahrain-race']);
    // The alarm belongs to the qualifying only: a whole-day entry has no start to count back from.
    expect(text.match(/BEGIN:VALARM/g).length).toBe(1);
    expect(text).toContain('TRIGGER:-PT30M');
  });

  test('custom events can be left out, and one weekend can be asked for', () => {
    const party = { id: 9, name: 'Watch party', location: 'Budapest', date: '2027-03-14T14:00:00.000Z', end_date: '2027-03-14T18:00:00.000Z', type: 'custom', source: 'custom', created_at: '2026-12-01 10:00:00' };
    const other = row(20, 'Race', '2027-03-21T15:00:00.000Z', '2027-03-21T17:00:00.000Z', { name: 'STC SAUDI ARABIAN GRAND PRIX', circuit_id: 'jeddah' });
    const all = eventsOf(buildCalendarFeed([...weekend, party, other], { namesByCircuit: names }));
    expect(all.find((event) => event.UID.startsWith('custom-9@')).SUMMARY).toBe('Watch party');
    expect(eventsOf(buildCalendarFeed([...weekend, party], { options: parseFeedOptions({ custom: '0' }) })).some((event) => event.UID.startsWith('custom-'))).toBe(false);
    const one = eventsOf(buildCalendarFeed([...weekend, party, other], { options: parseFeedOptions({ weekend: '2027/jeddah' }) }));
    expect(one.map((event) => event.UID.split('@')[0])).toEqual(['2027-jeddah-race']);
    expect(one[0].SUMMARY).toBe('STC Saudi Arabian Grand Prix · Race');
  });
});

describe('calendar feed names', () => {
  test('the schedule name of the season, else of the latest season before it, else the feed name re-cased', () => {
    const event = weekend[3];
    expect(grandPrixName(event, names)).toBe('Bahrain Grand Prix');
    expect(grandPrixName({ ...event, date: '2025-04-13T15:00:00.000Z' }, new Map([['bahrain', [{ season: 2025, name: 'Bahrain GP 2025' }, { season: 2026, name: 'Bahrain Grand Prix' }]]]))).toBe('Bahrain GP 2025');
    expect(grandPrixName(event, new Map())).toBe('Gulf Air Bahrain Grand Prix');
    expect(grandPrixName({ ...event, name: 'ARAMCO PRE-SEASON TESTING' }, names)).toBe('Aramco Pre-Season Testing');
  });

  test('categories', () => {
    expect(weekend.map(categoryOf)).toEqual(['fp', 'sq', 'sprint', 'q', 'race']);
    expect(categoryOf({ ...weekend[0], name: 'ARAMCO PRE-SEASON TESTING' })).toBe('testing');
    expect(categoryOf({ source: 'custom', type: 'custom', name: 'Party' })).toBe('custom');
  });
});

test('entries are stamped with the last calendar sync', () => {
  const text = buildCalendarFeed(weekend, { syncedAt: '2026-12-13T21:05:09.000Z' });
  expect(text).toContain('DTSTAMP:20261213T210509Z');
  expect(buildCalendarFeed(weekend)).toContain('DTSTAMP:20261208T231718Z');
});

test('pre-season testing at a Grand Prix circuit keeps UIDs and links of its own', () => {
  const testing = row(30, 'Practice 1 (TBC)', '2027-02-24T00:00:00.000Z', '2027-02-25T00:00:00.000Z', { name: 'ARAMCO PRE-SEASON TESTING', raw_summary: '🏎 FORMULA 1 ARAMCO PRE-SEASON TESTING 2027 - Practice 1 (TBC)' });
  const events = eventsOf(buildCalendarFeed([testing, ...weekend], { namesByCircuit: names, siteUrl: 'https://f1.example.com' }));
  expect(events[0].UID).toBe('2027-bahrain-testing-fp1@f1.example.com');
  expect(events[0].URL).toBe('https://f1.example.com/#/2027/bahrain-testing/fp1');
  expect(events[0].SUMMARY).toBe('Aramco Pre-Season Testing · Practice 1 (time TBC)');
  expect(events[1].UID).toBe('2027-bahrain-fp1@f1.example.com');
});
