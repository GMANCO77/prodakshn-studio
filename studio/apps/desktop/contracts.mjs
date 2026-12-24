import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// В установщик попадает только apps/desktop, поэтому сборка копирует packages/contracts в ./contracts.
// Исходники важнее копии: в тестах и при разработке копия после сборки может устареть.
// Внутри установленной программы исходников рядом нет, и берётся копия.
const source = new URL('../../packages/contracts/', import.meta.url)
const base = existsSync(fileURLToPath(new URL('revision.mjs', source))) ? source : new URL('./contracts/', import.meta.url)
const load = name => import(new URL(name, base).href)

export const contractsBase = base.href
export const { revision, mediaPath, StudioError, timelineDurationMs, uuid } = await load('revision.mjs')
export const { sourceAsset, sourceExtensions, maxSourceSize, sourceOf } = await load('source-media.mjs')
export const { isTranscriptPath, maxTranscriptSize, phrasesOf, transcriptFolder, transcriptLines, transcriptOf } = await load('transcript.mjs')
export const { currentEngine, withCurrentEngine } = await load('engine.mjs')
export const { formats, findLook, lookValue, looks, lookWarnings, darkOnVideo, nearestFormat } = await load('looks.mjs')
export const { fillSketch, reelWarnings, sketchPreset, sketchValue, sketchWarnings, swappable, wordsIn } = await load('sketch.mjs')
export const { findGraphic, graphics, sketchOf } = await load('graphics.mjs')
export const { catalogText, drawingText, graphicText, stylesText, techniqueText } = await load('catalog.mjs')
export const { explainRevision } = await load('explain.mjs')
export const { layoutPlan, planText, wantsFast } = await load('plan.mjs')
export const { clientImages, clientsFolder, isClientPath, withPaths } = await load('client-files.mjs')
