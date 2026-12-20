import { desktopBuild } from '../desktop/build-info.mjs'
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'

const desktop = new URL('../desktop/', import.meta.url)
const packages = new URL('../../packages/', import.meta.url)
const contracts = new URL('contracts/', desktop)
const observability = new URL('observability/', desktop)
await rm(contracts, { recursive: true, force: true })
await cp(new URL('contracts/', packages), contracts, { recursive: true })
await mkdir(observability, { recursive: true })
for (const module of ['events.mjs', 'worker-fields.mjs', 'request.mjs']) {
  await cp(new URL('observability/' + module, packages), new URL(module, observability))
}
const mediaProbe = new URL('media-probe/', desktop)
await rm(mediaProbe, { recursive: true, force: true })
await cp(new URL('media-probe/', packages), mediaProbe, { recursive: true, filter: source => !source.endsWith('.md') })
const referenceMedia = new URL('reference-media/', desktop)
await mkdir(referenceMedia, { recursive: true })
for (const module of ['index.mjs', 'ffmpeg.mjs', 'report.mjs']) {
  await cp(new URL('reference-media/' + module, packages), new URL(module, referenceMedia))
}

// GITHUB_SHA identifies the checked-out merge result for a PR. Keep its source commit separately.
const info = {
  buildId: process.env.GITHUB_SHA, sourceId: process.env.STUDIO_SOURCE_SHA,
  run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
}
const build = desktopBuild(info)
if (process.env.GITHUB_ACTIONS === 'true' && (!build.buildId || !build.run)) throw new Error('Missing desktop build identity')
await writeFile(new URL('ui/build-info.json', desktop), JSON.stringify(build))
