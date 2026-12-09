import { useEffect } from 'react'
import Calendar from './Calendar'
import Results from './Results'
import Live from './Live'
import Telemetry from './Telemetry'
import AdminPanel from './AdminPanel'
import DiscordDashboard from './DiscordDashboard'
import { onNavClick, usePathname } from './navigation'

// Six pages: the public calendar (/), results (/results), live timing (/live) and telemetry (/telemetry), the Discord dashboard (/discord)
// and the admin panel (/admin). The public pages switch in place (navigation.js); links to the dashboards are
// ordinary page loads.
// Both public pages keep their own links in the hash (#/2026/losail, #/2026/yas_marina/race).
const PAGES = {
  '/': { title: 'F1 Calendar', Page: Calendar },
  '/results': { title: 'Results · F1 Calendar', Page: Results },
  '/live': { title: 'Live timing · F1 Calendar', Page: Live },
  '/telemetry': { title: 'Telemetry · F1 Calendar', Page: Telemetry },
  '/discord': { title: 'Discord reminders · F1 Calendar', Page: DiscordDashboard },
  '/admin': { title: 'Admin · F1 Calendar', Page: AdminPanel }
}

function App() {
  const pathname = usePathname()
  const page = PAGES[pathname.replace(/\/+$/, '') || '/'] || PAGES['/']

  useEffect(() => {
    document.title = page.title
  }, [page])

  useEffect(() => {
    document.addEventListener('click', onNavClick)
    return () => document.removeEventListener('click', onNavClick)
  }, [])

  return <page.Page />
}

export default App
