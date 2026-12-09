const { test } = require('bun:test');
const assert = require('node:assert');
const {
  formatGap,
  formatSeconds,
  jolpicaConstructorStandings,
  jolpicaDriverStandings,
  jolpicaQualifyingRows,
  jolpicaRaceRows,
  matchMeeting,
  meetingSessionKeys,
  openf1DriverInfo,
  openf1SessionRows,
  rosterFromRows,
  scheduleFromJolpica,
  teamName
} = require('./normalize');

// Shaped like Jolpica's and OpenF1's answers, with made-up content.
const driver = (driverId, code, givenName, familyName, permanentNumber) => ({ driverId, code, givenName, familyName, permanentNumber: String(permanentNumber) });
const constructor = (constructorId, name) => ({ constructorId, name });
const NOR = driver('norris', 'NOR', 'Lando', 'Norris', 1);
const PIA = driver('piastri', 'PIA', 'Oscar', 'Piastri', 81);
const OCO = driver('ocon', 'OCO', 'Esteban', 'Ocon', 31);
const MCL = constructor('mclaren', 'McLaren');
const HAAS = constructor('haas', 'Haas F1 Team');

test('times read the way timing screens print them', () => {
  assert.strictEqual(formatSeconds(86.381), '1:26.381');
  assert.strictEqual(formatSeconds(5256.635), '1:27:36.635');
  assert.strictEqual(formatSeconds(58.2), '58.200');
  assert.strictEqual(formatSeconds(null), null);
  assert.strictEqual(formatSeconds(0), null);
  assert.strictEqual(formatGap(0.7341), '+0.734');
  assert.strictEqual(formatGap('+1 LAP'), '+1 lap');
  assert.strictEqual(formatGap('+2 LAPS'), '+2 laps');
  assert.strictEqual(formatGap(0), null);
});

test('team names drop the entry suffix, and RB is named for its season', () => {
  assert.strictEqual(teamName('haas', 'Haas F1 Team', 2025), 'Haas');
  assert.strictEqual(teamName('alpine', 'Alpine F1 Team', 2024), 'Alpine');
  assert.strictEqual(teamName('rb', 'RB F1 Team', 2024), 'RB');
  assert.strictEqual(teamName('rb', 'RB F1 Team', 2025), 'Racing Bulls');
  assert.strictEqual(teamName('red_bull', 'Red Bull', 2025), 'Red Bull');
});

test('a season schedule lists every round with its sessions in running order', () => {
  const schedule = scheduleFromJolpica([
    {
      season: '2023', round: '4', raceName: 'Azerbaijan Grand Prix', date: '2023-04-30', time: '11:00:00Z',
      Circuit: { circuitId: 'baku', circuitName: 'Baku City Circuit', Location: { locality: 'Baku', country: 'Azerbaijan' } },
      FirstPractice: { date: '2023-04-28', time: '09:30:00Z' },
      Qualifying: { date: '2023-04-28', time: '13:00:00Z' },
      SprintShootout: { date: '2023-04-29', time: '08:30:00Z' },
      Sprint: { date: '2023-04-29', time: '13:30:00Z' }
    },
    {
      season: '2023', round: '1', raceName: 'Bahrain Grand Prix', date: '2023-03-05', time: '15:00:00Z',
      Circuit: { circuitId: 'bahrain', circuitName: 'Bahrain International Circuit', Location: { locality: 'Sakhir', country: 'Bahrain' } },
      FirstPractice: { date: '2023-03-03', time: '11:30:00Z' },
      SecondPractice: { date: '2023-03-03', time: '15:00:00Z' },
      ThirdPractice: { date: '2023-03-04', time: '11:30:00Z' },
      Qualifying: { date: '2023-03-04', time: '15:00:00Z' }
    }
  ], 2023);

  assert.deepStrictEqual(schedule.map((round) => round.round), [1, 4]);
  assert.deepStrictEqual(schedule[0].sessions.map((session) => session.key), ['fp1', 'fp2', 'fp3', 'q', 'race']);
  assert.deepStrictEqual(schedule[1].sessions.map((session) => session.key), ['fp1', 'q', 'sq', 'sprint', 'race']);
  assert.strictEqual(schedule[1].shootout, true);
  assert.strictEqual(schedule[1].sessions[4].start, '2023-04-30T11:00:00.000Z');
  assert.strictEqual(schedule[1].sessions[4].timeKnown, true);
  assert.throws(() => scheduleFromJolpica([{ round: '1', raceName: 'Broken' }], 2023), /Invalid race entry/);
});

test('a race classification shows gaps, lapped cars, retirements and the fastest lap', () => {
  const rows = jolpicaRaceRows([
    { number: '1', position: '1', positionText: '1', points: '25', Driver: NOR, Constructor: MCL, grid: '2', laps: '57', status: 'Finished', Time: { time: '1:31:44.742' }, FastestLap: { rank: '1', Time: { time: '1:32.608' } } },
    { number: '81', position: '2', positionText: '2', points: '18', Driver: PIA, Constructor: MCL, grid: '1', laps: '57', status: 'Finished', Time: { time: '+0.895' }, FastestLap: { rank: '3', Time: { time: '1:33.012' } } },
    { number: '31', position: '3', positionText: '3', points: '15', Driver: OCO, Constructor: HAAS, grid: '0', laps: '55', status: 'Lapped', Time: { time: '+11.2' } },
    { number: '5', position: '4', positionText: 'R', points: '0', Driver: driver('bortoleto', 'BOR', 'Gabriel', 'Bortoleto', 5), Constructor: constructor('sauber', 'Sauber'), grid: '12', laps: '30', status: 'Engine' }
  ], 2025);

  assert.strictEqual(rows[0].time, '1:31:44.742');
  assert.strictEqual(rows[0].fastest, true);
  assert.strictEqual(rows[1].time, '+0.895');
  assert.strictEqual(rows[2].time, '+2 laps');
  assert.strictEqual(rows[2].grid, 0);
  assert.strictEqual(rows[2].team.name, 'Haas');
  assert.deepStrictEqual([rows[3].label, rows[3].classified, rows[3].time, rows[3].status], ['DNF', false, null, 'Engine']);
  assert.deepStrictEqual(rows[0].driver, { id: 'norris', number: 1, code: 'NOR', first: 'Lando', last: 'Norris' });
});

test('qualifying keeps each part of the session', () => {
  const rows = jolpicaQualifyingRows([
    { number: '81', position: '1', Driver: PIA, Constructor: MCL, Q1: '1:15.1', Q2: '1:14.9', Q3: '1:14.6' },
    { number: '31', position: '2', Driver: OCO, Constructor: HAAS, Q1: '1:15.8', Q2: '', Q3: '' }
  ], 2025);
  assert.deepStrictEqual([rows[0].q1, rows[0].q2, rows[0].q3], ['1:15.1', '1:14.9', '1:14.6']);
  assert.deepStrictEqual([rows[1].q2, rows[1].q3], [null, null]);
});

test('standings name each driver and the team they last raced for', () => {
  const drivers = jolpicaDriverStandings({
    DriverStandings: [
      { position: '1', positionText: '1', points: '412', wins: '7', Driver: NOR, Constructors: [MCL] },
      { position: '21', positionText: '-', points: '0', wins: '0', Driver: OCO, Constructors: [constructor('alpine', 'Alpine F1 Team'), HAAS] }
    ]
  }, 2025);
  assert.deepStrictEqual([drivers[0].pos, drivers[0].points, drivers[0].wins], [1, 412, 7]);
  assert.strictEqual(drivers[1].label, '–');
  assert.strictEqual(drivers[1].team.name, 'Haas');

  const teams = jolpicaConstructorStandings({ ConstructorStandings: [{ position: '1', positionText: '1', points: '800', wins: '14', Constructor: MCL }] }, 2025);
  assert.deepStrictEqual(teams[0], { pos: 1, label: '1', points: 800, wins: 14, team: { id: 'mclaren', name: 'McLaren', colour: null } });
});

test('a round finds its OpenF1 meeting by race day, skipping testing and cancelled events', () => {
  const round = { sessions: [{ key: 'race', start: '2026-12-06T13:00:00.000Z' }] };
  const meetings = [
    { meeting_key: 1, meeting_name: 'Pre-Season Testing', date_start: '2026-12-04T09:00:00+00:00', date_end: '2026-12-06T18:00:00+00:00' },
    { meeting_key: 2, meeting_name: 'Abu Dhabi Grand Prix', is_cancelled: true, date_start: '2026-12-04T09:30:00+00:00', date_end: '2026-12-06T15:00:00+00:00' },
    { meeting_key: 3, meeting_name: 'Abu Dhabi Grand Prix', is_cancelled: false, date_start: '2026-12-04T09:30:00+00:00', date_end: '2026-12-06T15:00:00+00:00' },
    { meeting_key: 4, meeting_name: 'Qatar Grand Prix', date_start: '2026-11-27T09:30:00+00:00', date_end: '2026-11-29T18:00:00+00:00' }
  ];
  assert.strictEqual(matchMeeting(round, meetings).meeting_key, 3);
  assert.strictEqual(matchMeeting({ sessions: [{ key: 'race', start: '2026-12-13T13:00:00.000Z' }] }, meetings), null);

  const keys = meetingSessionKeys(3, [
    { meeting_key: 3, session_key: 30, session_name: 'Practice 1' },
    { meeting_key: 3, session_key: 31, session_name: 'Sprint Qualifying' },
    { meeting_key: 3, session_key: 32, session_name: 'Race', is_cancelled: true },
    { meeting_key: 4, session_key: 40, session_name: 'Practice 2' }
  ]);
  assert.deepStrictEqual(keys, { fp1: 30, sq: 31 });
});

test('OpenF1 practice rows use the season roster for names and borrow the team for a stand-in driver', () => {
  const roster = rosterFromRows([[
    { driver: { id: 'norris', number: 4, code: 'NOR', first: 'Lando', last: 'Norris' }, team: { id: 'mclaren', name: 'McLaren', colour: null } },
    { driver: { id: 'piastri', number: 81, code: 'PIA', first: 'Oscar', last: 'Piastri' }, team: { id: 'mclaren', name: 'McLaren', colour: null } }
  ]]);
  const info = openf1DriverInfo([
    { session_key: 9, driver_number: 4, name_acronym: 'NOR', first_name: 'Lando', last_name: 'Norris', team_name: 'McLaren', team_colour: 'f47600' },
    { session_key: 9, driver_number: 29, name_acronym: 'OWA', first_name: 'Pato', last_name: "O'WARD", team_name: 'McLaren', team_colour: 'F47600' }
  ], 9);
  const rows = openf1SessionRows('fp1', [
    { position: 2, driver_number: 29, duration: 87.1, gap_to_leader: 0.734, number_of_laps: 24 },
    { position: 1, driver_number: 4, duration: 86.366, gap_to_leader: 0, number_of_laps: 26 }
  ], info, roster, 2025);

  assert.deepStrictEqual(rows.map((row) => row.driver.code), ['NOR', 'OWA']);
  assert.strictEqual(rows[0].driver.id, 'norris');
  assert.deepStrictEqual(rows[0].team, { id: 'mclaren', name: 'McLaren', colour: 'F47600' });
  assert.deepStrictEqual([rows[0].best, rows[0].gap, rows[0].laps], ['1:26.366', null, 26]);
  assert.strictEqual(rows[1].driver.last, "O'Ward");
  assert.strictEqual(rows[1].team.id, 'mclaren');
  assert.strictEqual(rows[1].gap, '+0.734');
});

test('OpenF1 qualifying and a provisional race read like their Jolpica counterparts', () => {
  const info = openf1DriverInfo([
    { session_key: 5, driver_number: 1, name_acronym: 'VER', first_name: 'Max', last_name: 'Verstappen', team_name: 'Red Bull Racing', team_colour: '3671C6' },
    { session_key: 5, driver_number: 16, name_acronym: 'LEC', first_name: 'Charles', last_name: 'Leclerc', team_name: 'Ferrari', team_colour: 'E8002D' }
  ], 5);
  const quali = openf1SessionRows('sq', [
    { position: 1, driver_number: 1, duration: [90.1, 89.5, 89.0], gap_to_leader: [0, 0, 0] },
    { position: 2, driver_number: 16, duration: [90.3, null, null], gap_to_leader: [0.2, null, null] }
  ], info, new Map(), 2024);
  assert.deepStrictEqual([quali[0].q1, quali[0].q3], ['1:30.100', '1:29.000']);
  assert.deepStrictEqual([quali[1].q2, quali[1].team.name], [null, 'Ferrari']);

  const race = openf1SessionRows('race', [
    { position: 1, driver_number: 1, duration: 5400.5, gap_to_leader: 0, points: 25, number_of_laps: 57 },
    { position: 2, driver_number: 16, duration: null, gap_to_leader: '+1 LAP', points: 18, number_of_laps: 56 },
    { position: null, driver_number: 44, dnf: true, number_of_laps: 3, points: 0 }
  ], info, new Map(), 2024);
  assert.deepStrictEqual(race.map((row) => [row.label, row.time]), [['1', '1:30:00.500'], ['2', '+1 lap'], ['DNF', null]]);
  assert.strictEqual(race[2].driver.last, 'Car 44');
});
