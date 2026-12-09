import { useEffect, useMemo, useRef, useState } from 'react'
import { estimatedProgress, fitPath, lapAhead, pathPoint } from './liveModel'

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

// The estimated map: the circuit drawn from a reference lap, and every car on track placed from the timing.
// Positions are worked out by the server from when each car passed the timing points; they are said to be
// estimates, in words, right above the map.
export default function LiveMap({ view, clockOffsetMs }) {
  const map = view.map
  const track = useTrackPath(map?.mapped ? map.circuitKey : null)
  const fitted = useMemo(() => (track ? fitPath(track.points, MAP_WIDTH, MAP_PADDING) : null), [track])
  const path = useMemo(() => (fitted ? `M${fitted.points.map(([x, y]) => `${x} ${y}`).join('L')}Z` : null), [fitted])

  const running = view.status === 'running' || view.status === 'suspended'
  const nowMs = Date.now() + clockOffsetMs
  const onTrack = []
  const inPits = []
  for (const number of view.order) {
    const car = view.cars[number]
    const estimate = map?.cars?.[number]
    if (!car || !estimate || car.retired || car.stopped) continue
    if (estimate.pit || car.inPit) inPits.push(car)
    else if (nowMs - estimate.at < estimate.lapMs * LOST_LAPS) onTrack.push(car)
  }
  // The leader is drawn last, on top.
  const drawn = running ? [...onTrack].reverse() : []

  // The page moves the cars itself, every frame (once a second with reduced motion), without React.
  const latest = useRef({})
  latest.current = { cars: map?.cars || {}, offset: clockOffsetMs }
  const marks = useRef({})
  const shown = useRef({})
  useEffect(() => {
    if (!fitted) return undefined
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = null
    let last = performance.now()
    const draw = (time) => {
      const step = time - last
      last = time
      const serverNow = Date.now() + latest.current.offset
      for (const [number, mark] of Object.entries(marks.current)) {
        const car = latest.current.cars[number]
        if (!mark || !car) continue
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
        mark.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
        const flipped = x > FLIP_FROM
        if (mark.classList.contains('is-flipped') !== flipped) mark.classList.toggle('is-flipped', flipped)
      }
      frame = reduced ? setTimeout(() => draw(performance.now()), 1000) : requestAnimationFrame(draw)
    }
    draw(last)
    return () => (reduced ? clearTimeout(frame) : cancelAnimationFrame(frame))
  }, [fitted])

  if (!map?.mapped || !fitted) return null
  const [startX, startY] = fitted.points[0]
  const [nextX, nextY] = fitted.points[1]
  // The start/finish line, across the track at the first point.
  const angle = (Math.atan2(nextY - startY, nextX - startX) * 180) / Math.PI

  return (
    <section className="live-section" aria-labelledby="live-map-title">
      <div className="live-map-head">
        <h2 id="live-map-title" className="live-section-title">Track map</h2>
        <span className="chip chip--tbc">Estimated</span>
      </div>
      <p className="live-map-note">
        <strong>Estimated positions, not live car positions.</strong> This site’s server works them out from the
        timing data, so cars can be a few hundred metres off, most of all between timing points and behind the
        Safety Car. Real car positions need your own F1 TV account, and none is connected in this browser.
      </p>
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
              <title>{`P${car.position} ${car.first || ''} ${car.last || car.code}, estimated position`}</title>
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
