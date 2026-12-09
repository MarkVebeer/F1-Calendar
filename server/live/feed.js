// Client for F1's live timing feed: SignalR Core over a WebSocket, JSON protocol, no sign-in.
//
// Only the topics anyone may read are asked for. Car telemetry and car positions (CarData.z, Position.z)
// need an F1 TV subscription; this server never asks for them, and never holds anyone's F1 TV token.
//
// Protocol in short: every frame ends with \x1e. The client sends a handshake, then invokes Subscribe with the
// topic list; the answer (type 3) holds the whole state of every topic. Changes then arrive as invocations
// of "feed" (type 1) with [topic, change, timestamp]. Both sides send pings (type 6); type 7 closes.

const FEED_URL = 'wss://livetiming.formula1.com/signalrcore';
const SEPARATOR = '\x1e';
const PING_MS = 15 * 1000;
// No frame at all for this long (the server pings every 15s) means the connection is dead.
const SILENCE_MS = 45 * 1000;

const TOPICS = [
  'Heartbeat',
  'SessionInfo',
  'SessionStatus',
  'SessionData',
  'TrackStatus',
  'LapCount',
  'ExtrapolatedClock',
  'WeatherData',
  'DriverList',
  'TimingData',
  'TimingAppData',
  'TimingStats',
  'TopThree',
  'RaceControlMessages',
  'TyreStintSeries',
  'PitLaneTimeCollection',
  'TeamRadio'
];

// Opens one connection. handlers: onSnapshot(state), onChange(topic, change, timestamp), onClose(reason).
// Returns { close }. WebSocketImpl is replaceable for tests.
function connectFeed({ url = process.env.LIVE_FEED_URL || FEED_URL, topics = TOPICS, WebSocketImpl = globalThis.WebSocket, onSnapshot, onChange, onClose }) {
  const socket = new WebSocketImpl(url);
  let closed = false;
  let lastFrameAt = Date.now();
  let pingTimer = null;

  const send = (message) => {
    if (socket.readyState === 1) socket.send(JSON.stringify(message) + SEPARATOR);
  };

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    clearInterval(pingTimer);
    try {
      socket.close();
    } catch {
      // already closed
    }
    onClose?.(reason);
  };

  const handle = (message) => {
    switch (message.type) {
      case 1:
        if (message.target === 'feed' && Array.isArray(message.arguments)) {
          const [topic, change, timestamp] = message.arguments;
          if (typeof topic === 'string') onChange?.(topic, change, timestamp);
        }
        break;
      case 3:
        if (message.error) finish(`subscribe failed: ${message.error}`);
        else onSnapshot?.(message.result || {});
        break;
      case 7:
        finish(`closed by the feed${message.error ? `: ${message.error}` : ''}`);
        break;
      default:
        // 6 is a ping; the handshake answer is {} without a type.
        if (message.error) finish(`handshake failed: ${message.error}`);
    }
  };

  socket.onopen = () => {
    send({ protocol: 'json', version: 1 });
    send({ type: 1, target: 'Subscribe', arguments: [topics], invocationId: '0' });
    pingTimer = setInterval(() => {
      if (Date.now() - lastFrameAt > SILENCE_MS) finish('no data from the feed');
      else send({ type: 6 });
    }, PING_MS);
    pingTimer.unref?.();
  };

  socket.onmessage = (event) => {
    lastFrameAt = Date.now();
    for (const part of String(event.data).split(SEPARATOR)) {
      if (!part) continue;
      let message;
      try {
        message = JSON.parse(part);
      } catch {
        continue;
      }
      try {
        handle(message);
      } catch (error) {
        console.error('Live feed: a message could not be handled:', error.message || error);
      }
      if (closed) return;
    }
  };

  socket.onerror = (event) => finish(`connection error${event?.message ? `: ${event.message}` : ''}`);
  socket.onclose = (event) => finish(`connection closed (${event?.code ?? 'no code'})`);

  return { close: () => finish('closed') };
}

module.exports = { connectFeed, FEED_URL, TOPICS, SEPARATOR };
