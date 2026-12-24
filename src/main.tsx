import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { loadWorld } from './world'
import { watchLayout } from './lib/usePhone'
import { startPerf } from './perf'
import { registerWorker } from './pwa'
import './ext/garden'

startPerf()
watchLayout()
// A stylesheet added by a script does not hold back the first paint: a font host that hangs only costs the fonts.
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: document.querySelector<HTMLLinkElement>('#fonts')!.href }))
// Chrome throttles hidden tabs but not reliably for every animation: pause the CSS ones outright (the Lantern pauses its own).
const syncHidden = () => document.documentElement.classList.toggle('tab-hidden', document.hidden)
document.addEventListener('visibilitychange', syncHidden)
syncHidden()
void loadWorld() // fetch the release, config and world JSON while React boots
// Production only: in dev a service worker would serve stale modules and break HMR.
if (import.meta.env.PROD && 'serviceWorker' in navigator) registerWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
