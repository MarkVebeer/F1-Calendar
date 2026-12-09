// The Season view's figures (Telemetry.jsx), from /api/telemetry/season/:season: the stored qualifying, sprint and
// race results of every round and the standings after each. Kept apart from the markup so it can be tested.

import { median } from './telemetryModel'

const resultsOf = (data, session) => (data.results || []).filter((item) => item.session === session)

// Lookups and per-driver season numbers: points, wins, podiums, poles, average grid and finish, best finish,
// points finishes, retirements and sprint points.
export function seasonFigures(data) {
  const teamById = new Map((data.teams || []).map((team) => [team.id, team]))
  const driverById = new Map((data.drivers || []).map((driver) => [driver.id, { ...driver, team: teamById.get(driver.team) || null }]))
  const roundByNumber = new Map((data.rounds || []).map((round) => [round.round, round]))
  const standings = data.standings || []
  const latest = standings[standings.length - 1]

  const stats = new Map()
  const statsFor = (id) => {
    if (!stats.has(id)) stats.set(id, { races: 0, wins: 0, podiums: 0, poles: 0, grids: [], finishes: [], bestFinish: null, scored: 0, retirements: 0, sprintPoints: 0, racePoints: 0, points: 0 })
    return stats.get(id)
  }
  for (const item of resultsOf(data, 'race')) {
    for (const row of item.rows) {
      const entry = statsFor(row.driver)
      entry.races += 1
      if (row.pos === 1) entry.wins += 1
      if (row.pos !== null && row.pos <= 3) entry.podiums += 1
      if (Number.isFinite(row.grid) && row.grid > 0) entry.grids.push(row.grid)
      if (row.pos !== null) {
        entry.finishes.push(row.pos)
        entry.bestFinish = entry.bestFinish === null ? row.pos : Math.min(entry.bestFinish, row.pos)
      }
      if (row.points > 0) entry.scored += 1
      if (row.label === 'DNF') entry.retirements += 1
      entry.racePoints += row.points || 0
    }
  }
  for (const item of resultsOf(data, 'sprint')) for (const row of item.rows) statsFor(row.driver).sprintPoints += row.points || 0
  for (const item of resultsOf(data, 'q')) for (const row of item.rows) if (row.pos === 1) statsFor(row.driver).poles += 1

  const standingPoints = new Map((latest?.drivers || []).map((row) => [row.driver, row.points]))
  for (const [id, entry] of stats) {
    entry.points = standingPoints.get(id) ?? entry.racePoints + entry.sprintPoints
    entry.averageGrid = entry.grids.length ? entry.grids.reduce((sum, value) => sum + value, 0) / entry.grids.length : null
    entry.averageFinish = entry.finishes.length ? entry.finishes.reduce((sum, value) => sum + value, 0) / entry.finishes.length : null
  }

  // Drivers in championship order, then anyone who raced without scoring a standing.
  const leaders = [...new Set([...(latest?.drivers || []).map((row) => row.driver), ...[...stats.keys()].sort((a, b) => (stats.get(b).points - stats.get(a).points))])]
    .filter((id) => driverById.has(id))

  return {
    season: data.season,
    rounds: (data.rounds || []).filter((round) => round.done),
    roundByNumber,
    driverById,
    teamById,
    drivers: leaders.map((id) => driverById.get(id)),
    leaders,
    stats,
    standingsRounds: standings.map((item) => item.round),
    data
  }
}

// Each driver's points after every round with standings: Map id -> [[round, points]].
export function pointsByRound(figures) {
  const result = new Map()
  for (const { round, drivers } of figures.data.standings || []) {
    for (const row of drivers) {
      if (!result.has(row.driver)) result.set(row.driver, [])
      result.get(row.driver).push([round, row.points])
    }
  }
  return result
}

// Each team's best qualifying lap of each round against the fastest, in percent:
// { rounds: [{ round, name, short }], teams: [{ id, name, colour, gaps: Map round -> %, average }], scaleMax }.
export function teamPace(figures) {
  const rounds = []
  const gaps = new Map()
  for (const item of resultsOf(figures.data, 'q')) {
    const bestByTeam = new Map()
    for (const row of item.rows) {
      if (!row.team || !Number.isFinite(row.best)) continue
      bestByTeam.set(row.team, Math.min(bestByTeam.get(row.team) ?? Infinity, row.best))
    }
    // A round whose times are missing from the source stays as an empty column, so the rounds read in order.
    const round = figures.roundByNumber.get(item.round)
    rounds.push({ round: item.round, name: round?.name || `Round ${item.round}`, short: String(item.round) })
    if (bestByTeam.size === 0) continue
    const fastest = Math.min(...bestByTeam.values())
    for (const [team, best] of bestByTeam) {
      if (!gaps.has(team)) gaps.set(team, new Map())
      gaps.get(team).set(item.round, Math.round(((best - fastest) / fastest) * 100000) / 1000)
    }
  }
  rounds.sort((a, b) => a.round - b.round)
  const teams = [...gaps]
    .map(([id, byRound]) => ({ ...(figures.teamById.get(id) || { id, name: id, colour: null }), gaps: byRound, average: median([...byRound.values()]) }))
    .sort((a, b) => (a.average ?? Infinity) - (b.average ?? Infinity))
  const all = teams.flatMap((team) => [...team.gaps.values()]).sort((a, b) => a - b)
  // The colour scale tops out at the 90th percentile, so one disastrous session does not wash out the rest.
  const scaleMax = Math.max(0.5, all.length ? all[Math.floor(all.length * 0.9)] : 1)
  return { rounds, teams, scaleMax }
}

// The deepest part of qualifying both drivers set a time in, and the gap there in percent (minus: a quicker).
function qualifyingGap(a, b) {
  for (const part of ['q3', 'q2', 'q1']) {
    if (Number.isFinite(a[part]) && Number.isFinite(b[part])) return ((a[part] - b[part]) / b[part]) * 100
  }
  return null
}

// Teammates head to head per team: the two drivers with the most races for it, who finished ahead in
// qualifying and races when both took part, their points, and the median qualifying gap in the same part.
export function teammateDuels(figures) {
  const raceCount = new Map()
  for (const item of resultsOf(figures.data, 'race')) {
    for (const row of item.rows) {
      if (!row.team) continue
      if (!raceCount.has(row.team)) raceCount.set(row.team, new Map())
      const counts = raceCount.get(row.team)
      counts.set(row.driver, (counts.get(row.driver) || 0) + 1)
    }
  }
  const duels = []
  for (const [teamId, counts] of raceCount) {
    const pair = [...counts].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([id]) => id)
    if (pair.length < 2) continue
    const [a, b] = pair
    const qualifying = [0, 0]
    const races = [0, 0]
    const points = [0, 0]
    const qualifyingGaps = []
    for (const item of resultsOf(figures.data, 'q')) {
      const rowA = item.rows.find((row) => row.driver === a)
      const rowB = item.rows.find((row) => row.driver === b)
      if (!rowA || !rowB || rowA.team !== teamId || rowB.team !== teamId) continue
      if (rowA.pos !== null && rowB.pos !== null) qualifying[rowA.pos < rowB.pos ? 0 : 1] += 1
      const gap = qualifyingGap(rowA, rowB)
      if (gap !== null && Math.abs(gap) < 3) qualifyingGaps.push(gap)
    }
    for (const session of ['race', 'sprint']) {
      for (const item of resultsOf(figures.data, session)) {
        const rowA = item.rows.find((row) => row.driver === a)
        const rowB = item.rows.find((row) => row.driver === b)
        if (rowA) points[0] += rowA.points || 0
        if (rowB) points[1] += rowB.points || 0
        if (session !== 'race' || !rowA || !rowB || rowA.team !== teamId || rowB.team !== teamId) continue
        if (rowA.pos !== null && rowB.pos !== null) races[rowA.pos < rowB.pos ? 0 : 1] += 1
        else if (rowA.pos !== null) races[0] += 1
        else if (rowB.pos !== null) races[1] += 1
      }
    }
    duels.push({
      team: figures.teamById.get(teamId) || { id: teamId, name: teamId, colour: null },
      a: figures.driverById.get(a),
      b: figures.driverById.get(b),
      qualifying,
      races,
      points: points.map((value) => Math.round(value * 10) / 10),
      qualifyingGap: median(qualifyingGaps),
      sameParts: qualifyingGaps.length
    })
  }
  // In the order of the teams' championship, else by points.
  const latest = figures.data.standings?.[figures.data.standings.length - 1]
  const teamOrder = new Map((latest?.teams || []).map((row, position) => [row.team, position]))
  return duels.sort((x, y) => (teamOrder.get(x.team.id) ?? 99) - (teamOrder.get(y.team.id) ?? 99) || (y.points[0] + y.points[1]) - (x.points[0] + x.points[1]))
}
