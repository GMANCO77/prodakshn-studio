import { constants } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { engineReleaseLogArgs, parseEngineRelease } from '../engine-release.mjs'

const version = '(\\d{1,3}(?:\\.\\d{1,8}){1,3})'
const simpleVersion = new RegExp('^' + version + '$')
const patterns = {
  python: new RegExp('^Python ' + version + '(?=\\s|$)', 'm'),
  ffmpeg: new RegExp('^ffmpeg version n?' + version + '(?=[\\s-]|$)', 'mi'),
  ffprobe: new RegExp('^ffprobe version n?' + version + '(?=[\\s-]|$)', 'mi'),
  git: new RegExp('^git version ' + version + '(?=\\s|$)', 'm'),
  browser: new RegExp('^(?:Google Chrome(?: for Testing)?|Chromium|Chrome Headless Shell) ' + version + '(?=\\s|$)', 'm'),
  swift: new RegExp('^(?:Apple )?Swift version ' + version + '(?=\\s|$)', 'mi')
}
const pressureLevels = new Map([['1', 'normal'], ['2', 'warning'], ['4', 'critical']])
const missingCodes = new Set(['ENOENT', 'ENOTDIR'])
const deniedCodes = new Set(['EACCES', 'EPERM'])
const scope = ['editor', 'tools', 'studio']
const untrackedExcludes = [
  'node_modules/', '.remotion/', '.cache/', '__pycache__/', '.work/', '/tools/venv/', '/tools/bin/', '/tools/hf-cache/',
  '/editor/out/', '/editor/dist/', '/editor/build/', '/studio/apps/web/dist/', '/studio/apps/desktop/out/',
  '/studio/apps/desktop/ui/', '/studio/apps/desktop/contracts/', '.DS_Store', '._*', '*.pyc', '*.log', '*.swp',
  '.env', '.env.*', '!.env.example', '*.pem', '*.key', '*.p12', 'credentials*.json', 'secrets*.*'
]
const workerLabel = 'studio.prodakshn.worker'

export function result(status, data = {}, reason, systemCode) {
  return { status, data, reason, systemCode: /^E[A-Z\d_]{1,40}$/.test(systemCode ?? '') ? systemCode : undefined }
}

export function filesystemError(error) {
  if (missingCodes.has(error?.code)) return result('unavailable', {}, 'path_missing', error.code)
  if (deniedCodes.has(error?.code)) return result('unavailable', {}, 'filesystem_access_denied', error.code)
  if (error?.code === 'ENOSYS' || error?.code === 'ENOTSUP') return result('unknown', {}, 'filesystem_metric_unsupported', error.code)
  return result('unknown', {}, 'filesystem_probe_failed', error?.code)
}

function commandError(response) {
  if (response.failure === 'command_spawn_failed' && missingCodes.has(response.systemCode)) {
    return result('unavailable', { version: null }, 'executable_missing', response.systemCode)
  }
  if (response.failure === 'command_spawn_failed' && deniedCodes.has(response.systemCode)) {
    return result('unavailable', { version: null }, 'executable_access_denied', response.systemCode)
  }
  if (response.failure) return result('unknown', {}, response.failure, response.systemCode)
  if (response.exitCode !== 0) {
    if (/operation not permitted|permission denied/i.test(response.stderr ?? '')) return result('unknown', {}, 'command_access_denied')
    return result('unknown', {}, response.exitSignal ? 'command_signalled' : 'command_nonzero')
  }
  return null
}

export async function dirProbe(path, fs, signal, writable = false) {
  if (!path) return result('not_applicable', { configured: false }, 'path_not_configured')
  const info = await fs.stat(path)
  if (!info.isDirectory()) return result('unavailable', { configured: true, metadata_readable: true }, 'not_directory')
  if (signal.aborted) return result('unknown')
  try {
    await fs.access(path, constants.R_OK | constants.X_OK | (writable ? constants.W_OK : 0))
  } catch (error) {
    const problem = filesystemError(error)
    return { ...problem, data: { configured: true, metadata_readable: true } }
  }
  return result('ok', { configured: true, metadata_readable: true, ...(writable ? { writable_by_access: true } : {}) })
}

function bytes(blocks, size) {
  if (typeof blocks !== 'bigint' || typeof size !== 'bigint' || blocks < 0n || size <= 0n) return null
  const value = Number(blocks * size)
  return Number.isSafeInteger(value) ? value : null
}

export async function volumeProbe(path, fs) {
  if (!path) return result('not_applicable', {}, 'path_not_configured')
  const data = await fs.statfs(path, { bigint: true })
  const total = bytes(data.blocks, data.bsize)
  const available = bytes(data.bavail, data.bsize)
  if (total === null || available === null || total === 0 || available > total) {
    return result('unknown', {}, 'invalid_volume_metrics')
  }
  return result(available === 0 ? 'degraded' : 'ok',
    { total_bytes: total, available_bytes: available, scope: 'filesystem_volume' },
    available === 0 ? 'no_available_blocks' : undefined)
}

export async function macVersion(run) {
  const response = await run('/usr/bin/sw_vers', ['-productVersion'])
  const failure = commandError(response)
  if (failure) return failure
  const value = simpleVersion.exec(response.stdout.trim())?.[1]
  return value ? result('ok', { macos_version: value }) : result('unknown', {}, 'unexpected_version_output')
}

export async function darwinKernel(run) {
  const response = await run('/usr/bin/uname', ['-r'])
  const failure = commandError(response)
  if (failure) return failure
  const kernel = simpleVersion.exec(response.stdout.trim())?.[1]
  return kernel ? result('ok', { kernel_version: kernel, kernel_source: 'uname' })
    : result('unknown', {}, 'unexpected_kernel_output')
}

export async function memoryPressure(run) {
  const response = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'])
  const failure = commandError(response)
  if (failure) return result('unknown', { pressure: null }, failure.reason, failure.systemCode)
  const pressure = pressureLevels.get(response.stdout.trim())
  if (!pressure) return result('unknown', { pressure: null }, 'unexpected_pressure_output')
  return result(pressure === 'normal' ? 'ok' : 'degraded', { pressure, pressure_source: 'darwin_vm_pressure_level' },
    pressure === 'normal' ? undefined : 'kernel_memory_pressure')
}

export async function toolVersion(name, executable, run, fallback) {
  const args = [name === 'ffmpeg' || name === 'ffprobe' ? '-version' : '--version']
  let response = await run(executable, args)
  let source = 'selected_executable'
  let problem = commandError(response)
  if (problem?.reason === 'executable_missing' && fallback) {
    response = await run(fallback, args)
    source = 'worker_homebrew_fallback'
    problem = commandError(response)
  }
  if (problem) return problem
  const found = patterns[name].exec(response.stdout)?.[1] ?? patterns[name].exec(response.stderr)?.[1]
  const data = { installed: true, version: found ?? null, source }
  return found ? result('ok', data) : result('unknown', data, 'unexpected_version_output')
}

function safeBranch(output) {
  const name = output.trim()
  const named = /^(?:main|master|develop|(?:feat|fix|style|docs|test|chore|refactor|perf|ci|release|hotfix)\/[a-z\d][a-z\d._/-]{0,79})$/.test(name)
  const sensitive = /(?:token|secret|password|credential|gh[pousr]_|github_pat_|[a-f\d]{32,}|[\w-]{40,})/i.test(name)
  return named && !sensitive ? name : null
}

async function indexMetadataDiffers(root, output, fs, signal) {
  // The NUL after each path makes tabs and line breaks in names unambiguous.
  // Git labels --debug's format unstable, so an unfamiliar record is unknown.
  const entry = new RegExp([
    String.raw`([A-Z]) (\d{6}) [a-f\d]{40} ([0-3])\t([^\0]+)\0`,
    String.raw`  ctime: \d+:\d+\r?\n  mtime: (\d+):(\d+)\r?\n`,
    String.raw`  dev: \d+\tino: \d+\r?\n  uid: \d+\tgid: \d+\r?\n`,
    String.raw`  size: (\d+)\tflags: [a-f\d]+\r?\n`
  ].join(''), 'y')
  let complete = true
  let cursor = 0
  while (cursor < output.length && !signal.aborted) {
    const batch = []
    while (cursor < output.length && batch.length < 16) {
      entry.lastIndex = cursor
      const record = entry.exec(output)
      if (!record) return null
      cursor = entry.lastIndex
      const [, tag, mode, stage, name, seconds, fraction, size] = record
      if (mode === '160000' || stage !== '0') continue
      const safePath = scope.some(dir => name.startsWith(dir + '/')) &&
        !name.includes('\uFFFD') && !name.split('/').some(part => part === '..' || part === '.' || part === '')
      if (tag !== 'H' || !safePath || seconds === '0') {
        complete = false
        continue
      }
      batch.push({ mode, name, mtimeNs: BigInt(seconds) * 1_000_000_000n + BigInt(fraction), size: BigInt(size) })
    }
    const outcomes = await Promise.all(batch.map(async ({ mode, name, mtimeNs, size }) => {
      try {
        const info = await fs.lstat(join(root, name), { bigint: true })
        const actualMode = info.isSymbolicLink() ? '120000' : info.isFile()
          ? (info.mode & 0o100n ? '100755' : '100644') : null
        return actualMode !== mode || info.mtimeNs !== mtimeNs || (info.size & 0xffff_ffffn) !== size
      } catch (error) {
        return missingCodes.has(error?.code) ? true : null
      }
    }))
    if (outcomes.includes(true)) return true
    if (outcomes.includes(null)) complete = false
  }
  return signal.aborted || !complete ? null : false
}

export async function repositoryProbe(root, fs, signal, run) {
  const gitOptions = ['-C', root, '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false']
  const git = (...args) => run('git', [...gitOptions, ...args])
  const top = await git('rev-parse', '--show-prefix')
  const topError = commandError(top)
  if (topError) {
    if (/not a git repository|must be run in a work tree/i.test(top.stderr ?? '')) {
      return result('unavailable', {}, 'not_a_git_worktree')
    }
    return result(topError.status, {}, topError.reason, topError.systemCode)
  }
  if (top.stdout.trim()) return result('unavailable', {}, 'repository_root_required')

  const data = { commit: null, engine_release: null, branch: null, branch_kind: 'unknown', significant_changes: null,
    staged_changes: null, working_tree_metadata_differs: null, untracked_files_present: null, incomplete: [] }
  const head = await git('rev-parse', '--verify', 'HEAD')
  if (head.exitCode === 0 && /^[\da-f]{40}$/.test(head.stdout.trim())) {
    data.commit = head.stdout.trim()
    const release = await git(...engineReleaseLogArgs())
    if (release.exitCode === 0) {
      try { data.engine_release = parseEngineRelease(release.stdout) } catch {}
    }
    if (data.engine_release === null) data.incomplete.push('engine_release')
  } else {
    data.incomplete.push('commit', 'engine_release')
  }
  const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD')
  if (branch.exitCode === 0) {
    data.branch = safeBranch(branch.stdout)
    data.branch_kind = data.branch ? 'named' : 'redacted'
  } else if (branch.exitCode === 1 && data.commit) {
    data.branch_kind = 'detached'
  } else {
    data.incomplete.push('branch')
  }

  if (data.commit) {
    const staged = await git('diff-index', '--cached', '--quiet', '--no-ext-diff', '--no-renames',
      '--ignore-submodules=all', 'HEAD', '--', ...scope)
    // Explicit excludes keep dependency trees out of the scan without reading working-tree .gitignore files.
    const untracked = await git('ls-files', '--others', '--directory', '--no-empty-directory', '-z',
      ...untrackedExcludes.map(pattern => '--exclude=' + pattern), '--', ...scope)
    const index = await run('git', [...gitOptions, 'ls-files', '-t', '--stage', '--debug', '-z', '--', ...scope],
      { maxOutputBytes: 128 * 1024 })
    if ([0, 1].includes(staged.exitCode)) data.staged_changes = staged.exitCode === 1
    if (untracked.exitCode === 0) data.untracked_files_present = untracked.stdout.length > 0
    if (index.exitCode === 0) data.working_tree_metadata_differs = await indexMetadataDiffers(root, index.stdout, fs, signal)
    for (const field of ['staged_changes', 'working_tree_metadata_differs', 'untracked_files_present']) {
      if (data[field] === null) data.incomplete.push(field)
    }
    if (data.staged_changes || data.untracked_files_present) data.significant_changes = true
    else if (data.staged_changes === false && data.working_tree_metadata_differs === false &&
        data.untracked_files_present === false) data.significant_changes = false
  }
  const uncertainMetadata = data.working_tree_metadata_differs === true && data.staged_changes === false &&
    data.untracked_files_present === false
  if (data.significant_changes === null && !uncertainMetadata) data.incomplete.push('significant_changes')
  if (data.incomplete.length) return result('unknown', data, 'repository_partial')
  if (uncertainMetadata) return result('degraded', data, 'worktree_metadata_differs')
  return result(data.significant_changes ? 'degraded' : 'ok', data,
    data.significant_changes ? 'significant_worktree_changes' : undefined)
}

function elapsedSeconds(value) {
  const parts = /^(?:(\d{1,7})-)?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/.exec(value)
  if (!parts) return null
  const [, days = '0', hours = '0', minutes, seconds] = parts
  if (Number(hours) > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

function positivePid(value) {
  const pid = Number(value)
  return Number.isSafeInteger(pid) && pid > 0 && pid <= 2_147_483_647 ? pid : null
}

export async function workerProcess(pid, run, now) {
  const response = await run('/bin/ps', ['-p', String(pid), '-o', 'etime=', '-o', 'rss=', '-o', 'state='])
  if (response.exitCode === 1 && !response.stdout.trim() && !response.stderr.trim()) {
    return result('unavailable', { scope: 'requested_pid', pid }, 'pid_not_found')
  }
  const failure = commandError(response)
  if (failure) return result('unknown', { scope: 'requested_pid', pid }, failure.reason, failure.systemCode)
  const row = /^(\S+)\s+(\d{1,12})\s+([A-Z][A-Za-z+<>Ns]*)(?:\s*)$/.exec(response.stdout.trim())
  const uptime = row ? elapsedSeconds(row[1]) : null
  if (uptime === null) return result('unknown', { scope: 'requested_pid', pid }, 'unexpected_process_output')
  const states = { R: 'running', S: 'sleeping', I: 'idle', T: 'stopped', U: 'waiting', Z: 'zombie' }
  const data = { scope: 'requested_pid', pid, uptime_seconds: uptime, rss_bytes: Number(row[2]) * 1024,
    started_at_estimate: new Date(now() - uptime * 1000).toISOString(), state: states[row[3][0]] ?? null }
  if (!data.state) return result('unknown', data, 'unexpected_process_state')
  const degraded = data.state === 'stopped' || data.state === 'zombie'
  return result(degraded ? 'degraded' : 'ok', data, degraded ? 'process_not_active' : undefined)
}

export async function launchAgentProbe(run) {
  const keepLine = line => /^\s*"(?:Label|PID|LastExitStatus)"\s*=/.test(line)
  const response = await run('/bin/launchctl', ['list', workerLabel], { keepLine })
  if (response.exitCode !== 0 && /could not find (?:specified )?service|service not found/i.test(response.stderr ?? '')) {
    return result('unavailable', { loaded: false, reported_pid: null }, 'launch_agent_not_loaded')
  }
  const failure = commandError(response)
  if (failure) return result('unknown', {}, failure.reason, failure.systemCode)
  const lines = response.stdout.split(/\r?\n/)
  const label = lines.map(line => /^\s*"Label"\s*=\s*"([a-z.]+)";\s*$/.exec(line)?.[1]).find(Boolean)
  if (label !== workerLabel) return result('unknown', {}, 'unexpected_launch_agent_output')
  const rawPid = lines.map(line => /^\s*"PID"\s*=\s*(\d{1,10});\s*$/.exec(line)?.[1]).find(Boolean)
  const pid = positivePid(rawPid)
  if (lines.some(line => /^\s*"PID"\s*=/.test(line)) && pid === null) {
    return result('unknown', { loaded: true, reported_pid: null }, 'unexpected_launch_agent_output')
  }
  const rawExit = lines.map(line => /^\s*"LastExitStatus"\s*=\s*(-?\d{1,10});\s*$/.exec(line)?.[1]).find(Boolean)
  const data = { loaded: true, reported_pid: pid, last_exit_status: rawExit === undefined ? null : Number(rawExit) }
  return result(pid ? 'ok' : 'degraded', data, pid ? undefined : 'launch_agent_has_no_pid')
}

async function regularFile(file, fs, executable, signal) {
  try {
    if (!(await fs.stat(file)).isFile()) return result('unavailable', {}, 'not_regular_file')
    if (signal.aborted) return result('unknown')
    await fs.access(file, executable ? constants.X_OK : constants.R_OK)
    return result('ok')
  } catch (error) {
    return filesystemError(error)
  }
}

export async function remotionProbe(editor, fs, signal) {
  const dir = join(editor, 'node_modules', '@remotion', 'cli')
  const cli = await regularFile(join(dir, 'remotion-cli.js'), fs, false, signal)
  if (cli.status !== 'ok') return { ...cli, data: { version: null } }
  if (signal.aborted) return result('unknown')
  const editorReal = await fs.realpath(editor)
  const manifest = await fs.realpath(join(dir, 'package.json'))
  const location = relative(editorReal, manifest)
  if (!location || isAbsolute(location) || location === '..' || location.startsWith('..' + sep)) {
    return result('unknown', { installed: true, version: null }, 'manifest_outside_editor')
  }
  if (signal.aborted) return result('unknown')
  const file = await fs.open(manifest, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0))
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > 16 * 1024) {
      return result('unknown', { installed: true, version: null }, 'invalid_package_manifest')
    }
    const buffer = Buffer.alloc(info.size + 1)
    const { bytesRead } = await file.read(buffer, 0, buffer.length)
    if (bytesRead !== info.size) return result('unknown', { installed: true, version: null }, 'invalid_package_manifest')
    let data
    try { data = JSON.parse(buffer.toString('utf8', 0, bytesRead)) } catch {}
    const installed = typeof data?.version === 'string' && data.name === '@remotion/cli' &&
      /^\d{1,3}\.\d{1,5}\.\d{1,5}(?:-[a-z\d.-]{1,24})?$/i.test(data.version)
    return installed ? result('ok', { installed: true, version: data.version })
      : result('unknown', { installed: true, version: null }, 'invalid_package_manifest')
  } finally {
    await file.close()
  }
}

export async function browserProbe(editor, browserPath, architecture, fs, signal, run) {
  const example = architecture === 'arm64' ? 'mac-arm64' : architecture === 'x64' ? 'mac-x64' : null
  if (!browserPath && !example) return result('unknown', { version: null }, 'unknown_browser_architecture')
  const executable = browserPath ?? join(editor, 'node_modules', '.remotion', 'chrome-headless-shell',
    example, 'chrome-headless-shell-' + example, 'chrome-headless-shell')
  const source = browserPath ? 'configured' : 'remotion_cache'
  const exists = await regularFile(executable, fs, true, signal)
  if (exists.status !== 'ok') return { ...exists, data: { source, version: null } }
  const found = { source, installed: true, version: null }
  if (signal.aborted) return result('unknown')
  if (basename(dirname(executable)) === 'MacOS' && basename(dirname(dirname(executable))) === 'Contents' &&
      basename(dirname(dirname(dirname(executable)))).endsWith('.app')) {
    const plist = join(dirname(dirname(executable)), 'Info.plist')
    const response = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist])
    const failure = commandError(response)
    if (failure) return result('unknown', found, failure.reason, failure.systemCode)
    const reported = simpleVersion.exec(response.stdout.trim())?.[1]
    return reported ? result('ok', { ...found, version: reported }) : result('unknown', found, 'unexpected_version_output')
  }
  if (basename(executable) !== 'chrome-headless-shell') return result('unknown', found, 'browser_version_unverified')
  const response = await toolVersion('browser', executable, run)
  return { ...response, data: { ...found, version: response.data.version ?? null } }
}

export async function visionProbe(root, fs, signal, run) {
  const binary = await regularFile(join(root, 'tools', 'bin', 'faces'), fs, true, signal)
  if (signal.aborted) return result('unknown')
  const sources = await regularFile(join(root, 'tools', 'faces.swift'), fs, false, signal)
  const data = { helper_executable: binary.status === 'ok', source_present: sources.status === 'ok', runtime_verified: false }
  if (binary.status === 'ok') return result('ok', data)
  if (binary.status === 'unknown' || sources.status === 'unknown') return result('unknown', data, 'vision_metadata_unavailable')
  if (sources.status !== 'ok') return result('unavailable', data, 'vision_helper_and_source_unavailable')
  if (signal.aborted) return result('unknown', data)
  const selector = await run('/usr/bin/xcode-select', ['-p'])
  const selection = commandError(selector)
  if (selection) return result('unknown', data, 'swift_toolchain_unverified', selection.systemCode)
  const developer = selector.stdout.trim()
  if (!isAbsolute(developer) || /[\0\r\n]/.test(developer)) return result('unknown', data, 'unexpected_toolchain_output')
  for (const path of [join(developer, 'Toolchains', 'XcodeDefault.xctoolchain', 'usr/bin/swiftc'), join(developer, 'usr/bin/swiftc')]) {
    if (signal.aborted) return result('unknown', data)
    const compiler = await regularFile(path, fs, true, signal)
    if (compiler.status !== 'ok') continue
    const swift = await toolVersion('swift', path, run)
    return result('degraded', { ...data, compiler_available: true, compiler_version: swift.data.version ?? null },
      'vision_helper_not_built', swift.systemCode)
  }
  return result('unknown', data, 'swift_toolchain_unverified')
}
