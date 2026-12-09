import { test, expect } from 'bun:test'
import { describeChange, formatPoints, gridChange, listedWeekends, parseResultsRoute, pickSession, qualifyingBest, resultsHash, resultsHref, rowMark, sameRoute } from './resultsModel'

test('result routes read and write the season, view, weekend and session', () => {
  expect(parseResultsRoute('')).toEqual({ season: null, view: 'races', round: null, weekend: null, session: null })
  expect(parseResultsRoute('#/2026')).toEqual({ season: 2026, view: 'races', round: null, weekend: null, session: null })
  expect(parseResultsRoute('#/2026/standings/12')).toEqual({ season: 2026, view: 'standings', round: 12, weekend: null, session: null })
  expect(parseResultsRoute('#/2026/standings')).toMatchObject({ view: 'standings', round: null })
  expect(parseResultsRoute('#/2026/Yas_Marina/Q')).toMatchObject({ season: 2026, weekend: 'yas_marina', session: 'q' })
  expect(parseResultsRoute('#/losail')).toMatchObject({ season: null })

  expect(resultsHash({ season: 2026 })).toBe('#/2026')
  expect(resultsHash({ season: 2026, view: 'standings', round: 3 })).toBe('#/2026/standings/3')
  expect(resultsHash({ season: 2026, weekend: 'yas_marina', session: 'race' })).toBe('#/2026/yas_marina/race')
  expect(resultsHash({ season: null })).toBe('')
  expect(resultsHref({ season: 2026, weekend: 'yas_marina', session: 'q' })).toBe('/results#/2026/yas_marina/q')
  expect(resultsHref({ season: null })).toBe('/results')
  expect(sameRoute(parseResultsRoute('#/2026/yas_marina'), parseResultsRoute('#/2026/YAS_MARINA/'))).toBe(true)
  expect(sameRoute(parseResultsRoute('#/2026/yas_marina'), parseResultsRoute('#/2026/yas_marina/q'))).toBe(false)
})

test('a weekend opens on the session asked for, else the newest with results', () => {
  const sessions = [
    { key: 'fp1', available: true },
    { key: 'q', available: true },
    { key: 'race', available: false }
  ]
  expect(pickSession(sessions, 'fp1').key).toBe('fp1')
  expect(pickSession(sessions, null).key).toBe('q')
  expect(pickSession(sessions, 'sprint').key).toBe('q')
  expect(pickSession([{ key: 'fp1', available: false }], null).key).toBe('fp1')
  expect(pickSession([], null)).toBe(null)
})

test('each kind of session is judged by its own figure', () => {
  expect(qualifyingBest({ q1: '1:24.5', q2: '1:24.1', q3: null })).toEqual({ part: 'Q2', time: '1:24.1' })
  expect(qualifyingBest({ q1: '1:24.5', q2: '1:24.1', q3: '1:23.9' }, 'sq')).toEqual({ part: 'SQ3', time: '1:23.9' })
  expect(qualifyingBest({})).toEqual({ part: null, time: null })
  expect(rowMark('practice', { best: '1:26.381' })).toBe('1:26.381')
  expect(rowMark('race', { time: '+1.672' })).toBe('+1.672')
  expect(rowMark('qualifying', { q1: '1:25.0' }, 'q')).toBe('1:25.0')
})

test('places gained are counted from the grid, and a pit-lane start or a retirement shows none', () => {
  expect(gridChange({ classified: true, pos: 1, grid: 4 })).toBe(3)
  expect(gridChange({ classified: true, pos: 5, grid: 0 })).toBe(null)
  expect(gridChange({ classified: false, pos: 20, grid: 2 })).toBe(null)
  expect(describeChange(3)).toEqual({ direction: 'up', places: 3, label: 'Up 3 places' })
  expect(describeChange(-1)).toEqual({ direction: 'down', places: 1, label: 'Down 1 place' })
  expect(describeChange(0)).toBe(null)
  expect(formatPoints(25)).toBe('25')
  expect(formatPoints(12.5)).toBe('12.5')
})

test('the season list keeps weekends that have started, newest first', () => {
  const weekend = (round, statuses, available = []) => ({
    round,
    sessions: statuses.map((status, index) => ({ key: `s${index}`, status, available: available.includes(index) }))
  })
  const listed = listedWeekends([
    weekend(1, ['done', 'done'], [0, 1]),
    weekend(2, ['done', 'live'], [0]),
    weekend(3, ['upcoming', 'upcoming'])
  ])
  expect(listed.map((item) => item.round)).toEqual([2, 1])
})
