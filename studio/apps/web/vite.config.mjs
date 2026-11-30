import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  esbuild: { jsx: 'automatic' },
  server: { fs: { allow: ['../..'] } }
})
