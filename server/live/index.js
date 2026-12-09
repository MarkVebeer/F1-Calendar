// Wires the live timing service to the calendar, the feed (or a replay) and the disk.
//
//   LIVE_TIMING=false        turns the service off; the Live page then always says nothing is live.
//   LIVE_RECORD=false        stops keeping the raw feed of each session under data/live/.
//   LIVE_REPLAY=<file>       plays a recording (data/live/*.jsonl) as if it were live, for development.
//   LIVE_REPLAY_SPEED=<n>    plays it n times faster (default 1).

const fs = require('fs');
const path = require('path');
const db = require('../db');
const { dataDir } = require('../env');
const { describeSession, isAllDay, isTimeTbc, slugify } = require('../../client/src/sessions.js');
const { connectFeed } = require('./feed');
const { createLiveService, CONNECT_BEFORE, STAY_AFTER } = require('./service');
const { sessionStartUtc } = require('./view');

const MINUTE = 60 * 1000;
const LIVE_TYPES = ['practice', 'qualifying', 'sprint', 'race'];
const DEFAULT_MINUTES = { practice: 60, qualifying: 60, sprint: 60, race: 120 };
const RECORDINGS_DIR = path.join(dataDir, 'live');
const RECORDINGS_KEPT = 40;

function describeCalendarSession(race) {
  const startMs = Date.parse(race.date);
  const endMs = Date.parse(race.end_date) || startMs + DEFAULT_MINUTES[race.type] * MINUTE;
  return {
    name: describeSession(race)?.name || race.name,
    meeting: race.name,
    type: race.type,
    startsAt: new Date(startMs).toISOString(),
    endsAt: new Date(Math.max(endMs, startMs)).toISOString()
  };
}

// The session whose window holds nowMs, and the next one to start, from the calendar.
async function findSessions(nowMs) {
  const rows = await db.database.all(
    `SELECT name, type, date, end_date, raw_summary FROM races WHERE type IN (${LIVE_TYPES.map(() => '?').join(',')}) AND date BETWEEN ? AND ? ORDER BY date ASC`,
    [...LIVE_TYPES, new Date(nowMs - 8 * 60 * MINUTE).toISOString(), new Date(nowMs + 60 * 24 * 60 * MINUTE).toISOString()]
  );
  const sessions = rows.filter((race) => !isAllDay(race) && !isTimeTbc(race)).map(describeCalendarSession);
  const current = sessions.find((session) => nowMs >= Date.parse(session.startsAt) - CONNECT_BEFORE && nowMs <= Date.parse(session.endsAt) + STAY_AFTER) || null;
  const next = sessions.find((session) => Date.parse(session.startsAt) > nowMs && session !== current) || null;
  return { current, next };
}

// Keeps each session's raw feed as JSON lines: the snapshot first, then every change with its time.
function createRecorder() {
  let stream = null;
  return {
    start(session) {
      if (stream) return;
      try {
        fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
        const name = `${session.startsAt.slice(0, 10)}_${slugify(`${session.meeting} ${session.name}`)}.jsonl`;
        stream = fs.createWriteStream(path.join(RECORDINGS_DIR, name), { flags: 'a' });
        stream.on('error', (error) => {
          console.error('Live: recording failed:', error.message || error);
          stream = null;
        });
        const files = fs.readdirSync(RECORDINGS_DIR).filter((file) => file.endsWith('.jsonl')).sort();
        for (const old of files.slice(0, Math.max(0, files.length - RECORDINGS_KEPT))) {
          fs.rmSync(path.join(RECORDINGS_DIR, old), { force: true });
        }
      } catch (error) {
        console.error('Live: could not start a recording:', error.message || error);
        stream = null;
      }
    },
    write(entry) {
      stream?.write(`${JSON.stringify(entry)}\n`);
    },
    stop() {
      stream?.end();
      stream = null;
    }
  };
}

// A recording played back as the feed: its snapshot at once, then each change after its original gap.
function readRecording(file) {
  const entries = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const first = entries.findIndex((entry) => entry.snapshot);
  if (first < 0) throw new Error(`${file} has no snapshot`);
  return entries.slice(first);
}

function replaySource(entries, speed) {
  return ({ onSnapshot, onChange }) => {
    let timer = null;
    let index = 0;
    const play = () => {
      const entry = entries[index];
      if (!entry) return;
      if (entry.snapshot) onSnapshot(entry.snapshot);
      else onChange(entry.topic, entry.change, entry.timestamp);
      index += 1;
      const following = entries[index];
      if (!following) return;
      const gap = Math.max(0, Date.parse(following.at) - Date.parse(entry.at)) / speed;
      timer = setTimeout(play, Math.min(gap, 60 * 1000));
    };
    timer = setTimeout(play, 0);
    // The real feed sends a heartbeat now and then; a replay stands in for it so the page sees a live connection.
    const heartbeat = setInterval(() => onChange('Heartbeat', { Utc: new Date().toISOString() }), 5000);
    return {
      close: () => {
        clearTimeout(timer);
        clearInterval(heartbeat);
      }
    };
  };
}

function createService() {
  const replayFile = (process.env.LIVE_REPLAY || '').trim();
  if (replayFile) {
    const entries = readRecording(path.resolve(replayFile));
    const info = entries[0].snapshot.SessionInfo || {};
    const startsAt = sessionStartUtc(info) || new Date().toISOString();
    const session = { name: info.Name || 'Replay', meeting: info.Meeting?.Name || 'Replay', type: 'race', startsAt, endsAt: startsAt, replay: true };
    const speed = Number(process.env.LIVE_REPLAY_SPEED) > 0 ? Number(process.env.LIVE_REPLAY_SPEED) : 1;
    console.log(`Live: replaying ${replayFile} at ${speed}x`);
    return createLiveService({
      findSessions: async () => ({ current: session, next: null }),
      openSource: replaySource(entries, speed)
    });
  }
  return createLiveService({
    findSessions,
    openSource: (handlers) => connectFeed(handlers),
    recorder: process.env.LIVE_RECORD === 'false' ? null : createRecorder()
  });
}

let service = null;
// One service per process; only the process that runs the background jobs starts it (server/index.js).
function liveService() {
  if (!service) service = createService();
  return service;
}

const liveEnabled = () => process.env.LIVE_TIMING !== 'false';

module.exports = { findSessions, liveEnabled, liveService, readRecording, RECORDINGS_DIR };
