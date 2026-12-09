import { ChevronDownIcon, ChevronUpIcon, ClockIcon } from './icons'
import { describeChange, driverName, formatPoints, gridChange, qualifyingBest, sessionKind } from './resultsModel'

// The timing column: every classification on the results page (the podium, a session, the standings) reads
// position, team dot, name, then the figure that decides the order, right-aligned in tabular figures.
// Tables are real tables. They sit in a size container (results.css): narrow, the team moves under the name
// and only the deciding figure stays; from 540px the team, laps, grid and every part of qualifying get columns.

const HEX = /^[0-9a-f]{6}$/i

// The team's colour, the only data colour on the page, as an 8px dot beside the name.
export function TeamDot({ team }) {
  const colour = HEX.test(team?.colour || '') ? `#${team.colour}` : null
  return <span className="team-dot" style={colour ? { '--team': colour } : undefined} aria-hidden="true" />
}

// Places gained or lost, in neutral grey: up and down are facts here, not good or bad news.
export function ChangeMark({ change }) {
  const described = describeChange(change)
  if (!described) return null
  const Icon = described.direction === 'up' ? ChevronUpIcon : ChevronDownIcon
  return (
    <span className={`change change--${described.direction}`} title={described.label}>
      <Icon size={14} />
      <span aria-hidden="true">{described.places}</span>
      <span className="sr-only">{described.label}</span>
    </span>
  )
}

function FastestLap({ lap, className }) {
  return (
    <span className={`fastest ${className}`} title={lap ? `Fastest lap, ${lap}` : 'Fastest lap'}>
      <ClockIcon size={15} />
      <span className="sr-only">, fastest lap{lap ? ` ${lap}` : ''}</span>
    </span>
  )
}

// The fastest-lap mark follows the name in a wide table and the team in a narrow one, where the name
// already fills its line.
function DriverCell({ driver, team, fastest, fastestLap }) {
  return (
    <th scope="row" className="t-name">
      <span className="name-cell">
        <TeamDot team={team} />
        <span className="name-text">
          <span className="name-main">
            {driverName(driver)}
            {fastest && <FastestLap lap={fastestLap} className="fastest--wide" />}
          </span>
          {team?.name && (
            <span className="name-sub">
              {team.name}
              {fastest && <FastestLap lap={fastestLap} className="fastest--narrow" />}
            </span>
          )}
        </span>
      </span>
    </th>
  )
}

function Position({ row }) {
  return (
    <td className="t-pos">
      {row.classified ? row.pos : <span className="pos-label">{row.label}</span>}
    </td>
  )
}

// A figure that needs saying when it is missing: "No time" instead of an empty cell.
const time = (value) => value || <span className="t-none">No time</span>

function RaceRow({ row }) {
  const change = gridChange(row)
  return (
    <tr className={row.classified ? undefined : 'is-out'}>
      <Position row={row} />
      <DriverCell driver={row.driver} team={row.team} fastest={row.fastest} fastestLap={row.fastestLap} />
      <td className="t-text col-wide">{row.team?.name}</td>
      <td className="t-num col-wide">
        {row.grid === 0 ? 'Pit' : row.grid ?? ''}
        {change !== null && <ChangeMark change={change} />}
      </td>
      <td className="t-num col-wide">{row.laps ?? ''}</td>
      <td className="t-figure">{row.classified ? row.time || '' : <span className="t-status">{row.status || row.label}</span>}</td>
      <td className="t-points">{row.points > 0 ? formatPoints(row.points) : ''}</td>
    </tr>
  )
}

function QualifyingRow({ row, sessionKey }) {
  const best = qualifyingBest(row, sessionKey)
  const final = sessionKey === 'sq' ? 'SQ3' : 'Q3'
  return (
    <tr className={row.classified ? undefined : 'is-out'}>
      <Position row={row} />
      <DriverCell driver={row.driver} team={row.team} />
      <td className="t-text col-wide">{row.team?.name}</td>
      <td className="t-num col-wide">{row.q1 || ''}</td>
      <td className="t-num col-wide">{row.q2 || ''}</td>
      <td className="t-figure col-wide">{row.q3 || ''}</td>
      <td className="t-figure col-narrow">
        {time(best.time)}
        {best.part && best.part !== final && <span className="t-part"> {best.part}</span>}
      </td>
    </tr>
  )
}

function PracticeRow({ row, leader }) {
  return (
    <tr className={row.classified ? undefined : 'is-out'}>
      <Position row={row} />
      <DriverCell driver={row.driver} team={row.team} />
      <td className="t-text col-wide">{row.team?.name}</td>
      <td className="t-num col-wide">{row.laps ?? ''}</td>
      <td className="t-figure col-wide">{time(row.best)}</td>
      <td className="t-num col-wide">{row === leader ? '' : row.gap || ''}</td>
      <td className="t-figure col-narrow">{row === leader ? time(row.best) : time(row.gap || row.best)}</td>
    </tr>
  )
}

const HEADS = {
  race: () => [
    ['Team', 't-text col-wide'],
    ['Grid', 't-num col-wide'],
    ['Laps', 't-num col-wide'],
    ['Time', 't-figure'],
    [<abbr title="Points" key="pts">Pts</abbr>, 't-points']
  ],
  qualifying: (key) => {
    const prefix = key === 'sq' ? 'SQ' : 'Q'
    return [
      ['Team', 't-text col-wide'],
      [`${prefix}1`, 't-num col-wide'],
      [`${prefix}2`, 't-num col-wide'],
      [`${prefix}3`, 't-figure col-wide'],
      ['Time', 't-figure col-narrow']
    ]
  },
  practice: () => [
    ['Team', 't-text col-wide'],
    ['Laps', 't-num col-wide'],
    ['Best', 't-figure col-wide'],
    ['Gap', 't-num col-wide'],
    ['Time', 't-figure col-narrow']
  ]
}

// One session's full classification. A race or sprint with a fastest lap gets a key under the table, so the
// clock mark beside a name says what it means without a tooltip.
export function ClassificationTable({ session, rows, caption }) {
  const kind = sessionKind(session.key)
  const leader = rows.find((row) => row.classified) || rows[0]
  const fastest = kind === 'race' ? rows.find((row) => row.fastest) : null
  return (
    <div className="timing-board">
      <table className={`timing-table timing-table--${kind}`}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="t-pos"><abbr title="Position">Pos</abbr></th>
            <th scope="col" className="t-name">Driver</th>
            {HEADS[kind](session.key).map(([label, className], index) => (
              <th scope="col" className={className} key={index}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = `${row.driver?.id || row.driver?.number}-${row.pos}`
            if (kind === 'race') return <RaceRow key={key} row={row} />
            if (kind === 'qualifying') return <QualifyingRow key={key} row={row} sessionKey={session.key} />
            return <PracticeRow key={key} row={row} leader={leader} />
          })}
        </tbody>
      </table>
      {fastest && (
        <p className="timing-key">
          <ClockIcon size={15} />
          <span>Fastest lap: {driverName(fastest.driver)}{fastest.fastestLap ? `, ${fastest.fastestLap}` : ''}</span>
        </p>
      )}
    </div>
  )
}

// Points after the round, with the points that round added underneath. A round without points keeps that line
// empty, so every row of a table has the same height.
function PointsCell({ points, gained }) {
  return (
    <td className="t-points t-points--total">
      {formatPoints(points)}
      {gained > 0 ? (
        <span className="t-gained">
          <span aria-hidden="true">+{formatPoints(gained)}</span>
          <span className="sr-only">, {formatPoints(gained)} this round</span>
        </span>
      ) : (
        <span className="t-gained" aria-hidden="true">{'\u00a0'}</span>
      )}
    </td>
  )
}

// Drivers' or teams' championship after a round.
export function StandingsTable({ kind, rows, caption }) {
  const drivers = kind === 'drivers'
  return (
    <div className="timing-board">
      <table className={`timing-table timing-table--standings timing-table--${kind}`}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="t-pos"><abbr title="Position">Pos</abbr></th>
            <th scope="col" className="t-name">{drivers ? 'Driver' : 'Team'}</th>
            {drivers && <th scope="col" className="t-text col-wide">Team</th>}
            <th scope="col" className="t-num col-wide">Wins</th>
            <th scope="col" className="t-points"><abbr title="Points">Pts</abbr></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={drivers ? row.driver?.id : row.team?.id}>
              <td className="t-pos">
                {Number.isFinite(row.pos) ? row.pos : <span className="pos-label">{row.label}</span>}
                <ChangeMark change={row.change} />
              </td>
              {drivers ? (
                <DriverCell driver={row.driver} team={row.team} />
              ) : (
                <th scope="row" className="t-name">
                  <span className="name-cell">
                    <TeamDot team={row.team} />
                    <span className="name-text"><span className="name-main">{row.team?.name}</span></span>
                  </span>
                </th>
              )}
              {drivers && <td className="t-text col-wide">{row.team?.name}</td>}
              <td className="t-num col-wide">{row.wins || ''}</td>
              <PointsCell points={row.points} gained={row.gained} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// The figure beside a podium name: the winner's time and the others' gap, the best lap, or the qualifying time.
function podiumFigure(kind, row, index, sessionKey) {
  if (kind === 'qualifying') return qualifyingBest(row, sessionKey).time
  if (kind === 'practice') return index === 0 ? row.best : row.gap || row.best
  return row.time
}

// The top three of the latest session, in the featured card: the timing column at a larger size.
// Position, dot, name and figure share the first line; the team sits under the name.
export function Podium({ sessionKey, rows }) {
  const kind = sessionKind(sessionKey)
  return (
    <ol className="podium">
      {rows.map((row, index) => (
        <li className="podium-row" key={row.driver?.id || index}>
          <span className="podium-pos" aria-hidden="true">{row.pos}</span>
          <TeamDot team={row.team} />
          <span className="podium-driver"><span className="sr-only">{ordinal(row.pos)}: </span>{driverName(row.driver)}</span>
          <span className="podium-figure">{podiumFigure(kind, row, index, sessionKey) || ''}</span>
          {row.team?.name && <span className="podium-team">{row.team.name}</span>}
        </li>
      ))}
    </ol>
  )
}

function ordinal(value) {
  const tens = value % 100
  if (tens >= 11 && tens <= 13) return `${value}th`
  return `${value}${{ 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] || 'th'}`
}
