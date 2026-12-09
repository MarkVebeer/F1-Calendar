import { describe, expect, test } from 'bun:test'
import { pointsByRound, seasonFigures, teammateDuels, teamPace } from './seasonModel'

// Two rounds of a four-driver season: McLaren (NOR, PIA) and Red Bull (VER, TSU); round 2 has a sprint and
// round 3 is still to come.
const quali = (driver, team, pos, q1, q2, q3) => ({ driver, team, pos, label: String(pos), best: Math.min(...[q1, q2, q3].filter(Number.isFinite)), q1, q2, q3 })
const race = (driver, team, pos, grid, points, label = String(pos)) => ({ driver, team, pos, label, grid, points, status: 'Finished', laps: 57 })

const SEASON = {
  season: 2025,
  rounds: [
    { round: 1, key: 'bahrain', name: 'Bahrain Grand Prix', done: true },
    { round: 2, key: 'jeddah', name: 'Saudi Arabian Grand Prix', sprint: true, done: true },
    { round: 3, key: 'albert_park', name: 'Australian Grand Prix', done: false }
  ],
  teams: [
    { id: 'mclaren', name: 'McLaren', colour: 'FF8000' },
    { id: 'red_bull', name: 'Red Bull', colour: '3671C6' }
  ],
  drivers: [
    { id: 'norris', number: 4, code: 'NOR', first: 'Lando', last: 'Norris', team: 'mclaren' },
    { id: 'piastri', number: 81, code: 'PIA', first: 'Oscar', last: 'Piastri', team: 'mclaren' },
    { id: 'verstappen', number: 1, code: 'VER', first: 'Max', last: 'Verstappen', team: 'red_bull' },
    { id: 'tsunoda', number: 22, code: 'TSU', first: 'Yuki', last: 'Tsunoda', team: 'red_bull' }
  ],
  results: [
    {
      round: 1,
      session: 'q',
      rows: [
        quali('verstappen', 'red_bull', 1, 90.6, 90.3, 90.0),
        quali('norris', 'mclaren', 2, 90.7, 90.4, 90.1),
        quali('piastri', 'mclaren', 3, 90.8, 90.5, 90.2),
        quali('tsunoda', 'red_bull', 4, 91.2, 91.0, null)
      ]
    },
    {
      round: 1,
      session: 'race',
      rows: [
        race('norris', 'mclaren', 1, 2, 25),
        race('verstappen', 'red_bull', 2, 1, 18),
        race('piastri', 'mclaren', 3, 3, 15),
        race('tsunoda', 'red_bull', null, 4, 0, 'DNF')
      ]
    },
    {
      round: 2,
      session: 'q',
      rows: [
        quali('norris', 'mclaren', 1, 88.6, 88.3, 88.0),
        quali('piastri', 'mclaren', 2, 88.7, 88.4, 88.1),
        quali('verstappen', 'red_bull', 3, 88.8, 88.5, 88.3),
        quali('tsunoda', 'red_bull', 4, 89.0, 88.9, 88.9)
      ]
    },
    {
      round: 2,
      session: 'sprint',
      rows: [race('verstappen', 'red_bull', 1, 1, 8), race('norris', 'mclaren', 2, 2, 7), race('piastri', 'mclaren', 3, 3, 6), race('tsunoda', 'red_bull', 4, 4, 5)]
    },
    {
      round: 2,
      session: 'race',
      rows: [race('norris', 'mclaren', 1, 1, 25), race('piastri', 'mclaren', 2, 2, 18), race('verstappen', 'red_bull', 3, 3, 15), race('tsunoda', 'red_bull', 4, 4, 12)]
    }
  ],
  standings: [
    {
      round: 1,
      drivers: [
        { driver: 'norris', pos: 1, points: 25, wins: 1 },
        { driver: 'verstappen', pos: 2, points: 18, wins: 0 },
        { driver: 'piastri', pos: 3, points: 15, wins: 0 },
        { driver: 'tsunoda', pos: 4, points: 0, wins: 0 }
      ],
      teams: [
        { team: 'mclaren', pos: 1, points: 40, wins: 1 },
        { team: 'red_bull', pos: 2, points: 18, wins: 0 }
      ]
    },
    {
      round: 2,
      drivers: [
        { driver: 'norris', pos: 1, points: 57, wins: 2 },
        { driver: 'verstappen', pos: 2, points: 41, wins: 0 },
        { driver: 'piastri', pos: 3, points: 39, wins: 0 },
        { driver: 'tsunoda', pos: 4, points: 17, wins: 0 }
      ],
      teams: [
        { team: 'mclaren', pos: 1, points: 96, wins: 2 },
        { team: 'red_bull', pos: 2, points: 58, wins: 0 }
      ]
    }
  ]
}

describe('season figures', () => {
  const figures = seasonFigures(SEASON)

  test('drivers come in championship order with their team, and only finished rounds count', () => {
    expect(figures.drivers.map((driver) => driver.code)).toEqual(['NOR', 'VER', 'PIA', 'TSU'])
    expect(figures.drivers[0].team.name).toBe('McLaren')
    expect(figures.rounds.map((round) => round.round)).toEqual([1, 2])
    expect(figures.standingsRounds).toEqual([1, 2])
  })

  test('per-driver numbers: wins, podiums, poles, grids, finishes, retirements and sprint points', () => {
    expect(figures.stats.get('norris')).toMatchObject({ points: 57, wins: 2, podiums: 2, poles: 1, races: 2, averageGrid: 1.5, averageFinish: 1, bestFinish: 1, scored: 2, sprintPoints: 7, retirements: 0 })
    expect(figures.stats.get('verstappen')).toMatchObject({ points: 41, wins: 0, podiums: 2, poles: 1, averageGrid: 2, averageFinish: 2.5, sprintPoints: 8 })
    expect(figures.stats.get('tsunoda')).toMatchObject({ points: 17, races: 2, retirements: 1, scored: 1, averageFinish: 4, bestFinish: 4 })
  })

  test('points after each round', () => {
    const points = pointsByRound(figures)
    expect(points.get('norris')).toEqual([[1, 25], [2, 57]])
    expect(points.get('tsunoda')).toEqual([[1, 0], [2, 17]])
  })

  test('team qualifying pace: each team’s best lap against the fastest, in percent', () => {
    const pace = teamPace(figures)
    expect(pace.rounds.map((round) => round.round)).toEqual([1, 2])
    expect(pace.teams.map((team) => team.id)).toEqual(['mclaren', 'red_bull'])
    const mclaren = pace.teams[0]
    const redBull = pace.teams[1]
    expect(redBull.gaps.get(1)).toBe(0)
    expect(mclaren.gaps.get(1)).toBe(0.111)
    expect(mclaren.gaps.get(2)).toBe(0)
    expect(redBull.gaps.get(2)).toBe(0.341)
    expect(mclaren.average).toBeCloseTo(0.0555, 4)
    expect(pace.scaleMax).toBe(0.5)
  })

  test('teammates head to head, in the order of the teams’ championship', () => {
    const duels = teammateDuels(figures)
    expect(duels.map((duel) => duel.team.id)).toEqual(['mclaren', 'red_bull'])

    const [mclaren, redBull] = duels
    expect([mclaren.a.code, mclaren.b.code]).toEqual(['NOR', 'PIA'])
    expect(mclaren.qualifying).toEqual([2, 0])
    expect(mclaren.races).toEqual([2, 0])
    expect(mclaren.points).toEqual([57, 39])
    expect(mclaren.sameParts).toBe(2)
    expect(mclaren.qualifyingGap).toBeCloseTo(((-0.1 / 90.2) * 100 + (-0.1 / 88.1) * 100) / 2, 6)

    // TSU retired in round 1, so VER finished ahead; TSU reached only Q2 there, so that gap is from Q2.
    expect([redBull.a.code, redBull.b.code]).toEqual(['VER', 'TSU'])
    expect(redBull.races).toEqual([2, 0])
    expect(redBull.points).toEqual([41, 17])
    expect(redBull.qualifyingGap).toBeCloseTo(((-0.7 / 91.0) * 100 + (-0.6 / 88.9) * 100) / 2, 6)
  })

  test('a round without qualifying times stays as an empty column', () => {
    const withGap = { ...SEASON, results: SEASON.results.map((item) => (item.round === 2 && item.session === 'q' ? { ...item, rows: item.rows.map((row) => ({ ...row, best: null, q1: null, q2: null, q3: null })) } : item)) }
    const pace = teamPace(seasonFigures(withGap))
    expect(pace.rounds.map((round) => round.round)).toEqual([1, 2])
    expect(pace.teams.find((team) => team.id === 'mclaren').gaps.has(2)).toBe(false)
  })

  test('an empty season does not break', () => {
    const empty = seasonFigures({ season: 2026, rounds: [], drivers: [], teams: [], results: [], standings: [] })
    expect(empty.drivers).toEqual([])
    expect(teamPace(empty)).toEqual({ rounds: [], teams: [], scaleMax: 1 })
    expect(teammateDuels(empty)).toEqual([])
    expect(pointsByRound(empty).size).toBe(0)
  })
})
