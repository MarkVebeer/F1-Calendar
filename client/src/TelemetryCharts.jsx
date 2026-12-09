import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { rotatePoint } from './liveModel'

// The telemetry page's charts, drawn as inline SVG at the width they are given (so lines stay 2px).
// One chart form does most of the work (XYChart: lines, steps or dots over a shared x axis, with a crosshair
// that reads every series at once); lanes show on/off channels (brake, DRS); the track map paints the circuit
// by who was fastest where; the stint chart shows tyres; the heat table shows a season's pace.
//
// Series colours are the page's three validated slots (--series-1 to --series-3, set per theme in
// telemetry.css); everything else is grey. A team's colour stays its 8px dot beside a name, never a line.

export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)']
export const MUTED = 'var(--chart-muted)'

export function useWidth(fallback = 640) {
  const ref = useRef(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const update = () => {
      const next = Math.round(element.getBoundingClientRect().width)
      if (next > 0) setWidth(next)
    }
    update()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

// Round tick values across [min, max], about `count` of them.
export function niceTicks(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return Number.isFinite(min) ? [min] : []
  const span = max - min
  const power = 10 ** Math.floor(Math.log10(span / count))
  const step = [1, 2, 2.5, 5, 10, 20].map((factor) => factor * power).find((candidate) => span / candidate <= count) || power * 20
  const ticks = []
  for (let value = Math.ceil(min / step) * step; value <= max + step * 1e-9; value += step) ticks.push(Number(value.toFixed(10)))
  return ticks
}

// The y of a series at x: straight lines between points, or the last point for steps. null outside it.
export function yAt(points, x, step = false) {
  if (!points.length || x < points[0][0] || x > points[points.length - 1][0]) return null
  let low = 0
  let high = points.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (points[middle][0] <= x) low = middle
    else high = middle
  }
  const [x1, y1] = points[low]
  const [x2, y2] = points[high]
  if (y1 === null || y2 === null) return null
  if (step || x2 === x1) return x >= x2 ? y2 : y1
  return y1 + ((y2 - y1) * (x - x1)) / (x2 - x1)
}

function linePath(points, toX, toY, step) {
  let path = ''
  let open = false
  let lastY = null
  for (const [x, y] of points) {
    if (y === null || !Number.isFinite(y)) {
      open = false
      continue
    }
    const px = toX(x).toFixed(1)
    const py = toY(y).toFixed(1)
    if (!open) path += `M${px} ${py}`
    else if (step) path += `H${px}${lastY !== py ? `V${py}` : ''}`
    else path += `L${px} ${py}`
    open = true
    lastY = py
  }
  return path
}

// Only the points inside the x domain, with one either side so lines run to the edges.
function visible(points, [from, to]) {
  if (!points.length || (points[0][0] >= from && points[points.length - 1][0] <= to)) return points
  let first = 0
  while (first < points.length - 1 && points[first + 1][0] < from) first += 1
  let last = points.length - 1
  while (last > 0 && points[last - 1][0] > to) last -= 1
  return points.slice(first, last + 1)
}

// Labels along the top, skipping any that would touch the one before.
function spacedLabels(labels, toX, gap = 16) {
  let lastX = -Infinity
  return labels
    .map((label) => ({ ...label, px: toX(label.x) }))
    .filter((label) => {
      if (label.px - lastX < gap) return false
      lastX = label.px
      return true
    })
}

export const CHART_MARGIN = { left: 48, right: 14 }

// series: [{ id, label, colour, points: [[x, y]], step, muted, dots, width, dash }]
// bands: [{ from, to, label }] shaded spans (Safety Car laps); markers: [x] hairlines (corners);
// topLabels: [{ x, text }] along the top. cursor: the shared x, onCursor(x | null) sets it.
// tooltip(x) -> { title, rows: [{ key, label, value, colour }] }. onZoom([from, to]) after a mouse drag.
export function XYChart({
  title,
  note,
  height = 160,
  xDomain,
  yDomain,
  invertY = false,
  xTicks,
  yTicks,
  xFormat = (value) => String(value),
  yFormat = (value) => String(value),
  showXAxis = true,
  series = [],
  bands = [],
  markers = [],
  topLabels = [],
  baseline = null,
  cursor = null,
  onCursor,
  snap,
  keyStep,
  tooltip,
  onZoom,
  label,
  margin: marginIn,
  className = ''
}) {
  const [ref, width] = useWidth()
  const clipId = useId().replace(/:/g, '')
  const [drag, setDrag] = useState(null)
  const margin = { top: topLabels.length ? 22 : 10, bottom: showXAxis ? 26 : 8, ...CHART_MARGIN, ...marginIn }
  const innerWidth = Math.max(10, width - margin.left - margin.right)
  const innerHeight = Math.max(10, height - margin.top - margin.bottom)
  const [x0, x1] = xDomain
  const [y0, y1] = yDomain
  const toX = (value) => margin.left + ((value - x0) / (x1 - x0 || 1)) * innerWidth
  const toY = (value) => {
    const share = (value - y0) / (y1 - y0 || 1)
    return invertY ? margin.top + share * innerHeight : margin.top + innerHeight - share * innerHeight
  }
  const fromPixel = (px) => x0 + ((px - margin.left) / innerWidth) * (x1 - x0)

  const ticksY = yTicks || niceTicks(y0, y1, Math.max(2, Math.round(innerHeight / 40)))
  const ticksX = xTicks || niceTicks(x0, x1, Math.max(2, Math.round(innerWidth / 90)))
  const ordered = [...series.filter((item) => item.muted), ...series.filter((item) => !item.muted)]

  const pointerX = (event) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.min(margin.left + innerWidth, Math.max(margin.left, event.clientX - box.left))
  }
  const setCursorFrom = (px) => {
    if (!onCursor) return
    const value = fromPixel(px)
    onCursor(snap ? snap(value) : value)
  }
  const onPointerDown = (event) => {
    if (event.pointerType === 'mouse' && event.button === 0 && onZoom) setDrag({ from: pointerX(event), to: pointerX(event) })
    setCursorFrom(pointerX(event))
  }
  const onPointerMove = (event) => {
    const px = pointerX(event)
    if (drag) setDrag({ ...drag, to: px })
    setCursorFrom(px)
  }
  const onPointerUp = () => {
    if (drag && Math.abs(drag.to - drag.from) > 8 && onZoom) {
      const a = fromPixel(Math.min(drag.from, drag.to))
      const b = fromPixel(Math.max(drag.from, drag.to))
      onZoom([a, b])
    }
    setDrag(null)
  }
  const onPointerLeave = (event) => {
    if (event.pointerType === 'mouse' && onCursor) onCursor(null)
    setDrag(null)
  }
  const onKeyDown = (event) => {
    if (!onCursor) return
    const step = keyStep || (x1 - x0) / 50
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const from = cursor ?? (event.key === 'ArrowRight' ? x0 - step : x1 + step)
      const next = Math.min(x1, Math.max(x0, from + (event.key === 'ArrowRight' ? step : -step)))
      onCursor(snap ? snap(next) : next)
    } else if (event.key === 'Escape') onCursor(null)
  }

  const cursorInside = cursor !== null && cursor >= x0 && cursor <= x1
  const tip = cursorInside && tooltip ? tooltip(cursor) : null
  const cursorPx = cursorInside ? toX(cursor) : null

  return (
    <figure className={`tm-chart ${className}`}>
      {(title || note) && (
        <figcaption className="tm-chart-head">
          {title && <span className="tm-chart-title">{title}</span>}
          {note && <span className="tm-chart-note">{note}</span>}
        </figcaption>
      )}
      <div className="tm-chart-body" ref={ref}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={label || title}
          tabIndex={onCursor ? 0 : undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={onPointerLeave}
          onKeyDown={onKeyDown}
          className={onCursor ? 'tm-svg tm-svg--live' : 'tm-svg'}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={margin.left} y={margin.top - 4} width={innerWidth} height={innerHeight + 8} />
            </clipPath>
          </defs>

          {bands.map((band) => {
            const left = Math.max(margin.left, toX(band.from))
            const right = Math.min(margin.left + innerWidth, toX(band.to))
            if (right <= left) return null
            return (
              <g key={`${band.from}-${band.to}`} className="tm-band">
                <rect x={left} y={margin.top} width={right - left} height={innerHeight} />
                {band.label && right - left > 18 && <text x={(left + right) / 2} y={margin.top + 11} textAnchor="middle">{band.label}</text>}
              </g>
            )
          })}

          {ticksY.map((tick) => (
            <g key={tick} className="tm-grid">
              <line x1={margin.left} x2={margin.left + innerWidth} y1={toY(tick)} y2={toY(tick)} />
              <text x={margin.left - 8} y={toY(tick)} dy="0.32em" textAnchor="end">{yFormat(tick)}</text>
            </g>
          ))}
          {baseline !== null && baseline >= Math.min(y0, y1) && baseline <= Math.max(y0, y1) && (
            <line className="tm-baseline" x1={margin.left} x2={margin.left + innerWidth} y1={toY(baseline)} y2={toY(baseline)} />
          )}
          {markers.map((value) => (value >= x0 && value <= x1 ? <line key={value} className="tm-marker" x1={toX(value)} x2={toX(value)} y1={margin.top} y2={margin.top + innerHeight} /> : null))}
          {spacedLabels(topLabels.filter((item) => item.x >= x0 && item.x <= x1), toX).map((item) => (
            <text key={`${item.x}-${item.text}`} className="tm-top-label" x={item.px} y={margin.top - 8} textAnchor="middle">{item.text}</text>
          ))}
          {showXAxis && ticksX.map((tick) => (
            <text key={tick} className="tm-x-tick" x={toX(tick)} y={height - 8} textAnchor="middle">{xFormat(tick)}</text>
          ))}

          <g clipPath={`url(#${clipId})`}>
            {ordered.map((item) => {
              const points = visible(item.points, xDomain)
              if (item.dots) {
                return (
                  <g key={item.id} className={item.muted ? 'tm-dots tm-dots--muted' : 'tm-dots'} style={{ '--c': item.colour }}>
                    {points.map(([x, y]) => (y === null ? null : <circle key={`${x}-${y}`} cx={toX(x)} cy={toY(y)} r={item.muted ? 2.5 : 3.5} />))}
                  </g>
                )
              }
              return (
                <path
                  key={item.id}
                  className={item.muted ? 'tm-line tm-line--muted' : 'tm-line'}
                  d={linePath(points, toX, toY, item.step)}
                  style={{ '--c': item.colour, strokeWidth: item.width || (item.muted ? 1 : 2), strokeDasharray: item.dash ? '4 3' : undefined }}
                />
              )
            })}
          </g>

          {cursorPx !== null && (
            <g className="tm-cursor">
              <line x1={cursorPx} x2={cursorPx} y1={margin.top} y2={margin.top + innerHeight} />
              {ordered.filter((item) => !item.muted && !item.dots).map((item) => {
                const value = yAt(item.points, cursor, item.step)
                if (value === null || value < Math.min(y0, y1) || value > Math.max(y0, y1)) return null
                return <circle key={item.id} cx={cursorPx} cy={toY(value)} r={4} style={{ '--c': item.colour }} />
              })}
            </g>
          )}
          {drag && Math.abs(drag.to - drag.from) > 2 && (
            <rect className="tm-drag" x={Math.min(drag.from, drag.to)} y={margin.top} width={Math.abs(drag.to - drag.from)} height={innerHeight} />
          )}
        </svg>
        {tip && tip.rows.length > 0 && (
          <div
            className={`tm-tip ${cursorPx > width * 0.6 ? 'tm-tip--left' : ''}`}
            style={{ '--x': `${cursorPx}px`, top: `${margin.top}px` }}
            aria-hidden="true"
          >
            {tip.title && <span className="tm-tip-title">{tip.title}</span>}
            {tip.rows.map((row) => (
              <span className="tm-tip-row" key={row.key}>
                {row.colour && <span className="tm-key-line" style={{ '--c': row.colour }} />}
                <strong>{row.value}</strong>
                <span className="tm-tip-label">{row.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </figure>
  )
}

// On/off channels (brake, DRS): one lane per lap, filled where the channel is on.
// lanes: [{ id, label, colour, spans: [[from, to]] }]
export function LaneChart({ title, note, lanes, xDomain, cursor, onCursor, onZoom, label }) {
  const laneHeight = 12
  const gap = 6
  const height = 8 + lanes.length * (laneHeight + gap)
  const [ref, width] = useWidth()
  const innerWidth = Math.max(10, width - CHART_MARGIN.left - CHART_MARGIN.right)
  const [x0, x1] = xDomain
  const toX = (value) => CHART_MARGIN.left + ((value - x0) / (x1 - x0 || 1)) * innerWidth
  const fromPixel = (px) => x0 + ((px - CHART_MARGIN.left) / innerWidth) * (x1 - x0)
  const [drag, setDrag] = useState(null)
  const pointerX = (event) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.min(CHART_MARGIN.left + innerWidth, Math.max(CHART_MARGIN.left, event.clientX - box.left))
  }
  const clipId = useId().replace(/:/g, '')

  return (
    <figure className="tm-chart tm-chart--lanes">
      <figcaption className="tm-chart-head">
        <span className="tm-chart-title">{title}</span>
        {note && <span className="tm-chart-note">{note}</span>}
      </figcaption>
      <div className="tm-chart-body" ref={ref}>
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={label || title}
          className="tm-svg tm-svg--live"
          onPointerDown={(event) => {
            if (event.pointerType === 'mouse' && event.button === 0 && onZoom) setDrag({ from: pointerX(event), to: pointerX(event) })
            onCursor?.(fromPixel(pointerX(event)))
          }}
          onPointerMove={(event) => {
            if (drag) setDrag({ ...drag, to: pointerX(event) })
            onCursor?.(fromPixel(pointerX(event)))
          }}
          onPointerUp={() => {
            if (drag && Math.abs(drag.to - drag.from) > 8) onZoom?.([fromPixel(Math.min(drag.from, drag.to)), fromPixel(Math.max(drag.from, drag.to))])
            setDrag(null)
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === 'mouse') onCursor?.(null)
            setDrag(null)
          }}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={CHART_MARGIN.left} y={0} width={innerWidth} height={height} />
            </clipPath>
          </defs>
          {lanes.map((lane, position) => {
            const top = 4 + position * (laneHeight + gap)
            return (
              <g key={lane.id}>
                <text className="tm-lane-label" x={CHART_MARGIN.left - 8} y={top + laneHeight / 2} dy="0.32em" textAnchor="end">{lane.label}</text>
                <rect className="tm-lane-track" x={CHART_MARGIN.left} y={top} width={innerWidth} height={laneHeight} rx={3} />
                <g clipPath={`url(#${clipId})`}>
                  {lane.spans.map(([from, to]) => (to < x0 || from > x1 ? null : (
                    <rect key={from} className="tm-lane-span" x={toX(from)} y={top} width={Math.max(1.5, toX(to) - toX(from))} height={laneHeight} rx={3} style={{ '--c': lane.colour }} />
                  )))}
                </g>
              </g>
            )
          })}
          {cursor !== null && cursor >= x0 && cursor <= x1 && <line className="tm-cursor-line" x1={toX(cursor)} x2={toX(cursor)} y1={0} y2={height} />}
          {drag && Math.abs(drag.to - drag.from) > 2 && <rect className="tm-drag" x={Math.min(drag.from, drag.to)} y={0} width={Math.abs(drag.to - drag.from)} height={height} />}
        </svg>
      </div>
    </figure>
  )
}

// ---------- the track map ----------

// The circuit outline turned for drawing, fitted inside width x maxHeight, with each point's share of the lap.
function fitOutline(circuit, width, maxHeight, padding) {
  const turned = circuit.x.map((x, index) => rotatePoint([x, circuit.y[index]], circuit.rotation || 0))
  const xs = turned.map(([x]) => x)
  const ys = turned.map(([, y]) => y)
  const minX = Math.min(...xs)
  const maxY = Math.max(...ys)
  const spanX = Math.max(...xs) - minX || 1
  const spanY = maxY - Math.min(...ys) || 1
  const scale = Math.min((width - padding * 2) / spanX, (maxHeight - padding * 2) / spanY)
  const offsetX = (width - spanX * scale) / 2
  const height = Math.round(spanY * scale + padding * 2)
  const points = turned.map(([x, y]) => [(x - minX) * scale + offsetX, (maxY - y) * scale + padding])
  const shares = [0]
  for (let index = 1; index < circuit.x.length; index += 1) {
    shares.push(shares[index - 1] + Math.hypot(circuit.x[index] - circuit.x[index - 1], circuit.y[index] - circuit.y[index - 1]))
  }
  const total = shares[shares.length - 1] || 1
  return { points, shares: shares.map((value) => value / total), height }
}

function pointAtShare(outline, share) {
  const { points, shares } = outline
  const target = Math.min(1, Math.max(0, share))
  let index = 1
  while (index < shares.length - 1 && shares[index] < target) index += 1
  const span = shares[index] - shares[index - 1] || 1
  const t = (target - shares[index - 1]) / span
  const [ax, ay] = points[index - 1]
  const [bx, by] = points[index]
  return [ax + (bx - ax) * t, ay + (by - ay) * t]
}

function sharePath(outline, from, to) {
  const start = pointAtShare(outline, from)
  const end = pointAtShare(outline, to)
  const inner = outline.points.filter((_, index) => outline.shares[index] > from && outline.shares[index] < to)
  return [start, ...inner, end].map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
}

// sectors: [{ from, to (shares of the lap), colour }]; corners: [{ label, share }]; cursorShare: 0..1 or null.
export function TrackMap({ circuit, sectors = [], corners = [], cursorShare = null, maxHeight = 360, label, onShare }) {
  const [ref, width] = useWidth(320)
  const outline = useMemo(() => (circuit ? fitOutline(circuit, width, maxHeight, 26) : null), [circuit, width, maxHeight])
  if (!circuit || !outline) return <div ref={ref} className="tm-map tm-map--empty" />
  const whole = outline.points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
  const centre = outline.points.reduce(([sx, sy], [x, y]) => [sx + x / outline.points.length, sy + y / outline.points.length], [0, 0])
  const [startX, startY] = pointAtShare(outline, 0)
  const [nextX, nextY] = pointAtShare(outline, 0.004)
  const angle = (Math.atan2(nextY - startY, nextX - startX) * 180) / Math.PI
  const cursorPoint = cursorShare !== null ? pointAtShare(outline, cursorShare) : null

  const nearestShare = (event) => {
    const box = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - box.left
    const py = event.clientY - box.top
    let best = 0
    let bestDistance = Infinity
    outline.points.forEach(([x, y], index) => {
      const distance = Math.hypot(x - px, y - py)
      if (distance < bestDistance) {
        bestDistance = distance
        best = index
      }
    })
    return bestDistance < 30 ? outline.shares[best] : null
  }

  return (
    <div className="tm-map" ref={ref}>
      <svg
        width={width}
        height={outline.height}
        viewBox={`0 0 ${width} ${outline.height}`}
        role="img"
        aria-label={label}
        onPointerMove={onShare ? (event) => onShare(nearestShare(event)) : undefined}
        onPointerLeave={onShare ? (event) => event.pointerType === 'mouse' && onShare(null) : undefined}
      >
        <path className="tm-map-base" d={whole} />
        {sectors.map((sector) => (
          <path key={sector.from} className="tm-map-sector" d={sharePath(outline, sector.from, sector.to)} style={{ '--c': sector.colour }} />
        ))}
        <path className="tm-map-start" d="M0 -9V9" transform={`translate(${startX.toFixed(1)} ${startY.toFixed(1)}) rotate(${angle.toFixed(1)})`} />
        {corners.map((corner) => {
          const [x, y] = pointAtShare(outline, corner.share)
          const dx = x - centre[0]
          const dy = y - centre[1]
          const length = Math.hypot(dx, dy) || 1
          return (
            <text key={corner.label} className="tm-map-corner" x={x + (dx / length) * 13} y={y + (dy / length) * 13} dy="0.32em" textAnchor="middle">
              {corner.label}
            </text>
          )
        })}
        {cursorPoint && <circle className="tm-map-cursor" cx={cursorPoint[0]} cy={cursorPoint[1]} r={6} />}
      </svg>
    </div>
  )
}

// ---------- tyres ----------

// rows: [{ id, label, stints: [{ compound, from, to }], note }]; one row per car, laps across.
export function StintChart({ rows, lapCount, cursorLap = null, highlight = [], label }) {
  const [ref, width] = useWidth()
  const rowHeight = 22
  const left = 52
  const right = 10
  const top = 4
  const height = top + rows.length * rowHeight + 22
  const innerWidth = Math.max(10, width - left - right)
  const toX = (lap) => left + ((lap - 1) / Math.max(1, lapCount)) * innerWidth
  const ticks = niceTicks(1, lapCount, Math.max(2, Math.round(innerWidth / 70))).filter((tick) => tick >= 1)
  return (
    <div className="tm-stints" ref={ref}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
        {ticks.map((tick) => (
          <g key={tick} className="tm-grid">
            <line x1={toX(tick)} x2={toX(tick)} y1={top} y2={top + rows.length * rowHeight} />
            <text className="tm-x-tick" x={toX(tick)} y={height - 6} textAnchor="middle">{tick}</text>
          </g>
        ))}
        {rows.map((row, position) => {
          const y = top + position * rowHeight
          const emphasised = highlight.length === 0 || highlight.includes(row.id)
          return (
            <g key={row.id} className={emphasised ? 'tm-stint-row' : 'tm-stint-row tm-stint-row--dim'}>
              <text className="tm-lane-label" x={left - 8} y={y + rowHeight / 2} dy="0.32em" textAnchor="end">{row.label}</text>
              {row.stints.map((stint) => {
                const x = toX(stint.from) + 1
                const end = toX(stint.to + 1) - 1
                return (
                  <g key={`${stint.from}-${stint.compound}`}>
                    <rect className={`tm-stint tyre--${stint.compound}`} x={x} y={y + 4} width={Math.max(2, end - x)} height={rowHeight - 8} rx={4} />
                    {end - x > 16 && <text className={`tm-stint-letter tyre--${stint.compound}`} x={x + 6} y={y + rowHeight / 2} dy="0.32em">{stint.letter}</text>}
                  </g>
                )
              })}
            </g>
          )
        })}
        {cursorLap !== null && <line className="tm-cursor-line" x1={toX(cursorLap + 0.5)} x2={toX(cursorLap + 0.5)} y1={0} y2={top + rows.length * rowHeight} />}
      </svg>
    </div>
  )
}

// ---------- keys ----------

// A legend that mirrors line marks: a short stroke in the series colour, then the name.
export function LineKey({ items }) {
  return (
    <ul className="tm-key">
      {items.map((item) => (
        <li key={item.id}>
          <span className={item.muted ? 'tm-key-line tm-key-line--muted' : 'tm-key-line'} style={{ '--c': item.colour }} aria-hidden="true" />
          {item.label}
        </li>
      ))}
    </ul>
  )
}
