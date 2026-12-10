import { describe, expect, test } from 'bun:test'
import { lapSeconds, liveBoard, liveNeutral, liveOrder, liveWindow, parseLiveGap, recentPaces, recordLaps } from './strategyModel'

const LOSSES = { normal: 22, sc: 13, vsc: 15, typical: false }

const car = (number, position, gap, interval, laps, extra = {}) => ({
  number: String(number),
  code: `C${number}`,
  position,
  gap,
  interval,
  tyre: { compound: 'MEDIUM', laps, fresh: false, stint: 1 },
  retired: false,
  stopped: false,
  inPit: false,
  ...extra
})

// Seven cars at the end of a lap: five on the lead lap (two of them close together), two lapped, and one out.
function liveView(flag = 'green') {
  const cars = [
    car(1, 1, 'LAP 30', 'LAP 30', 25, { tyre: { compound: 'HARD', laps: 25, fresh: false, stint: 1 } }),
    car(4, 2, '+2.100', '+2.100', 20),
    car(16, 3, '+4.000', '+1.900', 22),
    car(81, 4, '+30.500', '+26.500', 9),
    car(44, 5, '+31.200', '+0.700', 9),
    car(22, 6, '1 L', '1 L', 30),
    car(31, 7, '1 L', '+5.000', 30),
    car(10, 8, '', '', 4, { retired: true })
  ]
  return { track: { flag }, session: { kind: 'race' }, order: cars.map((item) => item.number), cars: Object.fromEntries(cars.map((item) => [item.number, item])) }
}

describe('live pit board', () => {
  test('gaps and intervals as the timing writes them', () => {
    expect(parseLiveGap('+8.790')).toEqual({ seconds: 8.79 })
    expect(parseLiveGap('+1:02.345')).toEqual({ seconds: 62.345 })
    expect(parseLiveGap('1 L')).toEqual({ laps: 1 })
    expect(parseLiveGap('+2 LAPS')).toEqual({ laps: 2 })
    expect(parseLiveGap('LAP 58')).toEqual({ leader: true })
    expect(parseLiveGap('')).toBeNull()
    expect(parseLiveGap(null)).toBeNull()
  })

  test('cars on the road: the lead lap by gap, lapped cars as their own group by interval, retired cars left out', () => {
    const order = liveOrder(liveView())
    expect(order.map((row) => [row.number, row.group, row.time])).toEqual([
      ['1', 0, 0],
      ['4', 0, 2.1],
      ['16', 0, 4],
      ['81', 0, 30.5],
      ['44', 0, 31.2],
      ['22', 1, 0],
      ['31', 1, 5]
    ])
  })

  test('where each car rejoins after a 22 s stop, and how much room it had', () => {
    const board = liveBoard(liveView(), LOSSES)
    expect(board.loss).toBe(22)
    const row = (number) => board.rows.find((item) => item.number === number)

    expect(row('1').rejoin).toMatchObject({ position: 3, lost: 2, ahead: { number: '16' }, behind: { number: '81' }, traffic: false })
    expect(row('1').rejoin.ahead.gap).toBeCloseTo(18, 6)
    expect(row('1').rejoin.margin).toBeCloseTo(2.1 - 22, 6)

    // Car 16 has 26.5 s to the car behind: a free stop with 4.5 s to spare.
    expect(row('16').rejoin).toMatchObject({ position: 3, lost: 0 })
    expect(row('16').rejoin.margin).toBeCloseTo(4.5, 6)
    expect(row('16').rejoin.chaser.number).toBe('81')
    expect(row('16').rejoin.chaser.gap).toBeCloseTo(26.5, 6)
    expect(row('44').rejoin.chaser).toBeNull()
    expect(row('16').chances).toEqual(['free'])

    // Car 4 is 2.1 s behind the leader on younger tyres than the leader's: an undercut.
    expect(row('4').chances).toEqual(['undercut'])
    expect(row('4').undercutOn).toBe('1')

    // Lapped cars stay behind everyone on the lead lap.
    expect(row('22').rejoin).toMatchObject({ position: 7, lost: 1 })
    expect(row('31').rejoin).toMatchObject({ position: 7, lost: 0 })
    expect(row('31').tyre).toEqual({ compound: 'medium', age: 30, fresh: false })
  })

  test('a Safety Car makes every stop cheap, a red flag free, and a slow stop costs more', () => {
    const sc = liveBoard(liveView('sc'), LOSSES)
    expect(sc.neutral).toBe('sc')
    expect(sc.loss).toBe(13)
    expect(sc.rows.find((item) => item.number === '16').chances).toEqual(['free', 'cheap'])

    const red = liveBoard(liveView('red'), LOSSES, { extra: 3 })
    expect(red.loss).toBe(0)
    for (const item of red.rows) {
      expect(item.chances).toEqual(['free'])
      expect(item.rejoin.traffic).toBe(false)
    }

    const slow = liveBoard(liveView(), LOSSES, { extra: 3 })
    expect(slow.loss).toBe(25)
    expect(slow.rows.find((item) => item.number === '16').rejoin.margin).toBeCloseTo(1.5, 6)
  })

  test('a what-if flag prices the stop as if it were out, whatever the track shows', () => {
    const whatIf = liveBoard(liveView(), LOSSES, { neutral: 'vsc' })
    expect(whatIf.neutral).toBe('vsc')
    expect(whatIf.loss).toBe(15)
    const green = liveBoard(liveView('sc'), LOSSES, { neutral: null })
    expect(green.neutral).toBeNull()
    expect(green.loss).toBe(22)
  })

  test('the flag in force: a yellow is a green for a stop, a suspended race is a red flag', () => {
    expect(liveNeutral(liveView('yellow'))).toBeNull()
    expect(liveNeutral(liveView('vsc'))).toBe('vsc')
    expect(liveNeutral({ ...liveView('green'), status: 'suspended' })).toBe('red')
  })

  test('a car in the pit lane has no rejoin of its own', () => {
    const view = liveView()
    view.cars['81'] = { ...view.cars['81'], inPit: true }
    const board = liveBoard(view, LOSSES)
    expect(board.rows.find((item) => item.number === '81').rejoin).toBeNull()
    expect(board.rows.find((item) => item.number === '44').rejoin.position).toBe(5)
  })

  test('lap times as the timing writes them', () => {
    expect(lapSeconds('1:24.243')).toBeCloseTo(84.243, 6)
    expect(lapSeconds('84.5')).toBe(84.5)
    expect(lapSeconds('')).toBeNull()
    expect(lapSeconds(undefined)).toBeNull()
  })

  test('laps are kept as they come, and only clean ones make a pace', () => {
    const at = (laps, times, extra = {}) => {
      const view = liveView(extra.flag)
      for (const [number, time] of Object.entries(times)) {
        view.cars[number] = { ...view.cars[number], laps, lastLap: { value: time }, ...(extra[number] || {}) }
      }
      return view
    }
    let history = new Map()
    history = recordLaps(history, at(28, { 1: '1:20.000', 4: '1:20.500' }))
    history = recordLaps(history, at(28, { 1: '1:20.000', 4: '1:20.500' }))
    expect(history.get('1').length).toBe(1)
    history = recordLaps(history, at(29, { 1: '1:20.400', 4: '1:21.000' }))
    // Car 4 stops: its in lap and out lap do not count.
    history = recordLaps(history, at(30, { 1: '1:20.200', 4: '1:39.000' }, { 4: { inPit: true } }))
    history = recordLaps(history, at(31, { 1: '1:20.300', 4: '1:30.000' }, { 4: { tyre: { compound: 'HARD', laps: 1, fresh: true, stint: 2 } } }))
    // A Safety Car lap does not count either.
    history = recordLaps(history, at(32, { 1: '1:45.000', 4: '1:46.000' }, { flag: 'sc', 4: { tyre: { compound: 'HARD', laps: 2, fresh: true, stint: 2 } } }))
    expect(history.get('4').map((item) => item.clean)).toEqual([true, true, false, false, false])
    const paces = recentPaces(history)
    expect(paces.get('1')).toBeCloseTo(80.25, 6)
    expect(paces.get('4')).toBeCloseTo(80.75, 6)
  })

  test('the next laps: where a stop then would put a car, as the gaps grow and shrink at each car’s pace', () => {
    // Car 4 is 2.1 s behind the leader and 1.9 s ahead of car 16, and half a second a lap slower than both.
    const paces = new Map([['1', 80], ['4', 80.5], ['16', 80], ['81', 81], ['44', 81], ['22', 82], ['31', 82]])
    const window = liveWindow(liveView(), LOSSES, '4', paces, { laps: 3 })
    expect(window.map((item) => item.position)).toEqual([3, 3, 3, 3])
    expect(window[0].ahead.number).toBe('16')
    expect(window[0].ahead.gap).toBeCloseTo(2.1 + 22 - 4, 6)
    // Each lap car 4 loses 0.5 s to car 16, so it comes out further behind it.
    expect(window[3].ahead.gap).toBeCloseTo(2.1 + 22 - 4 + 1.5, 6)

    // Car 1, the leader, is 30.5 s up on car 81 and 31.2 s on car 44, both a second a lap slower: a 22 s stop
    // keeps it ahead of them on any lap...
    const leader = liveWindow(liveView(), LOSSES, '1', paces, { laps: 5 })
    expect(leader.map((item) => item.position)).toEqual([3, 3, 3, 3, 3, 3])
    // ...but a slow, 33 s stop drops it behind both now; in two laps 44 has lost enough, in three 81 has too.
    const slow = liveWindow(liveView(), LOSSES, '1', paces, { laps: 5, extra: 11 })
    expect(slow.map((item) => item.position)).toEqual([5, 5, 4, 3, 3, 3])
  })

  test('no window without paces, or for a car in the pit lane', () => {
    expect(liveWindow(liveView(), LOSSES, '4', new Map())).toEqual([])
    const view = liveView()
    view.cars['4'] = { ...view.cars['4'], inPit: true }
    expect(liveWindow(view, LOSSES, '4', new Map([['4', 80]]))).toEqual([])
  })
})
