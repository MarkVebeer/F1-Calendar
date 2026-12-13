import { describe, expect, test } from 'bun:test'
import { feedLinks, feedQuery, loadFeedChoice, saveFeedChoice, weekendFeedLink } from './feedLink.js'

const memory = () => {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
}

describe('calendar feed links', () => {
  test('the defaults give the plain link; a choice adds only what differs', () => {
    expect(feedQuery()).toBe('')
    expect(feedQuery({ sessions: ['race', 'q'], reminder: 30 })).toBe('?sessions=race,q&reminder=30')
    expect(feedQuery({ sessions: ['q', 'race'] })).toBe('?sessions=race,q')
  })

  test('https, webcal and Google Calendar links', () => {
    const links = feedLinks({ sessions: ['race'], reminder: 0 }, 'https://f1.example.com')
    expect(links.https).toBe('https://f1.example.com/api/calendar.ics?sessions=race')
    expect(links.webcal).toBe('webcal://f1.example.com/api/calendar.ics?sessions=race')
    expect(links.google).toBe('https://calendar.google.com/calendar/render?cid=webcal%3A%2F%2Ff1.example.com%2Fapi%2Fcalendar.ics%3Fsessions%3Drace')
    expect(weekendFeedLink('2027/bahrain')).toBe('/api/calendar.ics?weekend=2027/bahrain')
  })

  test('the choice is kept, and a broken or empty one falls back to everything', () => {
    const storage = memory()
    expect(loadFeedChoice(storage).sessions.length).toBe(6)
    saveFeedChoice({ sessions: ['race', 'nonsense'], reminder: 15 }, storage)
    expect(loadFeedChoice(storage)).toEqual({ sessions: ['race'], reminder: 15 })
    saveFeedChoice({ sessions: [], reminder: 7 }, storage)
    expect(loadFeedChoice(storage)).toEqual({ sessions: ['race', 'q', 'sprint', 'sq', 'fp', 'testing'], reminder: 0 })
    storage.setItem('f1-calendar-feed', '{broken')
    expect(loadFeedChoice(storage).reminder).toBe(0)
  })
})
