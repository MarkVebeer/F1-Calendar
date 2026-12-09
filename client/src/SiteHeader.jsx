import { BellIcon, MoonIcon, SettingsIcon, SunIcon } from './icons'

const PAGES = [
  ['calendar', '/', 'Calendar'],
  ['results', '/results', 'Results'],
  ['live', '/live', 'Live']
]

// The public pages' header: the wordmark, the Calendar / Results / Live switch, and the Discord, theme and settings
// actions. The switch sits under the wordmark row on phones and beside the wordmark from 720px.
// The calendar's wordmark is its page heading; elsewhere the wordmark leads home and the page has its own.
export default function SiteHeader({ page, resolvedTheme, onToggleTheme, onOpenSettings }) {
  const isHome = page === 'calendar'
  return (
    <header className="cal-header">
      {isHome ? (
        <h1 className="wordmark">F1 <span>Calendar</span></h1>
      ) : (
        <a className="wordmark" href="/" data-nav>F1 <span>Calendar</span></a>
      )}

      <nav className="page-switch" aria-label="Pages">
        {PAGES.map(([id, href, label]) => (
          <a key={id} href={href} data-nav aria-current={page === id ? 'page' : undefined}>{label}</a>
        ))}
      </nav>

      <div className="header-actions">
        {/* The way in for server admins; the admin panel stays reachable by its address only. */}
        <a className="header-link" href="/discord" aria-label="Discord reminders">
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
