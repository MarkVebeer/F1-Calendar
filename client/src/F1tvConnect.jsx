import { useMemo, useRef, useState } from 'react'
import { CloseIcon } from './icons'
import { formatDay } from './format'
import { connectScript, forgetToken, linkScript, parseToken, saveToken, tokenInfo } from './f1tv'

// What the page can say about its F1 TV connection, from useF1tv's status.
export const F1TV_STATUS = {
  connecting: 'Connecting to Formula 1…',
  retrying: 'The connection to Formula 1 dropped. Reconnecting…',
  receiving: 'Receiving car positions and car data.',
  'no-data': 'Connected, but Formula 1 is not sending car positions for this account. The map shows estimates.',
  rejected: 'Formula 1 did not accept your F1 TV sign-in; it may have run out. Connect again.'
}

// A script the visitor copies, shown in full so they can read what they paste, with a button that copies it.
function ScriptBlock({ make, label }) {
  const script = useMemo(() => make(`${window.location.origin}/live`), [make])
  const code = useRef(null)
  const [copied, setCopied] = useState(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(script)
      setCopied('Copied.')
    } catch {
      // No clipboard access: select the script so Ctrl+C (or Cmd+C) copies it.
      const range = document.createRange()
      range.selectNodeContents(code.current)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      setCopied('Selected: press Ctrl+C (Cmd+C on a Mac) to copy it.')
    }
  }
  return (
    <div className="f1tv-script">
      <button type="button" className="button button--small" onClick={copy}>Copy script</button>
      {copied && <p className="setting-hint" role="status">{copied}</p>}
      <pre className="f1tv-script-code" tabIndex={0} aria-label={label}><code ref={code}>{script}</code></pre>
    </div>
  )
}

function PasteToken({ onSaved, id = 'f1tv-paste' }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState(null)
  return (
    <form
      className="f1tv-paste"
      onSubmit={(event) => {
        event.preventDefault()
        const token = parseToken(value)
        if (!token) {
          setError('That is not an F1 TV sign-in. Paste the whole link, or the whole value of the login-session cookie.')
          return
        }
        saveToken(token)
        setValue('')
        setError(null)
        onSaved?.()
      }}
    >
      <label className="f1tv-paste-label" htmlFor={id}>Link or sign-in</label>
      <input
        id={id}
        className="f1tv-paste-input"
        type="text"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck="false"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && <p id={`${id}-error`} className="f1tv-error">{error}</p>}
      <button type="submit" className="button button--small">Save in this browser</button>
    </form>
  )
}

// The sheet that connects (or disconnects) the visitor's own F1 TV in this browser.
export default function F1tvSheet({ token, status, timeZone, onClose }) {
  const info = token ? tokenInfo(token) : null
  // On a touch screen the phone steps come first.
  const onPhone = useMemo(() => window.matchMedia?.('(pointer: coarse)').matches ?? false, [])
  const computer = (
    <section className="setting">
      <h3 className="setting-title">On a computer</h3>
      <ol className="f1tv-steps">
        <li>
          Copy this script. It is short, so you can read what it does first:
          <ScriptBlock make={connectScript} label="The connect script" />
        </li>
        <li>
          Open <a href="https://f1tv.formula1.com" target="_blank" rel="noreferrer">F1 TV</a> on the computer and sign
          in there, if you are not signed in already.
        </li>
        <li>
          On F1 TV, open the browser’s console: press F12 and choose Console (Cmd+Option+J in Chrome on a Mac,
          Cmd+Option+C in Safari once its developer menu is on).
        </li>
        <li>
          Paste the script and press Enter. Chrome and Edge first ask you to type “allow pasting”: a fair warning,
          as you should only paste code you can read.
        </li>
        <li>It brings you back here, connected.</li>
      </ol>
    </section>
  )
  const phone = (
    <section className="setting">
      <h3 className="setting-title">On a phone or tablet</h3>
      <ol className="f1tv-steps">
        <li>
          On a computer, open this page and copy this script instead:
          <ScriptBlock make={linkScript} label="The link script" />
        </li>
        <li>
          Run it on <a href="https://f1tv.formula1.com" target="_blank" rel="noreferrer">F1 TV</a> the same way: signed
          in, in the browser’s console (F12, then Console). It copies a link.
        </li>
        <li>
          Send the link to yourself only, for example in an email or a note to yourself. Until it runs out it lets
          anyone who has it watch on your account, so delete the message once you are connected.
        </li>
        <li>
          Open the link on your phone, or paste it here:
          <PasteToken />
        </li>
      </ol>
    </section>
  )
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
          <>
            <section className="setting">
              <h3 className="setting-title">Real car positions and car data</h3>
              <p className="setting-hint">
                With your own F1 TV subscription, the map shows where the cars really are, and you see each car’s speed,
                gear, throttle and brake. You connect on a computer, where a browser console can run a short script;
                a phone or tablet gets a link from that computer.
              </p>
            </section>
            {onPhone ? <>{phone}{computer}</> : <>{computer}{phone}</>}
          </>
        )}

        <section className="setting">
          <h3 className="setting-title">Your sign-in stays in this browser</h3>
          <p className="setting-hint">
            This site’s server never receives it. The scripts put it after the # in the address, a part browsers never
            send to a server, and this page then connects to Formula 1 directly. Only your F1 TV sign-in is read, never
            your password. Use it with your own account only. This is unofficial and may stop working if Formula 1
            changes its site.
          </p>
        </section>

        {!token && (
          <details className="f1tv-more">
            <summary>Without a script</summary>
            <p className="setting-hint">
              On a computer where you are signed in to F1 TV, open the browser’s developer tools on formula1.com, find
              the cookie named login-session (Application, then Cookies) and paste its value here.
            </p>
            <PasteToken id="f1tv-paste-cookie" />
          </details>
        )}
      </div>
    </div>
  )
}
