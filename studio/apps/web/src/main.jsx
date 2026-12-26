import { createRoot } from 'react-dom/client'
import { Studio } from '../../../packages/ui/Studio.jsx'
import '@fontsource/golos-text/400.css'
import '@fontsource/golos-text/500.css'
import '@fontsource/golos-text/600.css'
import '@fontsource/golos-text/700.css'
import '@fontsource/martian-mono/400.css'
import '@fontsource/martian-mono/500.css'
import '../../../packages/ui/theme.css'
import '../../../packages/ui/studio.css'
import '../../../packages/ui/glass.css'
import { prepareGlass } from '../../../packages/ui/glass.jsx'
import { createBrowserDiagnostics } from './diagnostics.mjs'

let diagnostics
const webBuild = import.meta.env.VITE_STUDIO_WEB_BUILD || undefined
if (!globalThis.studioDesktop) {
  try { diagnostics = createBrowserDiagnostics(globalThis, { build: webBuild }) } catch {}
}
prepareGlass()
createRoot(document.getElementById('root')).render(<Studio request={diagnostics?.request} diagnostics={diagnostics} webBuild={webBuild} />)
