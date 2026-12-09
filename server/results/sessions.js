// The sessions of a race weekend as the results know them, and how each source names them.

// minutes: how long the session usually runs, to tell when its results can be asked for.
// source: where its classification comes from. Jolpica keeps the official classification with points;
// practice and sprint qualifying exist only in OpenF1.
const SESSIONS = {
  fp1: { code: 'FP1', name: 'Practice 1', kind: 'practice', minutes: 60, source: 'openf1' },
  fp2: { code: 'FP2', name: 'Practice 2', kind: 'practice', minutes: 60, source: 'openf1' },
  fp3: { code: 'FP3', name: 'Practice 3', kind: 'practice', minutes: 60, source: 'openf1' },
  sq: { code: 'SQ', name: 'Sprint Qualifying', kind: 'qualifying', minutes: 45, source: 'openf1' },
  sprint: { code: 'Sprint', name: 'Sprint', kind: 'race', minutes: 60, source: 'jolpica' },
  q: { code: 'Q', name: 'Qualifying', kind: 'qualifying', minutes: 60, source: 'jolpica' },
  race: { code: 'Race', name: 'Race', kind: 'race', minutes: 120, source: 'jolpica' }
};

// Keys of a race in Jolpica's season schedule. The race itself is the entry's own date and time.
// 2023 called sprint qualifying the Sprint Shootout.
const JOLPICA_SCHEDULE_KEYS = {
  FirstPractice: 'fp1',
  SecondPractice: 'fp2',
  ThirdPractice: 'fp3',
  SprintQualifying: 'sq',
  SprintShootout: 'sq',
  Sprint: 'sprint',
  Qualifying: 'q'
};

// Jolpica's result lists per session: the path segment and the key of the rows in each race entry.
const JOLPICA_RESULT_KINDS = {
  race: { path: 'results', rows: 'Results' },
  q: { path: 'qualifying', rows: 'QualifyingResults' },
  sprint: { path: 'sprint', rows: 'SprintResults' }
};

const OPENF1_SESSION_NAMES = {
  'Practice 1': 'fp1',
  'Practice 2': 'fp2',
  'Practice 3': 'fp3',
  'Sprint Qualifying': 'sq',
  'Sprint Shootout': 'sq',
  Sprint: 'sprint',
  Qualifying: 'q',
  Race: 'race'
};

// The name a session went by in its season: sprint qualifying was the Sprint Shootout in 2023.
function sessionName(key, { shootout = false } = {}) {
  if (key === 'sq' && shootout) return 'Sprint Shootout';
  return SESSIONS[key]?.name || key;
}

module.exports = { SESSIONS, JOLPICA_SCHEDULE_KEYS, JOLPICA_RESULT_KINDS, OPENF1_SESSION_NAMES, sessionName };
