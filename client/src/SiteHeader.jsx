import { BellIcon, MoonIcon, SettingsIcon, SunIcon } from './icons'
import { useLiveNow } from './liveNow'

const PAGES = [
  ['calendar', '/', 'Calendar'],
  ['results', '/results', 'Results'],
  ['live', '/live', 'Live'],
  ['telemetry', '/telemetry', 'Telemetry']
]

// The public pages' header: the wordmark, the Calendar / Results / Live / Telemetry switch, and the Discord, theme and settings
// actions. The switch sits under the wordmark row on phones and beside the wordmark from 720px.
// The calendar's wordmark is its page heading; elsewhere the wordmark leads home and the page has its own.
// While a session runs, the Live switch carries a pulsing dot; liveNow is given by the Live page, which knows.
export default function SiteHeader({ page, resolvedTheme, onToggleTheme, onOpenSettings, liveNow }) {
  const isHome = page === 'calendar'
  const onAir = useLiveNow(liveNow)
  return (
    <header className="cal-header">
      {isHome ? (
        <h1 className="wordmark">F1 <span>Calendar</span></h1>
      ) : (
        <a className="wordmark" href="/" data-nav>F1 <span>Calendar</span></a>
      )}

      <nav className="page-switch" aria-label="Pages">
        {PAGES.map(([id, href, label]) => (
          <a
            key={id}
            href={href}
            data-nav
            aria-current={page === id ? 'page' : undefined}
            title={id === 'live' && onAir.on ? `Live now${onAir.session ? `: ${onAir.session}` : ''}` : undefined}
          >
            <span className="page-switch-label">
              {label}
              {id === 'live' && onAir.on && (
                <>
                  <span className="live-dot page-switch-dot" aria-hidden="true" />
                  <span className="sr-only">, on now</span>
                </>
              )}
            </span>
          </a>
        ))}
      </nav>

      <div className="header-actions">
        {/* The way in for server admins; the admin panel stays reachable by its address only. */}
        <a className="header-link" href="/discord" aria-label="Discord reminders" title="Discord reminders">
          <BellIcon size={18} />
          <span className="header-link-long" aria-hidden="true">Discord reminders</span>
          <span className="header-link-short" aria-hidden="true">Reminders</span>
        </a>
        <button
          type="button"
          className="icon-button"
          onClick={onToggleTheme}
          aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
        </button>
        <button type="button" className="icon-button" onClick={onOpenSettings} aria-label="Settings">
          <SettingsIcon />
        </button>
      </div>
    </header>
  )
}
