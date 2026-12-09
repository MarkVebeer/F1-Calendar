// Records F1's live timing feed to a file the Live page can replay (LIVE_REPLAY), for development.
//
//   bun scripts/live-record.js data/live/dev.jsonl 60
//
// Outside a session the feed still answers with the last session's final state, so a short recording at any
// time gives a full timing tower to work on; during a session it also captures every change.

const fs = require('fs');
const path = require('path');
const { connectFeed } = require('../server/live/feed');

const [file = 'data/live/dev.jsonl', secondsArg = '30'] = process.argv.slice(2);
const seconds = Number(secondsArg) > 0 ? Number(secondsArg) : 30;
fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
const out = fs.createWriteStream(path.resolve(file));
let changes = 0;

const feed = connectFeed({
  onSnapshot(state) {
    out.write(`${JSON.stringify({ at: new Date().toISOString(), snapshot: state })}\n`);
    console.log(`Snapshot: ${state.SessionInfo?.Meeting?.Name || '?'} ${state.SessionInfo?.Name || ''}`);
  },
  onChange(topic, change, timestamp) {
    changes += 1;
    out.write(`${JSON.stringify({ at: new Date().toISOString(), topic, change, timestamp })}\n`);
  },
  onClose(reason) {
    console.log(`Feed closed: ${reason}`);
  }
});

setTimeout(() => {
  feed.close();
  out.end(() => {
    console.log(`Saved ${changes} changes to ${file}`);
    process.exit(0);
  });
}, seconds * 1000);
