// Turns OpenF1's and MultiViewer's documents into what the telemetry page draws: a session's laps with their
// sectors, tyres and neutralisations, one lap's car data along the lap's distance, and the circuit's shape.
// Pure functions; nothing here calls out.

const toMs = (iso) => {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : null;
};
const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const fixed = (value, digits) => (value === null || value === undefined ? null : Math.round(value * 10 ** digits) / 10 ** digits);

const COMPOUNDS = { SOFT: 'soft', MEDIUM: 'medium', HARD: 'hard', INTERMEDIATE: 'intermediate', WET: 'wet' };
const compoundOf = (value) => COMPOUNDS[String(value || '').toUpperCase()] || 'unknown';

// "1:24.468" or "84.468" in seconds, or null.
function parseLapTime(text) {
  const match = /^(?:(\d+):)?(\d{1,2}(?:\.\d+)?)$/.exec(String(text || '').trim());
  if (!match) return null;
  return (match[1] ? Number(match[1]) * 60 : 0) + Number(match[2]);
}

// ---------- race control: neutralisations, qualifying parts and deleted lap times ----------

// periods: [{ kind: 'sc' | 'vsc' | 'red', from, to, fromLap, toLap }] in seconds from the session's start
//          (to is null while one is still open at the end of the messages).
// parts:   when each part of a qualifying session ended (the chequered flags), in seconds from the start.
// deleted: [{ number, time, lap, reinstated }] lap times the stewards deleted, by car and lap time.
function raceControl(messages, startMs) {
  const sorted = (Array.isArray(messages) ? messages : [])
    .filter((message) => message && toMs(message.date) !== null)
    .sort((a, b) => toMs(a.date) - toMs(b.date));
  const at = (message) => fixed((toMs(message.date) - startMs) / 1000, 3);

  const periods = [];
  const chequered = [];
  const deleted = [];
  let open = null;

  const close = (message) => {
    if (!open) return;
    periods.push({ kind: open.kind, from: open.from, to: at(message), fromLap: open.fromLap, toLap: num(message.lap_number) ?? open.endLap });
    open = null;
  };
  const begin = (kind, message) => {
    if (open?.kind === kind) return;
    close(message);
    open = { kind, from: at(message), fromLap: num(message.lap_number), endLap: null };
  };

  for (const message of sorted) {
    const text = String(message.message || '').toUpperCase();
    const flag = String(message.flag || '').toUpperCase();
    const trackWide = message.scope === 'Track';

    if (text.startsWith('VIRTUAL SAFETY CAR DEPLOYED')) begin('vsc', message);
    else if (text.startsWith('VIRTUAL SAFETY CAR ENDING')) {
      if (open?.kind === 'vsc') close(message);
    } else if (text.startsWith('SAFETY CAR DEPLOYED')) begin('sc', message);
    else if (text.startsWith('SAFETY CAR IN THIS LAP')) {
      if (open?.kind === 'sc') open.endLap = num(message.lap_number);
    } else if (flag === 'RED' && trackWide) begin('red', message);
    else if (flag === 'CHEQUERED') {
      close(message);
      chequered.push(at(message));
    } else if (open && trackWide && (flag === 'CLEAR' || flag === 'GREEN')) close(message);

    const car = /^CAR (\d+)\b/.exec(text);
    const time = /\bTIME (\d+:\d{2}\.\d{3}|\d{1,2}\.\d{3})\b/.exec(text);
    if (car && time && /\b(DELETED|REINSTATED)\b/.test(text)) {
      const lap = /\bLAP (\d+)\b/.exec(text);
      deleted.push({
        number: Number(car[1]),
        time: parseLapTime(time[1]),
        lap: lap ? Number(lap[1]) : null,
        reinstated: /\bREINSTATED\b/.test(text)
      });
    }
  }
  if (open) periods.push({ kind: open.kind, from: open.from, to: null, fromLap: open.fromLap, toLap: open.endLap });

  return { periods, parts: chequered, deleted };
}

// ---------- a session's laps ----------

// One row per lap that has a start:
//   { number, lap, start, end, time, s1, s2, s3, i1, i2, st, out, in, deleted, neutral, part }
// start/end: seconds from the session's start (end: when the car crossed the line); time and sectors in seconds;
// i1, i2, st: the speed traps in km/h; neutral: 'sc' | 'vsc' | 'red' when part of the lap ran under one;
// part: 1, 2 or 3 in qualifying (Q1/Q2/Q3), by the chequered flags that ended each part.
function sessionLaps({ laps, pits, periods = [], parts = [], deleted = [], startMs, qualifying = false }) {
  const inLaps = new Set((Array.isArray(pits) ? pits : []).map((pit) => `${pit?.driver_number}/${pit?.lap_number}`));
  const byCar = new Map();
  for (const lap of Array.isArray(laps) ? laps : []) {
    const number = num(lap?.driver_number);
    const lapNumber = num(lap?.lap_number);
    if (number === null || lapNumber === null) continue;
    if (!byCar.has(number)) byCar.set(number, []);
    byCar.get(number).push(lap);
  }

  const struck = deleted.filter((item) => !item.reinstated);
  const restored = deleted.filter((item) => item.reinstated);
  const isDeleted = (number, lapNumber, time) => {
    if (time === null) return false;
    const same = (item) => item.number === number && item.time !== null && Math.abs(item.time - time) < 0.0015;
    return struck.some(same) && !restored.some(same);
  };

  const rows = [];
  for (const [number, carLaps] of byCar) {
    carLaps.sort((a, b) => a.lap_number - b.lap_number);
    carLaps.forEach((lap, index) => {
      const startAt = toMs(lap.date_start);
      const next = carLaps[index + 1];
      const time = num(lap.lap_duration);
      const start = startAt === null ? null : (startAt - startMs) / 1000;
      const nextStart = next && next.lap_number === lap.lap_number + 1 ? toMs(next.date_start) : null;
      const end = start !== null && time !== null ? start + time : nextStart !== null ? (nextStart - startMs) / 1000 : null;
      const pitIn = inLaps.has(`${number}/${lap.lap_number}`) || Boolean(next?.is_pit_out_lap && next.lap_number === lap.lap_number + 1);

      let neutral = null;
      if (start !== null && end !== null) {
        for (const period of periods) {
          const to = period.to ?? Infinity;
          if (period.from < end && to > start && (!neutral || period.kind === 'red' || (period.kind === 'sc' && neutral === 'vsc'))) neutral = period.kind;
        }
      }

      rows.push({
        number,
        lap: lap.lap_number,
        start: fixed(start, 3),
        end: fixed(end, 3),
        time,
        s1: num(lap.duration_sector_1),
        s2: num(lap.duration_sector_2),
        s3: num(lap.duration_sector_3),
        i1: num(lap.i1_speed),
        i2: num(lap.i2_speed),
        st: num(lap.st_speed),
        out: Boolean(lap.is_pit_out_lap),
        in: pitIn,
        deleted: isDeleted(number, lap.lap_number, time),
        neutral,
        part: qualifying && start !== null ? Math.min(3, 1 + parts.filter((endedAt) => endedAt <= start).length) : null
      });
    });
  }
  return rows.sort((a, b) => a.number - b.number || a.lap - b.lap);
}

// A Safety Car period whose "TRACK CLEAR" never came ends when the leader completes the lap it came in on.
function settlePeriods(periods, rows) {
  return periods.map((period) => {
    if (period.to !== null || period.toLap === null) return period;
    const ends = rows.filter((row) => row.lap === period.toLap && row.end !== null).map((row) => row.end);
    return ends.length > 0 ? { ...period, to: Math.min(...ends) } : period;
  });
}

function stintRows(stints) {
  return (Array.isArray(stints) ? stints : [])
    .filter((stint) => num(stint?.driver_number) !== null && num(stint.lap_start) !== null)
    .map((stint) => ({
      number: stint.driver_number,
      stint: num(stint.stint_number),
      compound: compoundOf(stint.compound),
      from: stint.lap_start,
      to: num(stint.lap_end),
      age: num(stint.tyre_age_at_start) ?? 0
    }))
    .sort((a, b) => a.number - b.number || a.from - b.from);
}

// Stops in the pit lane: lane is the time from pit entry to exit; stop the time stationary, where OpenF1 has it.
function pitRows(pits) {
  return (Array.isArray(pits) ? pits : [])
    .filter((pit) => num(pit?.driver_number) !== null && num(pit.lap_number) !== null)
    .map((pit) => ({
      number: pit.driver_number,
      lap: pit.lap_number,
      lane: num(pit.lane_duration) ?? num(pit.pit_duration),
      stop: num(pit.stop_duration)
    }))
    .sort((a, b) => a.number - b.number || a.lap - b.lap);
}

// ---------- one lap's car data along its distance ----------

const LINEAR = ['speed', 'throttle', 'rpm'];
const STEPPED = ['brake', 'gear', 'drs'];

function sampleOf(entry, t) {
  const drs = num(entry.drs);
  return {
    t,
    speed: num(entry.speed) ?? 0,
    throttle: Math.max(0, Math.min(100, num(entry.throttle) ?? 0)),
    brake: (num(entry.brake) ?? 0) > 0 ? 100 : 0,
    gear: num(entry.n_gear) ?? 0,
    rpm: num(entry.rpm) ?? 0,
    // 10, 12 and 14 mean the flap is open; 8 eligible in a zone; 0 and 1 closed. Cars from 2026 have no DRS.
    drs: drs === null ? null : drs >= 10 ? 1 : 0
  };
}

function interpolate(a, b, t) {
  const share = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  const sample = { t };
  for (const key of LINEAR) sample[key] = a[key] + (b[key] - a[key]) * share;
  for (const key of STEPPED) sample[key] = share < 0.5 ? a[key] : b[key];
  return sample;
}

// carData: OpenF1 car_data entries around the lap; startMs and lapTime (s) mark the lap.
// Returns { length, gaps, t, d, speed, throttle, brake, gear, rpm, drs } with distance d in metres from the line,
// integrated from the speed, or null when there is too little data to draw the lap.
function lapTrace(carData, { startMs, lapTime }) {
  if (!Number.isFinite(startMs) || !Number.isFinite(lapTime) || lapTime <= 0) return null;
  const raw = (Array.isArray(carData) ? carData : [])
    .map((entry) => {
      const at = toMs(entry?.date);
      return at === null ? null : sampleOf(entry, (at - startMs) / 1000);
    })
    .filter(Boolean)
    .sort((a, b) => a.t - b.t)
    .filter((sample, index, list) => index === 0 || sample.t > list[index - 1].t);

  const inside = raw.filter((sample) => sample.t > 0 && sample.t < lapTime);
  if (inside.length < 20) return null;

  const before = raw.filter((sample) => sample.t <= 0).pop() || null;
  const after = raw.find((sample) => sample.t >= lapTime) || null;
  const first = before ? interpolate(before, inside[0], 0) : { ...inside[0], t: 0 };
  const last = after ? interpolate(inside[inside.length - 1], after, lapTime) : { ...inside[inside.length - 1], t: lapTime };
  const samples = [first, ...inside, last];

  const d = [0];
  let gaps = false;
  for (let index = 1; index < samples.length; index += 1) {
    const a = samples[index - 1];
    const b = samples[index];
    if (b.t - a.t > 2) gaps = true;
    d.push(d[index - 1] + ((a.speed + b.speed) / 2 / 3.6) * (b.t - a.t));
  }

  const hasDrs = samples.some((sample) => sample.drs !== null);
  return {
    length: fixed(d[d.length - 1], 1),
    gaps,
    t: samples.map((sample) => fixed(sample.t, 3)),
    d: d.map((value) => fixed(value, 1)),
    speed: samples.map((sample) => Math.round(sample.speed)),
    throttle: samples.map((sample) => Math.round(sample.throttle)),
    brake: samples.map((sample) => sample.brake),
    gear: samples.map((sample) => sample.gear),
    rpm: samples.map((sample) => Math.round(sample.rpm)),
    drs: hasDrs ? samples.map((sample) => sample.drs ?? 0) : null
  };
}

// ---------- the circuit ----------

const toNumber = (value) => {
  const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
  return Number.isFinite(parsed) ? parsed : null;
};

// MultiViewer's circuit info: the outline (in OpenF1's position units), its rotation for drawing, corners
// placed by their share of the lap, and the time a pit stop costs normally, under the Safety Car and the VSC.
function circuitFromMultiviewer(info) {
  const xs = Array.isArray(info?.x) ? info.x : [];
  const ys = Array.isArray(info?.y) ? info.y : [];
  const count = Math.min(xs.length, ys.length);
  if (count < 10) return null;

  const x = [];
  const y = [];
  for (let index = 0; index < count; index += 1) {
    if (Number.isFinite(xs[index]) && Number.isFinite(ys[index])) {
      x.push(Math.round(xs[index]));
      y.push(Math.round(ys[index]));
    }
  }
  let length = 0;
  for (let index = 1; index < x.length; index += 1) length += Math.hypot(x[index] - x[index - 1], y[index] - y[index - 1]);
  if (!(length > 0)) return null;

  const corners = (Array.isArray(info.corners) ? info.corners : [])
    .filter((corner) => Number.isFinite(corner?.number) && Number.isFinite(corner.length))
    .map((corner) => ({
      number: corner.number,
      letter: typeof corner.letter === 'string' && corner.letter.trim() ? corner.letter.trim() : '',
      share: fixed(Math.min(1, Math.max(0, corner.length / length)), 5)
    }))
    .sort((a, b) => a.share - b.share);

  const loss = info.pitLoss || {};
  const pitLoss = { normal: toNumber(loss.normal), sc: toNumber(loss.sc), vsc: toNumber(loss.vsc) };

  return {
    rotation: toNumber(info.rotation) ?? 0,
    x,
    y,
    corners,
    pitLoss: pitLoss.normal === null ? null : pitLoss
  };
}

module.exports = {
  circuitFromMultiviewer,
  compoundOf,
  lapTrace,
  parseLapTime,
  pitRows,
  raceControl,
  sessionLaps,
  settlePeriods,
  stintRows
};
