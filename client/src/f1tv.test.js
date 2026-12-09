import { expect, test } from 'bun:test'
import { deflateRawSync } from 'node:zlib'
import { connectScript, linkScript, isExpired, parseToken, tokenInfo } from './f1tv'
import { carRunning, connectF1tv, createPositionBuffer, inflateTopic, latestCarData, positionSamples } from './f1tvFeed'

const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const token = [part({ alg: 'RS256' }), part({ exp: 2000000000, SubscribedProduct: 'F1 TV Pro' }), 'c2lnbmF0dXJl'].join('.')

test('the token is read from what a visitor pastes, in any of the forms the sign-in cookie comes in', () => {
  expect(tokenInfo(token)).toEqual({ expiresAt: '2033-05-18T03:33:20.000Z', product: 'F1 TV Pro' })
  const cookie = JSON.stringify({ data: { subscriptionToken: token } })
  expect(parseToken(token)).toBe(token)
  expect(parseToken(cookie)).toBe(token)
  expect(parseToken(encodeURIComponent(cookie))).toBe(token)
  expect(parseToken(`login-session=${encodeURIComponent(cookie)}`)).toBe(token)
  expect(parseToken('my password')).toBeNull()
  expect(parseToken('{"data":{}}')).toBeNull()
  expect(isExpired(token, Date.parse('2030-01-01'))).toBe(false)
  expect(isExpired(token, Date.parse('2034-01-01'))).toBe(true)
})

test('the connect script only runs on formula1.com and sends the token to the Live page after the #', () => {
  const script = connectScript('http://localhost:3001/live')
  expect(script).toContain(String.raw`/(^|\.)formula1\.com$/.test(location.hostname)`)
  expect(script).toContain(`location.href = "http://localhost:3001/live" + '#f1tv=' + encodeURIComponent(token);`)
  // Nothing else is fetched or sent.
  expect(script).not.toMatch(/fetch|XMLHttpRequest|sendBeacon|new Image|WebSocket/)

  // Run on F1 TV with a signed-in cookie, it opens the Live page with the token after the #.
  const page = { location: { hostname: 'f1tv.formula1.com', href: 'https://f1tv.formula1.com/' } }
  const document = { cookie: `other=1; login-session=${encodeURIComponent(JSON.stringify({ data: { subscriptionToken: token } }))}` }
  new Function('location', 'document', 'console', script)(page.location, document, console)
  expect(page.location.href).toBe(`http://localhost:3001/live#f1tv=${encodeURIComponent(token)}`)

  // Elsewhere it does nothing.
  const elsewhere = { hostname: 'example.com', href: 'https://example.com/' }
  const warnings = []
  new Function('location', 'document', 'console', script)(elsewhere, document, { warn: (text) => warnings.push(text) })
  expect(elsewhere.href).toBe('https://example.com/')
  expect(warnings).toHaveLength(1)

  // A look-alike host is not formula1.com.
  const lookalike = { hostname: 'f1tv-formula1xcom.example', href: 'https://f1tv-formula1xcom.example/' }
  new Function('location', 'document', 'console', script)(lookalike, document, { warn() {} })
  expect(lookalike.href).toBe('https://f1tv-formula1xcom.example/')
})

test('car positions and car data are decoded from the deflated topics', async () => {
  const deflate = (value) => deflateRawSync(Buffer.from(JSON.stringify(value))).toString('base64')
  const position = await inflateTopic(deflate({
    Position: [
      { Timestamp: '2026-12-06T13:20:01.000Z', Entries: { 1: { Status: 'OnTrack', X: 100, Y: 200, Z: 5 }, 44: { X: 0, Y: 0, Z: 0 } } },
      { Timestamp: '2026-12-06T13:20:00.000Z', Entries: { 1: { X: 90, Y: 180 } } }
    ]
  }))
  expect(positionSamples(position)).toEqual([
    { t: Date.parse('2026-12-06T13:20:00.000Z'), cars: { 1: [90, 180] } },
    { t: Date.parse('2026-12-06T13:20:01.000Z'), cars: { 1: [100, 200] } }
  ])
  const carData = await inflateTopic(deflate({
    Entries: [
      { Utc: '2026-12-06T13:20:00.5Z', Cars: { 1: { Channels: { 0: 11000, 2: 301, 3: 8, 4: 100, 5: 0, 45: 0 } } } },
      { Utc: '2026-12-06T13:20:00.2Z', Cars: { 1: { Channels: { 0: 9000, 2: 250, 3: 7, 4: 60, 5: 0 } } } }
    ]
  }))
  expect(latestCarData(carData)[1]).toEqual({ t: Date.parse('2026-12-06T13:20:00.5Z'), rpm: 11000, speed: 301, gear: 8, throttle: 100, brake: 0 })
})

test('positions are played a little behind, between the two samples either side', () => {
  const buffer = createPositionBuffer()
  const t0 = Date.parse('2026-12-06T13:20:00Z')
  // The batch with samples up to t0 + 1000 arrives at this browser's 50_000.
  buffer.add([{ t: t0, cars: { 1: [0, 0] } }, { t: t0 + 1000, cars: { 1: [100, 0] } }], 50_000)
  expect(buffer.at(50_000 + 1000)).toEqual({ 1: [50, 0] })
  expect(buffer.at(50_000 + 60_000)).toBeNull()
})

test('a token Formula 1 refuses (the socket closes before it opens) is reported, and not retried', () => {
  const statuses = []
  class RefusedSocket {
    constructor(url) {
      expect(url).toBe(`wss://livetiming.formula1.com/signalrcore?access_token=${encodeURIComponent(token)}`)
      queueMicrotask(() => this.onclose?.())
    }
    close() {}
  }
  connectF1tv({ token, WebSocketImpl: RefusedSocket, onStatus: (status) => statuses.push(status), onPositions() {}, onCarData() {} })
  return Promise.resolve().then(() => expect(statuses).toEqual(['connecting', 'rejected']))
})

test('the link script copies a link to the Live page with the sign-in after the #, and only on formula1.com', () => {
  const script = linkScript('http://localhost:3001/live')
  expect(script).toContain(String.raw`/(^|\.)formula1\.com$/.test(location.hostname)`)
  expect(script).not.toMatch(/fetch|XMLHttpRequest|sendBeacon|location\.href\s*=/)
  const cookie = `login-session=${encodeURIComponent(JSON.stringify({ data: { subscriptionToken: token } }))}`
  const run = (hostname, copy) => {
    const logged = []
    const copied = []
    const log = (text) => logged.push(text)
    new Function('location', 'document', 'console', 'copy', script)(
      { hostname }, { cookie }, { log, warn: log }, copy === false ? undefined : (text) => copied.push(text)
    )
    return { logged, copied }
  }
  const link = `http://localhost:3001/live#f1tv=${encodeURIComponent(token)}`

  const page = run('f1tv.formula1.com')
  expect(page.copied).toEqual([link])
  expect(page.logged[0]).toStartWith('The link is copied.')
  expect(page.logged[0]).toEndWith(`\n\n${link}`)
  // Without the console's copy(), it prints the link to copy by hand.
  expect(run('f1tv.formula1.com', false).logged[0]).toStartWith('Copy this link.')
  // Elsewhere, nothing.
  expect(run('f1tv-formula1xcom.example').copied).toEqual([])

  // Pasted on the phone, the link gives the sign-in back.
  expect(parseToken(link)).toBe(token)
  expect(parseToken(`  ${link}  `)).toBe(token)
})

test('a car switched off: pedals the feed has no reading for (104) are unknown, and the car is not running', () => {
  const carData = { Entries: [{ Utc: '2026-12-06T13:20:00Z', Cars: { 1: { Channels: { 0: 0, 2: 0, 3: 0, 4: 104, 5: 104 } }, 4: { Channels: { 0: 10500, 2: 0, 3: 1, 4: 15, 5: 100 } } } }] }
  const latest = latestCarData(carData)
  expect(latest[1]).toMatchObject({ rpm: 0, speed: 0, gear: 0, throttle: null, brake: null })
  expect(carRunning(latest[1])).toBe(false)
  // Standing in the pit lane with the engine on is running.
  expect(latest[4]).toMatchObject({ throttle: 15, brake: 100 })
  expect(carRunning(latest[4])).toBe(true)
  expect(carRunning(undefined)).toBe(false)
})
