// The visitor's own F1 TV sign-in, kept in this browser only.
//
// This site's server never sees it. A short script the visitor pastes into the browser's console on F1 TV reads
// their sign-in token there and opens the Live page with the token after the # in the address (#f1tv=…):
// browsers never send that part to a server, and the page takes it out of the address before anything else runs. The token is then kept in this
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
// ({"data":{"subscriptionToken":"…"}}, as stored or URL-encoded), a whole "login-session=…" line, or the
// link the phone script copies (…/live#f1tv=…).
export function parseToken(input) {
  let value = String(input || '').trim().replace(/^login-session=/, '')
  const linked = value.match(/[#&]f1tv=([^&\s]+)/)
  if (linked) {
    try {
      value = decodeURIComponent(linked[1])
    } catch {
      return null
    }
  }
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

// Runs once, before the app renders: takes a token the connect script put after the # and removes it from the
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

// Calls back when the connect script brings a token to a page that is already open.
export function onArrival(callback) {
  window.addEventListener(ARRIVAL_EVENT, callback)
  return () => window.removeEventListener(ARRIVAL_EVENT, callback)
}

// 'connected' or 'invalid' once after the connect script brought the visitor here, otherwise null. Read once per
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

// The script the visitor pastes into the developer tools console on F1 TV: it reads their sign-in token there
// and opens `liveUrl` with it after the #. It is short and readable on purpose, so anyone can see that it
// sends the token nowhere else.
export function connectScript(liveUrl) {
  return `// F1 Calendar: connect F1 TV in this browser. Reads your F1 TV sign-in on this page
// and opens the F1 Calendar Live page with it. It sends it nowhere else.
(() => {
  if (!/(^|\\.)formula1\\.com$/.test(location.hostname)) {
    return console.warn('Run this on f1tv.formula1.com, signed in to F1 TV.');
  }
  const cookie = document.cookie.split('; ').find((part) => part.startsWith('login-session='));
  let token = '';
  try {
    token = JSON.parse(decodeURIComponent(cookie.slice('login-session='.length))).data.subscriptionToken || '';
  } catch {}
  if (!token) {
    return console.warn('No F1 TV sign-in found. Sign in to F1 TV on this page, then run this again.');
  }
  location.href = ${JSON.stringify(liveUrl)} + '#f1tv=' + encodeURIComponent(token);
})();
`
}

// The script for another device, such as a phone, where nothing can be pasted into a console: run on F1 TV on
// a computer, it copies a link to the Live page with the sign-in after the #, to send to yourself and open on
// the phone (or paste on the Live page there). It uses the console's own copy(), and prints the link as well.
export function linkScript(liveUrl) {
  return `// F1 Calendar: copy a link that connects F1 TV on another device, such as your phone.
// Reads your F1 TV sign-in on this page and copies the link. It sends it nowhere.
(() => {
  if (!/(^|\\.)formula1\\.com$/.test(location.hostname)) {
    return console.warn('Run this on f1tv.formula1.com, signed in to F1 TV.');
  }
  const cookie = document.cookie.split('; ').find((part) => part.startsWith('login-session='));
  let token = '';
  try {
    token = JSON.parse(decodeURIComponent(cookie.slice('login-session='.length))).data.subscriptionToken || '';
  } catch {}
  if (!token) {
    return console.warn('No F1 TV sign-in found. Sign in to F1 TV on this page, then run this again.');
  }
  const link = ${JSON.stringify(liveUrl)} + '#f1tv=' + encodeURIComponent(token);
  let copied = false;
  try {
    if (typeof copy === 'function') {
      copy(link);
      copied = true;
    }
  } catch {}
  console.log((copied ? 'The link is copied. ' : 'Copy this link. ') +
    'Send it only to yourself, then open it on your phone or paste it on the F1 Calendar Live page there:\\n\\n' + link);
})();
`
}
