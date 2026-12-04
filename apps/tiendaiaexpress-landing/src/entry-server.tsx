import { StrictMode, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { App } from './App'
import { TermsPage } from './legal/TermsPage'
import { ServicesPage } from './legal/ServicesPage'
import { TutorialsPage } from './tutoriales/TutorialsPage'
import { TUTORIAL_DIR, quickStart, tutorials } from './content/tutorials'
import { AppV2 } from './v2/AppV2'

/** Every prerendered page: the key is the HTML file in dist/ (see vite.config.ts and scripts/prerender.mjs). */
const pages: Record<string, () => ReactNode> = {
  // «home»: the V2 is the home page (test URL build, scripts build:home-v2 / cf:preview:home-v2).
  'index.html': () => (import.meta.env.VITE_HOME_V2 === 'home' ? <AppV2 /> : <App />),
  'terminos-y-condiciones.html': () => <TermsPage />,
  'servicios-adicionales.html': () => <ServicesPage />,
  'tutoriales.html': () => <TutorialsPage />,
  // Home V2 prototype: only when the preview build asks for it (VITE_HOME_V2=preview, replaced at build time).
  ...(import.meta.env.VITE_HOME_V2 === 'preview' ? { 'home-v2.html': () => <AppV2 /> } : {}),
}

export const pageFiles = Object.keys(pages)
/** Video files the /tutoriales page plays (checked by scripts/prerender.mjs). */
export const tutorialFiles = [quickStart.desktop.file, quickStart.mobile.file, ...tutorials.map((t) => t.file)].map((f) => `${TUTORIAL_DIR}/${f}`)

export function render(file = 'index.html') {
  const page = pages[file]
  if (!page) throw new Error(`no prerender for ${file}`)
  return renderToString(<StrictMode>{page()}</StrictMode>)
}
