// This browser's own connection to Formula 1's live timing, with the visitor's F1 TV token, for the two
// topics only a subscription gets: car positions (Position.z) and car data (CarData.z). It goes straight from
// this browser to Formula 1; this site's server is not involved and never sees the token or the data.
//
// The feed is SignalR over a WebSocket: JSON frames ending in \x1e, a handshake, then a Subscribe call whose
// answer holds the current state, then "feed" messages with [topic, data, time]. The .z topics are deflated
// JSON in base64.

import { useEffect, useRef, useState } from 'react'

const FEED_URL = 'wss://livetiming.formula1.com/signalrcore'
const SEPARATOR = '\x1e'
const TOPICS = ['Position.z', 'CarData.z']
const RETRY_MS = [5000, 15000, 30000, 60000]
// Car positions come in batches about a second apart; the map plays them this far behind, to move smoothly.
export const POSITION_DELAY_MS = 1500
// Positions older than this (on the feed's clock) are not shown.
const POSITION_STALE_MS = 10 * 1000
// How much is kept, so the page can play it behind by the TV delay (up to 120 s).
const KEPT_MS = 130 * 1000
// CarData channels: 0 RPM, 2 speed (km/h), 3 gear, 4 throttle (%), 5 brake (0 or 100).
const CHANNELS = { rpm: '0', speed: '2', gear: '3', throttle: '4', brake: '5' }

export async function inflateTopic(base64) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return JSON.parse(await new Response(stream).text())
}

const entries = (value) => (Array.isArray(value) ? value.map((item, index) => [String(index), item]) : value && typeof value === 'object' ? Object.entries(value) : [])

// Position.z → [{ t, cars: { number: [x, y] } }], oldest first. Cars off the track's map (0, 0) are left out.
export function positionSamples(data) {
  const samples = []
  for (const [, sample] of entries(data?.Position)) {
    const t = Date.parse(sample?.Timestamp)
    if (!Number.isFinite(t)) continue
    const cars = {}
    for (const [number, car] of entries(sample.Entries)) {
      const x = Number(car?.X)
      const y = Number(car?.Y)
      if (Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0)) cars[number] = [x, y]
    }
    samples.push({ t, cars })
  }
  return samples.sort((a, b) => a.t - b.t)
}

// Pedal channels are 0-100; the feed sends more (104) when it has no reading, as with a car switched off.
const PEDALS = new Set(['throttle', 'brake'])

// CarData.z → the newest reading per car: { number: { t, rpm, speed, gear, throttle, brake } }, each a number or
// null when the feed has no reading (a pedal above 100).
export function latestCarData(data) {
  const latest = {}
  for (const [, entry] of entries(data?.Entries)) {
    const t = Date.parse(entry?.Utc)
    if (!Number.isFinite(t)) continue
    for (const [number, car] of entries(entry.Cars)) {
      if (latest[number] && latest[number].t > t) continue
      const channels = car?.Channels || {}
      const reading = { t }
      for (const [name, channel] of Object.entries(CHANNELS)) {
        const value = Number(channels[channel])
        const known = Number.isFinite(value) && !(PEDALS.has(name) && (value < 0 || value > 100))
        reading[name] = known ? value : null
      }
      latest[number] = reading
    }
  }
  return latest
}

// Whether a car is running: not standing still with its engine off (in the garage, before or after a session,
// or out of it).
export function carRunning(reading) {
  return Boolean(reading) && !(reading.speed === 0 && reading.rpm === 0)
}

// Keeps recent position samples and answers where each car was at a given time, between two samples.
export function createPositionBuffer() {
  let samples = []
  // The feed's clock minus this browser's, from when batches arrive.
  let offsetMs = null
  return {
    add(batch, receivedAtMs) {
      if (!batch.length) return
      const newest = batch.at(-1).t
      const offset = newest - receivedAtMs
      // Batches arrive late, never early: the smallest lag seen is the closest to the truth.
      offsetMs = offsetMs === null ? offset : Math.max(offset, offsetMs - 50)
      samples = [...samples, ...batch].sort((a, b) => a.t - b.t).filter((sample) => sample.t > newest - KEPT_MS)
    },
    // { number: [x, y] } at this browser's time nowMs, played POSITION_DELAY_MS behind; null with nothing recent.
    at(nowMs) {
      if (!samples.length || offsetMs === null) return null
      const t = nowMs + offsetMs - POSITION_DELAY_MS
      if (t - samples.at(-1).t > POSITION_STALE_MS) return null
      let after = samples.findIndex((sample) => sample.t >= t)
      if (after === -1) return { ...samples.at(-1).cars }
      if (after === 0) return { ...samples[0].cars }
      const a = samples[after - 1]
      const b = samples[after]
      const share = (t - a.t) / (b.t - a.t || 1)
      const cars = {}
      for (const [number, [x2, y2]] of Object.entries(b.cars)) {
        const from = a.cars[number]
        cars[number] = from ? [from[0] + (x2 - from[0]) * share, from[1] + (y2 - from[1]) * share] : [x2, y2]
      }
      return cars
    },
    newestAt: () => samples.at(-1)?.t ?? null
  }
}

// Connects with the token and calls back with what arrives. Returns { close }.
//  onStatus('connecting' | 'receiving' | 'no-data' | 'rejected' | 'retrying')
//   - no-data: connected, but Formula 1 sent no car positions (an account without them, or no session on)
//   - rejected: the connection closed before it opened, which is how a refused token shows in a browser
export function connectF1tv({ token, onPositions, onCarData, onStatus, WebSocketImpl = WebSocket }) {
  let socket = null
  let closed = false
  let failures = 0
  let retryTimer = null
  let everOpened = false

  const handleTopic = async (topic, payload) => {
    if (typeof payload !== 'string') return
    try {
      const data = await inflateTopic(payload)
      if (closed) return
      if (topic === 'Position.z') {
        const batch = positionSamples(data)
        if (batch.length) {
          onPositions(batch, Date.now())
          onStatus('receiving')
        }
      } else if (topic === 'CarData.z') {
        onCarData(latestCarData(data))
      }
    } catch {
      // A frame that does not decode is skipped.
    }
  }

  const open = () => {
    if (closed) return
    onStatus(failures ? 'retrying' : 'connecting')
    let opened = false
    socket = new WebSocketImpl(`${FEED_URL}?access_token=${encodeURIComponent(token)}`)
    socket.onopen = () => {
      opened = true
      everOpened = true
      socket.send(JSON.stringify({ protocol: 'json', version: 1 }) + SEPARATOR)
      socket.send(JSON.stringify({ type: 1, target: 'Subscribe', arguments: [TOPICS], invocationId: '0' }) + SEPARATOR)
    }
    socket.onmessage = (event) => {
      for (const frame of String(event.data).split(SEPARATOR)) {
        if (!frame) continue
        let message
        try {
          message = JSON.parse(frame)
        } catch {
          continue
        }
        if (message.type === 3) {
          failures = 0
          const result = message.result || {}
          if (!result['Position.z']) onStatus('no-data')
          for (const topic of TOPICS) handleTopic(topic, result[topic])
        } else if (message.type === 1 && message.target === 'feed') {
          const [topic, payload] = message.arguments || []
          if (TOPICS.includes(topic)) handleTopic(topic, payload)
        } else if (message.type === 6) {
          socket.send(JSON.stringify({ type: 6 }) + SEPARATOR)
        }
      }
    }
    socket.onclose = () => {
      socket = null
      if (closed) return
      // Never opened at all: the token was refused (or Formula 1 cannot be reached). Not retried on its own.
      if (!opened && !everOpened) {
        onStatus('rejected')
        return
      }
      failures += 1
      onStatus('retrying')
      retryTimer = setTimeout(open, RETRY_MS[Math.min(failures - 1, RETRY_MS.length - 1)])
    }
  }

  open()
  return {
    close() {
      closed = true
      clearTimeout(retryTimer)
      socket?.close()
      socket = null
    }
  }
}

// The F1 TV connection while `active` (a session is on and a token is kept) and the tab is shown, like the
// page's own timing stream: { status, positionsRef, carData }. Car data is shown `delayMs` behind, like the
// rest of the page; the map reads positions from the buffer at its own delayed time.
// positionsRef.current is a buffer the map reads every frame; carData updates a few times a second.
export function useF1tv(token, active, delayMs = 0) {
  const positions = useRef(createPositionBuffer())
  const [status, setStatus] = useState(null)
  const [carData, setCarData] = useState(null)
  const [shown, setShown] = useState(() => !document.hidden)
  const delayRef = useRef(delayMs)
  delayRef.current = delayMs

  useEffect(() => {
    const onVisibility = () => setShown(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    positions.current = createPositionBuffer()
    setCarData(null)
    if (!token || !active) {
      setStatus(null)
      return undefined
    }
    if (!shown) return undefined
    // Car data as it arrives, merged, kept with when it arrived; every 250 ms the page shows the newest
    // reading from at least `delay` ago.
    let merged = {}
    let pending = null
    let kept = []
    let showing = null
    const player = setInterval(() => {
      const nowMs = Date.now()
      if (pending) {
        merged = { ...merged, ...pending }
        pending = null
        kept.push({ at: nowMs, data: merged })
        kept = kept.filter((entry) => entry.at > nowMs - KEPT_MS)
      }
      const due = kept.filter((entry) => entry.at <= nowMs - delayRef.current).at(-1) || null
      if (due && due !== showing) {
        showing = due
        setCarData(due.data)
      }
    }, 250)
    const connection = connectF1tv({
      token,
      onStatus: setStatus,
      onPositions: (batch, receivedAt) => positions.current.add(batch, receivedAt),
      onCarData: (latest) => {
        pending = { ...(pending || {}), ...latest }
      }
    })
    return () => {
      clearInterval(player)
      connection.close()
    }
  }, [token, active, shown])

  return { status, positionsRef: positions, carData }
}
