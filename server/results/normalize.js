// Turns Jolpica and OpenF1 responses into the rows the site stores and serves.
// Every row names its driver and team the same way whatever the source, so a weekend reads as one table set.

const { JOLPICA_SCHEDULE_KEYS, OPENF1_SESSION_NAMES, SESSIONS } = require('./sessions');

const CIRCUIT_ID_PATTERN = /^[a-z0-9_-]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}(:\d{2})?Z?$/;

const toInt = (value) => {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? number : null;
};

const toNumber = (value) => {
  const number = Number.parseFloat(value);
  return Number.isFinite(number) ? number : null;
};

const blankToNull = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

// ---------- names ----------

// Jolpica keeps a team's entry name ("Haas F1 Team"); the site shows the name fans use ("Haas").
// RB raced as "RB" in 2024 and as Racing Bulls from 2025.
function teamName(constructorId, name, season) {
  if (constructorId === 'rb') return season >= 2025 ? 'Racing Bulls' : 'RB';
  return String(name || constructorId || 'Unknown team').replace(/\s+F1 Team$/i, '').trim();
}

function slug(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// OpenF1 writes surnames in capitals in full_name, but first_name and last_name as written ("Lando", "Norris").
function titleCase(value) {
  const text = String(value || '').trim();
  if (!text || text !== text.toUpperCase()) return text;
  return text.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (match, lead, letter) => lead + letter.toUpperCase());
}

function jolpicaDriver(driver, number) {
  const last = blankToNull(driver?.familyName) || 'Unknown';
  return {
    id: driver?.driverId || slug(`${driver?.givenName} ${last}`),
    number: toInt(number) ?? toInt(driver?.permanentNumber),
    code: blankToNull(driver?.code) || last.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
    first: blankToNull(driver?.givenName) || '',
    last
  };
}

function jolpicaTeam(constructor, season) {
  const id = constructor?.constructorId || slug(constructor?.name) || 'unknown';
  return { id, name: teamName(id, constructor?.name, season), colour: null };
}

// ---------- times ----------

// 86.381 -> "1:26.381", 5256.635 -> "1:27:36.635", 58.2 -> "58.200"
function formatSeconds(value) {
  const seconds = typeof value === 'string' ? Number.parseFloat(value) : value;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const totalMs = Math.round(seconds * 1000);
  const hours = Math.floor(totalMs / 3600000);
  const minutes = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = String(totalMs % 1000).padStart(3, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${ms}`;
  if (minutes > 0) return `${minutes}:${String(secs).padStart(2, '0')}.${ms}`;
  return `${secs}.${ms}`;
}

// 0.734 -> "+0.734"; OpenF1's "+1 LAP" -> "+1 lap"
function formatGap(value) {
  if (typeof value === 'string') {
    const laps = value.match(/^\+?\s*(\d+)\s*LAPS?$/i);
    if (laps) return lapsBehind(Number(laps[1]));
    const seconds = Number.parseFloat(value);
    return Number.isFinite(seconds) ? formatGap(seconds) : null;
  }
  if (!Number.isFinite(value) || value <= 0) return null;
  return `+${value.toFixed(3)}`;
}

function lapsBehind(count) {
  return `+${count} ${count === 1 ? 'lap' : 'laps'}`;
}

// ---------- Jolpica ----------

function isoStart(date, time) {
  if (!DATE_PATTERN.test(date || '')) return null;
  if (!TIME_PATTERN.test(time || '')) return { start: `${date}T00:00:00.000Z`, timeKnown: false };
  const stamp = new Date(`${date}T${time.endsWith('Z') ? time : `${time}Z`}`);
  return Number.isNaN(stamp.getTime()) ? null : { start: stamp.toISOString(), timeKnown: true };
}

// One entry per round: its Grand Prix, circuit and sessions in the order they run.
function scheduleFromJolpica(races, season) {
  if (!Array.isArray(races)) throw new Error(`Unexpected Jolpica schedule for ${season}`);
  return races.map((race) => {
    const round = toInt(race?.round);
    const circuit = race?.Circuit;
    const raceStart = isoStart(race?.date, race?.time);
    if (!round || !race?.raceName || !CIRCUIT_ID_PATTERN.test(circuit?.circuitId || '') || !raceStart) {
      throw new Error(`Invalid race entry from Jolpica: ${JSON.stringify(race).slice(0, 200)}`);
    }

    const sessions = [];
    for (const [field, key] of Object.entries(JOLPICA_SCHEDULE_KEYS)) {
      const when = race[field] && isoStart(race[field].date, race[field].time);
      if (when) sessions.push({ key, ...when });
    }
    sessions.push({ key: 'race', ...raceStart });
    sessions.sort((a, b) => a.start.localeCompare(b.start));

    return {
      round,
      name: race.raceName,
      circuitId: circuit.circuitId,
      circuitName: circuit.circuitName || null,
      locality: circuit.Location?.locality || null,
      country: circuit.Location?.country || null,
      shootout: Boolean(race.SprintShootout),
      sessions
    };
  }).sort((a, b) => a.round - b.round);
}

// Jolpica's positionText for a car that is not classified.
const NOT_CLASSIFIED = { R: 'DNF', D: 'DSQ', E: 'EX', W: 'DNS', F: 'DNQ', N: 'NC' };

function jolpicaRaceRows(results, season) {
  if (!Array.isArray(results)) return [];
  const classifiedLaps = results
    .filter((result) => /^\d+$/.test(result?.positionText || ''))
    .map((result) => toInt(result.laps) || 0);
  const leaderLaps = classifiedLaps.length > 0 ? Math.max(...classifiedLaps) : 0;

  return results
    .map((result) => {
      const pos = toInt(result.position);
      const classified = /^\d+$/.test(result.positionText || '');
      const laps = toInt(result.laps);
      let time = null;
      if (classified) {
        if (pos === 1) time = blankToNull(result.Time?.time);
        else if (laps !== null && laps < leaderLaps) time = lapsBehind(leaderLaps - laps);
        else time = blankToNull(result.Time?.time);
      }
      const grid = toInt(result.grid);
      return {
        pos,
        classified,
        label: classified ? String(pos) : NOT_CLASSIFIED[result.positionText] || 'NC',
        driver: jolpicaDriver(result.Driver, result.number),
        team: jolpicaTeam(result.Constructor, season),
        // 0 is a pit-lane start in Jolpica.
        grid: grid === null ? null : grid,
        laps,
        time,
        status: blankToNull(result.status),
        points: toNumber(result.points) ?? 0,
        fastestLap: blankToNull(result.FastestLap?.Time?.time),
        fastest: result.FastestLap?.rank === '1'
      };
    })
    .sort((a, b) => (a.pos ?? 999) - (b.pos ?? 999));
}

function jolpicaQualifyingRows(results, season) {
  if (!Array.isArray(results)) return [];
  return results
    .map((result) => {
      const pos = toInt(result.position);
      return {
        pos,
        classified: pos !== null,
        label: pos !== null ? String(pos) : 'NC',
        driver: jolpicaDriver(result.Driver, result.number),
        team: jolpicaTeam(result.Constructor, season),
        q1: blankToNull(result.Q1),
        q2: blankToNull(result.Q2),
        q3: blankToNull(result.Q3)
      };
    })
    .sort((a, b) => (a.pos ?? 999) - (b.pos ?? 999));
}

function jolpicaSessionRows(session, results, season) {
  return session === 'q' ? jolpicaQualifyingRows(results, season) : jolpicaRaceRows(results, season);
}

// positionText "-" marks a driver without a championship position (for example one excluded from it).
function standingLabel(entry) {
  return /^\d+$/.test(entry?.positionText || '') ? entry.positionText : entry?.positionText === '-' ? '–' : String(entry?.position || '–');
}

function jolpicaDriverStandings(list, season) {
  const standings = list?.DriverStandings;
  if (!Array.isArray(standings)) return [];
  return standings.map((entry) => {
    const constructors = Array.isArray(entry.Constructors) ? entry.Constructors : [];
    return {
      pos: toInt(entry.position),
      label: standingLabel(entry),
      points: toNumber(entry.points) ?? 0,
      wins: toInt(entry.wins) ?? 0,
      driver: jolpicaDriver(entry.Driver, entry.Driver?.permanentNumber),
      // The team the driver raced for most recently that season.
      team: jolpicaTeam(constructors[constructors.length - 1], season)
    };
  });
}

function jolpicaConstructorStandings(list, season) {
  const standings = list?.ConstructorStandings;
  if (!Array.isArray(standings)) return [];
  return standings.map((entry) => ({
    pos: toInt(entry.position),
    label: standingLabel(entry),
    points: toNumber(entry.points) ?? 0,
    wins: toInt(entry.wins) ?? 0,
    team: jolpicaTeam(entry.Constructor, season)
  }));
}

// ---------- OpenF1 ----------

// The OpenF1 meeting that is this round: the one whose dates hold the race day.
function matchMeeting(round, meetings) {
  const raceDay = round.sessions.find((session) => session.key === 'race')?.start.slice(0, 10);
  if (!raceDay || !Array.isArray(meetings)) return null;
  const candidates = meetings.filter((meeting) => {
    if (meeting?.is_cancelled || /testing/i.test(meeting?.meeting_name || '')) return false;
    const from = String(meeting.date_start || '').slice(0, 10);
    const to = String(meeting.date_end || '').slice(0, 10);
    return from && to && from <= raceDay && raceDay <= to;
  });
  return candidates.find((meeting) => String(meeting.date_end).slice(0, 10) === raceDay) || candidates[0] || null;
}

// { fp1: 9876, q: 9879, ... } for one meeting, from OpenF1's session list.
function meetingSessionKeys(meetingKey, sessions) {
  const keys = {};
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (session?.meeting_key !== meetingKey || session.is_cancelled) continue;
    const key = OPENF1_SESSION_NAMES[session.session_name];
    if (key && Number.isFinite(session.session_key)) keys[key] = session.session_key;
  }
  return keys;
}

// number -> { code, first, last, teamName, colour } from OpenF1's driver list (one entry per driver and session).
function openf1DriverInfo(drivers, sessionKey) {
  const info = new Map();
  for (const driver of Array.isArray(drivers) ? drivers : []) {
    const number = toInt(driver?.driver_number);
    if (number === null) continue;
    // A session's own entry wins over the same driver's entry from another session of the meeting.
    if (info.has(number) && driver.session_key !== sessionKey) continue;
    info.set(number, {
      code: blankToNull(driver.name_acronym),
      first: titleCase(driver.first_name),
      last: titleCase(driver.last_name) || titleCase(String(driver.full_name || '').split(' ').slice(1).join(' ')) || `Car ${number}`,
      teamName: blankToNull(driver.team_name),
      colour: /^[0-9a-f]{6}$/i.test(driver.team_colour || '') ? driver.team_colour.toUpperCase() : null
    });
  }
  return info;
}

// Who a car number is in OpenF1, named as Jolpica names them when the season's roster knows the driver.
// roster: number -> { driver, team } from the Jolpica results of the same season.
function identifyOpenf1Driver(number, info, roster, teamByOpenf1Name, season) {
  const entry = info.get(number);
  const known = roster?.get(number);
  if (known && (!entry?.code || !known.driver.code || entry.code === known.driver.code)) {
    return { driver: known.driver, team: { ...known.team, colour: entry?.colour || known.team.colour || null } };
  }
  const openTeam = entry?.teamName ? teamByOpenf1Name.get(entry.teamName) : null;
  return {
    driver: {
      id: `${slug(`${entry?.first || ''} ${entry?.last || ''}`) || 'car'}_${number}`,
      number,
      code: entry?.code || String(number),
      first: entry?.first || '',
      last: entry?.last || `Car ${number}`
    },
    team: openTeam
      ? { ...openTeam, colour: entry?.colour || openTeam.colour || null }
      : { id: slug(entry?.teamName) || 'unknown', name: teamName(null, entry?.teamName || 'Unknown team', season), colour: entry?.colour || null }
  };
}

function teamsByOpenf1Name(info, roster) {
  const teams = new Map();
  for (const [number, entry] of info) {
    const known = roster?.get(number);
    if (known && entry.teamName && (!entry.code || entry.code === known.driver.code)) teams.set(entry.teamName, known.team);
  }
  return teams;
}

function openf1Label(result) {
  if (result.dsq) return 'DSQ';
  if (Number.isFinite(result.position)) return String(result.position);
  if (result.dns) return 'DNS';
  if (result.dnf) return 'DNF';
  return 'NC';
}

// Rows for one session from OpenF1's session_result entries.
function openf1SessionRows(sessionKey, results, info, roster, season) {
  if (!Array.isArray(results)) return [];
  const kind = SESSIONS[sessionKey]?.kind;
  const teamByName = teamsByOpenf1Name(info, roster);
  const sorted = [...results].sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || (a.driver_number ?? 0) - (b.driver_number ?? 0));

  return sorted.map((result) => {
    const number = toInt(result.driver_number);
    const pos = Number.isFinite(result.position) && !result.dsq ? result.position : null;
    const base = {
      pos,
      classified: pos !== null,
      label: openf1Label(result),
      ...identifyOpenf1Driver(number, info, roster, teamByName, season)
    };
    const laps = toInt(result.number_of_laps);

    if (kind === 'qualifying') {
      const [q1, q2, q3] = Array.isArray(result.duration) ? result.duration : [result.duration];
      return { ...base, q1: formatSeconds(q1), q2: formatSeconds(q2), q3: formatSeconds(q3), laps };
    }

    if (kind === 'race') {
      const gap = formatGap(result.gap_to_leader);
      return {
        ...base,
        grid: null,
        laps,
        time: pos === 1 ? formatSeconds(result.duration) : pos !== null ? gap : null,
        status: result.dsq ? 'Disqualified' : result.dns ? 'Did not start' : result.dnf ? 'Retired' : pos !== null ? 'Finished' : null,
        points: toNumber(result.points) ?? 0,
        fastestLap: null,
        fastest: false
      };
    }

    const gap = pos !== null && pos > 1 ? formatGap(result.gap_to_leader) : null;
    return { ...base, best: formatSeconds(result.duration), gap, laps };
  });
}

// number -> { driver, team } for a season, from its stored Jolpica rows (later rounds win).
function rosterFromRows(rowSets) {
  const roster = new Map();
  for (const rows of rowSets) {
    for (const row of rows || []) {
      if (row?.driver && Number.isFinite(row.driver.number)) {
        roster.set(row.driver.number, { driver: row.driver, team: row.team });
      }
    }
  }
  return roster;
}

module.exports = {
  formatGap,
  formatSeconds,
  identifyOpenf1Driver,
  jolpicaConstructorStandings,
  jolpicaDriverStandings,
  jolpicaQualifyingRows,
  jolpicaRaceRows,
  jolpicaSessionRows,
  matchMeeting,
  meetingSessionKeys,
  openf1DriverInfo,
  openf1SessionRows,
  rosterFromRows,
  scheduleFromJolpica,
  teamName,
  teamsByOpenf1Name,
  titleCase
};
