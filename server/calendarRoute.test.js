const { test, beforeAll, afterAll, expect } = require('bun:test');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-calendar-feed-'));
Object.assign(process.env, { DATA_DIR: dataDir, TRACK_DATA_DIR: path.join(dataDir, 'tracks'), PUBLIC_APP_URL: 'https://f1.example.com' });

const { app } = require('./index');
const db = require('./db');
const adminDb = require('./adminDb');
const resultsStore = require('./results/store');

let server;
let baseUrl;

beforeAll(async () => {
  await Promise.all([db.initDatabase(), adminDb.initAdminDatabase()]);
  await db.replaceRaces([
    {
      name: 'GULF AIR BAHRAIN GRAND PRIX', location: 'Bahrain', date: '2027-03-14T15:00:00.000Z', end_date: '2027-03-14T17:00:00.000Z', type: 'race',
      ics_uid: 'race-1', raw_summary: '🏁 FORMULA 1 GULF AIR BAHRAIN GRAND PRIX 2027 - Race', city: 'Sakhir', circuit_name: 'Bahrain International Circuit',
      circuit_id: 'bahrain', lat: 26.03, lon: 50.51, timezone: 'Asia/Bahrain'
    },
    {
      name: 'GULF AIR BAHRAIN GRAND PRIX', location: 'Bahrain', date: '2027-03-13T15:00:00.000Z', end_date: '2027-03-13T16:00:00.000Z', type: 'qualifying',
      ics_uid: 'race-2', raw_summary: '⏱️ FORMULA 1 GULF AIR BAHRAIN GRAND PRIX 2027 - Qualifying', city: 'Sakhir', circuit_name: 'Bahrain International Circuit',
      circuit_id: 'bahrain', lat: 26.03, lon: 50.51, timezone: 'Asia/Bahrain'
    }
  ]);
  await resultsStore.saveCache('jolpica/schedule/2026', [{ round: 1, circuitId: 'bahrain', name: 'Bahrain Grand Prix' }]);
  await resultsStore.saveSession(2026, 1, 'race', 'jolpica', []);
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(() => {
  server.close();
});

test('the feed is served as a calendar, with the plain Grand Prix name and links to the site', async () => {
  const response = await fetch(`${baseUrl}/api/calendar.ics`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
  expect(response.headers.get('content-disposition')).toBe('inline; filename="f1-calendar.ics"');
  const text = await response.text();
  expect(text).toContain('SUMMARY:Bahrain Grand Prix · Race\r\n');
  expect(text).toContain('UID:2027-bahrain-race@f1.example.com\r\n');
  expect(text).toContain('URL:https://f1.example.com/#/2027/bahrain/race\r\n');
  expect(text.match(/BEGIN:VEVENT/g).length).toBe(2);
});

test('options narrow the feed, and one weekend comes as a file to save', async () => {
  const races = await (await fetch(`${baseUrl}/api/calendar.ics?sessions=race&reminder=15`)).text();
  expect(races.match(/BEGIN:VEVENT/g).length).toBe(1);
  expect(races).toContain('TRIGGER:-PT15M');

  const one = await fetch(`${baseUrl}/api/calendar.ics?weekend=2027/bahrain`);
  expect(one.headers.get('content-disposition')).toBe('attachment; filename="f1-2027-bahrain.ics"');
  expect((await one.text()).match(/BEGIN:VEVENT/g).length).toBe(2);
});
