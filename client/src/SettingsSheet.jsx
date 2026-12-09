import { useMemo, useState } from 'react'
import { ALL_TIMEZONES, deviceTimeZone } from './timezone'
import { timeZoneCity, timeZoneLabel } from './format'
import { CloseIcon, SearchIcon } from './icons'

export function normalizeSearch(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Theme, timezone and the way to Discord reminders; the same sheet on every public page.
export default function SettingsSheet({ theme, onThemeChange, timeZone, onTimeZoneChange, onClose }) {
  const [query, setQuery] = useState('')
  const device = deviceTimeZone()
  const normalized = normalizeSearch(query).replace(/\s+/g, '_')
  const matches = useMemo(() => {
    const pool = ALL_TIMEZONES.filter((zone) => !normalized || zone.toLowerCase().includes(normalized))
    const pinned = [device, 'UTC'].filter((zone, index, list) => list.indexOf(zone) === index && (!normalized || zone.toLowerCase().includes(normalized)))
    return [...pinned, ...pool.filter((zone) => !pinned.includes(zone))].slice(0, 80)
  }, [normalized, device])

  return (
    <div className="sheet-inner">
      <div className="sheet-head">
        <h2 id="settings-title" className="sheet-title" tabIndex={-1} data-autofocus>Settings</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </button>
      </div>
      <div className="sheet-body">
        <fieldset className="setting">
          <legend className="setting-title">Theme</legend>
          <div className="segmented">
            {[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([value, label]) => (
              <label key={value} className="segment">
                <input type="radio" name="theme" value={value} checked={theme === value} onChange={() => onThemeChange(value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="setting">
          <legend className="setting-title">Timezone</legend>
          <p className="setting-hint">Session times are shown in {timeZoneCity(timeZone)} time ({timeZoneLabel(timeZone)}).</p>
          <label className="field">
            <span className="sr-only">Search timezones</span>
            <SearchIcon size={18} />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search a city or region" autoComplete="off" />
          </label>
          <div className="zone-list" role="radiogroup" aria-label="Timezone">
            {matches.length === 0 && <p className="setting-hint">No timezone matches “{query}”. Try a city such as Budapest or London.</p>}
            {matches.map((zone) => (
              <label key={zone} className="zone">
                <input type="radio" name="timezone" value={zone} checked={zone === timeZone} onChange={() => onTimeZoneChange(zone)} />
                <span className="zone-name">{zone.replace(/_/g, ' ')}{zone === device ? ' (this device)' : ''}</span>
                <span className="zone-label">{timeZoneLabel(zone)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <section className="setting" aria-labelledby="discord-setting-title">
          <h3 id="discord-setting-title" className="setting-title">Discord reminders</h3>
          <p className="setting-hint">Server admins can post session reminders and weather to their own Discord server.</p>
          <a className="button" href="/discord">Open the Discord dashboard</a>
        </section>
      </div>
    </div>
  )
}
