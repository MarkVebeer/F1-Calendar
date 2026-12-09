// The visitor's own F1 TV sign-in, kept in this browser only.
//
// This site's server never sees it. A bookmark run on formula1.com reads the visitor's sign-in token there and
// opens the Live page with the token after the # in the address (#f1tv=…): browsers never send that part to a
// server, and the page takes it out of the address before anything else runs. The token is then kept in this
// browser's storage and used for one thing: the page's own connection to Formula 1's live timing, for the car
// positions and car data that need an F1 TV subscription. Nothing here asks for or sees a password.

import { useEffect, useState } from 'react'

const STORAGE_KEY = 'f1-calendar:f1tv-token'
const HASH_PREFIX = '#f1tv='
// Set for this tab when a token just arrived, so the page can say so once.
const ARRIVED_KEY = 'f1-calendar:f1tv-arrived'
const CHANGE_EVENT = 'f1tv-token-change'
const ARRIVAL_EVENT = 'f1tv-arrival'

function decodePart(part) {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
}

// What the token says about itself: { expiresAt, product } (either may be null), or null for something that
// is not a token at all. The signature is not checked here; Formula 1 checks it.
export function tokenInfo(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3 || parts.some((part) => !/^[\w-]+$/.test(part))) return null
  try {
    const payload = decodePart(parts[1])
    const exp = Number(payload.exp)
    return {
      expiresAt: Number.isFinite(exp) ? new Date(exp * 1000).toISOString() : null,
      product: typeof payload.SubscribedProduct === 'string' ? payload.SubscribedProduct : null
    }
  } catch {
    return null
  }
}

// The token from what a visitor pastes: the token itself, the login-session cookie's value
// ({"data":{"subscriptionToken":"…"}}, as stored or URL-encoded), or a whole "login-session=…" line.
export function parseToken(input) {
  let value = String(input || '').trim().replace(/^login-session=/, '')
  for (let round = 0; round < 2 && /%7B|%22/i.test(value); round += 1) {
    try {
      value = decodeURIComponent(value)
    } catch {
      break
    }
  }
  if (value.startsWith('{')) {
    try {
      value = String(JSON.parse(value)?.data?.subscriptionToken || '')
    } catch {
      return null
    }
  }
  return tokenInfo(value) ? value : null
}

export function isExpired(token, nowMs = Date.now()) {
  const info = tokenInfo(token)
  if (!info) return true
  return info.expiresAt !== null && Date.parse(info.expiresAt) <= nowMs
}

export function readToken() {
  try {
    const token = localStorage.getItem(STORAGE_KEY)
    if (!token) return null
    if (isExpired(token)) {
      localStorage.removeItem(STORAGE_KEY)
      return null
    }
    return token
  } catch {
    return null
  }
}

export function saveToken(token) {
  try {
    localStorage.setItem(STORAGE_KEY, token)
  } catch {
    // Private windows may refuse storage; the token then lasts for this page only.
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: token }))
}

export function forgetToken() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing kept.
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: null }))
}

// Runs once, before the app renders: takes a token the bookmark put after the # and removes it from the
// address at once, so it is not left in the address bar, the history or a copied link.
export function takeTokenFromAddress() {
  if (!window.location.hash.startsWith(HASH_PREFIX)) return
  let raw = ''
  try {
    raw = decodeURIComponent(window.location.hash.slice(HASH_PREFIX.length))
  } catch {
    raw = ''
  }
  history.replaceState(history.state, '', window.location.pathname + window.location.search)
  const token = parseToken(raw)
  try {
    sessionStorage.setItem(ARRIVED_KEY, token && !isExpired(token) ? 'connected' : 'invalid')
  } catch {
    // Only the confirmation is lost.
  }
  if (token && !isExpired(token)) saveToken(token)
  window.dispatchEvent(new CustomEvent(ARRIVAL_EVENT))
}

// Calls back when the bookmark brings a token to a page that is already open.
export function onArrival(callback) {
  window.addEventListener(ARRIVAL_EVENT, callback)
  return () => window.removeEventListener(ARRIVAL_EVENT, callback)
}

// 'connected' or 'invalid' once after the bookmark brought the visitor here, otherwise null. Read once per
// arrival and then remembered for this page, so asking again (React does, in development) gives the same answer.
let arrivalSeen = null
export function takeArrival() {
  try {
    const arrival = sessionStorage.getItem(ARRIVED_KEY)
    sessionStorage.removeItem(ARRIVED_KEY)
    if (arrival) arrivalSeen = arrival
  } catch {
    // Storage refused: nothing to say.
  }
  return arrivalSeen
}

// Forgets the arrival once the visitor has dismissed it.
export function dismissArrival() {
  arrivalSeen = null
}

// The token, kept current across this page's parts and other tabs; null when not connected.
export function useF1tvToken() {
  const [token, setToken] = useState(readToken)
  useEffect(() => {
    const onChange = () => setToken(readToken())
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY || event.key === null) onChange()
    }
    window.addEventListener(CHANGE_EVENT, onChange)
    window.addEventListener('storage', onStorage)
    // Drop the token when it runs out while the page is open.
    const timer = setInterval(onChange, 60 * 1000)
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange)
      window.removeEventListener('storage', onStorage)
      clearInterval(timer)
    }
  }, [])
  return token
}

// The bookmark: run on formula1.com, it reads the visitor's sign-in token there and opens `liveUrl` with it
// after the #. It sends the token nowhere else.
export function bookmarkletCode(liveUrl) {
  const target = JSON.stringify(liveUrl)
  const script = `(()=>{
if(!/(^|\\.)formula1\\.com$/.test(location.hostname)){alert('Open formula1.com, sign in to F1 TV there, then click this bookmark on that page.');return}
const c=document.cookie.split('; ').find(x=>x.indexOf('login-session=')===0);
let t='';
try{t=JSON.parse(decodeURIComponent(c.slice(14))).data.subscriptionToken||''}catch(e){}
if(!t){alert('No F1 TV sign-in found on this page. Sign in to F1 TV, then click this bookmark again. If you are signed in, use “Paste instead” on the F1 Calendar Live page.');return}
location.href=${target}+'#f1tv='+encodeURIComponent(t)
})()`
  return `javascript:${encodeURIComponent(script.replace(/\n/g, ''))}`
}
