import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import { takeTokenFromAddress } from './f1tv'

// Before anything renders: an F1 TV sign-in the Connect bookmark put after the # leaves the address at once.
takeTokenFromAddress()
// The same when only the # changes on a page that is already open.
window.addEventListener('hashchange', takeTokenFromAddress)

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// Installable app (public/sw.js). Not in development, where a cached shell would hide Vite's changes.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // The site works the same without it; only installing and opening offline need it.
    })
  })
}
