import { useCallback, useState } from 'react'

// The visitor's display timezone, shared by every page and remembered in their browser.
const TIMEZONE_KEY = 'f1-timezone'

export const ALL_TIMEZONES = (() => {
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return ['UTC']
  }
})()

export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

function storedTimeZone() {
  try {
    return localStorage.getItem(TIMEZONE_KEY) || deviceTimeZone()
  } catch {
    return deviceTimeZone()
  }
}

export function useTimeZone() {
  const [timeZone, setTimeZone] = useState(storedTimeZone)
  const changeTimeZone = useCallback((zone) => {
    setTimeZone(zone)
    try {
      localStorage.setItem(TIMEZONE_KEY, zone)
    } catch {
      // the choice then lasts for this visit only
    }
  }, [])
  return [timeZone, changeTimeZone]
}
