import { createRoot } from 'react-dom/client'
import { Studio } from '../../../packages/ui/Studio.jsx'
import '@fontsource/golos-text/400.css'
import '@fontsource/golos-text/500.css'
import '@fontsource/golos-text/600.css'
import '@fontsource/golos-text/700.css'
import '@fontsource/spectral/500.css'
import '@fontsource/spectral/500-italic.css'
import '@fontsource/martian-mono/400.css'
import '@fontsource/martian-mono/500.css'
import '../../../packages/ui/theme.css'
import '../../../packages/ui/studio.css'

createRoot(document.getElementById('root')).render(<Studio />)
