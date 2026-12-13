import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './calendar.css'
import './results.css'
import './live.css'
import './telemetry.css'
import BuildInfo from './BuildInfo'
import Sheet, { afterSheetEntry } from './Sheet'
import SiteHeader from './SiteHeader'
import SettingsSheet from './SettingsSheet'
import { useTheme } from './theme'
import { useTimeZone } from './timezone'
import { formatDay, formatTime, timeZoneLabel } from './format'
import { ChevronDownIcon, CloseIcon } from './icons'
import { TeamDot } from './ResultsTables'
import SessionWeather from './SessionWeather'
import { lapConditions } from './weatherModel'
import { LaneChart, LineKey, MUTED, SERIES, StintChart, TrackMap, XYChart, niceTicks, yAt } from './TelemetryCharts'
import {
  COMPOUND_LETTERS,
  COMPOUND_NAMES,
  MAX_DRIVERS,
  MAX_LAPS,
  columnBests,
  compareLaps,
  crossings,
  decisiveCorners,
  defaultDrivers,
  defaultLaps,
  driverFullName,
  driverLabel,
  formatDelta,
  formatGap,
  formatLapTime,
  headToHead,
  indexSession,
  isClean,
  isTimed,
  lapOf,
  neutralLaps,
  stopNeutral,
  parseTelemetryRoute,
  raceHistory,
  sameTelemetryRoute,
  sessionPace,
  sessionTable,
  stintPace,
  telemetryHash,
  tyreOn,
  valueAt
} from './telemetryModel'
import { actualPlan, paceModel, pitLosses, pitWindow, simulate, strategyBoard } from './strategyModel'
import { seasonFigures, teamPace, teammateDuels, pointsByRound } from './seasonModel'

// ---------- data ----------

// Answers kept for the visit: going back to a session or lap is instant.
const answers = new Map()
const pending = new Map()

class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `The server answered ${status}`)
    this.status = status
    this.code = body?.code || null
    this.retryAfter = null
  }
}

function request(url) {
  if (answers.has(url)) return Promise.resolve(answers.get(url))
  if (!pending.has(url)) {
    const promise = fetch(url)
      .then(async (response) => {
        const body = await response.json().catch(() => null)
        if (!response.ok) {
          const error = new ApiError(response.status, body)
          error.retryAfter = Number.parseInt(response.headers.get('Retry-After'), 10) || null
          throw error
        }
        answers.set(url, body)
        return body
      })
      .finally(() => pending.delete(url))
    pending.set(url, promise)
  }
  return pending.get(url)
}

// { data, error, loading, retry } for one address; a busy source is asked again once it says to.
function useJson(url) {
  const [state, setState] = useState({ url: null, data: null, error: null })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!url) return undefined
    let active = true
    let timer = null
    if (answers.has(url)) {
      setState({ url, data: answers.get(url), error: null })
      return undefined
    }
    setState((current) => (current.url === url ? current : { url, data: null, error: null }))
    request(url)
      .then((data) => active && setState({ url, data, error: null }))
      .catch((error) => {
        if (!active) return
        setState({ url, data: null, error })
        if (waitsItsTurn(error)) timer = setTimeout(() => setTick((value) => value + 1), Math.min(60, Math.max(10, error.retryAfter || 20)) * 1000)
      })
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [url, tick])
  const retry = useCallback(() => setTick((value) => value + 1), [])
  const current = state.url === url
  return { data: current ? state.data : null, error: current ? state.error : null, loading: Boolean(url) && current && !state.data && !state.error, retry }
}

// Several laps at once: [{ key, number, lap, trace, error }] in the order asked.
// A busy OpenF1 (503) or a visitor who has started many downloads (429): the answer comes if asked again later.
const waitsItsTurn = (error) => error?.status === 503 || error?.status === 429
const askAgainIn = (error) => Math.min(120, Math.max(5, error?.retryAfter || 20)) * 1000

// The car data of each lap compared. A lap turned away because OpenF1 is busy, or because this visitor has started
// many downloads, is asked for again once the server says to, so it joins the charts without a reload.
function useTraces(base, laps) {
  const [, setTick] = useState(0)
  const [round, setRound] = useState(0)
  const urls = laps.map((item) => `${base}/lap/${item.number}/${item.lap}`)
  const key = urls.join('|')
  useEffect(() => {
    let active = true
    let timer = null
    for (const url of urls) {
      if (answers.has(url)) continue
      request(url)
        .then(() => answers.delete(`${url}#error`))
        .catch((error) => {
          answers.set(`${url}#error`, error)
          if (active && waitsItsTurn(error) && !timer) timer = setTimeout(() => setRound((value) => value + 1), askAgainIn(error))
        })
        .finally(() => active && setTick((value) => value + 1))
    }
    return () => {
      active = false
      clearTimeout(timer)
    }
    // urls is derived from key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round])
  return laps.map((item, index) => ({
    ...item,
    key: `${item.number}.${item.lap}`,
    trace: answers.get(urls[index]) || null,
    error: answers.get(`${urls[index]}#error`) || null
  }))
}

// ---------- small pieces ----------

function SelectField({ label, value, onChange, children, shown, className = '' }) {
  return (
    <label className={`picker ${shown ? 'picker--labelled' : ''} ${className}`}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
      {shown && <span className="picker-value" aria-hidden="true">{shown}</span>}
      <ChevronDownIcon size={18} />
    </label>
  )
}

function Segmented({ name, label, value, options, onChange, className = '' }) {
  return (
    <div className={`segmented segmented--${options.length} ${className}`} role="radiogroup" aria-label={label}>
      {options.map(([optionValue, optionLabel, disabled]) => (
        <label key={optionValue} className={`segment ${disabled ? 'segment--off' : ''}`}>
          <input type="radio" name={name} value={optionValue} checked={value === optionValue} disabled={disabled} onChange={() => onChange(optionValue)} />
          <span>{optionLabel}</span>
        </label>
      ))}
    </div>
  )
}

function StatePanel({ title, children, action }) {
  return (
    <div className="state-panel" role={action ? 'alert' : undefined}>
      <h2>{title}</h2>
      {children}
      {action}
    </div>
  )
}

function Tyre({ compound, age }) {
  if (!compound) return <span className="t-none">No tyre data</span>
  return (
    <span className={`tyre tyre--${compound}`}>
      <span className="tyre-badge" aria-hidden="true">{COMPOUND_LETTERS[compound] || '?'}</span>
      <span className="sr-only">{COMPOUND_NAMES[compound] || 'Unknown'}</span>
      {Number.isFinite(age) && <span className="tyre-laps">{age}<span className="sr-only"> laps old</span></span>}
    </span>
  )
}

function DriverName({ driver, sub }) {
  return (
    <span className="name-cell">
      <TeamDot team={driver?.team} />
      <span className="name-text">
        <span className="name-main">{driverFullName(driver)}</span>
        {sub && <span className="name-sub">{sub}</span>}
      </span>
    </span>
  )
}

function failureText(error, what) {
  if (!error) return null
  if (error.code === 'not-yet') return { title: `${what} is not ready yet`, body: error.message }
  if (error.code === 'busy' || error.code === 'source' || error.status === 503) {
    return { title: 'OpenF1 is busy', body: `${error.message} This page asks again by itself.`, retry: true }
  }
  if (error.code === 'limit' || error.status === 429) return { title: 'Too many downloads at once', body: error.message, retry: true }
  if (error.status === 404) return { title: `No ${what.toLowerCase()} here`, body: error.message }
  return { title: `${what} could not load`, body: 'The server did not answer. Check your connection and try again.', retry: true }
}

const km = (metres) => `${(metres / 1000).toFixed(metres % 1000 === 0 ? 0 : 1)} km`
const secondsTick = (value) => (Math.abs(value) < 1e-9 ? '0' : `${value > 0 ? '+' : '−'}${Math.abs(value).toFixed(Math.abs(value) < 1 ? 2 : 1)}`)
const lapTimeTick = (value) => formatLapTime(value, 1)

// ---------- Compare ----------

function useSlots(keys) {
  const slots = useRef(new Map())
  const current = slots.current
  for (const key of [...current.keys()]) if (!keys.includes(key)) current.delete(key)
  for (const key of keys) {
    if (current.has(key)) continue
    const used = new Set(current.values())
    current.set(key, [0, 1, 2].find((slot) => !used.has(slot)) ?? 0)
  }
  return current
}

function LapPicker({ index, table, chosen, onPick, onClose }) {
  const [open, setOpen] = useState(null)
  const full = chosen.length >= MAX_LAPS
  const chosenKeys = new Set(chosen.map((item) => `${item.number}.${item.lap}`))
  return (
    <div className="tm-picker">
      <div className="sheet-head">
        <div>
          <h2 id="tm-picker-title" className="sheet-title">Add a lap</h2>
          <p className="meta">{full ? `Three laps are compared at most. Remove one to add another.` : 'A driver’s best lap, or any timed lap from the list.'}</p>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      {/* The drivers scroll under the head; the sheet itself never scrolls (Sheet.jsx). */}
      <div className="sheet-body tm-picker-body">
        <ul className="tm-picker-list">
          {table.filter((row) => row.best).map((row) => {
            const laps = (index.laps.get(row.number) || []).filter((item) => Number.isFinite(item.time))
            const expanded = open === row.number
            const bestKey = `${row.number}.${row.best.lap}`
            return (
              <li key={row.number} className="tm-picker-driver">
                <div className="tm-picker-row">
                  <span className="tm-picker-pos">{row.pos}</span>
                  <DriverName driver={row.driver} sub={row.driver?.team?.name} />
                  <button type="button" className="tm-lap-button" disabled={full || chosenKeys.has(bestKey)} onClick={() => onPick({ number: row.number, lap: row.best.lap })}>
                    <strong>{formatLapTime(row.best.time)}</strong>
                    <span>Lap {row.best.lap}</span>
                  </button>
                  <button type="button" className="tm-more" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : row.number)}>
                    {expanded ? 'Fewer' : `All ${laps.length}`}
                    <span className="sr-only"> laps of {driverFullName(row.driver)}</span>
                  </button>
                </div>
                {expanded && (
                  <ul className="tm-lap-grid">
                    {laps.map((item) => {
                      const key = `${item.number}.${item.lap}`
                      const tyre = tyreOn(index, item.number, item.lap)
                      const flags = [item.deleted && 'deleted', item.out && 'out lap', item.in && 'in lap', item.neutral && (item.neutral === 'red' ? 'red flag' : item.neutral.toUpperCase())].filter(Boolean)
                      return (
                        <li key={key}>
                          <button type="button" className={`tm-lap-cell ${item === row.best ? 'tm-lap-cell--best' : ''}`} disabled={full || chosenKeys.has(key)} onClick={() => onPick({ number: item.number, lap: item.lap })}>
                            <span className="tm-lap-cell-top">
                              <span>Lap {item.lap}</span>
                              {tyre && <span className={`tm-mini-tyre tyre--${tyre.compound}`} title={COMPOUND_NAMES[tyre.compound]}>{COMPOUND_LETTERS[tyre.compound]}</span>}
                            </span>
                            <strong className={item.deleted ? 'is-deleted' : ''}>{formatLapTime(item.time)}</strong>
                            {flags.length > 0 && <span className="tm-lap-flags">{flags.join(', ')}</span>}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function CornerLink({ corner, onZoom }) {
  return (
    <button type="button" className="tm-inline-link" onClick={() => onZoom([Math.max(0, corner.zoneFrom - 60), corner.zoneTo + 60])}>
      Turn {corner.label}
    </button>
  )
}

// The sentence under the lap chips: who was faster and where the time went.
function CompareSummary({ comparison, laps, onZoom }) {
  if (!comparison || laps.length < 2) return null
  const [reference, other] = laps
  const total = other.trace.time - reference.trace.time
  const decisive = decisiveCorners(comparison, 3)
  const lost = decisive.filter((item) => item.gain > 0.005)
  const gained = decisive.filter((item) => item.gain < -0.005)
  const faster = total < 0 ? other : reference
  const slower = total < 0 ? reference : other
  const won = comparison.miniSectors.filter((sector) => sector.winner === 0).length
  return (
    <p className="tm-summary">
      <strong>{driverLabel(faster.driver)}</strong>
      {total === 0 ? ' and ' : ' was '}
      {total === 0 ? <strong>{driverLabel(slower.driver)}</strong> : <strong>{`${Math.abs(total).toFixed(3)}\u00a0s faster`}</strong>}
      {total === 0 ? ' set the same time' : <> than {driverLabel(slower.driver)}</>}
      {lost.length > 0 && (
        <>
          . {driverLabel(other.driver)} lost most in{' '}
          {lost.map((item, position) => (
            <span key={item.corner.label}>
              {position > 0 && (position === lost.length - 1 ? ' and ' : ', ')}
              <CornerLink corner={item.corner} onZoom={onZoom} /> ({formatDelta(item.gain)})
            </span>
          ))}
        </>
      )}
      {gained.length > 0 && (
        <>
          {lost.length > 0 ? ' but gained in ' : `. ${driverLabel(other.driver)} gained most in `}
          {gained.map((item, position) => (
            <span key={item.corner.label}>
              {position > 0 && (position === gained.length - 1 ? ' and ' : ', ')}
              <CornerLink corner={item.corner} onZoom={onZoom} /> ({formatDelta(item.gain)})
            </span>
          ))}
        </>
      )}
      . {driverLabel(reference.driver)} was quicker in {won} of {comparison.miniSectors.length} mini-sectors.
    </p>
  )
}

// The compared laps' sectors and speed traps, one column per lap so three laps fit the side panel. The best of
// each row is in bold: the lowest time, the highest speed.
const SECTOR_ROWS = [
  ['s1', 'Sector 1', (item) => item.row?.s1],
  ['s2', 'Sector 2', (item) => item.row?.s2],
  ['s3', 'Sector 3', (item) => item.row?.s3],
  ['time', 'Lap', (item) => item.trace?.time ?? item.row?.time]
]
const TRAP_ROWS = [
  ['i1', <abbr key="i1" title="Intermediate 1">I1</abbr>, (item) => item.row?.i1],
  ['i2', <abbr key="i2" title="Intermediate 2">I2</abbr>, (item) => item.row?.i2],
  ['st', 'Trap', (item) => item.row?.st]
]

// Track and air temperature halfway round each lap, and rain when the session had some.
function conditionRows(laps, weather, sessionStart) {
  const found = laps.map((item) => lapConditions(weather, sessionStart, item.row))
  if (!found.some(Boolean)) return []
  const figure = (value) => (Number.isFinite(value) ? `${value.toFixed(1)}\u00a0°C` : null)
  const list = [
    ['track', 'Track', (conditions) => figure(conditions?.track)],
    ['air', 'Air', (conditions) => figure(conditions?.air)]
  ]
  if (weather?.rain) list.push(['rain', 'Rain', (conditions) => (conditions ? (conditions.rain ? 'Yes' : 'No') : null)])
  return list.map(([key, label, show]) => ({ key, label, values: found.map(show) }))
}

function SectorTable({ laps, weather, sessionStart }) {
  const several = laps.length > 1
  const conditions = conditionRows(laps, weather, sessionStart)
  const rows = (list, pick, format) => list.map(([key, label, get]) => {
    const values = laps.map(get)
    const finite = values.filter(Number.isFinite)
    const best = finite.length ? pick(...finite) : null
    return (
      <tr key={key}>
        <th scope="row" className="t-name">{label}</th>
        {values.map((value, position) => (
          <td key={laps[position].key} className={`t-figure ${several && value === best ? 'is-best' : ''}`}>
            {Number.isFinite(value) ? format(key, value) : <span className="t-none" aria-label="No figure">–</span>}
          </td>
        ))}
      </tr>
    )
  })
  return (
    <div className="tm-table-wrap tm-table-wrap--wide">
      <table className="timing-table tm-table tm-sector-table">
        <caption className="sr-only">Sectors and speed traps of the compared laps</caption>
        <thead>
          <tr>
            <th scope="col" className="t-name"><span className="sr-only">Figure</span></th>
            {laps.map((item) => (
              <th scope="col" key={item.key} className="t-figure">
                <span className="tm-head-key"><span className="tm-key-line" style={{ '--c': SERIES[item.slot] }} aria-hidden="true" />{driverLabel(item.driver)}</span>
                <span className="tm-head-sub">Lap {item.lap}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{rows(SECTOR_ROWS, Math.min, (key, value) => (key === 'time' ? formatLapTime(value) : value.toFixed(3)))}</tbody>
        <tbody>
          <tr className="tm-group-row">
            <th scope="colgroup" colSpan={laps.length + 1}>Speed traps, km/h</th>
          </tr>
          {rows(TRAP_ROWS, Math.max, (key, value) => String(value))}
        </tbody>
        {conditions.length > 0 && (
          <tbody>
            <tr className="tm-group-row">
              <th scope="colgroup" colSpan={laps.length + 1}>Conditions</th>
            </tr>
            {conditions.map((condition) => (
              <tr key={condition.key}>
                <th scope="row" className="t-name">{condition.label}</th>
                {condition.values.map((value, position) => (
                  <td key={laps[position].key} className="t-figure">
                    {value ?? <span className="t-none" aria-label="No reading">–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        )}
      </table>
      <p className="tm-table-note">
        I1 and I2: speeds at the two intermediates; Trap: on the fastest straight.{several ? ' The best of each row in bold.' : ''}
        {conditions.length > 0 && ' Conditions: the track\u2019s weather station halfway round the lap.'}
      </p>
    </div>
  )
}

function CornerTable({ comparison, laps, onZoom }) {
  if (!comparison?.corners.length) return null
  const others = laps.slice(1)
  return (
    <section className="tm-section" aria-labelledby="tm-corners-title">
      <h2 id="tm-corners-title" className="tm-section-title">Corner by corner</h2>
      <p className="tm-section-note">
        Slowest speed in each corner, where the braking started against {driverLabel(laps[0].driver)}{'’'}s lap, and the time through it from halfway after the corner before to halfway to the next. Pick a corner to zoom the charts to it.
      </p>
      <div className="tm-table-wrap tm-table-wrap--wide">
        <table className="timing-table tm-table tm-corner-table">
          <thead>
            <tr>
              <th scope="col" className="t-name">Turn</th>
              {laps.map((item) => (
                <th scope="col" key={`min-${item.key}`} className="t-figure">
                  <span className="tm-head-key"><span className="tm-key-line" style={{ '--c': SERIES[item.slot] }} aria-hidden="true" />{driverLabel(item.driver)}</span>
                  <span className="tm-head-sub">min km/h</span>
                </th>
              ))}
              {others.map((item) => (
                <th scope="col" key={`brake-${item.key}`} className="t-figure col-wide">
                  <span className="tm-head-key"><span className="tm-key-line" style={{ '--c': SERIES[item.slot] }} aria-hidden="true" />{driverLabel(item.driver)}</span>
                  <span className="tm-head-sub">brakes</span>
                </th>
              ))}
              {others.map((item) => (
                <th scope="col" key={`time-${item.key}`} className="t-figure">
                  <span className="tm-head-key"><span className="tm-key-line" style={{ '--c': SERIES[item.slot] }} aria-hidden="true" />{driverLabel(item.driver)}</span>
                  <span className="tm-head-sub">time</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {comparison.corners.map((corner) => {
              const speeds = corner.laps.map((lap) => lap.minSpeed)
              const top = Math.max(...speeds)
              return (
                <tr key={corner.label}>
                  <th scope="row" className="t-name">
                    <button type="button" className="tm-corner-button" onClick={() => onZoom([Math.max(0, corner.zoneFrom - 60), corner.zoneTo + 60])}>
                      Turn {corner.label}
                    </button>
                  </th>
                  {corner.laps.map((lap, position) => (
                    <td key={laps[position].key} className={`t-figure ${laps.length > 1 && lap.minSpeed === top ? 'is-best' : ''}`}>{lap.minSpeed}</td>
                  ))}
                  {corner.laps.slice(1).map((lap, position) => (
                    <td key={others[position].key} className="t-figure col-wide tm-quiet">
                      {lap.brakeLater === null ? '–' : Math.abs(lap.brakeLater) < 3 ? 'same' : `${Math.round(Math.abs(lap.brakeLater))} m ${lap.brakeLater > 0 ? 'later' : 'earlier'}`}
                    </td>
                  ))}
                  {corner.laps.slice(1).map((lap, position) => (
                    <td key={others[position].key} className={`t-figure ${Math.abs(lap.delta) >= 0.05 ? 'is-strong' : ''}`}>{formatDelta(lap.delta)}</td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="tm-table-note">Time: plus is slower than {driverLabel(laps[0].driver)}, minus is faster. Gaps of 0.05 s or more in bold.</p>
    </section>
  )
}

function CompareView({ base, index, payload, route, onRoute }) {
  const table = useMemo(() => sessionTable(index), [index])
  const chosen = route.laps.length ? route.laps : defaultLaps(index)
  const valid = chosen.filter((item) => lapOf(index, item.number, item.lap)?.time)
  const traces = useTraces(base, valid)
  const slots = useSlots(traces.map((item) => item.key))
  const laps = traces.map((item) => ({
    ...item,
    slot: slots.get(item.key) ?? 0,
    driver: index.drivers.get(item.number),
    row: lapOf(index, item.number, item.lap),
    tyre: tyreOn(index, item.number, item.lap)
  }))
  const ready = laps.filter((item) => item.trace)
  const readyKey = ready.map((item) => item.key).join('|')
  const comparison = useMemo(
    () => (ready.length ? compareLaps(ready.map((item) => ({ trace: item.trace })), { corners: payload.circuit?.corners || [] }) : null),
    // the traces only change with readyKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readyKey, payload]
  )
  const [cursor, setCursor] = useState(null)
  const [zoom, setZoom] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  useEffect(() => setZoom(null), [readyKey])

  const setLaps = (next) => onRoute({ ...route, view: 'compare', laps: next })
  const remove = (key) => setLaps(chosen.filter((item) => `${item.number}.${item.lap}` !== key))
  const add = (item) => {
    if (chosen.length >= MAX_LAPS) return
    const next = [...chosen, item]
    setPickerOpen(false)
    // The picker's sheet goes back off its own history entry as it closes: the new address goes on the one under it.
    afterSheetEntry(() => setLaps(next))
  }
  const makeReference = (key) => setLaps([...chosen.filter((item) => `${item.number}.${item.lap}` === key), ...chosen.filter((item) => `${item.number}.${item.lap}` !== key)])

  const length = comparison?.length || 0
  const domain = zoom || [0, length]
  const scaled = comparison ? ready.map((item, position) => ({ ...item, scaled: comparison.traces[position] })) : []
  const corners = comparison ? comparison.corners : []
  const markers = corners.map((corner) => corner.distance)
  const topLabels = corners.map((corner) => ({ x: corner.distance, text: corner.label }))
  const lapName = (item) => `${driverLabel(item.driver)} L${item.lap}`

  const channel = (key, round = 0) => scaled.map((item) => ({
    id: item.key,
    label: lapName(item),
    colour: SERIES[item.slot],
    step: key === 'gear',
    points: item.scaled.d.map((distance, position) => [distance, item.scaled[key][position]])
  }))
  const tip = (key, format) => (distance) => ({
    title: km(Math.round(distance)),
    rows: scaled.map((item) => ({ key: item.key, label: lapName(item), value: format(valueAt(item.scaled, key, distance)), colour: SERIES[item.slot] }))
  })

  const deltaSeries = comparison
    ? [
        { id: 'reference', label: lapName(scaled[0]), colour: SERIES[scaled[0].slot], points: [[0, 0], [length, 0]] },
        ...scaled.slice(1).map((item, position) => ({
          id: item.key,
          label: lapName(item),
          colour: SERIES[item.slot],
          points: comparison.grid.map((distance, step) => [distance, comparison.delta[position + 1][step]])
        }))
      ]
    : []
  const visibleDelta = deltaSeries.slice(1).flatMap((item) => item.points.filter(([distance]) => distance >= domain[0] && distance <= domain[1]).map(([, value]) => Math.abs(value)))
  const deltaMax = Math.max(0.1, ...visibleDelta) * 1.1
  const speeds = scaled.flatMap((item) => item.scaled.speed)
  const hasDrs = scaled.some((item) => item.scaled.drs)
  const spans = (item, key) => {
    const result = []
    let from = null
    item.scaled.d.forEach((distance, position) => {
      const on = item.scaled[key][position] > 0
      if (on && from === null) from = distance
      if (!on && from !== null) {
        result.push([from, distance])
        from = null
      }
    })
    if (from !== null) result.push([from, item.scaled.d[item.scaled.d.length - 1]])
    return result
  }
  const shared = { xDomain: domain, cursor, onCursor: setCursor, markers, onZoom: setZoom, keyStep: Math.max(5, (domain[1] - domain[0]) / 100), xFormat: km }

  const loadingLaps = laps.filter((item) => !item.trace && !item.error)
  const waitingLaps = laps.filter((item) => !item.trace && waitsItsTurn(item.error))
  const failedLaps = laps.filter((item) => !item.trace && item.error && !waitsItsTurn(item.error))

  return (
    <div className="tm-compare">
      <div className="tm-chips" role="list" aria-label="Laps compared">
        {laps.map((item, position) => (
          <div key={item.key} className="tm-chip" role="listitem">
            <span className="tm-chip-key" style={{ '--c': SERIES[item.slot] }} aria-hidden="true" />
            <span className="tm-chip-body">
              <span className="tm-chip-name">
                <TeamDot team={item.driver?.team} />
                <strong>{driverLabel(item.driver)}</strong>
                <span className="tm-chip-lap">Lap {item.lap}</span>
              </span>
              <span className="tm-chip-meta">
                <strong>{formatLapTime(item.row?.time)}</strong>
                {position > 0 && laps[0].row?.time ? <span> {formatDelta(item.row.time - laps[0].row.time)}</span> : <span> reference</span>}
                {item.tyre && <span> · {COMPOUND_NAMES[item.tyre.compound]} {item.tyre.age}</span>}
                {item.trace ? null : !item.error ? <span> · loading</span> : waitsItsTurn(item.error) ? <span> · waiting</span> : <span className="tm-chip-error"> · no car data</span>}
              </span>
            </span>
            {position > 0 && (
              <button type="button" className="tm-chip-action" onClick={() => makeReference(item.key)} aria-label={`Compare against ${lapName(item)}`} title="Make this the reference">
                Ref
              </button>
            )}
            <button type="button" className="tm-chip-remove" onClick={() => remove(item.key)} aria-label={`Remove ${lapName(item)}`}>
              <CloseIcon size={16} />
            </button>
          </div>
        ))}
        {laps.length < MAX_LAPS && (
          <button type="button" className="tm-add" onClick={() => setPickerOpen(true)}>
            <span aria-hidden="true">+</span> Add lap
          </button>
        )}
      </div>

      {laps.length === 0 && (
        <StatePanel title="No timed laps yet" action={<button type="button" className="button" onClick={() => setPickerOpen(true)}>Pick a lap</button>}>
          <p>Pick a lap to see its speed, throttle and braking along the circuit.</p>
        </StatePanel>
      )}
      {failedLaps.length > 0 && (
        <p className="tm-warning" role="status">
          OpenF1 has no car data for {failedLaps.map(lapName).join(' and ')}. Pick another lap.
        </p>
      )}
      {waitingLaps.length > 0 && (
        <p className="tm-warning" role="status">
          {waitingLaps.some((item) => item.error.status === 429)
            ? `Many new laps were opened from here in a short time, so ${waitingLaps.map(lapName).join(' and ')} waits a little and then loads by itself.`
            : `OpenF1 is busy, so ${waitingLaps.map(lapName).join(' and ')} waits its turn and loads by itself in a moment.`}
        </p>
      )}

      <CompareSummary comparison={comparison} laps={scaled.map((item) => ({ ...item, trace: item.trace }))} onZoom={setZoom} />
      {comparison?.shifts.some(Boolean) && (
        <p className="tm-aligned">
          {scaled
            .filter((item, position) => comparison.shifts[position])
            .map((item) => {
              const { metres, seconds } = comparison.shifts[scaled.indexOf(item)]
              return `OpenF1 dated the start of ${lapName(item)} ${seconds.toFixed(1)}\u00a0s away from its car data, so it is moved ${metres}\u00a0m to line up with ${lapName(scaled[0])}.`
            })
            .join(' ')}
        </p>
      )}

      {loadingLaps.length > 0 && !comparison && (
        <div className="tm-loading" role="status">
          <span className="tm-loading-bar" aria-hidden="true" />
          Downloading car data for {loadingLaps.map(lapName).join(' and ')}. The first look at a lap takes a few seconds.
        </div>
      )}

      {comparison && (
        <div className="tm-compare-grid">
          <div className="tm-charts tm-charts--top">
            <div className="tm-zoom-row">
              <LineKey items={scaled.map((item) => ({ id: item.key, label: `${lapName(item)}${item === scaled[0] ? ' (reference)' : ''}`, colour: SERIES[item.slot] }))} />
              {zoom ? (
                <button type="button" className="tm-text-button" onClick={() => setZoom(null)}>Whole lap</button>
              ) : (
                <span className="tm-hint">
                  {/* Touch screens tap a chart to read it, so zooming goes through the corner names instead. */}
                  <span className="tm-hint-mouse">Drag across a chart to zoom</span>
                  <span className="tm-hint-touch">Tap a corner name to zoom in</span>
                </span>
              )}
            </div>
            {scaled.length > 1 && (
              <XYChart
                {...shared}
                title={`Gap to ${lapName(scaled[0])}`}
                note="above the line: behind"
                height={150}
                yDomain={[-deltaMax, deltaMax]}
                yFormat={secondsTick}
                showXAxis={false}
                topLabels={topLabels}
                baseline={0}
                series={deltaSeries}
                label={`Gap along the lap to ${lapName(scaled[0])}, in seconds`}
                tooltip={(distance) => ({
                  title: km(Math.round(distance)),
                  rows: deltaSeries.slice(1).map((item) => ({ key: item.id, label: item.label, value: `${formatDelta(yAt(item.points, distance))} s`, colour: item.colour }))
                })}
              />
            )}
            <XYChart
              {...shared}
              title="Speed"
              note="km/h"
              height={230}
              yDomain={[Math.max(0, Math.floor((Math.min(...speeds) - 10) / 20) * 20), Math.ceil((Math.max(...speeds) + 5) / 20) * 20]}
              showXAxis={false}
              topLabels={scaled.length > 1 ? [] : topLabels}
              series={channel('speed')}
              label="Speed along the lap, in km/h"
              tooltip={tip('speed', (value) => `${Math.round(value)} km/h`)}
            />
          </div>

          <aside className="tm-side">
            <TrackMap
              circuit={payload.circuit}
              sectors={comparison.miniSectors.map((sector) => ({ from: sector.from / length, to: sector.to / length, colour: SERIES[scaled[sector.winner].slot] }))}
              corners={corners.map((corner) => ({ label: corner.label, share: corner.share }))}
              cursorShare={cursor !== null ? cursor / length : null}
              onShare={(share) => setCursor(share === null ? null : share * length)}
              label={`Track map of ${payload.weekend.circuitName}, each mini-sector in the colour of the faster lap there`}
            />
            {payload.circuit ? (
              <ul className="tm-map-key">
                {scaled.map((item, position) => (
                  <li key={item.key}>
                    <span className="tm-key-line" style={{ '--c': SERIES[item.slot] }} aria-hidden="true" />
                    {lapName(item)} fastest in <strong>{comparison.miniSectors.filter((sector) => sector.winner === position).length}</strong>
                  </li>
                ))}
                <li className="tm-map-key-note">of {comparison.miniSectors.length} mini-sectors</li>
              </ul>
            ) : (
              <p className="tm-section-note">No circuit map is available for this track.</p>
            )}
            <SectorTable laps={laps} weather={payload.weather} sessionStart={payload.start} />
          </aside>

          <div className="tm-charts tm-charts--rest">
            <XYChart {...shared} title="Throttle" note="%" height={120} yDomain={[0, 100]} yTicks={[0, 50, 100]} showXAxis={false} series={channel('throttle')} label="Throttle along the lap, in percent" tooltip={tip('throttle', (value) => `${Math.round(value)}%`)} />
            <LaneChart {...shared} title="Brake" note="on or off" lanes={scaled.map((item) => ({ id: item.key, label: driverLabel(item.driver), colour: SERIES[item.slot], spans: spans(item, 'brake') }))} label="Where each lap was on the brakes" />
            <XYChart {...shared} title="Gear" height={120} yDomain={[0, 8]} yTicks={[2, 4, 6, 8]} showXAxis={false} series={channel('gear')} label="Gear along the lap" tooltip={tip('gear', (value) => `gear ${Math.round(value)}`)} />
            <XYChart
              {...shared}
              title="Engine speed"
              note="rpm"
              height={120}
              yDomain={[Math.max(0, Math.floor(Math.min(...scaled.flatMap((item) => item.scaled.rpm.filter((value) => value > 3000))) / 1000) * 1000), Math.ceil(Math.max(...scaled.flatMap((item) => item.scaled.rpm)) / 1000) * 1000]}
              yFormat={(value) => `${value / 1000}k`}
              showXAxis={!hasDrs}
              series={channel('rpm')}
              label="Engine speed along the lap"
              tooltip={tip('rpm', (value) => `${Math.round(value).toLocaleString('en-GB')} rpm`)}
            />
            {hasDrs && <LaneChart {...shared} title="DRS" note="flap open" lanes={scaled.map((item) => ({ id: item.key, label: driverLabel(item.driver), colour: SERIES[item.slot], spans: item.scaled.drs ? spans(item, 'drs') : [] }))} label="Where each lap had the DRS flap open" />}
            {hasDrs && <div className="tm-axis-note">{km(domain[0])} to {km(domain[1])} from the line</div>}
          </div>
        </div>
      )}

      {comparison && <CornerTable comparison={comparison} laps={scaled} onZoom={setZoom} />}

      <Sheet open={pickerOpen} onClose={() => setPickerOpen(false)} labelledBy="tm-picker-title" className="sheet--results tm-picker-sheet">
        {pickerOpen && <LapPicker index={index} table={table} chosen={chosen} onPick={add} onClose={() => setPickerOpen(false)} />}
      </Sheet>
    </div>
  )
}

// ---------- Session ----------

function DriverToggles({ index, order, selected, onToggle }) {
  return (
    <div className="tm-toggles" role="group" aria-label="Drivers picked out">
      {order.map((number) => {
        const driver = index.drivers.get(number)
        const slot = selected.indexOf(number)
        const on = slot >= 0
        return (
          <button
            key={number}
            type="button"
            className={`tm-toggle ${on ? 'is-on' : ''}`}
            aria-pressed={on}
            disabled={!on && selected.length >= MAX_DRIVERS}
            onClick={() => onToggle(number)}
            style={on ? { '--c': SERIES[slot] } : undefined}
          >
            {on && <span className="tm-key-line" aria-hidden="true" />}
            {driverLabel(driver)}
          </button>
        )
      })}
    </div>
  )
}

function BestLapsTable({ index, table, selected, onToggle, qualifying }) {
  const best = columnBests(table, ['s1', 's2', 's3', 'st'])
  return (
    <div className="tm-table-wrap tm-table-wrap--wide">
      <table className="timing-table tm-table tm-best-table">
        <caption className="sr-only">Best laps of the session</caption>
        <thead>
          <tr>
            <th scope="col" className="t-pos">Pos</th>
            <th scope="col" className="t-name">Driver</th>
            <th scope="col" className="t-figure">Best</th>
            <th scope="col" className="t-figure col-wide">S1</th>
            <th scope="col" className="t-figure col-wide">S2</th>
            <th scope="col" className="t-figure col-wide">S3</th>
            <th scope="col" className="t-figure col-wide">Ideal</th>
            <th scope="col" className="t-figure col-wide">Trap</th>
            {qualifying && <th scope="col" className="t-figure col-wide">Part</th>}
            <th scope="col" className="t-figure col-wide">{qualifying ? 'Laps' : 'Spread'}</th>
          </tr>
        </thead>
        <tbody>
          {table.map((row) => {
            const slot = selected.indexOf(row.number)
            const reached = row.parts[2] ? 'Q3' : row.parts[1] ? 'Q2' : row.parts[0] ? 'Q1' : '–'
            return (
              <tr key={row.number} className={slot >= 0 ? 'is-picked' : ''}>
                <td className="t-pos">{row.pos ?? '–'}</td>
                <td className="t-name">
                  <button type="button" className="tm-name-button" aria-pressed={slot >= 0} onClick={() => onToggle(row.number)} disabled={slot < 0 && selected.length >= MAX_DRIVERS}>
                    <DriverName driver={row.driver} sub={row.driver?.team?.name} />
                    {slot >= 0 && <span className="tm-key-line" style={{ '--c': SERIES[slot] }} aria-hidden="true" />}
                  </button>
                </td>
                <td className="t-figure">
                  {row.best ? (
                    <>
                      <span className="tm-strong">{formatLapTime(row.best.time)}</span>
                      {row.gap > 0 && <span className="tm-sub">{formatGap(row.gap)}</span>}
                    </>
                  ) : <span className="t-none">No time</span>}
                </td>
                <td className={`t-figure col-wide ${row.s1 === best.s1 ? 'is-best' : ''}`}>{row.s1?.toFixed(3) ?? '–'}</td>
                <td className={`t-figure col-wide ${row.s2 === best.s2 ? 'is-best' : ''}`}>{row.s2?.toFixed(3) ?? '–'}</td>
                <td className={`t-figure col-wide ${row.s3 === best.s3 ? 'is-best' : ''}`}>{row.s3?.toFixed(3) ?? '–'}</td>
                <td className="t-figure col-wide">{row.ideal ? formatLapTime(row.ideal) : '–'}</td>
                <td className={`t-figure col-wide ${row.st === best.st ? 'is-best' : ''}`}>{row.st ?? '–'}</td>
                {qualifying && <td className="t-figure col-wide tm-quiet">{reached}</td>}
                <td className="t-figure col-wide tm-quiet">{qualifying ? row.laps : row.spread !== null ? `±${row.spread.toFixed(2)}` : '–'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="tm-table-note">
        Ideal: the best three sectors added up. Trap: top speed on the fastest straight, km/h.{qualifying ? ' Part: how far into qualifying the driver went.' : ' Spread: how much the clean laps varied, as a standard deviation in seconds.'} Deleted lap times do not count. Pick a driver to follow them in the charts.
      </p>
    </div>
  )
}

// Pace over the whole session, not one lap: the race's clean laps, or practice's long runs.
function PaceSection({ index, selected, onToggle }) {
  const rows = useMemo(() => sessionPace(index), [index])
  const race = index.kind === 'race'
  const timed = rows.filter((row) => row.pace !== null)
  const title = race ? 'Race pace' : 'Long runs'
  return (
    <section className="tm-section" aria-labelledby="tm-pace-title">
      <h2 id="tm-pace-title" className="tm-section-title">{title}</h2>
      {timed.length === 0 ? (
        <p className="tm-section-note">
          {race ? 'Too few clean laps to tell anyone’s race pace.' : 'Nobody ran five clean laps in a row on one set of tyres in this session.'}
        </p>
      ) : (
        <div className="tm-table-wrap tm-table-wrap--wide">
          <table className="timing-table tm-table tm-pace-table">
            <caption className="sr-only">{race ? 'Each driver’s pace over the clean laps of the race' : 'Each driver’s pace on long runs'}</caption>
            <thead>
              <tr>
                <th scope="col" className="t-pos">Pos</th>
                <th scope="col" className="t-name">Driver</th>
                <th scope="col" className="t-figure">Pace</th>
                <th scope="col" className="t-text col-wide">Tyres</th>
                <th scope="col" className="t-figure col-wide">Spread</th>
                <th scope="col" className="t-figure col-wide">Laps</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const slot = selected.indexOf(row.number)
                return (
                  <tr key={row.number} className={slot >= 0 ? 'is-picked' : ''}>
                    <td className="t-pos">{row.pos ?? '–'}</td>
                    <td className="t-name">
                      <button type="button" className="tm-name-button" aria-pressed={slot >= 0} onClick={() => onToggle(row.number)} disabled={slot < 0 && selected.length >= MAX_DRIVERS}>
                        <DriverName driver={row.driver} sub={row.driver?.team?.name} />
                        {slot >= 0 && <span className="tm-key-line" style={{ '--c': SERIES[slot] }} aria-hidden="true" />}
                      </button>
                    </td>
                    <td className="t-figure">
                      {row.pace !== null ? (
                        <>
                          <span className="tm-strong">{formatLapTime(row.pace)}</span>
                          {row.gap > 0 && <span className="tm-sub">{formatGap(row.gap)}</span>}
                        </>
                      ) : <span className="t-none">{race ? `${row.laps || 'No'} clean ${row.laps === 1 ? 'lap' : 'laps'}` : 'No long run'}</span>}
                    </td>
                    <td className="t-text col-wide">
                      <span className="tm-tyres">{row.compounds.map((compound) => <Tyre key={compound} compound={compound} />)}</span>
                    </td>
                    <td className="t-figure col-wide tm-quiet">{row.spread !== null ? `±${row.spread.toFixed(2)}` : '–'}</td>
                    <td className="t-figure col-wide tm-quiet">{row.laps || '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="tm-table-note">
            {race
              ? 'Pace: the median of each driver’s clean laps (green flag, not the first lap, not in or out of the pits) within 107% of their best, so one fast lap or a slow one in traffic does not decide it. Tyres: the sets those laps were on; a long run on hards and a short one on softs make different paces. Spread: how much those laps varied, in seconds. Five clean laps are needed for a pace.'
              : 'Long runs: five or more clean laps in a row on one set, each within 4% of the set’s best, the way teams try race pace in practice. Pace: the median of those laps. Fuel loads are not published, so read it as a guide. Spread: how much those laps varied, in seconds.'}
          </p>
        </div>
      )}
    </section>
  )
}

function RaceCharts({ index, payload, selected, history }) {
  const [picked, setMode] = useState('gaps')
  // Versus needs two drivers; with fewer it shows the gaps to the leader.
  const mode = picked === 'versus' && selected.length < 2 ? 'gaps' : picked
  const [cursor, setCursor] = useState(null)
  const neutral = useMemo(() => neutralLaps(index), [index])
  const bands = useMemo(() => {
    const list = []
    for (const [lap, kind] of [...neutral].sort((a, b) => a[0] - b[0])) {
      const last = list[list.length - 1]
      if (last && last.kind === kind && last.to === lap - 0.5) last.to = lap + 0.5
      else list.push({ from: lap - 0.5, to: lap + 0.5, kind, label: kind === 'sc' ? 'SC' : kind === 'vsc' ? 'VSC' : 'Red' })
    }
    return list
  }, [neutral])
  const numbers = [...index.laps.keys()]
  const finalOrder = history[history.length - 1]?.order || []
  const pickedSeries = (build) => [
    ...numbers.filter((number) => !selected.includes(number)).map((number) => ({ id: `m${number}`, label: driverLabel(index.drivers.get(number)), colour: MUTED, muted: true, points: build(number) })),
    ...selected.map((number, slot) => ({ id: `s${number}`, label: driverLabel(index.drivers.get(number)), colour: SERIES[slot], points: build(number) }))
  ]

  const gapPoints = (number) => history.map(({ lap, order }) => {
    const row = order.find((item) => item.number === number)
    return [lap, row?.running && row.lapsDown === 0 ? row.gap : null]
  })
  const placePoints = (number) => history.map(({ lap, order }) => {
    const row = order.find((item) => item.number === number)
    return [lap, row?.running ? row.pos : null]
  })
  const lapPoints = (number) => (index.laps.get(number) || []).map((row) => [row.lap, isClean(row) ? row.time : null])
  // Head to head: the other picked drivers against the first, who is the zero line.
  const reference = selected[0]
  const versus = mode === 'versus' ? headToHead(index, reference, selected) : null
  const versusSeries = () => selected.map((number, slot) => ({
    id: `s${number}`,
    label: driverLabel(index.drivers.get(number)),
    colour: SERIES[slot],
    points: number === reference ? Array.from({ length: index.lapCount }, (_, offset) => [offset + 1, 0]) : versus.get(number)
  }))

  const series = mode === 'versus' ? versusSeries() : mode === 'gaps' ? pickedSeries(gapPoints) : mode === 'places' ? pickedSeries(placePoints) : pickedSeries(lapPoints)
  const values = series.filter((item) => !item.muted).flatMap((item) => item.points.map(([, value]) => value)).filter(Number.isFinite)
  const allValues = series.flatMap((item) => item.points.map(([, value]) => value)).filter(Number.isFinite)
  const cars = finalOrder.length
  let yDomain
  if (mode === 'places') yDomain = [0.5, Math.max(cars, 2) + 0.5]
  else if (mode === 'versus') {
    // Up to the biggest gap either way, but a pit stop's 20-odd seconds should not flatten the racing.
    const spread = values.length ? Math.max(...values.map(Math.abs)) : 5
    yDomain = [-Math.max(2, Math.min(spread, 40)) * 1.1, Math.max(2, Math.min(spread, 40)) * 1.1]
  } else if (mode === 'gaps') yDomain = [0, Math.max(5, Math.min(Math.max(...allValues, 5), Math.max(...values, 5) * 1.6))]
  else {
    const fastest = Math.min(...allValues)
    yDomain = [Math.floor(fastest - 0.5), Math.ceil(Math.min(fastest * 1.07, Math.max(...values, fastest + 1) + 0.5))]
  }
  const charts = {
    gaps: { title: 'Gap to the leader', note: 'seconds, lapped cars left out', invert: true, format: (value) => `${value}`, tip: (value) => (value === null ? 'lapped or out' : value === 0 ? 'leading' : formatGap(value, 1)) },
    places: { title: 'Places', note: 'at the end of each lap', invert: true, format: (value) => `P${value}`, tip: (value) => (value === null ? 'out' : `P${value}`) },
    laps: { title: 'Lap times', note: 'clean laps: no pit, Safety Car or first lap', invert: false, format: lapTimeTick, tip: (value) => (value === null ? 'not a clean lap' : formatLapTime(value)) },
    versus: {
      title: `Gap to ${driverLabel(index.drivers.get(reference))}`,
      note: 'seconds, ahead above',
      invert: true,
      format: (value) => (value > 0 ? `+${value}` : value < 0 ? `\u2212${-value}` : '0'),
      tip: (value) => (value === null ? 'out' : Math.abs(value) < 0.05 ? 'level' : `${formatGap(Math.abs(value), 1).replace('+', '')} ${value < 0 ? 'ahead' : 'behind'}`)
    }
  }[mode]
  const shown = series.filter((item) => !item.muted)

  return (
    <section className="tm-section" aria-labelledby="tm-race-title">
      <div className="tm-section-head">
        <h2 id="tm-race-title" className="tm-section-title">Lap by lap</h2>
        <Segmented
          name="tm-race-mode"
          label="Chart"
          value={mode}
          options={[['gaps', 'Gaps'], ['places', 'Places'], ['laps', 'Lap times'], ['versus', 'Versus', selected.length < 2]]}
          onChange={setMode}
          className="tm-mini-switch"
        />
      </div>
      <LineKey items={[...shown.map((item) => ({ id: item.id, label: item.label, colour: item.colour })), ...(mode === 'versus' ? [] : [{ id: 'others', label: 'Others', colour: MUTED, muted: true }])]} />
      <XYChart
        title={charts.title}
        note={charts.note}
        height={mode === 'places' ? 300 : 260}
        xDomain={[1, Math.max(2, index.lapCount)]}
        yDomain={yDomain}
        invertY={charts.invert}
        yTicks={mode === 'places' ? [1, 5, 10, 15, 20].filter((value) => value <= cars) : undefined}
        yFormat={charts.format}
        xFormat={(value) => `${value}`}
        series={series}
        bands={bands}
        cursor={cursor}
        onCursor={setCursor}
        snap={(value) => Math.round(value)}
        keyStep={1}
        label={`${charts.title} by lap`}
        tooltip={(lap) => ({
          title: `Lap ${lap}${neutral.get(lap) ? ` · ${NEUTRAL_TEXT[neutral.get(lap)]}` : ''}`,
          rows: shown.map((item) => ({ key: item.id, label: item.label, value: charts.tip(yAt(item.points, lap)), colour: item.colour }))
        })}
      />
      <p className="tm-axis-note">Lap {cursor !== null ? `${cursor} of ${index.lapCount}` : `1 to ${index.lapCount}`}{bands.length ? ' · shaded: Safety Car, VSC or red flag' : ''}</p>
    </section>
  )
}

function StintSection({ index, selected, order }) {
  const pace = useMemo(() => stintPace(index), [index])
  const rows = order.map((number) => ({
    id: number,
    label: driverLabel(index.drivers.get(number)),
    stints: (index.stints.get(number) || []).map((stint) => ({ compound: stint.compound, from: stint.from, to: stint.to ?? index.lapCount, letter: COMPOUND_LETTERS[stint.compound] }))
  }))
  const picked = pace.filter((item) => selected.includes(item.number))
  return (
    <section className="tm-section" aria-labelledby="tm-stints-title">
      <h2 id="tm-stints-title" className="tm-section-title">Tyres</h2>
      <StintChart rows={rows} lapCount={index.lapCount} highlight={selected} label="Each car's tyre stints, lap by lap" />
      {picked.length > 0 && (
        <div className="tm-table-wrap">
          <table className="timing-table tm-table">
            <caption className="sr-only">Pace of each stint of the drivers picked out</caption>
            <thead>
              <tr>
                <th scope="col" className="t-name">Stint</th>
                <th scope="col" className="t-figure col-wide">Laps</th>
                <th scope="col" className="t-figure">Median</th>
                <th scope="col" className="t-figure">Per lap, s</th>
              </tr>
            </thead>
            <tbody>
              {picked.map((item) => (
                <tr key={`${item.number}-${item.from}`}>
                  <th scope="row" className="t-name">
                    <span className="tm-lap-name">
                      <span className="tm-key-line" style={{ '--c': SERIES[selected.indexOf(item.number)] }} aria-hidden="true" />
                      {driverLabel(index.drivers.get(item.number))}
                      <Tyre compound={item.compound} />
                    </span>
                    {/* Narrow: the laps under the name; a set that had run before says so in both. */}
                    <span className="tm-stint-sub">
                      <span className="col-narrow">Laps {item.from}{'–'}{item.to}{item.ageAtStart > 0 ? ' · ' : ''}</span>
                      {item.ageAtStart > 0 && `used set, ${item.ageAtStart} ${item.ageAtStart === 1 ? 'lap' : 'laps'} old`}
                    </span>
                  </th>
                  <td className="t-figure tm-quiet col-wide">{item.from}{'–'}{item.to}</td>
                  <td className="t-figure">{item.median ? formatLapTime(item.median) : '–'}</td>
                  <td className="t-figure">{item.slope !== null ? formatDelta(item.slope, 3) : <span className="t-none" title="Too few clean laps">–<span className="sr-only"> too few clean laps</span></span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="tm-table-note">Median of the clean laps within 4% of the stint{'’'}s best. Per lap: how much slower each lap of tyre age was, from a straight-line fit; fuel burning off is in it too, so it can be minus. A dash: too few clean laps for a fit.</p>
        </div>
      )}
    </section>
  )
}

function SessionLapChart({ index, payload, selected, timeZone }) {
  const [cursor, setCursor] = useState(null)
  const numbers = [...index.laps.keys()]
  const startMs = Date.parse(payload.start)
  const all = numbers.flatMap((number) => (index.laps.get(number) || []).filter(isTimed))
  if (all.length === 0) return null
  const fastest = Math.min(...all.map((row) => row.time))
  const ceiling = fastest * 1.07
  const point = (row) => [row.start / 60, row.time <= ceiling ? row.time : null]
  const series = [
    ...numbers.filter((number) => !selected.includes(number)).map((number) => ({ id: `m${number}`, label: driverLabel(index.drivers.get(number)), colour: MUTED, muted: true, dots: true, points: (index.laps.get(number) || []).filter(isTimed).map(point) })),
    ...selected.map((number, slot) => ({ id: `s${number}`, label: driverLabel(index.drivers.get(number)), colour: SERIES[slot], dots: true, points: (index.laps.get(number) || []).filter(isTimed).map(point) }))
  ]
  const hidden = all.filter((row) => row.time > ceiling).length
  // Half-second steps around the laps shown: qualifying fills its chart instead of the top third of it.
  const slowestShown = Math.max(...all.filter((row) => row.time <= ceiling).map((row) => row.time))
  const yDomain = [Math.floor((fastest - 0.2) * 2) / 2, Math.min(Math.ceil(ceiling * 2) / 2, Math.ceil((slowestShown + 0.2) * 2) / 2)]
  const minutes = Math.max(...all.map((row) => row.end || row.start)) / 60
  const parts = (payload.parts || []).map((at) => at / 60)
  const nearest = (minute) => {
    let best = null
    for (const number of selected) {
      for (const row of (index.laps.get(number) || []).filter(isTimed)) {
        const distance = Math.abs(row.start / 60 - minute)
        if (distance < 1.5 && (!best || distance < best.distance)) best = { row, distance }
      }
    }
    return best?.row || null
  }
  return (
    <section className="tm-section" aria-labelledby="tm-laps-title">
      <h2 id="tm-laps-title" className="tm-section-title">Lap times through the session</h2>
      <LineKey items={[...selected.map((number, slot) => ({ id: number, label: driverLabel(index.drivers.get(number)), colour: SERIES[slot] })), { id: 'others', label: 'Others', colour: MUTED, muted: true }]} />
      <XYChart
        title="Timed laps"
        note={`by when they started${hidden ? `; ${hidden} laps slower than 107% left out` : ''}`}
        height={260}
        xDomain={[0, Math.max(10, Math.ceil(minutes))]}
        yDomain={yDomain}
        xFormat={(value) => `${value} min`}
        yFormat={lapTimeTick}
        series={series}
        markers={parts}
        cursor={cursor}
        onCursor={setCursor}
        keyStep={1}
        label="Every timed lap of the session by when it started"
        tooltip={(minute) => {
          const row = nearest(minute)
          if (!row) return { title: `${Math.round(minute)} min`, rows: [] }
          const tyre = tyreOn(index, row.number, row.lap)
          return {
            title: `${Math.round(row.start / 60)} min · lap ${row.lap}`,
            rows: [{ key: 'lap', label: `${driverLabel(index.drivers.get(row.number))}${tyre ? ` · ${COMPOUND_NAMES[tyre.compound]} ${tyre.age}` : ''}`, value: formatLapTime(row.time), colour: SERIES[selected.indexOf(row.number)] }]
          }
        }}
      />
      <p className="tm-axis-note">{parts.length ? 'Hairlines: the end of each part of qualifying. ' : ''}Minutes from the start at {formatTime(new Date(startMs), timeZone)} {timeZoneLabel(timeZone, new Date(startMs))}.</p>
    </section>
  )
}

function SessionView({ index, payload, route, onRoute, timeZone }) {
  const table = useMemo(() => sessionTable(index), [index])
  const history = useMemo(() => (index.kind === 'race' ? raceHistory(index) : []), [index])
  const selected = (route.drivers.length ? route.drivers : defaultDrivers(index)).filter((number) => index.laps.has(number))
  const toggle = (number) => {
    const next = selected.includes(number) ? selected.filter((item) => item !== number) : [...selected, number].slice(0, MAX_DRIVERS)
    onRoute({ ...route, drivers: next })
  }
  const order = index.kind === 'race' && history.length ? history[history.length - 1].order.map((row) => row.number) : table.map((row) => row.number)
  const compareBest = () => {
    const laps = selected.map((number) => table.find((row) => row.number === number)?.best).filter(Boolean).map((row) => ({ number: row.number, lap: row.lap }))
    onRoute({ ...route, view: 'compare', laps })
  }
  return (
    <div className="tm-session">
      <div className="tm-session-bar">
        <DriverToggles index={index} order={order} selected={selected} onToggle={toggle} />
        <button type="button" className="button button--small" onClick={compareBest} disabled={selected.length === 0}>
          Compare best laps
        </button>
      </div>
      {index.kind === 'race' ? (
        <>
          <RaceCharts index={index} payload={payload} selected={selected} history={history} />
          <StintSection index={index} selected={selected} order={order} />
        </>
      ) : (
        <SessionLapChart index={index} payload={payload} selected={selected} timeZone={timeZone} />
      )}
      {index.kind !== 'qualifying' && <PaceSection index={index} selected={selected} onToggle={toggle} />}
      <section className="tm-section" aria-labelledby="tm-best-title">
        <h2 id="tm-best-title" className="tm-section-title">{index.kind === 'race' ? 'Fastest laps' : 'Best laps'}</h2>
        <BestLapsTable index={index} table={table} selected={selected} onToggle={toggle} qualifying={index.kind === 'qualifying'} />
      </section>
    </div>
  )
}

// ---------- Strategy ----------

const CHANCE_TEXT = { free: 'Free stop', cheap: 'Cheap stop', undercut: 'Undercut' }
const NEUTRAL_TEXT = { sc: 'Safety Car', vsc: 'VSC', red: 'Red flag' }

function chanceWords(row, board, drivers) {
  const words = row.chances
    .filter((chance) => !(chance === 'cheap' && board.neutral))
    .map((chance) => (chance === 'undercut' ? `Undercut on ${driverLabel(drivers.get(row.undercutOn))}` : CHANCE_TEXT[chance]))
  if (row.rejoin?.traffic) words.push('Into traffic')
  return words
}

function StrategyView({ index, payload, route, onRoute }) {
  const losses = useMemo(() => pitLosses(payload.circuit), [payload])
  const ends = useMemo(() => crossings(index), [index])
  const model = useMemo(() => paceModel(index), [index])
  const lapCount = index.lapCount
  const lap = Math.min(Math.max(1, route.lap || Math.round(lapCount / 2)), Math.max(1, lapCount - 1))
  const board = useMemo(() => strategyBoard(index, lap, losses, ends), [index, lap, losses, ends])
  const running = board.rows.filter((row) => row.running)
  const car = running.some((row) => row.number === route.car) ? route.car : running[0]?.number ?? null
  const setLap = (value) => onRoute({ ...route, lap: Math.min(Math.max(1, value), lapCount - 1) })
  const window = useMemo(() => (car !== null ? pitWindow(index, car, losses) : []), [index, car, losses])
  const [plan, setPlan] = useState(null)
  const planKey = `${car}-${lap}`
  const stops = plan?.key === planKey ? plan.stops : actualPlan(index, car, lap)
  const setStops = (next) => setPlan({ key: planKey, stops: next })
  const result = useMemo(() => (car !== null ? simulate(index, { number: car, fromLap: lap, stops }, losses, model) : null), [index, car, lap, stops, losses, model])
  const compounds = model.compounds.length ? model.compounds : ['medium', 'hard']
  // The laps at whose end a stop cost less: a Safety Car, VSC or red flag in force as the leader crossed the line.
  const neutral = useMemo(() => stopNeutral(index), [index])
  const bands = [...neutral].map(([value, kind]) => ({ from: value - 0.5, to: value + 0.5, label: '', kind }))
  const driver = car !== null ? index.drivers.get(car) : null
  const [cursor, setCursor] = useState(null)
  const realStops = (index.stints.get(car) || []).filter((stint) => stint.from > 1).map((stint) => stint.from - 1)

  if (lapCount < 3) return <StatePanel title="Too few laps for a strategy">This race has too few laps on record.</StatePanel>

  const lossText = losses.typical
    ? `A stop costs about ${losses.normal}\u00a0s in a typical race; this circuit has no figure on record.`
    : `A stop costs ${losses.normal.toFixed(1)}\u00a0s here: ${losses.sc.toFixed(1)}\u00a0s under the Safety Car and ${losses.vsc.toFixed(1)}\u00a0s under the VSC.`

  return (
    <div className="tm-strategy">
      <div className="tm-lap-control">
        <label className="tm-slider">
          <span className="tm-slider-label">
            End of lap <strong>{lap}</strong> of {lapCount}
            {board.neutral && <span className="tag">{NEUTRAL_TEXT[board.neutral]}</span>}
          </span>
          <input type="range" min={1} max={lapCount - 1} value={lap} onChange={(event) => setLap(Number(event.target.value))} />
        </label>
        <div className="tm-stepper">
          <button type="button" className="icon-button" onClick={() => setLap(lap - 1)} disabled={lap <= 1} aria-label="Previous lap">{'−'}</button>
          <button type="button" className="icon-button" onClick={() => setLap(lap + 1)} disabled={lap >= lapCount - 1} aria-label="Next lap">+</button>
        </div>
      </div>
      <p className="tm-section-note">
        {lossText}{' '}
        {board.neutral === 'red'
          ? `The race was stopped at the end of lap ${lap}: everyone could change tyres in the pit lane for nothing.`
          : board.neutral
            ? `The ${board.neutral === 'sc' ? 'Safety Car' : 'VSC'} was out at the end of lap ${lap}, so a stop then cost ${board.loss.toFixed(1)}\u00a0s.`
            : ''}
      </p>

      <section className="tm-section" aria-labelledby="tm-board-title">
        <h2 id="tm-board-title" className="tm-section-title">If they stopped now</h2>
        <div className="tm-table-wrap tm-table-wrap--wide">
          <table className="timing-table tm-table tm-board">
            <caption className="sr-only">The order at the end of lap {lap} and where each car would rejoin after a stop</caption>
            <thead>
              <tr>
                <th scope="col" className="t-pos">Pos</th>
                <th scope="col" className="t-name">Driver</th>
                <th scope="col" className="t-figure">Gap</th>
                <th scope="col" className="t-text col-wide">Tyre</th>
                <th scope="col" className="t-figure">Rejoins</th>
                <th scope="col" className="t-text col-wide">Chance</th>
              </tr>
            </thead>
            <tbody>
              {board.rows.map((row) => {
                const picked = row.number === car
                return (
                  <tr key={row.number} className={`${picked ? 'is-picked' : ''} ${row.running ? '' : 'is-out'}`}>
                    <td className="t-pos">{row.running ? row.pos : <span className="pos-label">Out</span>}</td>
                    <td className="t-name">
                      <button type="button" className="tm-name-button" aria-pressed={picked} onClick={() => row.running && onRoute({ ...route, car: row.number, lap })} disabled={!row.running}>
                        <DriverName driver={index.drivers.get(row.number)} sub={`${row.stops} ${row.stops === 1 ? 'stop' : 'stops'}${row.tyre ? ` · ${COMPOUND_NAMES[row.tyre.compound]} ${row.tyre.age}` : ''}`} />
                      </button>
                      {/* Phones have no Chance column: the chances under the name, less the cheap stop the lap's tag already says. */}
                      {chanceWords(row, board, index.drivers).length > 0 && <span className="col-narrow tm-chance-line">{chanceWords(row, board, index.drivers).join(' · ')}</span>}
                    </td>
                    <td className="t-figure">
                      {!row.running ? '–' : row.pos === 1 ? <span className="tm-quiet">Leader</span> : row.lapsDown > 0 ? `+${row.lapsDown} lap${row.lapsDown > 1 ? 's' : ''}` : formatGap(row.gap, 1)}
                      {row.running && row.pos > 2 && row.interval !== null && row.lapsDown === 0 && <span className="tm-sub">{formatGap(row.interval, 1)}</span>}
                    </td>
                    <td className="t-text col-wide"><Tyre compound={row.tyre?.compound} age={row.tyre?.age} /></td>
                    <td className="t-figure">
                      {row.rejoin ? (
                        <>
                          <span className="tm-strong">P{row.rejoin.position}</span>
                          <span className="tm-sub">
                            {row.rejoin.ahead ? `${row.rejoin.ahead.laps > 0 ? `+${row.rejoin.ahead.laps} lap${row.rejoin.ahead.laps > 1 ? 's' : ''}` : formatGap(row.rejoin.ahead.gap, 1)} to ${driverLabel(index.drivers.get(row.rejoin.ahead.number))}` : 'in front'}
                          </span>
                        </>
                      ) : '–'}
                    </td>
                    <td className="t-text col-wide">
                      {row.chances.map((chance) => (
                        <span key={chance} className="tag">{chance === 'undercut' ? `Undercut on ${driverLabel(index.drivers.get(row.undercutOn))}` : CHANCE_TEXT[chance]}</span>
                      ))}
                      {row.rejoin?.traffic && <span className="tag">Into traffic</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="tm-table-note">
            Rejoins: the place after a stop at the end of this lap, with the gap to the car ahead then. Free stop: no place lost. Cheap stop: under the Safety Car or VSC. Undercut: within 2.5 s of the car ahead, both on tyres at least 8 laps old. Into traffic: out within 1.5 s behind another car. Pick a driver to plan their race below.
          </p>
        </div>
      </section>

      {car !== null && (
        <section className="tm-section" aria-labelledby="tm-window-title">
          <h2 id="tm-window-title" className="tm-section-title">{driverFullName(driver)}{'’'}s pit window</h2>
          <LineKey items={[{ id: 'stop', label: 'Place after a stop that lap', colour: SERIES[0] }, { id: 'now', label: 'Place without stopping', colour: MUTED, muted: true }]} />
          <XYChart
            title="Place after a stop"
            note="at the end of each lap"
            height={220}
            xDomain={[1, lapCount]}
            yDomain={[0.5, Math.max(...window.map((item) => Math.max(item.position, item.now)), 2) + 0.5]}
            invertY
            yTicks={niceTicks(1, Math.max(...window.map((item) => item.position), 2), 4).filter((value) => value >= 1 && Number.isInteger(value))}
            yFormat={(value) => `P${value}`}
            series={[
              { id: 'now', label: 'Without stopping', colour: MUTED, muted: true, step: true, width: 2, points: window.map((item) => [item.lap, item.now]) },
              { id: 'stop', label: 'After a stop', colour: SERIES[0], step: true, points: window.map((item) => [item.lap, item.position]) }
            ]}
            bands={bands}
            markers={realStops}
            cursor={cursor ?? lap}
            onCursor={setCursor}
            snap={(value) => Math.round(value)}
            keyStep={1}
            label={`Where ${driverFullName(driver)} would have rejoined after a stop on each lap`}
            tooltip={(value) => {
              const item = window.find((entry) => entry.lap === value)
              if (!item) return { title: `Lap ${value}`, rows: [] }
              return {
                title: `Lap ${value}${item.neutral ? ` · ${NEUTRAL_TEXT[item.neutral]}` : ''}`,
                rows: [
                  { key: 'stop', label: 'after a stop', value: `P${item.position}`, colour: SERIES[0] },
                  { key: 'now', label: 'running', value: `P${item.now}`, colour: MUTED }
                ]
              }
            }}
          />
          <p className="tm-axis-note">Hairlines: the laps {driverLabel(driver)} really stopped. Shaded: a Safety Car, VSC or red flag at the end of the lap, when a stop costs less.</p>

          <div className="tm-sim">
            <h3 className="tm-sim-title">Plan the rest of the race</h3>
            <p className="tm-section-note">
              From the end of lap {lap}, {driverLabel(driver)} stops on the laps below and nowhere else; everyone else keeps their real race. Each lap is {driverLabel(driver)}{'’'}s real lap there, moved by what this race says the tyres were worth. Behind a Safety Car or after a red flag it keeps its place in the queue. Nobody is held up in traffic.
            </p>
            <ol className="tm-stops">
              {stops.map((stop, position) => (
                <li key={position} className="tm-stop">
                  <span className="tm-stop-name">Stop {position + 1}</span>
                  <label className="tm-stop-lap">
                    <span>Lap</span>
                    <input
                      type="number"
                      min={lap}
                      max={lapCount - 1}
                      value={stop.lap}
                      onChange={(event) => {
                        const value = Math.min(lapCount - 1, Math.max(lap, Number(event.target.value) || lap))
                        setStops(stops.map((item, other) => (other === position ? { ...item, lap: value } : item)))
                      }}
                    />
                  </label>
                  <Segmented
                    name={`tm-stop-${position}`}
                    label={`Tyres for stop ${position + 1}`}
                    value={stop.compound}
                    options={compounds.map((compound) => [compound, COMPOUND_NAMES[compound]])}
                    onChange={(compound) => setStops(stops.map((item, other) => (other === position ? { ...item, compound } : item)))}
                    className="tm-compound-switch"
                  />
                  <button type="button" className="tm-text-button" onClick={() => setStops(stops.filter((_, other) => other !== position))}>Remove</button>
                </li>
              ))}
            </ol>
            <div className="tm-sim-actions">
              {stops.length < 3 && (
                <button type="button" className="tm-add" onClick={() => setStops([...stops, { lap: Math.min(lapCount - 1, Math.max(lap, (stops[stops.length - 1]?.lap || lap) + 10)), compound: compounds.includes('hard') ? 'hard' : compounds[0] }])}>
                  <span aria-hidden="true">+</span> Add a stop
                </button>
              )}
              <button type="button" className="tm-text-button" onClick={() => setPlan(null)}>Back to the real plan</button>
            </div>
            {result?.finish && (
              <>
                <p className="tm-sim-result" role="status">
                  Finishes <strong>P{result.finish.position}</strong>
                  {result.finish.ahead ? `, ${result.finish.ahead.gap.toFixed(1)}\u00a0s behind ${driverLabel(index.drivers.get(result.finish.ahead.number))}` : ' in the lead'}
                  {result.finish.behind && ` and ${result.finish.behind.gap.toFixed(1)}\u00a0s ahead of ${driverLabel(index.drivers.get(result.finish.behind.number))}`}
                  {result.actualFinish && <span className="tm-quiet"> · raced to P{result.actualFinish.position}</span>}
                </p>
                <LineKey items={[{ id: 'plan', label: 'This plan', colour: SERIES[0] }, { id: 'real', label: 'As raced', colour: MUTED, muted: true }]} />
                <XYChart
                  title="Place by lap"
                  height={200}
                  xDomain={[lap, lapCount]}
                  yDomain={[0.5, Math.max(...result.laps.map((item) => Math.max(item.position, item.actual || 1)), 2) + 0.5]}
                  invertY
                  yTicks={niceTicks(1, Math.max(...result.laps.map((item) => Math.max(item.position, item.actual || 1)), 2), 4).filter((value) => value >= 1 && Number.isInteger(value))}
                  yFormat={(value) => `P${value}`}
                  series={[
                    { id: 'real', label: 'As raced', colour: MUTED, muted: true, step: true, width: 2, points: result.laps.map((item) => [item.lap, item.actual]) },
                    { id: 'plan', label: 'This plan', colour: SERIES[0], step: true, points: result.laps.map((item) => [item.lap, item.position]) }
                  ]}
                  markers={stops.map((stop) => stop.lap)}
                  bands={bands.filter((band) => band.to >= lap)}
                  cursor={cursor}
                  onCursor={setCursor}
                  snap={(value) => Math.round(value)}
                  keyStep={1}
                  label={`${driverFullName(driver)}'s place by lap with this plan and as raced`}
                  tooltip={(value) => {
                    const item = result.laps.find((entry) => entry.lap === value)
                    if (!item) return { title: `Lap ${value}`, rows: [] }
                    return {
                      title: `Lap ${value}${item.stopped ? ' · stop' : ''}`,
                      rows: [
                        { key: 'plan', label: item.ahead ? `${formatGap(item.ahead.gap, 1)} to ${driverLabel(index.drivers.get(item.ahead.number))}` : 'leading', value: `P${item.position}`, colour: SERIES[0] },
                        { key: 'real', label: 'as raced', value: item.actual ? `P${item.actual}` : 'out', colour: MUTED }
                      ]
                    }
                  }}
                />
              </>
            )}
            {result === null && <p className="tm-warning">This plan cannot be worked out from this race{'’'}s laps.</p>}
          </div>
        </section>
      )}
    </div>
  )
}

// ---------- Season ----------

function SeasonView({ season, answer }) {
  const data = answer.data
  const figures = useMemo(() => (data ? seasonFigures(data) : null), [data])
  const [picked, setPicked] = useState(null)
  const [cursor, setCursor] = useState(null)
  const [showTable, setShowTable] = useState(false)
  if (answer.error) {
    const text = failureText(answer.error, 'The season')
    return <StatePanel title={text.title} action={text.retry ? <button type="button" className="button" onClick={answer.retry}>Try again</button> : null}><p>{text.body}</p></StatePanel>
  }
  if (!figures) return <div className="skeleton" aria-hidden="true"><div className="skeleton-card" /><div className="skeleton-row" /></div>
  if (figures.rounds.length === 0) return <StatePanel title={`The ${season} season has not started yet`}><p>Season figures appear after the first race.</p></StatePanel>

  const selected = (picked || figures.leaders.slice(0, 3)).slice(0, MAX_DRIVERS)
  const toggle = (id) => setPicked(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id].slice(0, MAX_DRIVERS))
  const points = pointsByRound(figures)
  const lastRound = figures.rounds[figures.rounds.length - 1].round
  const series = [
    ...figures.drivers.filter((driver) => !selected.includes(driver.id)).map((driver) => ({ id: driver.id, label: driver.code, colour: MUTED, muted: true, points: points.get(driver.id) || [] })),
    ...selected.map((id, slot) => ({ id, label: figures.driverById.get(id)?.code, colour: SERIES[slot], points: points.get(id) || [] }))
  ]
  const top = Math.max(10, ...series.flatMap((item) => item.points.map(([, value]) => value)))
  const pace = teamPace(figures)
  const duels = teammateDuels(figures)
  const roundName = (round) => figures.roundByNumber.get(round)?.name || `Round ${round}`

  return (
    <div className="tm-season">
      <section className="tm-section" aria-labelledby="tm-points-title">
        <div className="tm-section-head">
          <h2 id="tm-points-title" className="tm-section-title">Points through the season</h2>
          <button type="button" className="tm-text-button" onClick={() => setShowTable(!showTable)} aria-expanded={showTable}>{showTable ? 'Show the chart' : 'Show as table'}</button>
        </div>
        <div className="tm-toggles" role="group" aria-label="Drivers picked out">
          {figures.leaders.map((id) => {
            const slot = selected.indexOf(id)
            return (
              <button key={id} type="button" className={`tm-toggle ${slot >= 0 ? 'is-on' : ''}`} aria-pressed={slot >= 0} disabled={slot < 0 && selected.length >= MAX_DRIVERS} onClick={() => toggle(id)} style={slot >= 0 ? { '--c': SERIES[slot] } : undefined}>
                {slot >= 0 && <span className="tm-key-line" aria-hidden="true" />}
                {figures.driverById.get(id)?.code}
              </button>
            )
          })}
        </div>
        {showTable ? (
          <div className="tm-table-wrap">
            <table className="timing-table tm-table">
              <caption className="sr-only">Points after each round</caption>
              <thead>
                <tr>
                  <th scope="col" className="t-name">Round</th>
                  {selected.map((id, slot) => <th key={id} scope="col" className="t-figure"><span className="tm-head-key"><span className="tm-key-line" style={{ '--c': SERIES[slot] }} aria-hidden="true" />{figures.driverById.get(id)?.code}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {figures.standingsRounds.map((round) => (
                  <tr key={round}>
                    <th scope="row" className="t-name">{round}. {roundName(round)}</th>
                    {selected.map((id) => <td key={id} className="t-figure">{yAt(points.get(id) || [], round) ?? '–'}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <LineKey items={[...selected.map((id, slot) => ({ id, label: driverFullName(figures.driverById.get(id)), colour: SERIES[slot] })), { id: 'others', label: 'Others', colour: MUTED, muted: true }]} />
            <XYChart
              title="Championship points"
              note="after each round"
              height={280}
              xDomain={[1, Math.max(2, lastRound)]}
              yDomain={[0, top * 1.05]}
              xTicks={niceTicks(1, Math.max(2, lastRound), 6).filter(Number.isInteger)}
              xFormat={(value) => `${value}`}
              series={series}
              cursor={cursor}
              onCursor={setCursor}
              snap={(value) => Math.round(value)}
              keyStep={1}
              label="Championship points after each round"
              tooltip={(round) => ({
                title: `After round ${round}: ${roundName(round)}`,
                rows: selected.map((id, slot) => ({ key: id, label: figures.driverById.get(id)?.code, value: `${yAt(points.get(id) || [], round) ?? '–'} pts`, colour: SERIES[slot] }))
              })}
            />
            <p className="tm-axis-note">Round {cursor ?? `1 to ${lastRound}`}</p>
          </>
        )}
      </section>

      {selected.length > 0 && (
        <section className="tm-section" aria-labelledby="tm-drivers-title">
          <h2 id="tm-drivers-title" className="tm-section-title">Drivers compared</h2>
          <div className="tm-table-wrap">
            <table className="timing-table tm-table tm-versus">
              <thead>
                <tr>
                  <th scope="col" className="t-name"><span className="sr-only">Figure</span></th>
                  {selected.map((id, slot) => (
                    <th key={id} scope="col" className="t-figure">
                      <span className="tm-head-key"><span className="tm-key-line" style={{ '--c': SERIES[slot] }} aria-hidden="true" />{figures.driverById.get(id)?.code}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[
                  ['Points', (stats) => stats.points],
                  ['Wins', (stats) => stats.wins],
                  ['Podiums', (stats) => stats.podiums],
                  ['Poles', (stats) => stats.poles],
                  ['Average grid', (stats) => (stats.averageGrid ? stats.averageGrid.toFixed(1) : '–')],
                  ['Average finish', (stats) => (stats.averageFinish ? stats.averageFinish.toFixed(1) : '–')],
                  ['Best finish', (stats) => (stats.bestFinish ? `P${stats.bestFinish}` : '–')],
                  ['Points finishes', (stats) => `${stats.scored}/${stats.races}`],
                  ['Retirements', (stats) => stats.retirements],
                  ['Sprint points', (stats) => stats.sprintPoints]
                ].map(([name, value]) => (
                  <tr key={name}>
                    <th scope="row" className="t-name">{name}</th>
                    {selected.map((id) => <td key={id} className="t-figure">{value(figures.stats.get(id) || {})}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="tm-section" aria-labelledby="tm-pace-title">
        <h2 id="tm-pace-title" className="tm-section-title">Qualifying pace by round</h2>
        <p className="tm-section-note">Each team{'’'}s best qualifying lap against the fastest of the weekend, in percent. The stronger the blue, the closer to the fastest.</p>
        <div className="tm-heat-wrap">
          <table className="tm-heat">
            <thead>
              <tr>
                <th scope="col" className="tm-heat-team">Team</th>
                <th scope="col" className="tm-heat-avg"><abbr title="The median over the season">Avg</abbr></th>
                {pace.rounds.map((round) => <th key={round.round} scope="col" title={round.name}><abbr title={round.name}>{round.short}</abbr></th>)}
              </tr>
            </thead>
            <tbody>
              {pace.teams.map((team) => (
                <tr key={team.id}>
                  <th scope="row" className="tm-heat-team"><span className="name-cell"><TeamDot team={team} /><span className="name-main">{team.name}</span></span></th>
                  <td className="tm-heat-avg">{Number.isFinite(team.average) ? team.average.toFixed(2) : '–'}</td>
                  {pace.rounds.map((round) => {
                    const value = team.gaps.get(round.round)
                    if (!Number.isFinite(value)) return <td key={round.round} className="tm-heat-empty"><span aria-hidden="true">–</span><span className="sr-only">No time</span></td>
                    const strength = Math.max(0, 1 - value / pace.scaleMax)
                    return (
                      <td key={round.round} style={{ '--heat': `${Math.round(8 + strength * 57)}%` }} title={`${team.name}, ${round.name}: ${value === 0 ? 'fastest' : `+${value.toFixed(2)}%`}`}>
                        {value === 0 ? '0' : value.toFixed(value < 10 ? 2 : 1)}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="tm-table-note">Percent slower than the fastest lap of the weekend{'’'}s qualifying; Avg: the median over the season. Rounds by circuit.</p>
      </section>

      <section className="tm-section" aria-labelledby="tm-duels-title">
        <h2 id="tm-duels-title" className="tm-section-title">Teammates head to head</h2>
        <ul className="tm-duels">
          {duels.map((duel) => (
            <li key={duel.team.id} className="tm-duel">
              <p className="tm-duel-team"><TeamDot team={duel.team} /> {duel.team.name}</p>
              <div className="tm-duel-names">
                <span>{driverFullName(duel.a)}</span>
                <span>{driverFullName(duel.b)}</span>
              </div>
              {[
                ['Qualifying', duel.qualifying],
                ['Races', duel.races],
                ['Points', duel.points]
              ].map(([name, [a, b]]) => (
                <div key={name} className="tm-duel-row">
                  <strong>{a}</strong>
                  <span className="tm-duel-bar" aria-hidden="true">
                    <span style={{ '--share': `${a + b > 0 ? (a / (a + b)) * 100 : 50}%` }} />
                  </span>
                  <strong>{b}</strong>
                  <span className="tm-duel-name">{name}</span>
                </div>
              ))}
              {Number.isFinite(duel.qualifyingGap) && (
                <p className="tm-duel-note">
                  In qualifying {driverLabel(duel.qualifyingGap <= 0 ? duel.a : duel.b)} was {Math.abs(duel.qualifyingGap).toFixed(3)}% quicker in the median, over {duel.sameParts} sessions where both set a time in the same part.
                </p>
              )}
            </li>
          ))}
        </ul>
        <p className="tm-table-note">Qualifying and races: who finished ahead when both took part (in races, a classified car beats one that retired). Drivers with the most rounds for the team.</p>
      </section>
    </div>
  )
}

// ---------- page ----------

const VIEW_OPTIONS = [['compare', 'Compare'], ['session', 'Session'], ['season', 'Season'], ['strategy', 'Strategy']]

export default function Telemetry() {
  const { preference, resolved, setPreference } = useTheme()
  const [timeZone, changeTimeZone] = useTimeZone()
  const [route, setRoute] = useState(() => parseTelemetryRoute(window.location.hash))
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    document.body.classList.add('cal-body')
    return () => document.body.classList.remove('cal-body')
  }, [])

  useEffect(() => {
    const onRouteChange = () => {
      const { hash } = window.location
      if (hash && !hash.startsWith('#/')) return
      const next = parseTelemetryRoute(hash)
      setRoute((current) => (sameTelemetryRoute(current, next) ? current : next))
    }
    window.addEventListener('hashchange', onRouteChange)
    window.addEventListener('popstate', onRouteChange)
    return () => {
      window.removeEventListener('hashchange', onRouteChange)
      window.removeEventListener('popstate', onRouteChange)
    }
  }, [])

  // Every choice on the page is a filter: it replaces the address rather than adding to the history.
  const replaceRoute = useCallback((next) => {
    const hash = telemetryHash(next)
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
    setRoute(parseTelemetryRoute(hash))
  }, [])

  const newest = useJson('/api/results')
  const seasons = (newest.data?.seasons || []).filter((year) => year >= 2023)
  const season = route.season || newest.data?.season || null
  const seasonAnswer = useJson(season ? `/api/results/${season}` : null)
  const nowMs = Date.now()
  const weekends = useMemo(
    () => (seasonAnswer.data?.weekends || [])
      .map((weekend) => ({ ...weekend, done: weekend.sessions.filter((session) => session.timeKnown && Date.parse(session.start) + (session.key === 'race' ? 3 : 1.5) * 3600 * 1000 < nowMs) }))
      .filter((weekend) => weekend.done.length > 0),
    // nowMs moves every render; the list only needs the answer
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seasonAnswer.data]
  )
  const weekend = weekends.find((item) => item.key === route.weekend || String(item.round) === route.weekend) || weekends[weekends.length - 1] || null
  const sessions = weekend?.done || []
  const preferred = route.view === 'strategy' ? ['race', 'sprint'] : ['q', 'race', 'sq', 'sprint', 'fp3', 'fp2', 'fp1']
  const session = sessions.find((item) => item.key === route.session) || preferred.map((key) => sessions.find((item) => item.key === key)).find(Boolean) || sessions[sessions.length - 1] || null
  const view = route.view

  // Fill the address in once the defaults are known, so it can be shared as it is.
  useEffect(() => {
    if (!season || (view !== 'season' && (!weekend || !session))) return
    const next = { ...route, season, weekend: weekend?.key || route.weekend, session: session?.key || route.session }
    if (telemetryHash(next) !== telemetryHash(route)) replaceRoute(next)
  }, [season, weekend, session, view, route, replaceRoute])

  const base = season && weekend && session ? `/api/telemetry/${season}/${weekend.key}/${session.key}` : null
  const sessionAnswer = useJson(view !== 'season' ? base : null)
  const payload = sessionAnswer.data
  const index = useMemo(() => (payload ? indexSession(payload) : null), [payload])
  const seasonFiguresAnswer = useJson(view === 'season' && season ? `/api/telemetry/season/${season}` : null)

  const isRace = session && (session.key === 'race' || session.key === 'sprint')
  const raceSession = sessions.find((item) => item.key === 'race') || sessions.find((item) => item.key === 'sprint')
  const onView = (next) => {
    if (next === 'strategy' && !isRace && raceSession) replaceRoute({ ...route, view: next, session: raceSession.key, laps: [] })
    else replaceRoute({ ...route, view: next })
  }
  const onSession = (key) => replaceRoute({ ...route, session: key, laps: [], drivers: [], lap: null, car: null, view: view === 'strategy' && !['race', 'sprint'].includes(key) ? 'compare' : view })
  const onWeekend = (key) => replaceRoute({ ...route, weekend: key, session: null, laps: [], drivers: [], lap: null, car: null })
  const onSeason = (value) => replaceRoute({ season: Number(value), view: view === 'season' ? 'season' : view, laps: [], drivers: [] })

  const loadingList = !newest.data && !newest.error
  const failure = failureText(sessionAnswer.error, 'Telemetry')

  return (
    <div className="cal results telemetry">
      <a className="skip-link" href="#telemetry-main">Skip to telemetry</a>
      <SiteHeader
        page="telemetry"
        resolvedTheme={resolved}
        onToggleTheme={() => setPreference(resolved === 'dark' ? 'light' : 'dark')}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main id="telemetry-main" className="cal-main telemetry-main" aria-busy={sessionAnswer.loading || loadingList}>
        <h1 className="sr-only">Telemetry</h1>

        <div className="tm-controls">
          <Segmented
            name="tm-view"
            label="View"
            value={view}
            options={VIEW_OPTIONS.map(([key, label]) => [key, label, key === 'strategy' && !raceSession])}
            onChange={onView}
            className="view-switch tm-view-switch"
          />
          <div className="tm-controls-row">
            {season && (
              <SelectField label="Season" value={season} onChange={onSeason} className="tm-season-picker">
                {(seasons.length ? seasons : [season]).map((year) => <option key={year} value={year}>{year}</option>)}
              </SelectField>
            )}
            {view !== 'season' && weekends.length > 0 && weekend && (
              <>
                <SelectField label="Weekend" value={weekend.key} onChange={onWeekend} shown={weekend.name} className="tm-weekend-picker">
                  {[...weekends].reverse().map((item) => <option key={item.key} value={item.key}>{`Round ${item.round} · ${item.name}`}</option>)}
                </SelectField>
                <Segmented
                  name="tm-session"
                  label="Session"
                  value={session?.key}
                  options={sessions.map((item) => [item.key, item.code, view === 'strategy' && !['race', 'sprint'].includes(item.key)])}
                  onChange={onSession}
                  className="tm-session-switch"
                />
              </>
            )}
          </div>
        </div>

        {loadingList && <div className="skeleton" aria-hidden="true"><div className="skeleton-control" /><div className="skeleton-card" /></div>}
        {newest.error && (
          <StatePanel title="Telemetry could not load" action={<button type="button" className="button" onClick={newest.retry}>Try again</button>}>
            <p>The server did not answer. Check your connection and try again.</p>
          </StatePanel>
        )}
        {seasonAnswer.data && weekends.length === 0 && view !== 'season' && (
          <StatePanel title={`No ${season} sessions yet`}>
            <p>Telemetry appears about half an hour after each session ends. Pick an earlier season meanwhile.</p>
          </StatePanel>
        )}

        {view === 'season' && season && <SeasonView season={season} answer={seasonFiguresAnswer} />}

        {view !== 'season' && base && (
          <>
            {sessionAnswer.loading && (
              <div className="tm-loading" role="status">
                <span className="tm-loading-bar" aria-hidden="true" />
                Loading {session.name} of the {weekend.name}. The first time, it comes from OpenF1 and takes a few seconds.
              </div>
            )}
            {failure && (
              <StatePanel title={failure.title} action={failure.retry ? <button type="button" className="button" onClick={sessionAnswer.retry}>Try again</button> : null}>
                <p>{failure.body}</p>
              </StatePanel>
            )}
            {payload && index && (
              <>
                <div className="tm-context">
                  <p>
                    {payload.weekend.name} · {payload.session.name} · {formatDay(payload.start, timeZone)}
                    {index.lapCount > 0 && ` · ${index.kind === 'race' ? `${index.lapCount} laps` : `${payload.laps.length} laps by ${index.laps.size} drivers`}`}
                  </p>
                  <SessionWeather weather={payload.weather} />
                </div>
                {view === 'compare' && <CompareView key={base} base={base} index={index} payload={payload} route={route} onRoute={replaceRoute} />}
                {view === 'session' && <SessionView key={base} index={index} payload={payload} route={route} onRoute={replaceRoute} timeZone={timeZone} />}
                {view === 'strategy' && (isRace ? <StrategyView key={base} index={index} payload={payload} route={route} onRoute={replaceRoute} /> : (
                  <StatePanel title="Strategy is for races">
                    <p>Pick the race or the sprint to see where cars would rejoin after a stop.</p>
                  </StatePanel>
                ))}
              </>
            )}
          </>
        )}
      </main>

      <footer className="cal-footer">
        <p>
          Laps and car data from <a href="https://openf1.org" target="_blank" rel="noreferrer">OpenF1</a>; corners and pit lane times from{' '}
          <a href="https://multiviewer.app" target="_blank" rel="noreferrer">MultiViewer</a>; results from <a href="https://jolpi.ca" target="_blank" rel="noreferrer">Jolpica F1</a>. Times in {timeZoneLabel(timeZone, new Date())}.
        </p>
        <p><a href="/discord">Session reminders on Discord</a></p>
        <BuildInfo timeZone={timeZone} />
      </footer>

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
