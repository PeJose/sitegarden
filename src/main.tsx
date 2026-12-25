import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { loadWorld } from './world'
import { watchLayout } from './lib/usePhone'
import { startPerf } from './perf'
import { watchMotion } from './motion'
import { registerWorker } from './pwa'
import { watchVersion } from './version'
import './ext/garden'

startPerf()
watchLayout()
// A stylesheet added by a script does not hold back the first paint: a font host that hangs only costs the fonts.
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: document.querySelector<HTMLLinkElement>('#fonts')!.href }))
watchMotion() // the classes `calm` and `tab-hidden` on <html>: Chrome throttles hidden tabs but not reliably for every animation, so the CSS ones are paused outright
void loadWorld() // fetch the release, config and world JSON while React boots
// Production only: in dev a service worker would serve stale modules and break HMR.
if (import.meta.env.PROD && 'serviceWorker' in navigator) registerWorker()
if (import.meta.env.PROD) watchVersion()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
