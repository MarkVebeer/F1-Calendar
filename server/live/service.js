// The live timing service: one connection to F1's feed while a session is on, shared by every visitor.
//
// It watches the calendar. From a little before a session until a while after it, it keeps one feed
// connection open (reconnecting when it drops), folds the feed into one state, and every half second sends
// the visitors whatever changed on the Live page. Outside those windows nothing is connected.
// Visitors only ever talk to this process: GET /api/live for the page as it stands, /api/live/stream for changes.

const { applyChange, fromSnapshot } = require('./merge');
const { buildView, diffViews } = require('./view');
const { createEstimator } = require('./estimate');

const MINUTE = 60 * 1000;
const CONNECT_BEFORE = 15 * MINUTE;
const STAY_AFTER = 30 * MINUTE;
// A session the feed has not called finished yet (red flags, delays) keeps the connection for up to this long.
const LONGEST_SESSION = 5 * 60 * MINUTE;
const BROADCAST_MS = 500;
// How often the page hears that the server and its feed are still there, even when nothing changed.
const HEALTH_MS = 5 * 1000;
// How far back a page can ask to watch, to match a TV picture that runs behind the timing.
const HISTORY_MS = 125 * 1000;
// A full copy of the page is kept this often; what changed in between is kept as the patches that were sent.
const CHECKPOINT_MS = 5 * 1000;
const CHECK_MS = 30 * 1000;
const RETRY_MS = [5, 15, 30, 60].map((seconds) => seconds * 1000);
// The feed still shows the last session until it moves on to the next; one that started this far
// from the scheduled time is a different session.
const SAME_SESSION_MS = 3 * 60 * MINUTE;

// createLiveService({ findSessions, openSource, recorder, now, timers })
//  - findSessions(nowMs): { current, next } from the calendar, each { name, type, startsAt, endsAt } or null;
//    current is the session whose window (CONNECT_BEFORE to endsAt + STAY_AFTER) holds nowMs.
//  - openSource(handlers): connects to the feed (or a replay) and returns { close }.
//  - recorder: optional { start(session), write(entry), stop() } that keeps the raw feed on disk.
//  - estimator: works out the map's estimated car positions from the timing (./estimate.js).
function createLiveService({ findSessions, openSource, recorder = null, estimator = createEstimator(), now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, setEvery = setInterval, clearEvery = clearInterval }) {
  let scheduled = null;
  let next = null;
  let source = null;
  let connected = false;
  let failures = 0;
  let retryTimer = null;
  let lastError = null;
  let state = null;
  let view = null;
  let sentView = null;
  let seq = 0;
  let finishedAt = null;
  let dirty = false;
  let updatedAt = null;
  // When the feed last sent anything at all (its heartbeat included): the page's measure of fresh data.
  let lastFeedAt = null;
  const listeners = new Set();
  let broadcastTimer = null;
  let checkTimer = null;
  let checking = false;

  const isRecentSession = () => {
    if (!view?.session?.startsAt || !scheduled) return true;
    return Math.abs(Date.parse(view.session.startsAt) - Date.parse(scheduled.startsAt)) < SAME_SESSION_MS;
  };

  function status() {
    if (!scheduled) return 'idle';
    if (view && isRecentSession()) return 'live';
    if (view) return 'waiting';
    return failures > 0 ? 'unavailable' : 'connecting';
  }

  // Whether the feed connection is up and when it last spoke, stamped with the server's own time so the page
  // can tell how old the data is without trusting its own clock.
  function health() {
    return {
      connected,
      lastFeedAt: lastFeedAt === null ? null : new Date(lastFeedAt).toISOString(),
      at: new Date(now()).toISOString()
    };
  }

  // What GET /api/live answers, and the first event of every stream. `at` is when it was true, on the
  // server's clock: a page that plays the timing behind (to match a TV) shows each event that long after `at`.
  function snapshot() {
    const current = status();
    return {
      at: now(),
      status: current,
      scheduled,
      next,
      seq,
      updatedAt,
      error: current === 'unavailable' ? 'The live timing feed is not answering. Trying again.' : null,
      health: health(),
      view: current === 'live' ? view : null
    };
  }

  // The last HISTORY_MS of what was sent: full copies of the page (checkpoints, some of them sent as a
  // "snapshot" event, the others taken every CHECKPOINT_MS) and every patch since the oldest checkpoint.
  let checkpoints = [];
  let patches = [];
  function remember(event, data) {
    if (event === 'snapshot') {
      checkpoints.push({ data, sent: true });
    } else {
      patches.push(data);
      if (!checkpoints.length || data.at - checkpoints.at(-1).data.at >= CHECKPOINT_MS) checkpoints.push({ data: snapshot(), sent: false });
    }
    // Drop what no page can ask for any more, always keeping one checkpoint to start from.
    const keepFrom = data.at - HISTORY_MS;
    while (checkpoints.length > 1 && checkpoints[1].data.at <= keepFrom) checkpoints.shift();
    const oldestSeq = checkpoints[0].data.seq;
    while (patches.length && patches[0].seq <= oldestSeq) patches.shift();
  }

  // What a page playing `delayMs` behind needs to start: the page as it was then, and every event since,
  // each with its `at`. With less history than that (the server just started), it starts from the oldest kept.
  function backlog(delayMs) {
    if (!checkpoints.length) return { snapshot: snapshot(), events: [] };
    const target = now() - delayMs;
    const start = [...checkpoints].reverse().find((checkpoint) => checkpoint.data.at <= target) || checkpoints[0];
    const after = (data) => data.seq > start.data.seq;
    const events = [
      ...checkpoints.filter((checkpoint) => checkpoint.sent && after(checkpoint.data)).map(({ data }) => ({ event: 'snapshot', data })),
      ...patches.filter(after).map((data) => ({ event: 'patch', data }))
    ].sort((a, b) => a.data.seq - b.data.seq);
    return { snapshot: start.data, events };
  }

  function emit(event, data) {
    if (event === 'snapshot' || event === 'patch') remember(event, data);
    for (const listener of listeners) {
      try {
        listener(event, data);
      } catch (error) {
        console.error('Live: a listener failed:', error.message || error);
      }
    }
  }

  // Sends the page what changed since the last send. A change of status sends the whole page instead.
  // Every HEALTH_MS, and at once when the feed connection drops or comes back, a "health" event follows.
  let sentStatus = 'idle';
  let sentConnected = false;
  let healthSentAt = 0;
  function broadcast() {
    sendChanges();
    const nowMs = now();
    if (scheduled && (connected !== sentConnected || nowMs - healthSentAt >= HEALTH_MS)) {
      sentConnected = connected;
      healthSentAt = nowMs;
      emit('health', health());
    }
  }

  function sendChanges() {
    if (dirty && state) {
      view = { ...buildView(state), map: estimator.describe(state) };
      dirty = false;
    }
    const current = status();
    if (current !== sentStatus) {
      sentStatus = current;
      sentView = view;
      seq += 1;
      emit('snapshot', snapshot());
      return;
    }
    if (current !== 'live' || !view || view === sentView) return;
    const patch = diffViews(sentView, view);
    sentView = view;
    if (!patch) return;
    seq += 1;
    emit('patch', { seq, at: now(), updatedAt, ...patch });
  }

  function clearSession() {
    state = null;
    view = null;
    sentView = null;
    finishedAt = null;
    dirty = false;
    updatedAt = null;
    lastFeedAt = null;
    estimator.reset();
  }

  function disconnect() {
    clearTimer(retryTimer);
    retryTimer = null;
    if (source) {
      const closing = source;
      source = null;
      closing.close();
    }
    connected = false;
    recorder?.stop();
  }

  function connect() {
    if (source || !scheduled) return;
    const session = scheduled;
    const handle = openSource({
      onSnapshot(snapshotState) {
        if (source !== handle) return;
        connected = true;
        failures = 0;
        lastError = null;
        state = fromSnapshot(snapshotState);
        estimator.reset();
        dirty = true;
        lastFeedAt = now();
        updatedAt = new Date(lastFeedAt).toISOString();
        recorder?.write({ at: updatedAt, snapshot: snapshotState });
      },
      onChange(topic, change, timestamp) {
        if (source !== handle || !state) return;
        lastFeedAt = now();
        const at = new Date(lastFeedAt).toISOString();
        recorder?.write({ at, topic, change, timestamp });
        // The heartbeat only says the feed is alive; it changes nothing on the page.
        if (topic === 'Heartbeat') return;
        state = applyChange(state, topic, change);
        if (topic === 'TimingData') estimator.observe(state, change, lastFeedAt);
        dirty = true;
        updatedAt = at;
        if (topic === 'SessionStatus' && /^(finalised|ends)$/i.test(state.SessionStatus?.Status || '')) finishedAt ||= now();
      },
      onClose(reason) {
        if (source !== handle) return;
        source = null;
        connected = false;
        failures += 1;
        lastError = reason;
        console.warn(`Live: feed connection ended (${reason}), retrying`);
        const wait = RETRY_MS[Math.min(failures - 1, RETRY_MS.length - 1)];
        retryTimer = setTimer(() => {
          retryTimer = null;
          if (scheduled === session) connect();
        }, wait);
      }
    });
    source = handle;
    recorder?.start(session);
  }

  // Connect inside a session's window, disconnect and forget the session outside it.
  async function check() {
    if (checking) return;
    checking = true;
    try {
      const nowMs = now();
      const found = await findSessions(nowMs);
      next = found.next || null;
      let current = found.current || null;
      // Stay with a session the feed has not finished yet, up to LONGEST_SESSION after its start.
      if (!current && scheduled && !finishedAt && nowMs < Date.parse(scheduled.startsAt) + LONGEST_SESSION && view?.status !== 'finished') {
        current = scheduled;
      }
      const changed = (current?.startsAt || null) !== (scheduled?.startsAt || null) || (current?.name || null) !== (scheduled?.name || null);
      if (changed) {
        disconnect();
        clearSession();
        failures = 0;
        scheduled = current;
        if (current) console.log(`Live: following ${current.name}`);
      }
      if (scheduled) connect();
      broadcast();
    } catch (error) {
      console.error('Live: could not read the calendar:', error.message || error);
    } finally {
      checking = false;
    }
  }

  return {
    start() {
      if (checkTimer) return;
      checkTimer = setEvery(check, CHECK_MS);
      broadcastTimer = setEvery(broadcast, BROADCAST_MS);
      checkTimer.unref?.();
      broadcastTimer.unref?.();
      return check();
    },
    stop() {
      clearEvery(checkTimer);
      clearEvery(broadcastTimer);
      checkTimer = null;
      broadcastTimer = null;
      disconnect();
    },
    check,
    broadcast,
    snapshot,
    backlog,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get listenerCount() {
      return listeners.size;
    },
    get lastError() {
      return lastError;
    },
    get connected() {
      return connected;
    }
  };
}

module.exports = { createLiveService, CONNECT_BEFORE, STAY_AFTER };
