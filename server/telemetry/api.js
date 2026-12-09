// The telemetry page's API (server/telemetry).
//
//   GET /api/telemetry/season/:season                      a season's stored results for the Season view
//   GET /api/telemetry/:season/:weekend/:session           a session's laps, tyres, stops, neutralisations,
//                                                          drivers and the circuit (:weekend as in /api/results)
//   GET /api/telemetry/:season/:weekend/:session/lap/:driver/:lap
//                                                          one lap's car data along its distance
//   GET /api/telemetry/circuit/:circuitKey?season=          a circuit's pit stop costs and corners (MultiViewer),
//                                                          by F1's circuit key, for the Live page's pit board
//
// Sessions and laps nobody has opened yet are read from OpenF1 on the spot (a few seconds); after that they come
// from the database. A visitor can start only so many of those downloads in a while, so one person cannot use up
// the site's share of OpenF1; what is already stored is always served.

const express = require('express');
const { createTelemetry, NotFound, NotYet, Busy, Limited } = require('./service');
const { seasonNumbers } = require('./season');
const { SourceUnavailable } = require('../results/sources');
const { SESSIONS } = require('../results/sessions');
const { FIRST_SEASON } = require('../results/sync');

const WEEKEND_PATTERN = /^[a-z0-9_-]{1,40}$/;
const DOWNLOAD_WINDOW_MS = 10 * 60 * 1000;
const DOWNLOADS_PER_WINDOW = 60;

function telemetryRouter({ telemetry = createTelemetry(), seasons = seasonNumbers, now = () => Date.now() } = {}) {
  const router = express.Router();
  const recent = new Map();

  // Counts the downloads a visitor starts (the service asks only when it has to go to OpenF1).
  function allowed(ip) {
    const since = now() - DOWNLOAD_WINDOW_MS;
    const times = (recent.get(ip) || []).filter((time) => time > since);
    if (times.length >= DOWNLOADS_PER_WINDOW) {
      recent.set(ip, times);
      return false;
    }
    times.push(now());
    recent.set(ip, times);
    if (recent.size > 5000) {
      for (const [key, list] of recent) if (list.every((time) => time <= since)) recent.delete(key);
    }
    return true;
  }

  const seasonOf = (value) => {
    const season = Number.parseInt(value, 10);
    const latest = new Date(now()).getUTCFullYear() + 1;
    return /^\d{4}$/.test(value) && season >= FIRST_SEASON && season <= latest ? season : null;
  };

  function fail(res, error) {
    if (error instanceof NotFound) return res.status(404).json({ error: error.message, code: 'not-found' });
    if (error instanceof NotYet) return res.status(404).json({ error: error.message, code: 'not-yet' });
    if (error instanceof Limited) {
      res.set('Retry-After', '120');
      return res.status(429).json({ error: error.message, code: 'limit' });
    }
    if (error instanceof Busy) {
      res.set('Retry-After', String(Math.max(5, error.retryAfter || 30)));
      return res.status(503).json({ error: error.message, code: 'busy' });
    }
    if (error instanceof SourceUnavailable) {
      res.set('Retry-After', '60');
      return res.status(503).json({ error: `${error.source} is not answering right now; try again in a minute.`, code: 'source' });
    }
    console.error('Telemetry failed:', error);
    return res.status(500).json({ error: 'Telemetry could not be loaded', code: 'error' });
  }

  router.get('/telemetry/season/:season', async (req, res) => {
    const season = seasonOf(req.params.season);
    if (season === null) return res.status(404).json({ error: 'No such season', code: 'not-found' });
    try {
      const payload = await seasons(season);
      if (!payload) return res.status(404).json({ error: 'No results for this season yet', code: 'not-found' });
      res.set('Cache-Control', 'public, max-age=300');
      return res.json(payload);
    } catch (error) {
      return fail(res, error);
    }
  });

  router.get('/telemetry/circuit/:circuitKey', async (req, res) => {
    const circuitKey = /^\d{1,4}$/.test(req.params.circuitKey) ? Number(req.params.circuitKey) : null;
    const season = seasonOf(String(req.query.season || new Date(now()).getUTCFullYear()));
    if (circuitKey === null || season === null) return res.status(404).json({ error: 'No such circuit', code: 'not-found' });
    try {
      const shape = await telemetry.circuit(circuitKey, season);
      res.set('Cache-Control', shape ? 'public, max-age=86400' : 'public, max-age=600');
      return res.json({ circuitKey, season, pitLoss: shape?.pitLoss || null, corners: shape?.corners || [] });
    } catch (error) {
      return fail(res, error);
    }
  });

  router.get('/telemetry/:season/:weekend/:session', async (req, res) => {
    const season = seasonOf(req.params.season);
    const { weekend, session } = req.params;
    if (season === null || !WEEKEND_PATTERN.test(weekend) || !Object.hasOwn(SESSIONS, session)) {
      return res.status(404).json({ error: 'No such session', code: 'not-found' });
    }
    try {
      const payload = await telemetry.session(season, weekend, session, { gate: () => allowed(req.ip) });
      res.set('Cache-Control', payload.settled ? 'public, max-age=3600' : 'public, max-age=60');
      return res.json(payload);
    } catch (error) {
      return fail(res, error);
    }
  });

  router.get('/telemetry/:season/:weekend/:session/lap/:driver/:lap', async (req, res) => {
    const season = seasonOf(req.params.season);
    const { weekend, session } = req.params;
    const driver = /^\d{1,2}$/.test(req.params.driver) ? Number(req.params.driver) : null;
    const lap = /^\d{1,3}$/.test(req.params.lap) ? Number(req.params.lap) : null;
    if (season === null || !WEEKEND_PATTERN.test(weekend) || !Object.hasOwn(SESSIONS, session) || !driver || !lap) {
      return res.status(404).json({ error: 'No such lap', code: 'not-found' });
    }
    try {
      const payload = await telemetry.lap(season, weekend, session, driver, lap, { gate: () => allowed(req.ip) });
      res.set('Cache-Control', 'public, max-age=86400');
      return res.json(payload);
    } catch (error) {
      return fail(res, error);
    }
  });

  return router;
}

module.exports = { telemetryRouter };
