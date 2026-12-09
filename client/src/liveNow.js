import { useEffect, useState } from 'react'

// Whether a session is running right now, for the header's live dot: { on, session } from GET /api/live/now.
// One shared answer for the whole site, asked once a minute while the tab is shown (and at once when it is
// shown again), so moving between pages does not ask again.
const POLL_MS = 60 * 1000
let current = { on: false, session: null }
let checkedAt = 0
let timer = null
let users = 0
const listeners = new Set()

function publish(next) {
  if (next.on === current.on && next.session === current.session) return
  current = next
  for (const listener of listeners) listener(current)
}

async function check() {
  clearTimeout(timer)
  timer = null
  if (!users || document.hidden) return
  checkedAt = Date.now()
  try {
    const response = await fetch('/api/live/now')
    if (response.ok) {
      const body = await response.json()
      publish({ on: Boolean(body.on), session: body.session || null })
    }
  } catch {
    // Keeps the last answer; the next check may get through.
  }
  if (users && !document.hidden) timer = setTimeout(check, POLL_MS)
}

function onVisibility() {
  if (document.hidden) {
    clearTimeout(timer)
    timer = null
  } else if (!timer) {
    // A recent answer is still good; otherwise ask now.
    const wait = Math.max(0, POLL_MS - (Date.now() - checkedAt))
    timer = setTimeout(check, wait)
  }
}

// known: what the page already knows from its own live stream (the Live page); while it is given, nothing is asked.
export function useLiveNow(known) {
  const [state, setState] = useState(current)
  const asking = known === undefined
  useEffect(() => {
    if (!asking) return undefined
    listeners.add(setState)
    users += 1
    if (users === 1) {
      document.addEventListener('visibilitychange', onVisibility)
      onVisibility()
    }
    setState(current)
    return () => {
      listeners.delete(setState)
      users -= 1
      if (!users) {
        clearTimeout(timer)
        timer = null
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [asking])
  useEffect(() => {
    if (!asking) publish(known)
  }, [asking, known?.on, known?.session])
  return asking ? state : known
}
