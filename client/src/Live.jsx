import { useEffect, useMemo, useRef, useState } from 'react'
import './calendar.css'
import './results.css'
import './live.css'
import BuildInfo from './BuildInfo'
import Sheet from './Sheet'
import SiteHeader from './SiteHeader'
import SettingsSheet from './SettingsSheet'
import { Countdown } from './Calendar'
import { ChangeMark, TeamDot } from './ResultsTables'
import { useTheme } from './theme'
import { useTimeZone } from './timezone'
import { formatDay, formatTime, timeZoneLabel } from './format'
import { AlertIcon, CloseIcon } from './icons'
import LiveMap from './LiveMap'
import F1tvSheet, { F1TV_STATUS } from './F1tvConnect'
import { dismissArrival, onArrival, takeArrival, useF1tvToken } from './f1tv'
import { carRunning, useF1tv } from './f1tvFeed'
import { STREAM_SILENT_MS, playQueue, carState, compound, gapText, intervalText, lapTone, liveFreshness, pitStops, progressLine, stintText, strategyLaps, trackTone } from './liveModel'
import { liveBoard, liveNeutral, liveWindow, pitLosses, recentPaces, recordLaps } from './strategyModel'

// The Live page: the timing tower of the session that is on, from the server's own copy of F1's live timing
// (server/live). The page loads the state as it stands, then follows the server's stream of changes. Outside a
// session it says what comes next. Nothing here talks to F1 directly.

const RACE_CONTROL_SHOWN = 6
const PIT_STOPS_SHOWN = 8
const RETRY_MS = 5000

// ---------- data ----------

// { live, connection, health, lastEventAt } with live as GET /api/live answers it, kept current by /api/live/stream.
// connection: 'loading', 'open', 'reconnecting' (lost after something was shown) or 'failed' (nothing loaded yet).
// health is the server's last report on its feed, with receivedAt; lastEventAt is when anything last arrived.
// The stream is closed while the tab is hidden and opened again, from a fresh snapshot, when it is shown.
//
// delayMs plays everything that long behind, to match a TV picture: the stream starts from the page as it was
// then, and each event waits until its time (on the server's clock, from the health reports) comes. A new
// delay opens the stream again; the page keeps showing what it had until the new start is due.
function useLive(delayMs) {
  const [live, setLive] = useState(null)
  const liveRef = useRef(null)
  const [connection, setConnection] = useState('loading')
  const [health, setHealth] = useState(null)
  const [lastEventAt, setLastEventAt] = useState(null)
  const lastEventRef = useRef(0)
  // The server's clock minus this one's.
  const offsetRef = useRef(0)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let source = null
    let retryTimer = null
    let stopped = false
    let queue = []
    const store = (value) => {
      liveRef.current = value
      setLive(value)
    }

    const play = () => {
      // Without a delay, everything is shown as it arrives.
      const target = delayMs > 0 ? Date.now() + offsetRef.current - delayMs : Infinity
      const played = playQueue(liveRef.current, queue, target)
      queue = played.queue
      if (played.live !== liveRef.current) store(played.live)
      if (played.gap) {
        // A missed change: start over from a fresh snapshot.
        close()
        open()
      }
    }

    const heard = (report) => {
      const at = Date.now()
      lastEventRef.current = at
      setLastEventAt(at)
      if (report) {
        setHealth({ ...report, receivedAt: at })
        const serverAt = Date.parse(report.at)
        if (Number.isFinite(serverAt)) offsetRef.current = serverAt - at
      }
    }

    // reconnecting: opened again because the stream went silent; the page keeps saying so until news arrives.
    const open = (reconnecting = false) => {
      if (source || stopped) return
      // Opening (again, after the tab was hidden) counts as hearing from the site, so a stream that is
      // just starting is not reported as silent.
      if (!reconnecting) heard(null)
      queue = []
      const delay = Math.round(delayMs / 1000)
      source = new EventSource(delay > 0 ? `/api/live/stream?delay=${delay}` : '/api/live/stream')
      source.addEventListener('snapshot', (event) => {
        const snapshot = JSON.parse(event.data)
        // Played without delay, a snapshot's health is the server's clock now; played behind, it is old.
        heard(delay > 0 ? null : snapshot.health)
        queue.push({ event: 'snapshot', data: snapshot })
        play()
        setConnection('open')
      })
      source.addEventListener('health', (event) => {
        heard(JSON.parse(event.data))
        play()
        setConnection('open')
      })
      source.addEventListener('patch', (event) => {
        heard(null)
        queue.push({ event: 'patch', data: JSON.parse(event.data) })
        play()
      })
      // EventSource reconnects by itself after a dropped stream, but gives up on an error answer (a release
      // starting up answers 503), so that case is retried here. Meanwhile the page keeps the last state.
      source.onerror = () => {
        // Without anything shown yet it is a failed load; with a page on screen, an interruption.
        setConnection(liveRef.current ? 'reconnecting' : 'failed')
        if (source?.readyState === EventSource.CLOSED) {
          source = null
          retryTimer = setTimeout(() => open(true), RETRY_MS)
        }
      }
    }
    const close = () => {
      clearTimeout(retryTimer)
      source?.close()
      source = null
    }
    const onVisibility = () => (document.hidden ? close() : open())

    // A stream can stay open and yet bring nothing (a proxy holding a dead connection): the server reports in
    // every 5 s, so after STREAM_SILENT_MS of silence the page drops the stream and opens a new one.
    const watchdog = setInterval(() => {
      if (!source || Date.now() - lastEventRef.current <= STREAM_SILENT_MS) return
      setConnection('reconnecting')
      close()
      open(true)
    }, 5000)
    // Events waiting for their time.
    const player = delayMs > 0 ? setInterval(play, 250) : null

    open()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clearInterval(watchdog)
      clearInterval(player)
      close()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [attempt, delayMs])

  return { live, connection, health, lastEventAt, retry: () => { setConnection('loading'); setAttempt((value) => value + 1) } }
}

// The TV delay in seconds, kept in this browser: { seconds, setSeconds, delayMs }. delayMs follows the slider
// half a second after it stops moving, so dragging it does not open the stream again at every step.
const DELAY_KEY = 'f1-calendar:tv-delay'
const MAX_DELAY_S = 120
function useTvDelay() {
  const [seconds, setSecondsState] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(DELAY_KEY))
      return Number.isFinite(stored) ? Math.min(MAX_DELAY_S, Math.max(0, Math.round(stored))) : 0
    } catch {
      return 0
    }
  })
  const [delayMs, setDelayMs] = useState(seconds * 1000)
  useEffect(() => {
    const timer = setTimeout(() => setDelayMs(seconds * 1000), 500)
    return () => clearTimeout(timer)
  }, [seconds])
  const setSeconds = (value) => {
    const clamped = Math.min(MAX_DELAY_S, Math.max(0, Math.round(value)))
    setSecondsState(clamped)
    try {
      localStorage.setItem(DELAY_KEY, String(clamped))
    } catch {
      // Kept for this visit only.
    }
  }
  return { seconds, setSeconds, delayMs }
}

// The TV delay control: a slider, with a second less or more on either side for fine tuning.
function DelayControl({ seconds, onChange }) {
  return (
    <div className="live-delay">
      <div className="live-delay-top">
        <label htmlFor="live-delay" className="live-delay-label">TV delay</label>
        <output htmlFor="live-delay" className="live-delay-value">{seconds ? `${seconds} s behind` : 'Off'}</output>
      </div>
      <div className="live-delay-row">
        <button type="button" className="icon-button live-delay-step" onClick={() => onChange(seconds - 1)} disabled={seconds <= 0} aria-label="One second less">−</button>
        <input
          id="live-delay"
          type="range"
          min="0"
          max={MAX_DELAY_S}
          step="1"
          value={seconds}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-valuetext={seconds ? `${seconds} seconds behind` : 'No delay'}
          aria-describedby="live-delay-hint"
        />
        <button type="button" className="icon-button live-delay-step" onClick={() => onChange(seconds + 1)} disabled={seconds >= MAX_DELAY_S} aria-label="One second more">+</button>
      </div>
      <p id="live-delay-hint" className="live-delay-hint">
        Timing runs ahead of the TV picture, often by 20 to 60 seconds. Set the delay so a car crosses the line here
        when it does on your screen, and the page won’t give anything away early.
      </p>
    </div>
  )
}

function useNow(intervalMs) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!intervalMs) return undefined
    const timer = setInterval(() => setNowMs(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return nowMs
}

// ---------- pieces ----------

function StatePanel({ title, children, action }) {
  return (
    <div className="state-panel" role={action ? 'alert' : undefined}>
      <h2>{title}</h2>
      {children}
      {action}
    </div>
  )
}

const STATUS_CHIPS = {
  running: ['live', 'Live'],
  suspended: ['red', 'Suspended'],
  finished: ['done', 'Finished'],
  waiting: ['waiting', 'Not started']
}

function SessionHeader({ view, nowMs, delaySeconds, children }) {
  const progress = progressLine(view, nowMs)
  const [chipTone, chipLabel] = STATUS_CHIPS[view.status] || ['waiting', 'Waiting']
  const tone = trackTone(view.track)
  const weather = view.weather
  return (
    <section className="live-head" aria-labelledby="live-title">
      <div className="live-head-main">
        <p className="live-meeting">{view.session?.meeting}</p>
        <h2 id="live-title" className="live-title">{view.session?.name || 'Session'}</h2>
        <div className="live-chips">
          <span className={`chip live-chip live-chip--${chipTone}`}>
            {chipTone === 'live' && <span className="live-dot" aria-hidden="true" />}
            {chipLabel}
          </span>
          {view.track && view.status !== 'finished' && (
            <span className={`chip live-chip live-flag--${tone}`}>{view.track.label}</span>
          )}
          {delaySeconds > 0 && <span className="chip live-chip live-chip--waiting">{delaySeconds} s behind</span>}
        </div>
      </div>
      {progress && (
        <div className="live-progress">
          <span className="live-progress-label">{progress.label}</span>
          <span className="live-progress-value">{progress.value}</span>
        </div>
      )}
      {weather && (
        <p className="live-weather">
          {weather.airC !== null && <span>Air {weather.airC.toFixed(1)}°C</span>}
          {weather.trackC !== null && <span>Track {weather.trackC.toFixed(1)}°C</span>}
          {weather.humidity !== null && <span>Humidity {Math.round(weather.humidity)}%</span>}
          {weather.windMs !== null && <span>Wind {weather.windMs.toFixed(1)} m/s</span>}
          <span className={weather.rain ? 'live-rain' : undefined}>{weather.rain ? 'Rain' : 'Dry'}</span>
        </p>
      )}
      {children}
    </section>
  )
}

// Said only when something is wrong: updates delayed (amber) or lost (the page then shows its last state, dimmed,
// and says from when). Polite, so a screen reader hears it without being cut off.
function FreshnessBanner({ freshness, updatedAt, timeZone }) {
  return (
    <div className={`live-freshness live-freshness--${freshness.level}`} role="status" aria-live="polite">
      {freshness.level !== 'ok' && (
        <>
          <AlertIcon size={18} />
          <p>
            <strong>{freshness.title}.</strong> {freshness.detail}
            {freshness.level === 'lost' && updatedAt && (
              <> Showing the data from {formatTime(updatedAt, timeZone)} {timeZoneLabel(timeZone, updatedAt)}.</>
            )}
          </p>
        </>
      )}
    </div>
  )
}

// Speed, gear, throttle and brake for every car, from the visitor's own F1 TV. Numbers carry the values;
// the two thin bars only help the eye run down the column.
// Each car's speed, gear, pedals and RPM from the visitor's F1 TV. A car standing with its engine off says so in
// one cell; with none running (before a session, in a red flag, after it) the table gives way to a line saying so.
function CarData({ view, carData }) {
  const rows = view.order.map((number) => [view.cars[number], carData[number]]).filter(([car, data]) => car && data && !car.retired)
  if (!rows.length) return null
  const anyRunning = rows.some(([, data]) => carRunning(data))
  return (
    <section className="live-section" aria-labelledby="live-cardata-title">
      <div className="live-map-head">
        <h2 id="live-cardata-title" className="live-section-title">Car data</h2>
        <span className="chip chip--live">F1 TV</span>
      </div>
      {!anyRunning ? (
        <p className="live-map-note">
          The cars aren’t running right now. Speed, gear, throttle, brake and RPM show here once they are.
        </p>
      ) : (
        <div className="timing-board live-board">
          <table className="timing-table live-table car-data">
            <thead>
              <tr>
                <th scope="col" className="t-pos"><abbr title="Position">Pos</abbr></th>
                <th scope="col">Driver</th>
                <th scope="col" className="t-num">Speed</th>
                <th scope="col" className="t-num">Gear</th>
                <th scope="col">Throttle</th>
                <th scope="col">Brake</th>
                <th scope="col" className="t-num col-wide">RPM</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([car, data]) => (
                <tr key={car.number} className={carRunning(data) ? undefined : 'is-off'}>
                  <td className="t-pos">{car.position}</td>
                  <th scope="row" className="t-name">
                    <span className="name-cell">
                      <TeamDot team={{ colour: car.colour }} />
                      <span className="name-main">{car.code}</span>
                    </span>
                  </th>
                  {carRunning(data) ? (
                    <>
                      <td className="t-num">{data.speed ?? '–'}<span className="car-data-unit"> km/h</span></td>
                      <td className="t-num">{data.gear === 0 ? 'N' : data.gear ?? '–'}</td>
                      <td>
                        {data.throttle === null ? (
                          <span className="t-none">–</span>
                        ) : (
                          <span className="car-data-bar" style={{ '--share': `${data.throttle}%` }}>
                            <span>{data.throttle}%</span>
                          </span>
                        )}
                      </td>
                      <td>
                        {data.brake === null ? (
                          <span className="t-none">–</span>
                        ) : (
                          <span className={data.brake > 0 ? 'car-data-brake is-on' : 'car-data-brake'}>{data.brake > 0 ? 'On' : 'Off'}</span>
                        )}
                      </td>
                      <td className="t-num col-wide">{data.rpm ?? '–'}</td>
                    </>
                  ) : (
                    <td colSpan={5} className="car-data-off">Engine off</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Tyre({ tyre }) {
  const known = compound(tyre)
  if (!known) return <span className="t-none">–</span>
  const laps = tyre.laps ?? null
  const description = `${known.name} tyre${laps !== null ? `, ${laps} ${laps === 1 ? 'lap' : 'laps'} old` : ''}${tyre.fresh ? ', new set' : ', used set'}`
  return (
    <span className="tyre" title={description}>
      <span className={`tyre-badge tyre--${known.key}`} aria-hidden="true">{known.letter}</span>
      {laps !== null && <span className="tyre-laps" aria-hidden="true">{laps}</span>}
      <span className="sr-only">{description}</span>
    </span>
  )
}

function Lap({ lap }) {
  if (!lap?.value) return null
  const tone = lapTone(lap)
  return (
    <span className={tone ? `lap lap--${tone}` : 'lap'}>
      {lap.value}
      {tone && <span className="sr-only">{tone === 'overall' ? ', fastest of the session' : ', personal best'}</span>}
    </span>
  )
}

function CarRow({ car, index, kind }) {
  const position = car.position ?? index + 1
  const state = carState(car, kind)
  const change = kind === 'race' && car.grid > 0 && car.position ? car.grid - car.position : null
  const out = state?.key === 'out' || state?.key === 'knocked' || state?.key === 'stopped'
  return (
    <tr className={out ? 'is-out' : undefined}>
      <td className="t-pos">{position}</td>
      <th scope="row" className="t-name">
        <span className="name-cell">
          <TeamDot team={{ colour: car.colour }} />
          <span className="name-text">
            <span className="name-main">
              <span className="live-first">{car.first} </span>{car.last || car.code}
              {state && <span className={`car-state car-state--${state.key}`}>{state.label}</span>}
            </span>
            <span className="name-sub">{car.team}</span>
          </span>
        </span>
      </th>
      <td className="t-text col-wide live-team">{car.team}</td>
      <td className="t-tyre"><Tyre tyre={car.tyre} /></td>
      <td className="t-num col-wide">
        {kind === 'race' && change !== null && change !== 0 ? <ChangeMark change={change} /> : null}
      </td>
      <td className="t-figure">{out ? '' : gapText(car, position)}</td>
      <td className="t-num col-wide">{out ? '' : intervalText(car, position)}</td>
      <td className="t-num col-xwide"><Lap lap={car.lastLap} /></td>
      <td className="t-num col-wide">{car.bestLap || ''}</td>
      <td className="t-num col-xwide">{car.pits ?? ''}</td>
    </tr>
  )
}

function TimingTower({ view }) {
  const kind = view.session?.kind || 'practice'
  const cars = view.order.map((number) => view.cars[number]).filter(Boolean)
  return (
    <section className="live-section" aria-labelledby="live-timing-title">
      <h2 id="live-timing-title" className="live-section-title">Timing</h2>
      <div className="timing-board live-board">
        <table className="timing-table live-table">
          <thead>
            <tr>
              <th scope="col" className="t-pos"><abbr title="Position">Pos</abbr></th>
              <th scope="col">Driver</th>
              <th scope="col" className="col-wide">Team</th>
              <th scope="col">Tyre</th>
              <th scope="col" className="t-num col-wide">{kind === 'race' ? <abbr title="Places gained or lost since the start">+/−</abbr> : ''}</th>
              <th scope="col" className="t-figure">{kind === 'race' ? 'Gap' : <abbr title="Gap to the fastest lap">Gap</abbr>}</th>
              <th scope="col" className="t-num col-wide"><abbr title="Gap to the car ahead">Int</abbr></th>
              <th scope="col" className="t-num col-xwide">Last lap</th>
              <th scope="col" className="t-num col-wide">Best</th>
              <th scope="col" className="t-num col-xwide">Pits</th>
            </tr>
          </thead>
          <tbody>
            {cars.map((car, index) => <CarRow key={car.number} car={car} index={index} kind={kind} />)}
          </tbody>
        </table>
      </div>
      <p className="timing-key live-key">
        <span><span className="lap lap--overall">Purple</span> fastest of the session</span>
        <span><span className="lap lap--personal">Green</span> personal best</span>
        <span><span className="tyre-badge tyre--soft" aria-hidden="true">S</span><span className="tyre-badge tyre--medium" aria-hidden="true">M</span><span className="tyre-badge tyre--hard" aria-hidden="true">H</span> tyre and laps on it</span>
      </p>
    </section>
  )
}

// ---------- if they stopped now ----------

const PIT_DRIVER_KEY = 'f1-calendar:pit-driver'
const MAX_SLOW_S = 10
const FLAG_LONG = { sc: 'Safety Car', vsc: 'Virtual Safety Car' }
const CHANCE_TEXT = { free: 'Free stop', undercut: 'Undercut' }
const TYPICAL_LOSSES = pitLosses(null)
// The flags a stop can be priced under, short enough for four to sit side by side on a phone.
const PIT_FLAGS = [['green', 'Green', 'Green flag'], ['sc', 'SC', 'Safety Car'], ['vsc', 'VSC', 'Virtual Safety Car'], ['red', 'Red', 'Red flag']]

// The circuit's pit stop costs (MultiViewer's figures, through the server), or a typical race's when the
// circuit has none or the answer fails; null while the answer is on its way.
function usePitLosses(session) {
  const circuitKey = Number.isFinite(session?.circuitKey) ? session.circuitKey : null
  const startsAt = Date.parse(session?.startsAt)
  const season = Number.isFinite(startsAt) ? new Date(startsAt).getUTCFullYear() : null
  const id = circuitKey !== null && season ? `${circuitKey}/${season}` : null
  const [answer, setAnswer] = useState({ id: null, losses: null })
  useEffect(() => {
    if (!id) return undefined
    let cancelled = false
    fetch(`/api/telemetry/circuit/${circuitKey}?season=${season}`)
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null)
      .then((data) => {
        if (!cancelled) setAnswer({ id, losses: pitLosses(data) })
      })
    return () => {
      cancelled = true
    }
  }, [id])
  if (!id) return TYPICAL_LOSSES
  return answer.id === id ? answer.losses : null
}

// The driver picked on the board, kept for the next visit: fans tend to follow one car.
function usePitDriver() {
  const [number, setNumber] = useState(() => {
    try {
      return localStorage.getItem(PIT_DRIVER_KEY)
    } catch {
      return null
    }
  })
  const pick = (value) => {
    setNumber(value)
    try {
      if (value) localStorage.setItem(PIT_DRIVER_KEY, value)
      else localStorage.removeItem(PIT_DRIVER_KEY)
    } catch {
      // Private mode: the pick lasts for this visit.
    }
  }
  return [number, pick]
}

// Each car's recent pace, from the laps the stream has brought since the page opened (kept per session).
function useRecentPaces(view) {
  const key = view?.session?.key ?? null
  const [laps, setLaps] = useState({ key, history: new Map() })
  useEffect(() => {
    if (!view) return
    setLaps((current) => {
      const base = current.key === key ? current.history : new Map()
      const history = recordLaps(base, view)
      return history === current.history && current.key === key ? current : { key, history }
    })
  }, [view, key])
  return useMemo(() => recentPaces(laps.history), [laps])
}

// A no-break space keeps a figure and its unit on one line.
const seconds = (value, typical) => (typical ? `about ${Math.round(value)}\u00a0s` : `${value.toFixed(1)}\u00a0s`)
const nameOf = (view, number) => {
  const car = view.cars[number]
  return car ? car.last || car.code || `#${number}` : `#${number}`
}
const codeOf = (view, number) => view.cars[number]?.code || nameOf(view, number)

// What a stop costs on the board as set: the flag out now or the one asked about, and a slow stop's extra.
function costLine(board, losses, liveFlag, slow) {
  const cost = seconds(board.loss, losses.typical)
  const slowText = slow > 0 && board.neutral !== 'red' ? `, ${slow} s of it for a slow stop` : ''
  let line
  if (board.neutral === 'red') line = 'The race is stopped: every car may change tyres in the pit lane for nothing, so a stop costs no place.'
  else if (board.neutral === liveFlag) line = board.neutral ? `The ${FLAG_LONG[board.neutral]} is out, so a stop costs ${cost}${slowText}.` : `A stop costs ${cost} here${slowText}.`
  else line = board.neutral ? `If the ${FLAG_LONG[board.neutral]} came out now, a stop would cost ${cost}${slowText}.` : `On a green track a stop would cost ${cost}${slowText}.`
  return losses.typical ? `${line} This circuit has no figure on record, so these are a typical race’s.` : line
}

// The picked driver's stop in words: where the car would come out, between whom, and how much room it has.
function PitFocus({ view, row, board, later, onClear }) {
  const name = nameOf(view, row.number)
  const { rejoin } = row
  const parts = []
  if (!rejoin) {
    parts.push(row.car.inPit ? `${name} is in the pit lane now.` : `${name} has no gap on the timing screen yet.`)
  } else {
    const around = [
      rejoin.ahead ? `${formatSeconds(rejoin.ahead.gap)} behind ${nameOf(view, rejoin.ahead.number)}` : 'in front',
      rejoin.behind ? `${formatSeconds(rejoin.behind.gap)} ahead of ${nameOf(view, rejoin.behind.number)}` : null
    ].filter(Boolean).join(' and ')
    parts.push(`A stop now puts ${name} out in P${rejoin.position}, ${around}${rejoin.traffic ? ': into traffic' : ''}.`)
    if (board.neutral !== 'red' && rejoin.chaser) {
      const chaser = nameOf(view, rejoin.chaser.number)
      parts.push(rejoin.margin >= 0
        ? `${chaser} is ${formatSeconds(rejoin.chaser.gap)} behind: ${formatSeconds(rejoin.margin)} to spare.`
        : `${chaser} is ${formatSeconds(rejoin.chaser.gap)} behind: ${formatSeconds(-rejoin.margin)} short of keeping P${row.car.position ?? ''}.`)
    }
    if (row.undercutOn) parts.push(`Close enough to undercut ${nameOf(view, row.undercutOn)}, whose tyres are at least as old.`)
  }
  return (
    <div className="pit-focus">
      <div className="pit-focus-head">
        <p className="pit-focus-name">
          <TeamDot team={{ colour: row.car.colour }} />
          <span>{row.car.first} {row.car.last || row.car.code}</span>
          <span className="pit-focus-now">P{row.car.position ?? '–'} now</span>
        </p>
        <button type="button" className="text-button pit-focus-clear" onClick={onClear}>Clear</button>
      </div>
      <p className="pit-focus-text">{parts.join(' ')}</p>
      {later.length > 1 && <PitWindow car={row.car} later={later} />}
    </div>
  )
}

// Where a stop on this lap and each of the next would put the car, at every car's recent pace.
function PitWindow({ car, later }) {
  const best = Math.min(...later.map((item) => item.position))
  const varies = later.some((item) => item.position !== best)
  const known = Number.isFinite(car.laps)
  const lapOf = (item) => (known ? car.laps + 1 + item.in : item.in === 0 ? 'Now' : `+${item.in}`)
  return (
    <div className="pit-window">
      <p className="pit-window-title">{known ? 'Stopping at the end of lap' : 'Stopping this lap or later'}</p>
      <ol className="pit-window-list">
        {later.map((item) => {
          const isBest = varies && item.position === best
          return (
            <li key={item.in} className={isBest ? 'pit-window-item is-best' : 'pit-window-item'}>
              <span className="pit-window-lap">{known && <span className="sr-only">Lap </span>}{lapOf(item)}</span>
              <span className="pit-window-pos">P{item.position}{isBest && <span className="sr-only">, the best of these</span>}</span>
            </li>
          )
        })}
      </ol>
      <p className="pit-window-note">If every car keeps the pace of its last clean laps, with the stop at the end of each lap.</p>
    </div>
  )
}

function formatSeconds(value) {
  return `${value.toFixed(1)}\u00a0s`
}

// The chances as tags. A cheap stop under the Safety Car or VSC, or a free one under a red flag, is every car's,
// so the cost line says it once.
function chanceTags(row, view, neutral) {
  const tags = row.chances
    .filter((chance) => chance !== 'cheap' && !(chance === 'free' && neutral === 'red'))
    .map((chance) => (chance === 'undercut' ? `Undercut on ${codeOf(view, row.undercutOn)}` : CHANCE_TEXT[chance]))
  if (row.rejoin?.traffic) tags.push('Into traffic')
  return tags
}

function PitBoard({ view, losses }) {
  const liveFlag = liveNeutral(view)
  // A what-if flag holds only while the real one stays as it was: when the track changes, the board does too.
  const [whatIf, setWhatIf] = useState(null)
  const neutral = whatIf && whatIf.against === liveFlag ? whatIf.neutral : liveFlag
  const [slow, setSlow] = useState(0)
  const [picked, setPicked] = usePitDriver()
  const board = useMemo(() => liveBoard(view, losses, { extra: slow, neutral }), [view, losses, slow, neutral])
  const paces = useRecentPaces(view)
  const focus = board.rows.find((row) => row.number === picked) || null
  // Later laps only on a green track: under a Safety Car or VSC the field closes up and no pace holds.
  const focusNumber = focus?.number ?? null
  const later = useMemo(
    () => (focusNumber !== null && neutral === null ? liveWindow(view, losses, focusNumber, paces, { extra: slow }) : []),
    [focusNumber, neutral, view, losses, paces, slow]
  )
  if (board.rows.filter((row) => row.time !== null).length < 2) return null

  // A red flag is only offered while one is out: it makes every stop free, which is no question to ask.
  const flags = PIT_FLAGS.filter(([value]) => value !== 'red' || liveFlag === 'red')
  const shownFlag = neutral || 'green'
  const choose = (value) => {
    const next = value === 'green' ? null : value
    setWhatIf(next === liveFlag ? null : { neutral: next, against: liveFlag })
  }
  return (
    <section className="live-section pit-board" aria-labelledby="live-pitboard-title">
      <div className="pit-board-head">
        <h2 id="live-pitboard-title" className="live-section-title">If they stopped now</h2>
        {neutral !== liveFlag && <span className="tag">What if</span>}
      </div>
      <div className="pit-controls">
        <div className="pit-control">
          <span className="pit-control-label" id="pit-flag-label">Flag</span>
          <div className={`segmented segmented--${flags.length} pit-flags`} role="radiogroup" aria-labelledby="pit-flag-label">
            {flags.map(([value, label, long]) => {
              const now = (liveFlag || 'green') === value
              return (
                <label key={value} className={now ? 'segment pit-flag--now' : 'segment'} title={now ? `${long}, out now` : long}>
                  <input type="radio" name="pit-flag" value={value} checked={shownFlag === value} onChange={() => choose(value)} aria-label={now ? `${long}, out now` : long} />
                  <span>{label}</span>
                </label>
              )
            })}
          </div>
        </div>
        <div className="pit-control">
          <span className="pit-control-label" id="pit-slow-label">Slow stop</span>
          <div className="pit-stepper" role="group" aria-labelledby="pit-slow-label">
            <button type="button" className="icon-button live-delay-step" onClick={() => setSlow(Math.max(0, slow - 1))} disabled={slow <= 0 || neutral === 'red'} aria-label="One second less">{'−'}</button>
            <output className="pit-stepper-value" aria-live="polite">{slow ? `+${slow} s` : 'None'}</output>
            <button type="button" className="icon-button live-delay-step" onClick={() => setSlow(Math.min(MAX_SLOW_S, slow + 1))} disabled={slow >= MAX_SLOW_S || neutral === 'red'} aria-label="One second more">+</button>
          </div>
        </div>
      </div>
      <p className="pit-cost">{costLine(board, losses, liveFlag, slow)}</p>

      {focus && <PitFocus view={view} row={focus} board={board} later={later} onClear={() => setPicked(null)} />}

      <div className="timing-board live-board">
        <table className="timing-table live-table pit-table">
          <caption className="sr-only">Where each car would rejoin if it stopped now, from the gaps on the timing screen</caption>
          <thead>
            <tr>
              <th scope="col" className="t-pos"><abbr title="Position">Pos</abbr></th>
              <th scope="col">Driver</th>
              <th scope="col" className="col-wide">Tyre</th>
              <th scope="col" className="t-figure col-wide">Gap</th>
              <th scope="col" className="t-figure">Rejoins</th>
              <th scope="col" className="t-num col-wide"><abbr title="How much longer the stop could take before the car behind gets by (minus: how much it is short)">Room</abbr></th>
              <th scope="col" className="col-wide">Chance</th>
            </tr>
          </thead>
          <tbody>
            {board.rows.map((row, index) => {
              const position = row.car.position ?? index + 1
              const isPicked = row.number === picked
              const tags = chanceTags(row, view, board.neutral)
              const state = carState(row.car, 'race')
              return (
                <tr key={row.number} className={isPicked ? 'is-picked' : undefined}>
                  <td className="t-pos">{position}</td>
                  <th scope="row" className="t-name">
                    <span className="name-cell">
                      <TeamDot team={{ colour: row.car.colour }} />
                      <span className="name-text">
                        <span className="name-main">
                          <button type="button" className="pit-name-button" aria-pressed={isPicked} onClick={() => setPicked(isPicked ? null : row.number)}>
                            <span className="live-first">{row.car.first}&nbsp;</span>{row.car.last || row.car.code}
                          </button>
                          {state && <span className={`car-state car-state--${state.key}`}>{state.label}</span>}
                        </span>
                        {/* Phones have no Tyre, Gap or Chance columns: they go under the name. */}
                        <span className="name-sub pit-name-sub">
                          <Tyre tyre={row.car.tyre} />
                          <span>{gapText(row.car, position)}</span>
                        </span>
                        {tags.length > 0 && <span className="col-narrow pit-chance-line">{tags.join(' · ')}</span>}
                      </span>
                    </span>
                  </th>
                  <td className="t-tyre col-wide"><Tyre tyre={row.car.tyre} /></td>
                  <td className="t-figure col-wide">{gapText(row.car, position)}</td>
                  <td className="t-figure">
                    {row.rejoin ? (
                      <>
                        <span className="pit-strong">P{row.rejoin.position}</span>
                        <span className="pit-sub">{row.rejoin.ahead ? `+${row.rejoin.ahead.gap.toFixed(1)} to ${codeOf(view, row.rejoin.ahead.number)}` : 'in front'}</span>
                      </>
                    ) : '–'}
                  </td>
                  <td className="t-num col-wide">
                    {row.rejoin?.margin !== null && row.rejoin?.margin !== undefined && board.neutral !== 'red'
                      ? <span className={row.rejoin.margin >= 0 ? 'pit-room' : 'pit-room pit-room--short'}>{row.rejoin.margin >= 0 ? '+' : '−'}{Math.abs(row.rejoin.margin).toFixed(1)}</span>
                      : ''}
                  </td>
                  <td className="col-wide">
                    {tags.map((tag) => <span key={tag} className="tag">{tag}</span>)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="pit-note">
        From the gaps on the timing screen as they stand, with the circuit’s pit lane loss for the flag. Rejoins: the place after a stop now, and the gap to the car ahead then. Room: how much longer the stop could take before the car behind gets by. Free stop: no place lost. Undercut: within 2.5 s of the car ahead, both on tyres at least 8 laps old. Into traffic: out within 1.5 s behind another car. Pick a driver to follow their stop.
      </p>
    </section>
  )
}

// Lap numbers along the strategy chart: every 10 laps, or every 5 in a short session.
function lapTicks(total) {
  const step = total > 30 ? 10 : 5
  const ticks = []
  // The last tick before the end gives way to the end label when they would crowd each other.
  for (let lap = step; lap <= total - step * 0.6; lap += step) ticks.push(lap)
  return ticks
}

// One bar per set of tyres, laps along the bottom: who stopped when, onto what. The letter on each bar says the
// compound as well as its colour does; each row also reads out as a sentence for screen readers.
function Strategy({ view }) {
  const cars = view.order.map((number) => view.cars[number]).filter((car) => car?.stints?.length)
  if (cars.length === 0) return null
  const total = strategyLaps(view)
  const isRace = view.session?.kind === 'race'
  const current = isRace ? view.lap?.current : null
  const used = [...new Set(cars.flatMap((car) => car.stints.map((stint) => compound(stint)?.key).filter(Boolean)))]
  const at = (lap) => `${(lap / total) * 100}%`
  return (
    <section className="live-section" aria-labelledby="live-strategy-title">
      <h2 id="live-strategy-title" className="live-section-title">{isRace ? 'Tyre strategy' : 'Tyres used'}</h2>
      <div className="stint-chart" style={{ '--laps': total }}>
        <div className="stint-axis" aria-hidden="true">
          <span className="stint-axis-label">Lap</span>
          <span className="stint-axis-track">
            {lapTicks(total).map((lap) => <span key={lap} className="stint-tick" style={{ left: at(lap) }}>{lap}</span>)}
            <span className="stint-tick stint-tick--end" style={{ left: '100%' }}>{total}</span>
          </span>
        </div>
        <ul className="stint-rows">
          {cars.map((car) => (
            <li key={car.number} className="stint-row">
              <span className="stint-driver" aria-hidden="true">
                <TeamDot team={{ colour: car.colour }} />
                {car.code}
              </span>
              <span className="stint-track" aria-hidden="true">
                {current ? <span className="stint-now" style={{ left: at(current) }} /> : null}
                {car.stints.map((stint, index) => {
                  const known = compound(stint)
                  if (stint.laps === 0) return null
                  return (
                    <span
                      key={index}
                      className={`stint-bar tyre--${known?.key || 'unknown'}${stint.fresh ? '' : ' stint-bar--used'}`}
                      style={{ left: at(stint.fromLap - 1), width: `calc(${at(stint.laps)} - 2px)` }}
                      title={`${car.code} · ${stintText(stint)}`}
                    >
                      {stint.laps / total >= 0.06 && <span className="stint-letter">{known?.letter || '?'}</span>}
                    </span>
                  )
                })}
              </span>
              <span className="sr-only">{car.first} {car.last}: {car.stints.map(stintText).join(', ')}.</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="timing-key live-key">
        {used.map((key) => {
          const known = compound({ compound: key.toUpperCase() })
          return (
            <span key={key}><span className={`tyre-badge tyre--${key}`} aria-hidden="true">{known.letter}</span> {known.name}</span>
          )
        })}
        <span><span className="stint-key-used" aria-hidden="true" /> used set</span>
        {current ? <span><span className="stint-key-now" aria-hidden="true" /> lap {current}</span> : null}
      </p>
    </section>
  )
}

function PitStops({ view }) {
  const [all, setAll] = useState(false)
  if (view.session?.kind !== 'race') return null
  const stops = pitStops(view)
  const shown = all ? stops : stops.slice(0, PIT_STOPS_SHOWN)
  return (
    <section className="live-section" aria-labelledby="live-pits-title">
      <h2 id="live-pits-title" className="live-section-title">Pit stops</h2>
      {stops.length === 0 ? (
        <p className="live-empty">No pit stops yet.</p>
      ) : (
        <ol className="pit-list">
          {shown.map((stop) => (
            <li key={stop.key} className="pit-item">
              <span className="pit-lap">Lap {stop.lap}</span>
              <span className="pit-driver">
                <TeamDot team={{ colour: stop.car.colour }} />
                {stop.car.last || stop.car.code}
              </span>
              <span className="pit-change">
                <PitTyre tyre={stop.from} />
                <span aria-hidden="true" className="pit-arrow">→</span>
                <span className="sr-only"> to </span>
                <PitTyre tyre={stop.to} />
                {!stop.fresh && <span className="pit-used">used</span>}
              </span>
              <span className="pit-count">{stop.stop === 1 ? '1st stop' : stop.stop === 2 ? '2nd stop' : stop.stop === 3 ? '3rd stop' : `${stop.stop}th stop`}</span>
            </li>
          ))}
        </ol>
      )}
      {stops.length > PIT_STOPS_SHOWN && (
        <button type="button" className="text-button live-more" onClick={() => setAll((value) => !value)}>
          {all ? 'Show fewer' : `Show all ${stops.length}`}
        </button>
      )}
    </section>
  )
}

function PitTyre({ tyre }) {
  if (!tyre) return <span className="t-none">?</span>
  return (
    <>
      <span className={`tyre-badge tyre--${tyre.key}`} aria-hidden="true">{tyre.letter}</span>
      <span className="sr-only">{tyre.name}</span>
    </>
  )
}

function RaceControl({ messages, timeZone }) {
  const [all, setAll] = useState(false)
  if (!messages?.length) return null
  const shown = all ? messages : messages.slice(0, RACE_CONTROL_SHOWN)
  return (
    <section className="live-section" aria-labelledby="live-rc-title">
      <h2 id="live-rc-title" className="live-section-title">Race control</h2>
      <ol className="rc-list">
        {shown.map((message, index) => (
          <li key={`${message.at}-${index}`} className="rc-item">
            <span className="rc-meta">
              {message.at && <time dateTime={message.at}>{formatTime(message.at, timeZone)}</time>}
              {message.lap ? <span>Lap {message.lap}</span> : null}
            </span>
            <span className="rc-text">
              {message.flag && <span className={`rc-flag rc-flag--${message.flag.toLowerCase().replace(/[^a-z]+/g, '-')}`}>{message.flag.toLowerCase()}</span>}
              {message.text}
            </span>
          </li>
        ))}
      </ol>
      {messages.length > RACE_CONTROL_SHOWN && (
        <button type="button" className="text-button live-more" onClick={() => setAll((value) => !value)}>
          {all ? 'Show fewer' : `Show all ${messages.length}`}
        </button>
      )}
    </section>
  )
}

function NextSession({ session, timeZone, title, children }) {
  return (
    <div className="state-panel live-next">
      <h2>{title}</h2>
      {children}
      {session && (
        <>
          <p className="live-next-name">
            <strong>{session.meeting}</strong> · {session.name}
          </p>
          <p>
            {formatDay(session.startsAt, timeZone)} at {formatTime(session.startsAt, timeZone)} {timeZoneLabel(timeZone, session.startsAt)}
          </p>
          {Date.parse(session.startsAt) > Date.now() && <Countdown targetMs={Date.parse(session.startsAt)} label={`${session.name} starts in`} />}
        </>
      )}
      <p className="live-next-links">
        <a href="/" data-nav>Calendar</a>
        <a href="/results" data-nav>Latest results</a>
      </p>
    </div>
  )
}

// ---------- page ----------

export default function Live() {
  const { preference, resolved, setPreference } = useTheme()
  const [timeZone, changeTimeZone] = useTimeZone()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [f1tvOpen, setF1tvOpen] = useState(false)
  // Said once, right after the connect script brought the visitor back.
  const [arrival, setArrival] = useState(takeArrival)
  useEffect(() => onArrival(() => setArrival(takeArrival())), [])
  const tvDelay = useTvDelay()
  const { delayMs } = tvDelay
  const { live, connection, health, lastEventAt, retry } = useLive(delayMs)
  const view = live?.status === 'live' ? live.view : null
  // The visitor's own F1 TV, only while a session is shown, straight from this browser to Formula 1.
  const f1tvToken = useF1tvToken()
  const f1tv = useF1tv(f1tvToken, Boolean(view) && view.status !== 'finished', delayMs)
  // A second's tick while a session is shown: the clock runs, and the page notices when updates stop coming.
  const nowMs = useNow(view ? 1000 : 0)
  const freshness = view
    ? liveFreshness({ connection, lastEventAt, health, nowMs, running: view.status === 'running' })
    : { level: 'ok' }
  // With updates lost the clock stops where the last news left it, rather than counting down on its own.
  const clockNowMs = freshness.level === 'lost' ? Math.min(nowMs, health?.receivedAt ?? nowMs) : nowMs
  // How far the server's clock is ahead of this one: the map's timing points are on the server's clock.
  const serverAt = Date.parse(health?.at)
  const clockOffsetMs = Number.isFinite(serverAt) && health?.receivedAt ? serverAt - health.receivedAt : 0
  // Everything the page works out from the time (the session clock, cars moving on the map) runs as far behind
  // as the TV delay; only the notes about the connection keep to the real time.
  const shownNowMs = clockNowMs - delayMs
  const shownOffsetMs = clockOffsetMs - delayMs
  // The pit stop costs for the board, asked once per race.
  const pitLossesShown = usePitLosses(view?.session?.kind === 'race' ? view.session : null)

  useEffect(() => {
    document.body.classList.add('cal-body')
    return () => document.body.classList.remove('cal-body')
  }, [])

  const status = live?.status
  // The header's dot, from this page's own stream rather than asking again; unknown until it has loaded.
  const liveNow = live
    ? { on: Boolean(view) && (view.status === 'running' || view.status === 'suspended'), session: view ? [view.session?.meeting, view.session?.name].filter(Boolean).join(' · ') || null : null }
    : undefined
  return (
    <div className="cal live">
      <a className="skip-link" href="#live-main">Skip to live timing</a>
      <SiteHeader
        page="live"
        liveNow={liveNow}
        resolvedTheme={resolved}
        onToggleTheme={() => setPreference(resolved === 'dark' ? 'light' : 'dark')}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main id="live-main" className="cal-main live-main" aria-busy={!live && connection === 'loading'}>
        <h1 className="sr-only">Live timing</h1>

        {arrival && (
          <div className={`live-freshness live-freshness--${arrival === 'connected' ? 'ok-note' : 'delayed'}`} role="status">
            <p>
              {arrival === 'connected'
                ? <><strong>F1 TV connected in this browser.</strong> Car positions and car data appear while a session is on.</>
                : <><strong>That F1 TV sign-in could not be read.</strong> Sign in to F1 TV again and run the script there, or paste your sign-in instead.</>}
            </p>
            <button type="button" className="icon-button" onClick={() => { dismissArrival(); setArrival(null) }} aria-label="Dismiss">
              <CloseIcon size={18} />
            </button>
          </div>
        )}

        {!live && connection === 'loading' && (
          <div className="skeleton" aria-hidden="true">
            <div className="skeleton-card" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        )}

        {!live && (connection === 'failed' || connection === 'reconnecting') && (
          <StatePanel title="Live timing could not load" action={<button type="button" className="button" onClick={retry}>Try again</button>}>
            <p>The server did not answer. Check your connection and try again.</p>
          </StatePanel>
        )}

        {status === 'idle' && (
          <NextSession session={live.next} timeZone={timeZone} title="No session is live right now">
            <p>Live timing appears here a few minutes before each practice, qualifying, sprint and race.</p>
            {live.next && <p className="live-next-label">Next up</p>}
          </NextSession>
        )}

        {(status === 'starting' || status === 'connecting') && (
          <StatePanel title="Connecting to live timing">
            <p>{live.scheduled ? `${live.scheduled.meeting} · ${live.scheduled.name}` : 'One moment.'}</p>
          </StatePanel>
        )}

        {status === 'unavailable' && (
          <StatePanel title="Live timing is not available">
            <p>{live.error || 'The live timing feed is not answering.'} {live.scheduled ? `${live.scheduled.name} is still on the calendar.` : ''}</p>
          </StatePanel>
        )}

        {status === 'waiting' && (
          <NextSession session={live.scheduled} timeZone={timeZone} title="Waiting for the session">
            <p>Timing appears here as soon as the feed switches to this session.</p>
          </NextSession>
        )}

        {view && (
          <div className={freshness.level === 'lost' ? 'live-layout is-stale' : 'live-layout'}>
            <FreshnessBanner freshness={freshness} updatedAt={live.updatedAt} timeZone={timeZone} />
            <SessionHeader view={view} nowMs={shownNowMs} delaySeconds={Math.round(delayMs / 1000)}>
              <DelayControl seconds={tvDelay.seconds} onChange={tvDelay.setSeconds} />
            </SessionHeader>
            <TimingTower view={view} />
            <LiveMap view={view} clockOffsetMs={shownOffsetMs} delayMs={delayMs} f1tv={f1tv} onConnect={() => setF1tvOpen(true)} />
            {f1tv.carData && <CarData view={view} carData={f1tv.carData} />}
            {view.session?.kind === 'race' && (view.status === 'running' || view.status === 'suspended') && pitLossesShown && (
              <PitBoard view={view} losses={pitLossesShown} />
            )}
            <Strategy view={view} />
            <div className="live-columns">
              <PitStops view={view} />
              <RaceControl messages={view.raceControl} timeZone={timeZone} />
            </div>
          </div>
        )}
      </main>

      <footer className="cal-footer">
        <p>
          Live timing from Formula 1&rsquo;s public timing feed, usually a little ahead of the TV picture.
          {live?.updatedAt ? ` Last update ${formatTime(live.updatedAt, timeZone)} ${timeZoneLabel(timeZone, live.updatedAt)}.` : ''}
          {view?.session?.kind === 'race' && (
            <> Pit lane times from <a href="https://multiviewer.app" target="_blank" rel="noreferrer">MultiViewer</a>.</>
          )}
        </p>
        <p>
          F1 TV: {f1tvToken ? (f1tv.status ? F1TV_STATUS[f1tv.status] : 'connected in this browser.') : 'not connected.'}{' '}
          <button type="button" className="text-button live-footer-button" onClick={() => setF1tvOpen(true)}>
            {f1tvToken ? 'Manage' : 'Connect F1 TV'}
          </button>
        </p>
        <p>F1 Calendar is an unofficial fan site and is not associated with Formula 1.</p>
        <BuildInfo timeZone={timeZone} />
      </footer>

      <Sheet open={f1tvOpen} onClose={() => setF1tvOpen(false)} labelledBy="f1tv-title" className="sheet--settings">
        {f1tvOpen && <F1tvSheet token={f1tvToken} status={f1tv.status} timeZone={timeZone} onClose={() => setF1tvOpen(false)} />}
      </Sheet>
      <Sheet open={settingsOpen} onClose={() => setSettingsOpen(false)} labelledBy="settings-title" className="sheet--settings">
        {settingsOpen && (
          <SettingsSheet
            theme={preference}
            onThemeChange={setPreference}
            timeZone={timeZone}
            onTimeZoneChange={changeTimeZone}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </Sheet>
    </div>
  )
}
