import { defineConfig } from 'vite'
import { diagnosticBuildId } from '../../packages/observability/request.mjs'
export default defineConfig({
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  esbuild: { jsx: 'automatic' },
  define: { 'import.meta.env.VITE_STUDIO_WEB_BUILD': JSON.stringify(diagnosticBuildId(process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA) ?? '') },
  // Шрифты стилей лежат у сборщика (editor/public): одна копия на ролики и на экран «Стили и приёмы».
  server: { fs: { allow: ['../../..'] } }
})
