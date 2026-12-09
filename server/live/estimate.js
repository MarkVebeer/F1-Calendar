// Estimated car positions for the Live map, from the free timing feed alone.
//
// The free feed does not say where a car is. It does say when a car finishes a mini-sector, a sector and a
// lap. Each of those is a known point of the lap, so the estimator keeps, per car, the last such point
// passed (p, a share of the lap from the line), when (at, the server's clock) and the car's pace (lapMs).
// The page moves the car on from there at that pace, and no further than `until`, the point after the next
// one, so a car that slows down or stops does not run on far ahead of the timing.
//
// Shares of the lap are shares of time on a reference lap (server/live/tracks.json), as is the map's path,
// so a car's speed through slow corners and down straights follows that lap's.

const fs = require('fs');
const path = require('path');

const TRACKS_FILE = path.join(__dirname, 'tracks.json');
// A segment status of 2064 marks the pit lane, which is not on the racing line.
const PIT_SEGMENT = 2064;
// Safety Car and Virtual Safety Car laps take about this much longer.
const NEUTRALISED_PACE = 1.4;
// A timing point further ahead than this share of the lap is taken as stale, not as a jump forward.
const MAX_STEP = 0.6;

let tracksCache = null;
function loadTracks() {
  if (!tracksCache) {
    try {
      tracksCache = JSON.parse(fs.readFileSync(TRACKS_FILE, 'utf8'));
    } catch (error) {
      console.warn('Live: no track paths for the map:', error.message);
      tracksCache = {};
    }
  }
  return tracksCache;
}

const entries = (value) => (Array.isArray(value) ? value.map((item, index) => [String(index), item]) : value && typeof value === 'object' ? Object.entries(value) : []);
const round = (value) => Math.round(value * 10000) / 10000;
const ahead = (from, to) => (((to - from) % 1) + 1) % 1;

// "1:27.335" → 87335.
function lapMsOf(value) {
  const match = String(value || '').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  return Math.round((Number(match[1] || 0) * 60 + Number(match[2])) * 1000);
}

// Where each sector and mini-sector ends, as shares of the lap. Sector shares come from the reference lap;
// mini-sectors split their sector evenly, as nothing finer is known.
function lapLayout(track, state) {
  const [s2 = 1 / 3, s3 = 2 / 3] = track?.sectors || [];
  const starts = [0, s2, s3, 1];
  const lines = entries(state.TimingData?.Lines);
  const sectors = [0, 1, 2].map((index) => {
    let count = track?.segments?.[index] || 0;
    for (const [, line] of lines) {
      count = Math.max(count, entries(line?.Sectors?.[index]?.Segments).length);
    }
    return { start: starts[index], end: starts[index + 1], count: Math.max(1, count) };
  });
  const segmentEnd = (sector, segment) => {
    const { start, end, count } = sectors[sector];
    return (start + ((Number(segment) + 1) / count) * (end - start)) % 1;
  };
  const points = [];
  sectors.forEach((sector, index) => {
    for (let segment = 0; segment < sector.count; segment += 1) points.push(segmentEnd(index, segment));
  });
  return { sectorEnd: (sector) => sectors[sector].end % 1, segmentEnd, points: [...new Set(points.map(round))].sort((a, b) => a - b) };
}

function createEstimator({ tracks = loadTracks() } = {}) {
  let cars = new Map();

  const circuitKey = (state) => {
    const key = state.SessionInfo?.Meeting?.Circuit?.Key;
    return key === undefined || key === null ? null : String(key);
  };
  const trackFor = (state) => tracks[circuitKey(state)] || null;

  function place(number, p, atMs) {
    const car = cars.get(number) || {};
    const lastP = car.p;
    // A point at or just behind the last one is a repeat; one far ahead soon after is stale.
    if (lastP !== undefined && car.at !== undefined) {
      const step = ahead(lastP, p);
      if (step === 0 || step > MAX_STEP) return;
    }
    cars.set(number, { ...car, p, at: atMs });
  }

  return {
    reset() {
      cars = new Map();
    },

    // Takes one TimingData change (already merged into state), received at atMs on the server's clock.
    observe(state, change, atMs) {
      const layout = lapLayout(trackFor(state), state);
      for (const [number, line] of entries(change?.Lines)) {
        if (!line || typeof line !== 'object') continue;
        const car = cars.get(number) || {};
        if (line.InPit === true) cars.set(number, { ...car, pit: true });
        if (line.PitOut === true || line.InPit === false) cars.set(number, { ...(cars.get(number) || {}), pit: false });

        const lastLap = lapMsOf(line.LastLapTime?.Value);
        if (lastLap) cars.set(number, { ...(cars.get(number) || {}), lastLapMs: lastLap });

        // The furthest timing point this change reports: a new lap, a sector end or a mini-sector end.
        let reached = null;
        const consider = (p) => {
          if (reached === null || ahead(cars.get(number)?.p ?? 0, p) > ahead(cars.get(number)?.p ?? 0, reached)) reached = p;
        };
        for (const [sectorIndex, sector] of entries(line.Sectors)) {
          const index = Number(sectorIndex);
          if (!(index >= 0 && index < 3) || !sector || typeof sector !== 'object') continue;
          for (const [segmentIndex, segment] of entries(sector.Segments)) {
            const status = Number(segment?.Status);
            if (status && status !== PIT_SEGMENT) consider(layout.segmentEnd(index, segmentIndex));
          }
          if (sector.Value) consider(layout.sectorEnd(index));
        }
        if (line.NumberOfLaps !== undefined || lastLap) reached = 0;
        if (reached !== null) place(number, round(reached), atMs);
      }
    },

    // What the page gets: the circuit, then per car the last timing point, its time and the pace to move on at.
    describe(state) {
      const track = trackFor(state);
      const layout = lapLayout(track, state);
      const flag = String(state.TrackStatus?.Status || '');
      const pace = flag === '4' || flag === '6' || flag === '7' ? NEUTRALISED_PACE : 1;
      // The reference pace: the session's fastest lap so far, else the stored lap.
      const best = entries(state.TimingData?.Lines)
        .map(([, line]) => lapMsOf(line?.BestLapTime?.Value))
        .filter(Boolean);
      const referenceMs = best.length ? Math.min(...best) : track?.lapMs || 90000;

      const described = {};
      for (const [number, car] of cars) {
        if (car.p === undefined) continue;
        // A car's own last lap, unless it was far off (an out lap, a pit stop, a lap behind the Safety Car).
        const own = car.lastLapMs && car.lastLapMs < referenceMs * 1.3 ? car.lastLapMs : null;
        const lapMs = Math.round((own || referenceMs * 1.03) * pace);
        const next = layout.points.findIndex((point) => point > car.p + 0.00005);
        const following = next === -1 ? 1 : (next + 1) % layout.points.length;
        const until = next === -1 ? layout.points[1] ?? 0 : layout.points[following] ?? 0;
        described[number] = { p: car.p, at: car.at, lapMs, until, pit: Boolean(car.pit) };
      }
      return { circuitKey: circuitKey(state), mapped: Boolean(track), cars: described };
    }
  };
}

module.exports = { createEstimator, lapLayout, lapMsOf, loadTracks };
