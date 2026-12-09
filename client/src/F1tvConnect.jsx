import { useEffect, useRef, useState } from 'react'
import { CloseIcon } from './icons'
import { formatDay } from './format'
import { bookmarkletCode, forgetToken, parseToken, saveToken, tokenInfo } from './f1tv'

// What the page can say about its F1 TV connection, from useF1tv's status.
export const F1TV_STATUS = {
  connecting: 'Connecting to Formula 1…',
  retrying: 'The connection to Formula 1 dropped. Reconnecting…',
  receiving: 'Receiving car positions and car data.',
  'no-data': 'Connected, but Formula 1 is not sending car positions for this account. The map shows estimates.',
  rejected: 'Formula 1 did not accept your F1 TV sign-in; it may have run out. Connect again.'
}

// The bookmark the visitor drags to their bookmarks bar. Its address is set on the element directly: it is a
// javascript: link, which React will not render from props.
function BookmarkletLink() {
  const link = useRef(null)
  useEffect(() => {
    link.current?.setAttribute('href', bookmarkletCode(`${window.location.origin}/live`))
  }, [])
  const [hint, setHint] = useState(false)
  return (
    <>
      <a
        ref={link}
        className="button f1tv-bookmarklet"
        draggable="true"
        onClick={(event) => {
          event.preventDefault()
          setHint(true)
        }}
      >
        Connect F1 TV
      </a>
      {hint && <p className="setting-hint" role="status">Drag the button to your bookmarks bar; clicking it here does nothing.</p>}
    </>
  )
}

function PasteToken({ onSaved }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState(null)
  return (
    <form
      className="f1tv-paste"
      onSubmit={(event) => {
        event.preventDefault()
        const token = parseToken(value)
        if (!token) {
          setError('That is not an F1 TV sign-in. Copy the whole value of the login-session cookie.')
          return
        }
        saveToken(token)
        setValue('')
        setError(null)
        onSaved?.()
      }}
    >
      <label className="f1tv-paste-label" htmlFor="f1tv-paste">login-session value</label>
      <input
        id="f1tv-paste"
        className="f1tv-paste-input"
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck="false"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? 'f1tv-paste-error' : undefined}
      />
      {error && <p id="f1tv-paste-error" className="f1tv-error">{error}</p>}
      <button type="submit" className="button button--small">Save in this browser</button>
    </form>
  )
}

// The sheet that connects (or disconnects) the visitor's own F1 TV in this browser.
export default function F1tvSheet({ token, status, timeZone, onClose }) {
  const info = token ? tokenInfo(token) : null
  return (
    <div className="sheet-inner">
      <div className="sheet-head">
        <h2 id="f1tv-title" className="sheet-title" tabIndex={-1} data-autofocus>F1 TV</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <div className="sheet-body f1tv-body">
        {token ? (
          <section className="setting">
            <h3 className="setting-title">Connected in this browser</h3>
            <p className="setting-hint">
              {info?.product ? `${info.product}. ` : ''}
              {info?.expiresAt ? `Your sign-in lasts until ${formatDay(info.expiresAt, timeZone)}.` : ''}
            </p>
            {status && <p className="setting-hint" role="status">{F1TV_STATUS[status]}</p>}
            {!status && <p className="setting-hint">Car positions and car data appear on the Live page while a session is on.</p>}
            <button type="button" className="button button--small" onClick={forgetToken}>Disconnect</button>
          </section>
        ) : (
          <section className="setting">
            <h3 className="setting-title">Real car positions and car data</h3>
            <p className="setting-hint">
              With your own F1 TV subscription, the map shows where the cars really are, and you see each car’s speed,
              gear, throttle and brake.
            </p>
            <ol className="f1tv-steps">
              <li>
                Drag this button to your bookmarks bar:
                <BookmarkletLink />
              </li>
              <li>
                Open <a href="https://f1tv.formula1.com" target="_blank" rel="noreferrer">F1 TV</a> and sign in there,
                if you are not signed in already.
              </li>
              <li>On that page, click the bookmark. It brings you back here, connected.</li>
            </ol>
          </section>
        )}

        <section className="setting">
          <h3 className="setting-title">Your sign-in stays in this browser</h3>
          <p className="setting-hint">
            This site’s server never receives it. The bookmark puts it after the # in the address, a part browsers never
            send to a server, and this page then connects to Formula 1 directly. Only your F1 TV sign-in is read, never
            your password. Use it with your own account only. This is unofficial and may stop working if Formula 1
            changes its site.
          </p>
        </section>

        {!token && (
          <details className="f1tv-more">
            <summary>No bookmarks bar? Paste instead</summary>
            <p className="setting-hint">
              On a computer where you are signed in to F1 TV, open the browser’s developer tools on formula1.com, find
              the cookie named login-session (Application, then Cookies) and copy its value here.
            </p>
            <PasteToken />
          </details>
        )}
      </div>
    </div>
  )
}
