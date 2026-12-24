import React from 'react'
import { hydrateRoot } from 'react-dom/client'
import App from '@src/App'
import { removeIndexHtml } from '@src/lib/cleanUrl'
import '@src/styles/main.scss'

// Must run before the router reads the address.
const cleanUrl = removeIndexHtml(window.location.href)
if (cleanUrl !== window.location.href) window.history.replaceState(null, '', cleanUrl)

const container = document.getElementById('app')!
hydrateRoot(container,
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
