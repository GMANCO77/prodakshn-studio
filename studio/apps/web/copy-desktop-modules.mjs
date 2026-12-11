import { cp, mkdir, rm } from 'node:fs/promises'

const desktop = new URL('../desktop/', import.meta.url)
const packages = new URL('../../packages/', import.meta.url)
const contracts = new URL('contracts/', desktop)
const observability = new URL('observability/', desktop)
await rm(contracts, { recursive: true, force: true })
await cp(new URL('contracts/', packages), contracts, { recursive: true })
await mkdir(observability, { recursive: true })
await cp(new URL('observability/events.mjs', packages), new URL('events.mjs', observability))
