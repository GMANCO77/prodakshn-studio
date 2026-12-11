import * as defaultFs from 'node:fs/promises'
import * as defaultOs from 'node:os'
import { join, resolve } from 'node:path'
import { runHealthCommand } from './system-health-command.mjs'
import {
  browserProbe, darwinKernel, dirProbe, filesystemError, launchAgentProbe, macVersion, memoryPressure, remotionProbe,
  repositoryProbe, result, toolVersion, visionProbe, volumeProbe, workerProcess
} from './system-health-probes.mjs'

const defaultBudgetMs = 5000
const defaultCheckMs = 1200
const maxBudgetMs = 60_000
const concurrency = 4
const defaultServices = { fs: defaultFs, os: defaultOs, process, command: runHealthCommand, now: Date.now }

function milliseconds(value, field) {
  if (!Number.isInteger(value) || value < 1 || value > maxBudgetMs) throw new RangeError(field + ' must be between 1 and 60000 ms')
  return value
}

function validateSignal(signal) {
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('Expected an AbortSignal')
}

function pathOption(value) {
  if (value == null) return null
  if (typeof value !== 'string' || !value.length || value.includes('\0')) throw new TypeError('Invalid health path option')
  return value
}

function clockedAbort(signal, milliseconds, reason) {
  const controller = new AbortController()
  const cancel = () => controller.abort('collection_aborted')
  if (signal?.aborted) cancel()
  else signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => controller.abort(reason), milliseconds)
  return { signal: controller.signal, stop() {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  } }
}

async function bounded(task, parent, timeoutMs) {
  if (parent.aborted) return result('unknown', {}, parent.reason)
  const local = new AbortController()
  const signal = AbortSignal.any([parent, local.signal])
  let abort
  const cancellation = new Promise(resolve => {
    abort = () => resolve(result('unknown', {}, signal.reason))
    signal.addEventListener('abort', abort, { once: true })
  })
  const timer = setTimeout(() => local.abort('check_timeout'), timeoutMs)
  try {
    const work = Promise.resolve().then(() => signal.aborted ? result('unknown', {}, signal.reason) : task(signal))
      .catch(filesystemError)
    return await Promise.race([work, cancellation])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

async function execute(tasks, signal, timeoutMs) {
  const entries = Object.entries(tasks)
  const answers = new Array(entries.length)
  let next = 0
  async function collect() {
    while (next < entries.length) {
      const index = next++
      const [name, task] = entries[index]
      answers[index] = [name, await bounded(task, signal, timeoutMs)]
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, collect))
  return Object.fromEntries(answers)
}

function integer(value) {
  return Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.floor(value)) ? Math.floor(value) : null
}

function identifier(value, pattern) {
  return typeof value === 'string' && pattern.test(value) ? value : null
}

function cpuSnapshot(os, platform) {
  const cpus = os.cpus()
  const model = identifier(cpus?.[0]?.model, /^(?:Apple (?:M\d+(?: (?:Pro|Max|Ultra))?|Virtual Platform)|(?:Intel|AMD)[- a-z\d().+@]{1,97})$/i)
  const validLoad = platform !== 'win32' ? os.loadavg() : null
  const load = Array.isArray(validLoad) && validLoad.length === 3 &&
    validLoad.every(value => Number.isFinite(value) && value >= 0) ? validLoad.map(value => Math.round(value * 1000) / 1000) : null
  const logicalCpus = integer(cpus?.length) || null
  const snapshot = {
    model, architecture: identifier(os.machine(), /^[a-z\d_]{1,20}$/i), logical_cpus: logicalCpus,
    available_parallelism: integer(os.availableParallelism()) || null, load_average: load
  }
  return model && logicalCpus ? result('ok', snapshot) : result('unknown', snapshot, 'cpu_metadata_incomplete')
}

function memorySnapshot(os) {
  const total = integer(os.totalmem()) || null
  const free = integer(os.freemem())
  const data = { total_bytes: total, free_bytes_reported: free }
  return total && free !== null ? result('ok', data) : result('unknown', data, 'memory_metadata_incomplete')
}

function localProcess(proc, workerPid, now) {
  const uptime = proc.uptime()
  const memory = proc.memoryUsage()
  const data = {
    scope: workerPid === proc.pid ? 'worker_current_process' : 'collector', pid: proc.pid, state: 'running',
    uptime_seconds: integer(uptime), started_at_estimate: new Date(now() - uptime * 1000).toISOString(),
    rss_bytes: integer(memory.rss), heap_used_bytes: integer(memory.heapUsed), heap_total_bytes: integer(memory.heapTotal)
  }
  return result('ok', data)
}

function describe(check, defaults = {}) {
  return { status: check.status, ...defaults, ...check.data }
}

function summary(answers) {
  const checks = []
  const warnings = []
  const collectionErrors = []
  for (const [id, { status, reason, systemCode }] of Object.entries(answers)) {
    const entry = { id, status, ...(reason && { reason }), ...(systemCode && { system_code: systemCode }) }
    checks.push(entry)
    if (status === 'degraded') warnings.push({ id, reason })
    if (status === 'unknown' || (status === 'unavailable' && systemCode && systemCode !== 'ENOENT')) collectionErrors.push(entry)
  }
  return { checks, warnings, collection_errors: collectionErrors }
}

/**
 * Collect a local, read-only snapshot. The optional second parameter is used
 * by isolated tests to substitute OS, filesystem and subprocess providers.
 */
export async function collectSystemHealth(options = {}, overrides = {}) {
  const {
    repoRoot = process.cwd(), mediaRoot, logRoot, tempRoot, pythonPath, ffmpegPath, ffprobePath, browserPath,
    workerPid, includeLaunchAgent = false, timeoutMs = defaultBudgetMs, checkTimeoutMs = defaultCheckMs, signal
  } = options
  validateSignal(signal)
  const budgetMs = milliseconds(timeoutMs, 'timeoutMs')
  const boundedCheckMs = Math.min(budgetMs, milliseconds(checkTimeoutMs, 'checkTimeoutMs'))
  if (workerPid != null && (!Number.isSafeInteger(workerPid) || workerPid <= 0 || workerPid > 2_147_483_647)) {
    throw new RangeError('Invalid worker PID')
  }
  if (typeof includeLaunchAgent !== 'boolean') throw new TypeError('Expected includeLaunchAgent to be boolean')
  const { fs, os, process: proc, command, now } = { ...defaultServices, ...overrides }
  const platform = identifier(proc.platform, /^(?:darwin|linux|win32|aix|freebsd|openbsd|sunos|android)$/)
  const darwin = platform === 'darwin'
  const architecture = identifier(proc.arch, /^[a-z\d_]{1,20}$/i)
  const root = resolve(pathOption(repoRoot) ?? '.')
  const mediaPath = pathOption(mediaRoot)
  const dirs = {
    repository: root,
    python_environment: join(root, 'tools', 'venv'),
    editor: join(root, 'editor'),
    temporary: resolve(pathOption(tempRoot) ?? os.tmpdir()),
    logs: resolve(pathOption(logRoot ?? (proc.env?.STUDIO_WORKER_LOG_DIR || undefined)) ?? join(os.homedir(), 'Library', 'Logs')),
    media: mediaPath ? resolve(mediaPath) : null
  }
  const python = pathOption(pythonPath ?? proc.env?.STUDIO_PYTHON) ?? join(dirs.python_environment, 'bin', 'python')
  const explicitFFmpeg = pathOption(ffmpegPath)
  const explicitFFprobe = pathOption(ffprobePath)
  const explicitBrowser = pathOption(browserPath ?? proc.env?.STUDIO_BROWSER_EXECUTABLE)
  const run = signal => (file, args, options) => signal.aborted
    ? Promise.resolve({ failure: 'command_aborted' })
    : command(file, args, { ...options, signal })
  const macOnly = task => signal => darwin ? task(signal) : result('not_applicable', {}, 'macos_only')
  const tasks = {
    'system.kernel': async signal => {
      let kernel
      try { kernel = identifier(os.release(), darwin ? /^\d{1,4}(?:\.\d{1,4}){1,3}$/ : /^\d[\w.-]{0,34}$/) } catch {}
      if (kernel) return result('ok', { kernel_version: kernel, kernel_source: 'node_os' })
      return darwin ? darwinKernel(run(signal)) : result('unknown', {}, 'kernel_metadata_incomplete')
    },
    'system.uptime': () => {
      try {
        const uptime = integer(os.uptime())
        if (uptime !== null) return result('ok', { uptime_seconds: uptime })
      } catch (error) {
        return result('unknown', { uptime_seconds: null }, 'system_uptime_unavailable', error?.code)
      }
      return result('unknown', { uptime_seconds: null }, 'system_uptime_unavailable')
    },
    'system.macos_version': macOnly(signal => macVersion(run(signal))),
    cpu: () => cpuSnapshot(os, platform),
    memory: () => memorySnapshot(os),
    'memory.pressure': macOnly(signal => memoryPressure(run(signal))),
    process: signal => workerPid == null || workerPid === proc.pid
      ? localProcess(proc, workerPid, now)
      : macOnly(inner => workerProcess(workerPid, run(inner), now))(signal),
    'dependencies.node': () => {
      const version = identifier(proc.versions?.node, /^\d+\.\d+\.\d+(?:-[a-z\d.-]+)?$/i)
      return version ? result('ok', { version }) : result('unknown', { version: null }, 'unexpected_version_output')
    },
    'dependencies.python': signal => toolVersion('python', python, run(signal)),
    'dependencies.ffmpeg': signal => toolVersion('ffmpeg', explicitFFmpeg ?? 'ffmpeg', run(signal),
      !explicitFFmpeg && darwin ? '/opt/homebrew/bin/ffmpeg' : undefined),
    'dependencies.ffprobe': signal => toolVersion('ffprobe', explicitFFprobe ?? 'ffprobe', run(signal),
      !explicitFFprobe && darwin ? '/opt/homebrew/bin/ffprobe' : undefined),
    'dependencies.git': signal => toolVersion('git', 'git', run(signal)),
    'dependencies.browser': macOnly(signal => browserProbe(dirs.editor, explicitBrowser && resolve(explicitBrowser), architecture, fs, signal, run(signal))),
    'dependencies.remotion': signal => remotionProbe(dirs.editor, fs, signal),
    'dependencies.vision': macOnly(signal => visionProbe(root, fs, signal, run(signal))),
    repository: signal => repositoryProbe(root, fs, signal, run(signal)),
    launch_agent: signal => includeLaunchAgent ? macOnly(current => launchAgentProbe(run(current)))(signal)
      : result('not_applicable', {}, 'not_requested')
  }
  for (const [name, path] of Object.entries(dirs)) {
    tasks['directories.' + name] = signal => dirProbe(path, fs, signal, name === 'temporary' || name === 'logs')
  }
  for (const name of ['repository', 'temporary', 'logs', 'media']) {
    tasks['disk.' + name] = () => volumeProbe(dirs[name], fs)
  }

  const started = performance.now()
  const budget = clockedAbort(signal, budgetMs, 'collection_deadline')
  let checks
  try {
    checks = await execute(tasks, budget.signal, boundedCheckMs)
  } finally {
    budget.stop()
  }
  const information = summary(checks)
  const state = budget.signal.aborted ? budget.signal.reason === 'collection_aborted' ? 'aborted' : 'deadline'
    : information.checks.some(check => check.status === 'unknown') ? 'partial' : 'complete'
  const group = prefix => Object.fromEntries(Object.entries(checks)
    .filter(([name]) => name.startsWith(prefix + '.'))
    .map(([name, check]) => [name.slice(prefix.length + 1), describe(check)]))
  return {
    schema_version: 1,
    collected_at: new Date(now()).toISOString(),
    component: 'worker',
    collection_status: state,
    duration_ms: Math.round(performance.now() - started),
    system: {
      platform, architecture, kernel_version: null, ...checks['system.kernel'].data,
      macos_version: checks['system.macos_version'].data.macos_version ?? null,
      uptime_seconds: checks['system.uptime'].data.uptime_seconds ?? null
    },
    cpu: checks.cpu.data,
    memory: { ...checks.memory.data, pressure: null, ...checks['memory.pressure'].data },
    disk: group('disk'),
    process: describe(checks.process),
    dependencies: group('dependencies'),
    repository: describe(checks.repository),
    directories: group('directories'),
    media: describe(checks['directories.media'], { configured: Boolean(dirs.media), metadata_readable: null }),
    launch_agent: describe(checks.launch_agent),
    ...information
  }
}

export async function checkWorkerLaunchAgent({ timeoutMs = defaultCheckMs, signal } = {}) {
  validateSignal(signal)
  const limit = milliseconds(timeoutMs, 'timeoutMs')
  if (process.platform !== 'darwin') return { status: 'not_applicable', reason: 'macos_only' }
  const budget = clockedAbort(signal, limit, 'check_timeout')
  try {
    const check = await bounded(current => launchAgentProbe((file, args, options) =>
      runHealthCommand(file, args, { ...options, signal: current })), budget.signal, limit)
    return { ...describe(check), ...(check.reason && { reason: check.reason }), ...(check.systemCode && { system_code: check.systemCode }) }
  } finally {
    budget.stop()
  }
}
