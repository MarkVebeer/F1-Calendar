import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './calendar.css'
import './results.css'
import BuildInfo from './BuildInfo'
import TrackDrawing from './TrackDrawing'
import Sheet, { holdScroll } from './Sheet'
import SiteHeader from './SiteHeader'
import SettingsSheet from './SettingsSheet'
import { useTheme } from './theme'
import { useTimeZone } from './timezone'
import { dateBlock, formatDateRange, formatDay, formatTime, timeZoneLabel } from './format'
import { ChevronDownIcon, ChevronIcon, CloseIcon } from './icons'
import { ClassificationTable, Podium, StandingsTable, TeamDot } from './ResultsTables'
import SessionWeather from './SessionWeather'
import {
  awaitingResults,
  driverName,
  listedWeekends,
  locationLine,
  missingReason,
  parseResultsRoute,
  pickSession,
  resultsHash,
  resultsHref,
  sameRoute,
  seasonOptions,
  withStatuses
} from './resultsModel'

const FRESH_MS = 60 * 1000
const REFRESH_MS = 60 * 1000

// ---------- data ----------

// Answers kept for the visit, so going back to a season or a weekend is instant.
const answers = new Map()
const pending = new Map()

function request(url) {
  if (!pending.has(url)) {
    const promise = fetch(url)
      .then((response) => {
        if (response.status === 404) return { notFound: true }
        if (!response.ok) throw new Error(String(response.status))
        return response.json()
      })
      .then((data) => {
        answers.set(url, { data, at: Date.now() })
        return data
      })
      .finally(() => pending.delete(url))
    pending.set(url, promise)
  }
  return pending.get(url)
}

// { data, previous, error, retry } for one API address. data is null until that address has answered;
// previous holds the last address's answer meanwhile, so a switch does not flash an empty page.
// refreshMs asks again on a timer while the page is visible (a session running, a classification due).
function useApi(url, refreshMs = 0) {
  const [state, setState] = useState({ url: null, data: null, error: false })
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!url) return undefined
    let active = true
    const kept = answers.get(url)
    if (kept) setState({ url, data: kept.data, error: false })
    if (kept && tick === 0 && Date.now() - kept.at < FRESH_MS) return undefined
    request(url)
      .then((data) => {
        if (active) setState({ url, data, error: false })
      })
      .catch(() => {
        if (active) setState((current) => ({ url, data: current.url === url ? current.data : null, error: true }))
      })
    return () => {
      active = false
    }
  }, [url, tick])

  useEffect(() => {
    if (!url || !refreshMs) return undefined
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((value) => value + 1)
    }, refreshMs)
    return () => clearInterval(timer)
  }, [url, refreshMs])

  // Back on a tab left open for a while: ask again rather than show an old answer.
  useEffect(() => {
    if (!url) return undefined
    const onVisible = () => {
      const kept = answers.get(url)
      if (document.visibilityState === 'visible' && kept && Date.now() - kept.at >= FRESH_MS) setTick((value) => value + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [url])

  const retry = useCallback(() => setTick((value) => value + 1), [])
  const current = state.url === url
  return { data: current ? state.data : null, previous: current ? null : state.data, error: current && state.error, retry }
}

// ---------- small pieces ----------

function weekendRange(weekend, timeZone) {
  const end = weekend.end || weekend.sessions[weekend.sessions.length - 1]?.start || weekend.start
  return formatDateRange(weekend.start, end, timeZone)
}

function weekendMeta(weekend, timeZone) {
  return [`Round ${weekend.round}`, weekendRange(weekend, timeZone), weekend.sprint ? 'Sprint weekend' : null].filter(Boolean).join(' · ')
}

function sessionWhen(session, timeZone) {
  if (!session.timeKnown) return `${formatDay(session.start, timeZone)} · time to be confirmed`
  return `${formatDay(session.start, timeZone)} · ${formatTime(session.start, timeZone)} ${timeZoneLabel(timeZone, session.start)}`
}

// "Sat 5 Dec at 14:00 CET", or "Sat 5 Dec (time to be confirmed)", for sentences.
function sessionStart(session, timeZone) {
  if (!session.timeKnown) return `${formatDay(session.start, timeZone)} (time to be confirmed)`
  return `${formatDay(session.start, timeZone)} at ${formatTime(session.start, timeZone)} ${timeZoneLabel(timeZone, session.start)}`
}

// "FP1" on screen, "FP1, Practice 1" when read out: the code alone says little to a screen reader.
function SessionCode({ session }) {
  return (
    <>
      {session.code}
      {session.code !== session.name && <span className="sr-only">, {session.name}</span>}
    </>
  )
}

// A native select dressed as a field. shown, when given, is a short label for the closed select
// ("Round 12") while the list keeps the full option texts ("Round 12 · Dutch Grand Prix").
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
      {options.map(([optionValue, optionLabel]) => (
        <label key={optionValue} className="segment">
          <input type="radio" name={name} value={optionValue} checked={value === optionValue} onChange={() => onChange(optionValue)} />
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

// ---------- races view ----------

function FeaturedWeekend({ season, weekend, timeZone }) {
  const latest = weekend.latest
  const podiumSession = latest ? weekend.sessions.find((session) => session.key === latest.session) : null
  const live = weekend.sessions.find((session) => session.status === 'live')
  const next = weekend.sessions.find((session) => session.status === 'upcoming')
  const weekendHref = resultsHref({ season, weekend: weekend.key })

  return (
    <section className="featured featured--results" aria-labelledby="featured-title">
      <div className="featured-intro">
        <h2 id="featured-title" className="featured-title">
          <a href={weekendHref} data-nav>{weekend.name}</a>
        </h2>
        <p className="meta">{weekendMeta(weekend, timeZone)}</p>
        <p className="meta">{locationLine(weekend)}</p>
      </div>

      <div className="featured-result">
        {live && (
          <p className="status-line">
            <span className="chip chip--live"><span className="live-dot" aria-hidden="true" />Live now</span>
            <span className="status-session">{live.name}</span>
          </p>
        )}

        {podiumSession ? (
          <>
            <h3 className="podium-title">
              <span>{podiumSession.name}<span className="podium-when"> · {formatDay(podiumSession.start, timeZone)}</span></span>
              {podiumSession.provisional && <span className="tag">Provisional</span>}
            </h3>
            <Podium sessionKey={podiumSession.key} rows={latest.podium} />
          </>
        ) : (
          <p className="podium-empty">
            {live
              ? `The first classification of the weekend appears here soon after ${live.name} ends.`
              : next
                ? `No classification yet. ${next.name} starts ${sessionStart(next, timeZone)}.`
                : 'No classification has been published for this weekend yet.'}
          </p>
        )}

        <div className="featured-actions">
          <a className="button" href={podiumSession ? resultsHref({ season, weekend: weekend.key, session: podiumSession.key }) : weekendHref} data-nav>
            Full results
          </a>
          <nav className="session-links" aria-label={`Sessions of the ${weekend.name}`}>
            {weekend.sessions.map((session) => (
              <a
                key={session.key}
                className={`session-link ${session.available ? '' : 'session-link--empty'}`}
                href={resultsHref({ season, weekend: weekend.key, session: session.key })}
                data-nav
              >
                {session.status === 'live' && <span className="live-dot" aria-hidden="true" />}
                <SessionCode session={session} />
              </a>
            ))}
          </nav>
        </div>
      </div>

      <a className="featured-track-link" href={weekendHref} data-nav tabIndex={-1} aria-hidden="true">
        <TrackDrawing circuitId={weekend.circuitId} name={weekend.name} className="featured-track" drawIn />
      </a>
    </section>
  )
}

function WeekendRow({ season, weekend, timeZone }) {
  const end = weekend.end || weekend.start
  const block = dateBlock(weekend.start, end, timeZone)
  const latest = weekend.latest
  const latestSession = latest ? weekend.sessions.find((session) => session.key === latest.session) : null
  const live = weekend.sessions.some((session) => session.status === 'live')
  const spoken = latest
    ? `${latestSession?.name || 'Latest'}: ${latest.podium.map((row) => `${row.pos} ${driverName(row.driver)}`).join(', ')}`
    : 'No classification yet'

  return (
    <li>
      <a className="row result-row" href={resultsHref({ season, weekend: weekend.key })} data-nav>
        <span className="row-date" aria-hidden="true">
          <span className="row-month">{block.month}</span>
          <span className="row-days">{block.days}</span>
        </span>
        <span className="row-body">
          <h3 className="row-name">{weekend.name}</h3>
          <span className="row-meta result-meta">
            <span className="sr-only">{weekendRange(weekend, timeZone)} · </span>
            Round {weekend.round}
            {weekend.locality ? ` · ${weekend.locality}` : ''}
            {live && <span className="tag tag--live"><span className="live-dot" aria-hidden="true" />Live</span>}
            {weekend.sprint && <span className="tag">Sprint</span>}
            {latestSession?.provisional && <span className="tag">Provisional</span>}
          </span>
          {/* Last names where they fit, the three-letter codes in a narrow row. */}
          <span className="podium-line">
            <span className="sr-only">{spoken}</span>
            <span className="podium-line-items" aria-hidden="true">
              {latest && latest.session !== 'race' && <span className="podium-line-session">{latestSession?.code}</span>}
              {latest
                ? latest.podium.map((row) => (
                    <span className="podium-line-name" key={row.driver?.id || row.pos}>
                      <TeamDot team={row.team} />
                      <span className="podium-line-last">{row.driver?.last || row.driver?.code}</span>
                      <span className="podium-line-code">{row.driver?.code || row.driver?.last}</span>
                    </span>
                  ))
                : <span className="podium-line-none">No classification yet</span>}
            </span>
          </span>
        </span>
        <TrackDrawing circuitId={weekend.circuitId} name={weekend.name} className="row-track" strokeRatio={0.05} />
        <ChevronIcon className="row-chevron" size={18} />
      </a>
    </li>
  )
}

function RacesView({ season, payload, timeZone, isCurrentSeason }) {
  const weekends = payload.weekends
  const listed = listedWeekends(weekends)
  const [featured, ...earlier] = listed
  const toCome = weekends.length - listed.length

  if (weekends.length === 0) {
    return (
      <StatePanel title={`${season} results are still downloading`}>
        <p>The first download of every result since {payload.firstSeason} takes a few minutes. Check back shortly.</p>
      </StatePanel>
    )
  }

  if (!featured) {
    const first = weekends[0]
    const firstSession = first?.sessions[0]
    return (
      <StatePanel title={`The ${season} season has not started yet`}>
        <p>
          {firstSession
            ? `It opens with the ${first.name}: ${firstSession.name} on ${sessionStart(firstSession, timeZone)}.`
            : 'Results appear here after the first session.'}
        </p>
        <a className="button" href="/" data-nav>Open the calendar</a>
      </StatePanel>
    )
  }

  return (
    <>
      <FeaturedWeekend season={season} weekend={featured} timeZone={timeZone} />
      {earlier.length > 0 && (
        <section className="season" aria-labelledby="earlier-title">
          <h2 className="season-title" id="earlier-title">Earlier in {season}</h2>
          <ol className="season-list">
            {earlier.map((weekend) => <WeekendRow key={weekend.round} season={season} weekend={weekend} timeZone={timeZone} />)}
          </ol>
        </section>
      )}
      {isCurrentSeason && toCome > 0 && (
        <p className="season-more">
          {toCome === 1 ? 'One more Grand Prix' : `${toCome} more Grand Prix`} to come in {season}. <a href="/" data-nav>See them in the calendar</a>.
        </p>
      )}
    </>
  )
}

// ---------- standings view ----------

function StandingsView({ season, data, onRound, isPastSeason }) {
  const [table, setTable] = useState('drivers')

  if (data.rounds.length === 0) {
    return isPastSeason ? (
      <StatePanel title={`The ${season} standings are still downloading`}>
        <p>Every standing since the first season with results is downloaded in the background. Check back in a few minutes.</p>
      </StatePanel>
    ) : (
      <StatePanel title={`No standings for ${season} yet`}>
        <p>The championship table appears here once the first race of the season has a classification.</p>
      </StatePanel>
    )
  }

  const roundInfo = data.rounds.find((item) => item.round === data.round)
  const name = roundInfo?.name || `Round ${data.round}`
  const after = data.final
    ? `Final standings, after the ${name}, the last of ${data.totalRounds} rounds.`
    : `After the ${name}, round ${data.round} of ${data.totalRounds}.`

  return (
    <div className="standings">
      <div className="standings-controls">
        <SelectField label="Standings after" value={data.round} shown={`Round ${data.round}`} onChange={(value) => onRound(Number(value))} className="picker--round">
          {[...data.rounds].reverse().map((item) => (
            <option key={item.round} value={item.round}>Round {item.round} · {item.name}</option>
          ))}
        </SelectField>
        <Segmented
          name="standings-table"
          label="Championship"
          value={table}
          options={[['drivers', 'Drivers'], ['teams', 'Teams']]}
          onChange={setTable}
          className="standings-switch"
        />
      </div>
      <p className="standings-meta">{after}</p>

      <div className={`standings-grid standings-grid--${table}`}>
        <section className="standings-block standings-block--drivers" aria-labelledby="standings-drivers">
          <h2 className="standings-title" id="standings-drivers">Drivers</h2>
          <StandingsTable kind="drivers" rows={data.drivers} caption={`Drivers' championship after round ${data.round}, ${name} ${season}`} />
        </section>
        <section className="standings-block standings-block--teams" aria-labelledby="standings-teams">
          <h2 className="standings-title" id="standings-teams">Teams</h2>
          <StandingsTable kind="constructors" rows={data.constructors} caption={`Teams' championship after round ${data.round}, ${name} ${season}`} />
        </section>
      </div>
    </div>
  )
}

// ---------- weekend sheet ----------

function SessionTabs({ sessions, selected, onSelect, panelId }) {
  const refs = useRef(new Map())
  const move = (event, index) => {
    const steps = { ArrowRight: 1, ArrowLeft: -1 }
    let target = null
    if (event.key in steps) target = (index + steps[event.key] + sessions.length) % sessions.length
    if (event.key === 'Home') target = 0
    if (event.key === 'End') target = sessions.length - 1
    if (target === null) return
    event.preventDefault()
    onSelect(sessions[target].key)
    refs.current.get(sessions[target].key)?.focus()
  }

  return (
    <div className="session-tabs-bar">
      <div className={`session-tabs segmented segmented--${sessions.length}`} role="tablist" aria-label="Sessions">
        {sessions.map((session, index) => {
          const current = session.key === selected
          return (
            <button
              key={session.key}
              ref={(node) => (node ? refs.current.set(session.key, node) : refs.current.delete(session.key))}
              type="button"
              role="tab"
              id={`${panelId}-${session.key}`}
              className={`session-tab ${session.available ? '' : 'session-tab--empty'}`}
              aria-selected={current}
              aria-controls={panelId}
              tabIndex={current ? 0 : -1}
              onClick={() => onSelect(session.key)}
              onKeyDown={(event) => move(event, index)}
            >
              {session.status === 'live' && <span className="live-dot" aria-hidden="true" />}
              <SessionCode session={session} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

function SessionNote({ session, nowMs, timeZone }) {
  const reason = missingReason(session, nowMs)
  const messages = {
    upcoming: `${session.name} starts ${sessionStart(session, timeZone)}. Its classification appears here soon after it ends.`,
    live: `${session.name} is running now. Its classification appears here soon after it ends.`,
    pending: `${session.name} has ended. Its classification is on its way and usually appears within an hour.`,
    missing: `No classification is available for ${session.name}. The session may have been cancelled or not timed.`
  }
  return <p className="session-empty">{messages[reason]}</p>
}

function ResultsSheet({ season, summary, answer, sessionKey, onSession, onClose, nowMs, timeZone }) {
  const weekend = answer.data && !answer.data.notFound ? answer.data : null
  const info = weekend || summary
  const sessions = useMemo(() => (info ? withStatuses([info], nowMs)[0].sessions : []), [info, nowMs])
  const selected = pickSession(sessions, sessionKey)
  const loaded = weekend?.sessions.find((session) => session.key === selected?.key)
  const rows = loaded?.rows || null
  const hasRace = sessions.some((session) => session.key === 'race' && session.available)
  const panelId = 'results-panel'

  return (
    <div className="sheet-inner">
      <div className="sheet-head">
        <div>
          <h2 id="results-sheet-title" className="sheet-title" tabIndex={-1} data-autofocus>{info?.name || 'Results'}</h2>
          {info && <p className="meta">{weekendMeta(info, timeZone)}</p>}
          {info && <p className="meta">{locationLine(info)}</p>}
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <div className="sheet-body results-sheet-body">
        {selected && <SessionTabs sessions={sessions} selected={selected.key} onSelect={onSession} panelId={panelId} />}

        {selected ? (
          <div className="session-panel" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-${selected.key}`}>
            <div className="session-head">
              <h3 className="session-title">{selected.name}</h3>
              <p className="meta">{sessionWhen(selected, timeZone)}</p>
            </div>
            <SessionWeather weather={loaded?.weather} />
            {selected.provisional && (
              <p className="session-note">
                <span className="tag">Provisional</span>
                Order from live timing. The official classification replaces it once it is published.
              </p>
            )}
            {answer.error && !weekend ? (
              <div className="session-error" role="alert">
                <p>The classification could not load. Check your connection and try again.</p>
                <button type="button" className="button button--small" onClick={answer.retry}>Try again</button>
              </div>
            ) : !weekend ? (
              <div className="table-skeleton" aria-hidden="true">
                {Array.from({ length: 8 }, (_, index) => <span key={index} />)}
              </div>
            ) : rows && rows.length > 0 ? (
              <ClassificationTable session={selected} rows={rows} caption={`${selected.name} classification, ${info.name} ${season}`} />
            ) : (
              <SessionNote session={selected} nowMs={nowMs} timeZone={timeZone} />
            )}
          </div>
        ) : (
          !answer.error && <div className="table-skeleton" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <span key={index} />)}</div>
        )}

        {hasRace && info && (
          <a className="sheet-link" href={resultsHref({ season, view: 'standings', round: info.round })} data-nav>
            <span>
              <span className="sheet-link-title">Standings after round {info.round}</span>
              <span className="sheet-link-meta">The drivers' and teams' championship after the {info.name}</span>
            </span>
            <ChevronIcon size={18} />
          </a>
        )}
      </div>
    </div>
  )
}

// ---------- page ----------

export default function Results() {
  const { preference, resolved, setPreference } = useTheme()
  const [timeZone, changeTimeZone] = useTimeZone()
  const [route, setRoute] = useState(() => parseResultsRoute(window.location.hash))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const landedOnWeekendRef = useRef(Boolean(parseResultsRoute(window.location.hash).weekend))
  const lastSheetRef = useRef(null)

  useEffect(() => {
    document.body.classList.add('cal-body')
    return () => document.body.classList.remove('cal-body')
  }, [])

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    // A link (hashchange), or back and forward (popstate: no hashchange comes when the two entries differ in more
    // than the fragment, such as a ?query on the address the visitor arrived at).
    const onRouteChange = () => {
      // Only #/… addresses are routes; the skip link's #results-main is not.
      const { hash } = window.location
      if (hash && !hash.startsWith('#/')) return
      if ('scrollRestoration' in history) history.scrollRestoration = 'auto'
      const next = parseResultsRoute(hash)
      setRoute((current) => (sameRoute(current, next) ? current : next))
    }
    // Opening a weekend adds its #/ entry on top of this one: hold this one's scroll for the way back (Sheet.jsx).
    // Capture phase, so it runs before navigation.js adds the entry.
    const onClick = (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (event.target.closest?.('a[href^="/results#/"]')) holdScroll()
    }
    window.addEventListener('hashchange', onRouteChange)
    window.addEventListener('popstate', onRouteChange)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('hashchange', onRouteChange)
      window.removeEventListener('popstate', onRouteChange)
      document.removeEventListener('click', onClick, true)
    }
  }, [])

  // Season, view and round are filters: they replace the address rather than add to the history.
  const replaceRoute = useCallback((next) => {
    const hash = resultsHash(next)
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
    setRoute(parseResultsRoute(hash))
  }, [])

  // The season list: newest first, refreshed every minute while a session runs or a classification is due.
  const [seasonRefresh, setSeasonRefresh] = useState(0)
  const seasonAnswer = useApi(route.season ? `/api/results/${route.season}` : '/api/results', seasonRefresh)
  const seasonPayload = seasonAnswer.data && !seasonAnswer.data.notFound ? seasonAnswer.data : seasonAnswer.previous
  const season = route.season || seasonPayload?.season || null
  // A season the server does not know (a mistyped link) falls back to the newest one.
  const seasonMissing = Boolean(seasonAnswer.data?.notFound)
  useEffect(() => {
    if (seasonMissing) replaceRoute({})
  }, [seasonMissing, replaceRoute])
  const weekends = useMemo(() => withStatuses(seasonPayload?.weekends, nowMs), [seasonPayload, nowMs])
  const waiting = weekends.some((weekend) => awaitingResults(weekend.sessions, nowMs))
  useEffect(() => setSeasonRefresh(waiting ? REFRESH_MS : 0), [waiting])

  const standingsAnswer = useApi(route.view === 'standings' && season ? `/api/standings/${season}${route.round ? `?round=${route.round}` : ''}` : null)
  const standings = standingsAnswer.data || standingsAnswer.previous

  const weekendUrl = route.season && route.weekend ? `/api/results/${route.season}/${route.weekend}` : null
  const [weekendRefresh, setWeekendRefresh] = useState(0)
  const weekendAnswer = useApi(weekendUrl, weekendRefresh)
  const summary = weekends.find((weekend) => weekend.key === route.weekend || String(weekend.round) === route.weekend) || null
  // Opened straight from a link the season list may not be in yet: the weekend's own answer says the same.
  const openWeekend = weekendAnswer.data && !weekendAnswer.data.notFound ? withStatuses([weekendAnswer.data], nowMs)[0] : summary
  const weekendWaiting = openWeekend ? awaitingResults(openWeekend.sessions, nowMs) : false
  useEffect(() => setWeekendRefresh(weekendWaiting ? REFRESH_MS : 0), [weekendWaiting])

  // A link to a weekend that does not exist falls back to its season.
  const notFound = Boolean(weekendAnswer.data?.notFound)
  useEffect(() => {
    if (notFound) replaceRoute({ season: route.season })
  }, [notFound, route.season, replaceRoute])

  const sheetOpen = Boolean(weekendUrl) && !notFound
  const sheetProps = sheetOpen
    ? { season: route.season, summary, answer: weekendAnswer, sessionKey: route.session }
    : lastSheetRef.current
  if (sheetOpen) lastSheetRef.current = sheetProps

  const closeWeekend = () => {
    if (landedOnWeekendRef.current) {
      // Opened straight from a link (Discord, the calendar): stay on the page instead of going back out of it.
      landedOnWeekendRef.current = false
      replaceRoute({ season: route.season })
    } else {
      window.history.back()
    }
  }

  const options = seasonOptions(seasonPayload?.seasons, seasonPayload?.firstSeason, season)
  const currentYear = new Date(nowMs).getUTCFullYear()
  const noResultsAtAll = seasonAnswer.data && !seasonAnswer.data.notFound && seasonAnswer.data.season === null
  const loading = !seasonPayload && !seasonAnswer.error
  const updatedAt = seasonPayload?.updatedAt

  return (
    <div className="cal results">
      <a className="skip-link" href="#results-main">Skip to results</a>
      <SiteHeader
        page="results"
        resolvedTheme={resolved}
        onToggleTheme={() => setPreference(resolved === 'dark' ? 'light' : 'dark')}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main id="results-main" className="cal-main results-main" aria-busy={loading}>
        <h1 className="sr-only">Results</h1>

        {season && options.length > 0 && (
          <div className="results-controls">
            <SelectField label="Season" value={season} onChange={(value) => replaceRoute({ season: Number(value), view: route.view })} className="picker--season">
              {options.map((year) => <option key={year} value={year}>{year}</option>)}
            </SelectField>
            <Segmented
              name="results-view"
              label="View"
              value={route.view}
              options={[['races', 'Races'], ['standings', 'Standings']]}
              onChange={(view) => replaceRoute({ season, view })}
              className="view-switch"
            />
          </div>
        )}

        {seasonAnswer.error && !seasonPayload && (
          <StatePanel
            title="Results could not load"
            action={<button type="button" className="button" onClick={seasonAnswer.retry}>Try again</button>}
          >
            <p>The server did not answer. Check your connection and try again.</p>
          </StatePanel>
        )}

        {loading && (
          <div className="skeleton" aria-hidden="true">
            <div className="skeleton-control" />
            <div className="skeleton-card skeleton-card--results" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        )}
        {loading && <p className="sr-only" role="status">Loading results</p>}

        {noResultsAtAll && (
          <StatePanel title="Results are on their way">
            <p>This site downloads every classification and standing since {seasonAnswer.data.firstSeason} in the background. The first ones appear within a few minutes.</p>
          </StatePanel>
        )}

        {seasonPayload && season && route.view === 'races' && (
          <RacesView season={season} payload={{ ...seasonPayload, weekends }} timeZone={timeZone} isCurrentSeason={season >= currentYear} />
        )}

        {season && route.view === 'standings' && (
          standingsAnswer.error && !standings ? (
            <StatePanel title="Standings could not load" action={<button type="button" className="button" onClick={standingsAnswer.retry}>Try again</button>}>
              <p>The server did not answer. Check your connection and try again.</p>
            </StatePanel>
          ) : standings ? (
            <StandingsView season={season} data={standings} isPastSeason={season < currentYear} onRound={(round) => replaceRoute({ season, view: 'standings', round })} />
          ) : (
            <div className="skeleton" aria-hidden="true">
              <div className="skeleton-control" />
              <div className="skeleton-card" />
            </div>
          )
        )}
      </main>

      <footer className="cal-footer">
        <p>
          Classifications and standings from <a href="https://jolpi.ca" target="_blank" rel="noreferrer">Jolpica F1</a> and{' '}
          <a href="https://openf1.org" target="_blank" rel="noreferrer">OpenF1</a>
          {updatedAt ? `, last updated ${formatDay(updatedAt, timeZone)} at ${formatTime(updatedAt, timeZone)} ${timeZoneLabel(timeZone, updatedAt)}` : ''}.
        </p>
        <p><a href="/discord">Session reminders on Discord</a></p>
        <BuildInfo timeZone={timeZone} />
      </footer>

      {/* The weekend's address is its history entry: back closes it through the hash route. */}
      <Sheet open={sheetOpen} onClose={closeWeekend} labelledBy="results-sheet-title" className="sheet--results" ownHistory={false}>
        {sheetProps && (
          <ResultsSheet
            {...sheetProps}
            onSession={(key) => replaceRoute({ season: sheetProps.season, weekend: route.weekend, session: key })}
            onClose={closeWeekend}
            nowMs={nowMs}
            timeZone={timeZone}
          />
        )}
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
