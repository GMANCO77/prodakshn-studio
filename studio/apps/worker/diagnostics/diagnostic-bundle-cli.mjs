import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { createDiagnosticBundle } from './diagnostic-bundle.mjs'

const help = [
  'node studio/apps/worker/diagnostics/diagnostic-bundle-cli.mjs --output FILE.zip',
  '  [--from UTC] [--to UTC] [--project UUID] [--job UUID] [--attempt UUID]',
  '  [--max-bytes N] [--system-health]',
  '',
  'Сохранение в ~/Library/Logs/ProdakshnStudio/diagnostic-bundles.',
  'Каталог должен существовать. UTC задаётся в формате 2026-12-10T12:00:00Z.'
].join('\n')
const options = Object.fromEntries(['output', 'from', 'to', 'project', 'job', 'attempt', 'max-bytes']
  .map(name => [name, { type: 'string' }]))
options['system-health'] = { type: 'boolean' }
options.help = { type: 'boolean', short: 'h' }

const cancel = new AbortController()
const abort = () => cancel.abort()
process.once('SIGINT', abort)
process.once('SIGTERM', abort)
try {
  const { values } = parseArgs({ options })
  if (values.help) console.log(help)
  else {
    const result = await createDiagnosticBundle({
      outputPath: values.output, from: values.from, to: values.to, projectId: values.project, jobId: values.job,
      attemptId: values.attempt, includeSystemHealth: values['system-health'],
      maxBytes: values['max-bytes'] === undefined ? undefined : Number(values['max-bytes']), signal: cancel.signal
    })
    console.log(JSON.stringify({ file: basename(result.outputPath), size_bytes: result.sizeBytes,
      truncated: result.manifest.truncated }))
  }
} catch (error) {
  const safeCode = /^[A-Z0-9_]{1,60}$/.test(error?.code ?? '') ? ' (' + error.code + ')' : ''
  console.error(error?.name === 'AbortError' ? 'Экспорт отменён.' : 'Экспорт не выполнен' + safeCode + '. См. --help.')
  process.exitCode = error?.name === 'AbortError' ? 130 : 1
} finally {
  process.removeListener('SIGINT', abort)
  process.removeListener('SIGTERM', abort)
}
