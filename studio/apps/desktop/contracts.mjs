import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// В установщик попадает только apps/desktop, поэтому сборка копирует packages/contracts в ./contracts.
// При запуске из исходников (тесты, разработка) берём их на месте.
const packaged = new URL('./contracts/', import.meta.url)
const base = existsSync(fileURLToPath(new URL('revision.mjs', packaged))) ? packaged : new URL('../../packages/contracts/', import.meta.url)
const load = name => import(new URL(name, base).href)

export const { revision, mediaPath, StudioError } = await load('revision.mjs')
export const { currentEngine, withCurrentEngine } = await load('engine.mjs')
export const { catalogText, techniqueText } = await load('catalog.mjs')
export const { explainRevision } = await load('explain.mjs')
