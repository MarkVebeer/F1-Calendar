// Builds server/live/tracks.json: one fast lap's path per circuit, for the Live tab's estimated map.
//
//   bun scripts/live-tracks.js [--missing] [year ...]   (default: the last three years)
//
// --missing only fills in circuits the file does not have yet.
//
// For every circuit raced in those years it takes the latest race at that circuit (from OpenF1's free
// historical API), picks the fastest clean lap and stores where that car was, every 250 ms of the lap,
// with how the lap splits into sectors and mini-sectors. Circuits are keyed by Formula 1's own circuit key,
// which the live timing feed sends too. Run it again when a new circuit joins the calendar.

const fs = require('fs');
const path = require('path');

const API = 'https://api.openf1.org/v1';
const OUTPUT = path.join(__dirname, '..', 'server', 'live', 'tracks.json');
const STEP_MS = 250;
// OpenF1 allows a few requests a second for free; staying well under it.
const PAUSE_MS = 2500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(pathAndQuery) {
  for (let attempt = 1; ; attempt += 1) {
    await sleep(PAUSE_MS);
    const response = await fetch(`${API}${pathAndQuery}`, { headers: { 'User-Agent': 'f1-calendar-track-builder' } });
    if (response.ok) return response.json();
    if (attempt >= 4 || (response.status !== 429 && response.status < 500)) {
      throw new Error(`${pathAndQuery}: HTTP ${response.status}`);
    }
    await sleep(attempt * 10000);
  }
}

const iso = (ms) => new Date(ms).toISOString().replace('Z', '');

// The car's position at time t (ms from the start of the lap), from the samples either side.
function positionAt(samples, t) {
  let low = 0;
  let high = samples.length - 1;
  if (t <= samples[0].t) return samples[0];
  if (t >= samples[high].t) return samples[high];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (samples[middle].t <= t) low = middle;
    else high = middle;
  }
  const a = samples[low];
  const b = samples[high];
  const share = (t - a.t) / (b.t - a.t || 1);
  return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
}

// Turns the lap so it fills a landscape box best, the way a printed track map is drawn.
function bestRotation(points) {
  let best = { angle: 0, score: -Infinity };
  for (let angle = 0; angle < 180; angle += 3) {
    const radians = (angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of points) {
      const rx = x * cos - y * sin;
      const ry = x * sin + y * cos;
      minX = Math.min(minX, rx); maxX = Math.max(maxX, rx);
      minY = Math.min(minY, ry); maxY = Math.max(maxY, ry);
    }
    // How large the track can be drawn in a 16:10 box.
    const score = Math.min(16 / (maxX - minX), 10 / (maxY - minY));
    if (score > best.score) best = { angle, score };
  }
  return best.angle;
}

function rotate(points, angle) {
  const radians = (angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return points.map(([x, y]) => [Math.round(x * cos - y * sin), Math.round(x * sin + y * cos)]);
}

async function buildCircuit(meeting) {
  const sessions = await get(`/sessions?meeting_key=${meeting.meeting_key}&session_name=Race`);
  const session = sessions[0];
  if (!session) throw new Error('no race session');
  const laps = (await get(`/laps?session_key=${session.session_key}`))
    .filter((lap) => lap.lap_duration && !lap.is_pit_out_lap && lap.date_start && lap.duration_sector_1 && lap.duration_sector_2 && lap.duration_sector_3)
    .filter((lap) => [lap.segments_sector_1, lap.segments_sector_2, lap.segments_sector_3].every((segments) => segments?.length))
    .sort((a, b) => a.lap_duration - b.lap_duration);

  // The fastest laps first; the first with a full, evenly sampled path wins.
  for (const lap of laps.slice(0, 4)) {
    const start = Date.parse(lap.date_start);
    const lapMs = Math.round(lap.lap_duration * 1000);
    let located;
    try {
      located = await get(`/location?session_key=${session.session_key}&driver_number=${lap.driver_number}&date>${iso(start - 1000)}&date<${iso(start + lapMs + 1000)}`);
    } catch {
      continue;
    }
    const samples = located
      .map((sample) => ({ t: Date.parse(sample.date) - start, x: sample.x, y: sample.y }))
      .filter((sample) => sample.x !== 0 || sample.y !== 0);
    const longestGap = samples.slice(1).reduce((most, sample, index) => Math.max(most, sample.t - samples[index].t), 0);
    if (samples.length < lapMs / 400 || longestGap > 1500) continue;

    const points = [];
    for (let t = 0; t < lapMs; t += STEP_MS) {
      const { x, y } = positionAt(samples, t);
      points.push([x, y]);
    }
    const rotation = bestRotation(points);
    const s1 = lap.duration_sector_1 * 1000;
    const s2 = lap.duration_sector_2 * 1000;
    return {
      name: meeting.circuit_short_name,
      source: `${meeting.year} ${meeting.meeting_name}, lap ${lap.lap_number} of car ${lap.driver_number}`,
      lapMs,
      stepMs: STEP_MS,
      // Where sectors 2 and 3 start, as a share of the lap's time.
      sectors: [Number((s1 / lapMs).toFixed(4)), Number(((s1 + s2) / lapMs).toFixed(4))],
      segments: [lap.segments_sector_1.length, lap.segments_sector_2.length, lap.segments_sector_3.length],
      // The path is turned by this many degrees; car positions from F1 TV are turned the same way.
      rotation,
      points: rotate(points, rotation)
    };
  }
  throw new Error('no lap with a full path');
}

async function main() {
  const thisYear = new Date().getUTCFullYear();
  const onlyMissing = process.argv.includes('--missing');
  const years = process.argv.slice(2).map(Number).filter(Boolean);
  const meetings = [];
  for (const year of years.length ? years : [thisYear - 2, thisYear - 1, thisYear]) {
    meetings.push(...(await get(`/meetings?year=${year}`)));
  }

  // Each circuit's races, newest first (testing has no race and drops out). A race without usable data
  // (cancelled, or its laps not published) gives way to the one before it.
  const byCircuit = new Map();
  for (const meeting of meetings.sort((a, b) => b.date_start.localeCompare(a.date_start))) {
    if (/testing/i.test(meeting.meeting_name) || Date.parse(meeting.date_start) > Date.now()) continue;
    byCircuit.set(meeting.circuit_key, [...(byCircuit.get(meeting.circuit_key) || []), meeting]);
  }

  const existing = fs.existsSync(OUTPUT) ? JSON.parse(fs.readFileSync(OUTPUT, 'utf8')) : {};
  const tracks = { ...existing };
  for (const [key, races] of byCircuit) {
    if (onlyMissing && existing[key]) continue;
    for (const meeting of races) {
      try {
        tracks[key] = await buildCircuit(meeting);
        console.log(`${key} ${meeting.circuit_short_name}: ${tracks[key].points.length} points, ${tracks[key].source}`);
        break;
      } catch (error) {
        console.warn(`${key} ${meeting.circuit_short_name} ${meeting.year}: skipped (${error.message})`);
      }
    }
  }

  const ordered = Object.fromEntries(Object.entries(tracks).sort(([a], [b]) => Number(a) - Number(b)));
  const lines = Object.entries(ordered).map(([key, track]) => `  ${JSON.stringify(key)}: ${JSON.stringify(track)}`);
  fs.writeFileSync(OUTPUT, `{\n${lines.join(',\n')}\n}\n`);
  console.log(`Wrote ${Object.keys(ordered).length} circuits to ${path.relative(process.cwd(), OUTPUT)}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
