import { RainIcon, ThermometerIcon } from './icons'
import { weatherFacts } from './weatherModel'

// One line under a session's name: dry or when it rained, then air and track temperature and the wind.
export default function SessionWeather({ weather, className = '' }) {
  const line = weatherFacts(weather)
  if (!line) return null
  return (
    <p className={`session-weather${line.wet ? ' is-wet' : ''}${className ? ` ${className}` : ''}`}>
      <span className="session-weather-condition">
        {line.wet ? <RainIcon size={16} /> : <ThermometerIcon size={16} />}
        {line.condition}
      </span>
      {line.facts.map((fact) => (
        <span key={fact.key} className="session-weather-fact">
          <span className="sr-only">, </span>
          <span className="session-weather-label">{fact.label}</span> {fact.value}
        </span>
      ))}
    </p>
  )
}
