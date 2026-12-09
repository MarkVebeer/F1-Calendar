// Turns the feed's state into what the Live page shows, and works out what changed between two views.
//
// The page never sees the feed's own shapes: it gets one row per car in running order, the session, the flag,
// the clock, the weather and the latest race control messages. Values stay as the feed writes them
// ("1:27.949", "+8.790", "LAP 58"); only flags and states become plain fields.

const RACE_CONTROL_KEPT = 30;

const list = (value) => (Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : []);
const text = (value) => (value === undefined || value === null || value === '' ? null : String(value));
const num = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const bool = (value) => value === true || value === 'true';
// Race control writes UTC without the zone ("2026-12-06T14:38:27").
const utc = (value) => {
  if (!value) return null;
  const ms = Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

// The flag shown for the whole track, from TrackStatus.Status.
const TRACK_STATES = {
  1: { flag: 'green', label: 'Track clear' },
  2: { flag: 'yellow', label: 'Yellow flag' },
  3: { flag: 'yellow', label: 'Yellow flag' },
  4: { flag: 'sc', label: 'Safety Car' },
  5: { flag: 'red', label: 'Red flag' },
  6: { flag: 'vsc', label: 'Virtual Safety Car' },
  7: { flag: 'vsc', label: 'VSC ending' }
};

// SessionInfo.StartDate is the circuit's local time; GmtOffset ("04:00:00", "-05:00:00") turns it into UTC.
function sessionStartUtc(info) {
  const start = Date.parse(`${info?.StartDate || ''}Z`);
  if (!Number.isFinite(start)) return null;
  const match = String(info?.GmtOffset || '').match(/^(-)?(\d{1,2}):(\d{2})/);
  const offsetMs = match ? (match[1] ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60 * 1000 : 0;
  return new Date(start - offsetMs).toISOString();
}

// The session kind the page lays out for: a race (gaps, laps), qualifying (parts, knock-outs) or practice.
function sessionKind(info) {
  const type = String(info?.Type || '').toLowerCase();
  const name = String(info?.Name || '').toLowerCase();
  if (type === 'qualifying' || name.includes('qualifying') || name.includes('shootout')) return 'qualifying';
  if (type === 'race' || name === 'sprint') return 'race';
  return 'practice';
}

function describeSession(state) {
  const info = state.SessionInfo;
  if (!info) return null;
  return {
    key: info.Key ?? null,
    name: text(info.Name),
    kind: sessionKind(info),
    meeting: text(info.Meeting?.Name),
    circuit: text(info.Meeting?.Circuit?.ShortName),
    circuitKey: num(info.Meeting?.Circuit?.Key),
    country: text(info.Meeting?.Country?.Name),
    startsAt: sessionStartUtc(info)
  };
}

// The feed's session status: Inactive before the start, Started, Aborted (red flag), Finished, Finalised, Ends.
function describeStatus(state) {
  const status = text(state.SessionStatus?.Status) || text(state.SessionInfo?.SessionStatus);
  if (!status) return 'unknown';
  const lower = status.toLowerCase();
  if (lower === 'started') return 'running';
  if (lower === 'aborted') return 'suspended';
  if (lower === 'finished' || lower === 'finalised' || lower === 'ends') return 'finished';
  return 'waiting';
}

function describeTrack(state) {
  const code = text(state.TrackStatus?.Status);
  if (!code) return null;
  const known = TRACK_STATES[code] || { flag: 'other', label: text(state.TrackStatus?.Message) || 'Track status' };
  return { code, ...known };
}

// The clock as the feed last stated it: the page counts down from `remaining` when it is running.
function describeClock(state) {
  const clock = state.ExtrapolatedClock;
  if (!clock?.Remaining) return null;
  const [h = 0, m = 0, s = 0] = String(clock.Remaining).split(':').map(Number);
  const remainingMs = ((h * 60 + m) * 60 + s) * 1000;
  return { at: text(clock.Utc), remainingMs: Number.isFinite(remainingMs) ? remainingMs : null, running: bool(clock.Extrapolating) };
}

function describeWeather(state) {
  const weather = state.WeatherData;
  if (!weather) return null;
  return {
    airC: num(weather.AirTemp),
    trackC: num(weather.TrackTemp),
    humidity: num(weather.Humidity),
    rain: num(weather.Rainfall) > 0,
    windMs: num(weather.WindSpeed),
    windFrom: num(weather.WindDirection)
  };
}

// Qualifying part 1, 2 or 3 from TimingData, when the session has parts.
function qualifyingPart(state) {
  const part = Number(state.TimingData?.SessionPart);
  return Number.isInteger(part) && part > 0 ? part : null;
}

function lapTime(entry) {
  const value = text(entry?.Value);
  if (!value) return null;
  return { value, personal: bool(entry.PersonalFastest), overall: bool(entry.OverallFastest) };
}

// The tyre on the car: the last stint's compound and how many laps the set has done, used ones included.
function describeTyre(app) {
  const stints = list(app?.Stints);
  const current = stints[stints.length - 1];
  if (!current) return null;
  const compound = text(current.Compound);
  return {
    compound: compound && compound !== 'UNKNOWN' ? compound : null,
    laps: num(current.TotalLaps),
    fresh: bool(current.New),
    stint: stints.length
  };
}

// Every set the car has run this session, in order: { compound, fresh, laps, fromLap, toLap, ageAtStart }.
// The feed counts a set's laps in TotalLaps from its first use, so a used set starts at StartLaps; the laps of
// this stint are the difference. The first stint starts on lap 1, each next one where the last ended.
function describeStints(app) {
  let lapsBefore = 0;
  return list(app?.Stints).map((stint) => {
    const compound = text(stint.Compound);
    const total = num(stint.TotalLaps) ?? 0;
    const ageAtStart = num(stint.StartLaps) ?? 0;
    const laps = Math.max(0, total - ageAtStart);
    const described = {
      compound: compound && compound !== 'UNKNOWN' ? compound : null,
      fresh: bool(stint.New),
      laps,
      fromLap: lapsBefore + 1,
      toLap: lapsBefore + laps,
      ageAtStart
    };
    lapsBefore += laps;
    return described;
  });
}

function describeCar(number, driver, timing, app, kind, part) {
  const index = part ? part - 1 : null;
  const stats = index !== null ? list(timing?.Stats)[index] : null;
  const partBest = index !== null ? list(timing?.BestLapTimes)[index] : null;
  return {
    number,
    code: text(driver?.Tla) || number,
    first: text(driver?.FirstName),
    last: text(driver?.LastName) || text(driver?.BroadcastName),
    team: text(driver?.TeamName),
    colour: /^[0-9a-f]{6}$/i.test(driver?.TeamColour || '') ? driver.TeamColour : null,
    position: num(timing?.Position) ?? num(driver?.Line),
    gap: text(timing?.GapToLeader) ?? text(stats?.TimeDiffToFastest),
    interval: text(timing?.IntervalToPositionAhead?.Value) ?? text(stats?.TimeDifftoPositionAhead),
    lastLap: lapTime(timing?.LastLapTime),
    bestLap: text(partBest?.Value) ?? text(timing?.BestLapTime?.Value),
    sectors: list(timing?.Sectors).slice(0, 3).map((sector) => lapTime(sector)),
    laps: num(timing?.NumberOfLaps),
    pits: num(timing?.NumberOfPitStops),
    grid: kind === 'race' ? num(app?.GridPos) : null,
    tyre: describeTyre(app),
    stints: describeStints(app),
    inPit: bool(timing?.InPit),
    pitOut: bool(timing?.PitOut),
    retired: bool(timing?.Retired),
    stopped: bool(timing?.Stopped),
    knockedOut: bool(timing?.KnockedOut)
  };
}

function describeRaceControl(state) {
  return list(state.RaceControlMessages?.Messages)
    .slice(-RACE_CONTROL_KEPT)
    .reverse()
    .map((message) => ({
      at: utc(message.Utc),
      lap: num(message.Lap),
      category: text(message.Category),
      flag: text(message.Flag),
      text: text(message.Message) || ''
    }));
}

// Every car in running order. Cars without a position (not out yet) follow in the feed's own line order.
function describeCars(state, kind, part) {
  const drivers = state.DriverList || {};
  const timing = state.TimingData?.Lines || {};
  const apps = state.TimingAppData?.Lines || {};
  const numbers = new Set([...Object.keys(drivers), ...Object.keys(timing)].filter((key) => /^\d+$/.test(key)));
  const cars = [...numbers].map((carNumber) => describeCar(carNumber, drivers[carNumber], timing[carNumber], apps[carNumber], kind, part));
  return cars.sort((a, b) => (a.position ?? 999) - (b.position ?? 999) || Number(a.number) - Number(b.number));
}

function buildView(state) {
  const session = describeSession(state);
  const kind = session?.kind || 'practice';
  const part = kind === 'qualifying' ? qualifyingPart(state) : null;
  const cars = describeCars(state, kind, part);
  return {
    session,
    status: describeStatus(state),
    track: describeTrack(state),
    clock: describeClock(state),
    lap: state.LapCount ? { current: num(state.LapCount.CurrentLap), total: num(state.LapCount.TotalLaps) } : null,
    part,
    weather: describeWeather(state),
    order: cars.map((car) => car.number),
    cars: Object.fromEntries(cars.map((car) => [car.number, car])),
    raceControl: describeRaceControl(state)
  };
}

// What changed from one view to the next: top-level fields that differ, and the cars whose row differs.
// null when nothing did. Cars are never removed from a session, so a car is only ever added or replaced.
function diffViews(before, after) {
  const patch = {};
  let changed = false;
  for (const key of Object.keys(after)) {
    if (key === 'cars') continue;
    if (JSON.stringify(before?.[key]) !== JSON.stringify(after[key])) {
      patch[key] = after[key];
      changed = true;
    }
  }
  const cars = {};
  for (const [carNumber, car] of Object.entries(after.cars)) {
    if (JSON.stringify(before?.cars?.[carNumber]) !== JSON.stringify(car)) {
      cars[carNumber] = car;
      changed = true;
    }
  }
  if (Object.keys(cars).length > 0) patch.cars = cars;
  return changed ? patch : null;
}

module.exports = { buildView, diffViews, sessionKind, sessionStartUtc };
