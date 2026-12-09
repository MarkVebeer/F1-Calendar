// The Live page's API. Both answers come from the live service in this process; nothing here calls out.
//
//   GET /api/live          the page as it stands: { status, scheduled, next, seq, updatedAt, error, view }
//   GET /api/live/stream   (?delay=seconds, up to MAX_DELAY_S) Server-Sent Events: "snapshot" (the same as above) first and after any change of status,
//                          then "patch" events with what changed ({ seq, updatedAt, ...fields, cars: { number: row } }).
//                          A patch applies to the view of seq - 1; on a gap the page waits for a fresh snapshot.
//   GET /api/live/now      whether a session is running right now, for the header's live dot: { on, session }
//   GET /api/live/track/:key  a circuit's path for the estimated map (server/live/tracks.json), by F1's circuit key.
//
// A process that does not run the background jobs (a new release during a deploy) has no service yet and
// answers "starting"; the stream then retries until the release that runs it answers.

const express = require('express');
const { loadTracks } = require('./estimate');

const HEARTBEAT_MS = 15 * 1000;
const MAX_STREAMS = 5000;
// A page can play the timing up to this far behind, to match a TV picture; the service keeps that much history.
const MAX_DELAY_S = 120;

// A session is on air while the feed shows it running or suspended (a red flag), not before it starts or
// once it is over, though the Live page still shows it then.
const ON_AIR = new Set(['running', 'suspended']);
function onAir(snapshot) {
  const on = snapshot?.status === 'live' && ON_AIR.has(snapshot.view?.status);
  return { on, session: on ? [snapshot.view.session?.meeting, snapshot.view.session?.name].filter(Boolean).join(' · ') || null : null };
}

function liveRouter({ getService }) {
  const router = express.Router();
  const streams = new Set();

  const notStarted = () => ({ status: 'starting', scheduled: null, next: null, seq: 0, updatedAt: null, error: null, view: null });

  router.get('/live', (req, res) => {
    const service = getService();
    res.set('Cache-Control', 'no-store');
    res.json(service ? service.snapshot() : notStarted());
  });

  router.get('/live/now', (req, res) => {
    // Every page asks this about once a minute; a short shared cache keeps that cheap behind a proxy.
    res.set('Cache-Control', 'public, max-age=15');
    res.json(onAir(getService()?.snapshot()));
  });

  router.get('/live/track/:key', (req, res) => {
    const track = Object.hasOwn(loadTracks(), req.params.key) ? loadTracks()[req.params.key] : null;
    if (!track) {
      res.status(404).json({ error: 'No map for this circuit' });
      return;
    }
    // Paths change only with a new release.
    res.set('Cache-Control', 'public, max-age=86400');
    res.json({ name: track.name, lapMs: track.lapMs, stepMs: track.stepMs, sectors: track.sectors, rotation: track.rotation ?? 0, points: track.points });
  });

  router.get('/live/stream', (req, res) => {
    const service = getService();
    if (!service) {
      // EventSource reconnects after `retry`; this release is about to take over or hand over.
      res.status(503).set('Retry-After', '5').json({ error: 'Live timing is starting' });
      return;
    }
    if (streams.size >= MAX_STREAMS) {
      res.status(503).set('Retry-After', '30').json({ error: 'Too many live viewers right now' });
      return;
    }

    // no-transform keeps compression() from buffering the stream; X-Accel-Buffering does the same for nginx.
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.write('retry: 5000\n\n');
    // Every event carries `at`. A page playing behind gets the page as it was `delay` seconds ago and every
    // change since, at once, and shows each when its time comes; the live events follow without a gap.
    const delay = Math.min(MAX_DELAY_S, Math.max(0, Math.round(Number(req.query.delay) || 0)));
    if (delay > 0) {
      const { snapshot, events } = service.backlog(delay * 1000);
      send('snapshot', snapshot);
      for (const { event, data } of events) send(event, data);
      // The server's clock now, so the page knows how far behind to play from the start.
      send('health', service.snapshot().health);
    } else {
      send('snapshot', service.snapshot());
    }

    const unsubscribe = service.subscribe(send);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
    const stream = { end: () => res.end() };
    streams.add(stream);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
      streams.delete(stream);
    });
  });

  // Ends every open stream, so a shutting-down release can close; the pages reconnect to its successor.
  router.closeStreams = () => {
    for (const stream of streams) stream.end();
    streams.clear();
  };

  return router;
}

module.exports = { liveRouter, onAir, MAX_DELAY_S };
