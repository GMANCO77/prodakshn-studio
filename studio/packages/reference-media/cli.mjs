import { parseArgs } from 'node:util'
import { analyzeReferenceMedia, ReferenceMediaError } from './index.mjs'

const controller = new AbortController()
const abort = () => controller.abort()
process.once('SIGINT', abort)
process.once('SIGTERM', abort)

try {
  let values
  try {
    ({ values } = parseArgs({ options: { input: { type: 'string' }, out: { type: 'string' } } }))
  } catch {
    throw new ReferenceMediaError('INVALID_ARGUMENT')
  }
  if (!values.input || !values.out) throw new ReferenceMediaError('INVALID_ARGUMENT')
  await analyzeReferenceMedia(values.input, values.out, { signal: controller.signal })
} catch (error) {
  const code = error instanceof ReferenceMediaError ? error.code : 'ANALYSIS_FAILED'
  console.error(code)
  if (code === 'INVALID_ARGUMENT') console.error('node studio/packages/reference-media/cli.mjs --input <clip.mp4> --out <new-directory>')
  process.exitCode = code === 'ABORTED' ? 130 : 1
} finally {
  process.removeListener('SIGINT', abort)
  process.removeListener('SIGTERM', abort)
}
