// Folds F1 live timing messages into one state per topic.
//
// Subscribing answers with the whole state of every topic; after that each message carries only what changed.
// A change is merged into the state key by key, with three rules of the feed's own:
//  - an array is updated with an object whose keys are indexes: { "2": {...} } changes the third entry
//    (and adds it when the array is that long), while a real array in a change replaces the old one;
//  - { _deleted: [keys] } removes those keys (or indexes) from the object it sits in;
//  - _kf ("key frame") is bookkeeping and is dropped.

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const INDEX = /^\d+$/;

function mergeInto(target, change) {
  if (Array.isArray(change)) return change.map((item) => mergeInto(undefined, item));
  if (!isObject(change)) return change;

  if (Array.isArray(target) && Object.keys(change).every((key) => INDEX.test(key) || key === '_deleted')) {
    const result = target.slice();
    for (const [key, value] of Object.entries(change)) {
      if (key === '_deleted') continue;
      result[Number(key)] = mergeInto(result[Number(key)], value);
    }
    if (Array.isArray(change._deleted)) {
      const gone = new Set(change._deleted.map(Number));
      return result.filter((_, index) => !gone.has(index));
    }
    // An index past the end leaves holes in between; the feed does not do it, but never keep them.
    return result.filter((item) => item !== undefined);
  }

  const result = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(change)) {
    if (key === '_kf' || key === '_deleted') continue;
    result[key] = mergeInto(result[key], value);
  }
  if (Array.isArray(change._deleted)) {
    for (const key of change._deleted) delete result[key];
  }
  return result;
}

// The whole state from Subscribe's answer: { TimingData: {...}, DriverList: {...}, ... }.
function fromSnapshot(snapshot) {
  const state = {};
  for (const [topic, data] of Object.entries(snapshot || {})) state[topic] = mergeInto(undefined, data);
  return state;
}

// A new state with one topic's change merged in; the old state is left as it was.
function applyChange(state, topic, change) {
  return { ...state, [topic]: mergeInto(state[topic], change) };
}

module.exports = { applyChange, fromSnapshot, mergeInto };
