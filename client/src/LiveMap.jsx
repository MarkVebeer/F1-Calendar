import { useEffect, useMemo, useRef, useState } from 'react'
import { estimatedProgress, fitPath, lapAhead, pathPoint, rotatePoint } from './liveModel'
import { F1TV_STATUS } from './F1tvConnect'
import { POSITION_DELAY_MS } from './f1tvFeed'

const POSITION_DELAY_SECONDS = POSITION_DELAY_MS / 1000
const MAP_WIDTH = 1000
const MAP_PADDING = 40
// Cars a timing point has not reached for this many laps (stopped, or in the garage) leave the map.
const LOST_LAPS = 2.5
// Near the right edge a car's name goes on its left, so it stays inside the map.
const FLIP_FROM = MAP_WIDTH - 170
// A displayed car further than this share of the lap from its estimate jumps there instead of gliding.
const SNAP = 0.06

// The circuit's path, fetched once per circuit; null while loading or when there is none.
function useTrackPath(circuitKey) {
  const [track, setTrack] = useState(null)
  useEffect(() => {
    setTrack(null)
    if (!circuitKey) return undefined
    let cancelled = false
    fetch(`/api/live/track/${encodeURIComponent(circuitKey)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && data?.points?.length > 10) setTrack(data)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [circuitKey])
  return track
}

const teamColour = (car) => (/^[0-9a-f]{6}$/i.test(car?.colour || '') ? `#${car.colour}` : 'var(--text-3)')

// The map: the circuit drawn from a reference lap, with every car on track.
// Without F1 TV, cars are placed from the timing: the server works out from when each car passed the timing
// points where it should be, and the page says, in words right above the map, that these are estimates.
// With the visitor's own F1 TV connected and sending positions (f1tv.positionsRef), the cars are where
// Formula 1 says they are, played a moment behind.
export default function LiveMap({ view, clockOffsetMs, delayMs = 0, f1tv, onConnect }) {
  const map = view.map
  const track = useTrackPath(map?.mapped ? map.circuitKey : null)
  const fitted = useMemo(() => (track ? fitPath(track.points, MAP_WIDTH, MAP_PADDING) : null), [track])
  const path = useMemo(() => (fitted ? `M${fitted.points.map(([x, y]) => `${x} ${y}`).join('L')}Z` : null), [fitted])

  const running = view.status === 'running' || view.status === 'suspended'
  const real = f1tv?.status === 'receiving'
  const nowMs = Date.now() + clockOffsetMs
  const onTrack = []
  const inPits = []
  for (const number of view.order) {
    const car = view.cars[number]
    const estimate = map?.cars?.[number]
    if (!car || (!estimate && !real) || car.retired || car.stopped) continue
    if (!estimate) {
      if (car.inPit) inPits.push(car)
      else onTrack.push(car)
      continue
    }
    if (estimate.pit || car.inPit) inPits.push(car)
    else if (real || nowMs - estimate.at < estimate.lapMs * LOST_LAPS) onTrack.push(car)
  }
  // The leader is drawn last, on top.
  const drawn = running ? [...onTrack].reverse() : []

  // The page moves the cars itself, every frame (once a second with reduced motion), without React.
  const latest = useRef({})
  latest.current = { cars: map?.cars || {}, offset: clockOffsetMs, delay: delayMs, real: real ? f1tv.positionsRef : null }
  const marks = useRef({})
  const shown = useRef({})
  useEffect(() => {
    if (!fitted) return undefined
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const rotation = track?.rotation || 0
    const place = (mark, x, y) => {
      mark.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
      const flipped = x > FLIP_FROM
      if (mark.classList.contains('is-flipped') !== flipped) mark.classList.toggle('is-flipped', flipped)
    }
    let frame = null
    let last = performance.now()
    const draw = (time) => {
      const step = time - last
      last = time
      const serverNow = Date.now() + latest.current.offset
      const realCars = latest.current.real?.current.at(Date.now() - latest.current.delay) || null
      for (const [number, mark] of Object.entries(marks.current)) {
        if (!mark) continue
        if (realCars) {
          // Formula 1's own position, turned like the path; a car it has no position for is hidden.
          const position = realCars[number]
          mark.style.visibility = position ? '' : 'hidden'
          if (!position) continue
          const [x, y] = fitted.project(rotatePoint(position, rotation))
          place(mark, x, y)
          delete shown.current[number]
          continue
        }
        mark.style.visibility = ''
        const car = latest.current.cars[number]
        if (!car) continue
        const target = estimatedProgress(car, serverNow)
        let p = shown.current[number]
        if (p === undefined || reduced) {
          p = target
        } else {
          let gap = lapAhead(p, target)
          if (gap > 0.5) gap -= 1
          p = Math.abs(gap) > SNAP ? target : lapAhead(0, p + gap * Math.min(1, step / 300))
        }
        shown.current[number] = p
        const [x, y] = pathPoint(fitted.points, p)
        place(mark, x, y)
      }
      frame = reduced ? setTimeout(() => draw(performance.now()), 1000) : requestAnimationFrame(draw)
    }
    draw(last)
    return () => (reduced ? clearTimeout(frame) : cancelAnimationFrame(frame))
  }, [fitted, track])

  if (!map?.mapped || !fitted) return null
  const [startX, startY] = fitted.points[0]
  const [nextX, nextY] = fitted.points[1]
  // The start/finish line, across the track at the first point.
  const angle = (Math.atan2(nextY - startY, nextX - startX) * 180) / Math.PI

  return (
    <section className="live-section" aria-labelledby="live-map-title">
      <div className="live-map-head">
        <h2 id="live-map-title" className="live-section-title">Track map</h2>
        {real ? <span className="chip chip--live">F1 TV</span> : <span className="chip chip--tbc">Estimated</span>}
      </div>
      {real ? (
        <p className="live-map-note">
          <strong>Car positions from your F1 TV,</strong> sent by Formula 1 straight to this browser and shown about
          {' '}{POSITION_DELAY_SECONDS} seconds behind, so they move smoothly.
        </p>
      ) : (
        <p className="live-map-note">
          <strong>Estimated positions, not live car positions.</strong> This site’s server works them out from the
          timing data, so cars can be a few hundred metres off, most of all between timing points and behind the
          Safety Car.{' '}
          {f1tv?.status ? (
            <>
              F1 TV: {F1TV_STATUS[f1tv.status]}
              {f1tv.status === 'rejected' && (
                <>{' '}<button type="button" className="text-button live-map-connect" onClick={onConnect}>Connect again</button></>
              )}
            </>
          ) : (
            <>
              Real car positions need your own F1 TV account, and none is connected in this browser.{' '}
              <button type="button" className="text-button live-map-connect" onClick={onConnect}>Connect F1 TV</button>
            </>
          )}
        </p>
      )}
      <figure className="live-map">
        <svg
          viewBox={`0 0 ${fitted.width} ${fitted.height}`}
          role="img"
          aria-label={`Map of ${track.name} with estimated car positions. The timing table has the running order.`}
        >
          <path className="live-map-track" d={path} />
          <path className="live-map-line" d="M0 -22V22" transform={`translate(${startX} ${startY}) rotate(${angle})`} />
          {drawn.map((car) => (
            <g
              key={car.number}
              className="live-map-car"
              ref={(element) => {
                if (element) marks.current[car.number] = element
                else delete marks.current[car.number]
              }}
              style={{ '--team': teamColour(car) }}
            >
              <title>{`P${car.position} ${car.first || ''} ${car.last || car.code}${real ? '' : ', estimated position'}`}</title>
              <circle r="13" />
              <text x="20" y="1">{car.code}</text>
            </g>
          ))}
        </svg>
        <figcaption className="live-map-caption">
          {!running && <span>Cars appear on the map while the session runs.</span>}
          {running && inPits.length > 0 && (
            <span>
              In the pits: {inPits.map((car) => car.code).join(', ')}
            </span>
          )}
        </figcaption>
      </figure>
    </section>
  )
}
