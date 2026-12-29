import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { runHealthCommand } from '../apps/worker/diagnostics/system-health-command.mjs'
import { collectSystemHealth } from '../apps/worker/diagnostics/system-health.mjs'

// Сборщик собирает эти сведения только на Mac: права файлов, unzip и службы macOS на Windows другие.
const macTest = process.platform === 'win32' ? test.skip : test

const root = '/synthetic/PRIVATE_HOME/repo'
const now = 1796932800000
const sha = 'b'.repeat(40)
const success = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
const failed = (exitCode, stderr = '') => ({ exitCode, stdout: '', stderr })
const missing = () => ({ failure: 'command_spawn_failed', systemCode: 'ENOENT' })
const osError = code => Object.assign(new Error('error for ' + root + '/secret.env'), { code })

function fixture(overrides = {}) {
  const calls = []
  const input = {
    repoRoot: root, logRoot: '/synthetic/logs', tempRoot: '/synthetic/tmp', mediaRoot: '/synthetic/drive',
    pythonPath: '/synthetic/python', includeLaunchAgent: true
  }
  const os = {
    machine: () => 'arm64', release: () => '25.1.0', uptime: () => 1234.5, cpus: () => Array(8).fill({ model: 'Apple M2' }),
    availableParallelism: () => 8, loadavg: () => [0.5, 1.2, 2.2], totalmem: () => 8 * 1024 ** 3,
    freemem: () => 8 * 1024 ** 2, tmpdir: () => '/synthetic/tmp', homedir: () => '/synthetic/PRIVATE_HOME'
  }
  const proc = {
    platform: 'darwin', arch: 'arm64', pid: 9, versions: { node: '22.12.0' },
    env: { STUDIO_WORKER_TOKEN: 'private-token', STUDIO_DRIVE_REFRESH_TOKEN: 'private-oauth' },
    uptime: () => 4.5, memoryUsage: () => ({ rss: 500, heapUsed: 250, heapTotal: 300 })
  }
  const packageJson = Buffer.from(JSON.stringify({ name: '@remotion/cli', version: '4.0.541',
    description: 'private-token', author: 'private-oauth' }))
  const fs = {
    stat: async path => ({
      isDirectory: () => !/(?:faces|swiftc|chrome-headless-shell|remotion-cli\.js|faces\.swift)$/.test(path),
      isFile: () => /(?:faces|swiftc|chrome-headless-shell|remotion-cli\.js|faces\.swift)$/.test(path)
    }),
    access: async () => {},
    realpath: async path => path,
    statfs: async (_, options) => {
      assert.deepEqual(options, { bigint: true })
      return { bsize: 4096n, blocks: 1000n, bavail: 250n }
    },
    open: async path => {
      assert.equal(path, root + '/editor/node_modules/@remotion/cli/package.json')
      return {
        stat: async () => ({ isFile: () => true, size: packageJson.length }),
        read: async buffer => ({ bytesRead: packageJson.copy(buffer) }),
        close: async () => {}
      }
    }
  }
  const defaultCommand = (file, args) => {
    const tool = basename(file)
    if (tool === 'git' && args[0] === '-C') {
      const [operation, sub, query] = args.slice(6)
      if (operation === 'rev-parse') return query === 'HEAD' ? success(sha + '\n') : success('\n')
      if (operation === 'log') return success(sha + '\n')
      if (operation === 'symbolic-ref') return success('feat/worker-mac-system-health\n')
      if (['diff-index', 'ls-files'].includes(operation)) return success()
      assert.fail('Unexpected Git operation ' + operation + ' ' + sub)
    }
    const commands = {
      sw_vers: success('26.1\n'), sysctl: success('1\n'), python: success('Python 3.12.16\n'),
      ffmpeg: success('ffmpeg version 9.0.2 Copyright\n'), ffprobe: success('ffprobe version 9.0.2 Copyright\n'),
      git: success('git version 2.50.1 (Apple Git-155)\n'), uname: success('25.1.0\n'),
      'chrome-headless-shell': success('Google Chrome for Testing 146.0.2.0\n'),
      launchctl: success('{"ignored"}\n  "Label" = "studio.prodakshn.worker";\n  "PID" = 42;\n  "LastExitStatus" = 0;\n'),
      ps: success('02-03:04:05   512   Ss\n')
    }
    assert.ok(Object.hasOwn(commands, tool), tool)
    return commands[tool]
  }
  const command = async (file, args, options) => {
    calls.push({ file, args, options })
    return overrides.command ? overrides.command(file, args, options, defaultCommand) : defaultCommand(file, args)
  }
  return { input, calls, deps: { os: { ...os, ...overrides.os }, process: { ...proc, ...overrides.process },
    fs: { ...fs, ...overrides.fs }, command, now: () => now } }
}

function check(snapshot, id) {
  const entry = snapshot.checks.find(item => item.id === id)
  assert.ok(entry, id)
  return entry
}

macTest('normal Mac snapshot reports independent OS, VM, disk, dependencies and process checks', async () => {
  const { input, calls, deps } = fixture()
  const snapshot = await collectSystemHealth({ ...input, workerPid: 42 }, deps)
  assert.equal(snapshot.schema_version, 1)
  assert.equal(snapshot.component, 'worker')
  assert.equal(snapshot.collected_at, new Date(now).toISOString())
  assert.equal(snapshot.collection_status, 'complete')
  assert.equal(snapshot.system.macos_version, '26.1')
  assert.equal(snapshot.system.kernel_version, '25.1.0')
  assert.equal(snapshot.system.uptime_seconds, 1234)
  assert.deepEqual(snapshot.cpu, {
    model: 'Apple M2', architecture: 'arm64', logical_cpus: 8, available_parallelism: 8, load_average: [0.5, 1.2, 2.2]
  })
  assert.equal(snapshot.memory.total_bytes, 8 * 1024 ** 3)
  assert.equal(snapshot.memory.pressure, 'normal')
  assert.deepEqual(snapshot.disk.media, {
    status: 'ok', scope: 'filesystem_volume', total_bytes: 4096000, available_bytes: 1024000
  })
  assert.equal(snapshot.media.metadata_readable, true)
  assert.deepEqual(snapshot.process, {
    status: 'ok', pid: 42, scope: 'requested_pid', state: 'sleeping', rss_bytes: 524288, uptime_seconds: 183845,
    started_at_estimate: new Date(now - 183845000).toISOString()
  })
  assert.equal(snapshot.dependencies.node.version, '22.12.0')
  assert.equal(snapshot.dependencies.python.version, '3.12.16')
  assert.equal(snapshot.dependencies.ffmpeg.version, '9.0.2')
  assert.equal(snapshot.dependencies.git.version, '2.50.1')
  assert.equal(snapshot.dependencies.browser.version, '146.0.2.0')
  assert.equal(snapshot.dependencies.remotion.version, '4.0.541')
  assert.equal(snapshot.dependencies.vision.helper_executable, true)
  assert.equal(snapshot.repository.engine_release, sha)
  assert.equal(snapshot.repository.branch, 'feat/worker-mac-system-health')
  assert.equal(snapshot.repository.significant_changes, false)
  assert.equal(snapshot.launch_agent.reported_pid, 42)
  assert.deepEqual(calls.find(call => call.file === '/bin/launchctl').args, ['list', 'studio.prodakshn.worker'])
  assert.deepEqual(calls.find(call => call.file === '/bin/ps').args, ['-p', '42', '-o', 'etime=', '-o', 'rss=', '-o', 'state='])
  assert.deepEqual(snapshot.warnings, [])
  assert.deepEqual(snapshot.collection_errors, [])
  assert.equal(snapshot.health, undefined)
})

test('missing dependency and command spawn errors are distinguishable from unknown state', async () => {
  const { input, deps, calls } = fixture({ command: (file, args, _, common) => {
    if (file === input.pythonPath) return missing()
    if (file === 'ffprobe') return missing()
    if (file.endsWith('/ffprobe')) return success('ffprobe version 8.0.1 Copyright\n')
    if (file === 'ffmpeg') return { failure: 'command_spawn_failed', systemCode: 'EIO' }
    return common(file, args)
  } })
  const snapshot = await collectSystemHealth(input, deps)
  assert.equal(snapshot.dependencies.python.status, 'unavailable')
  assert.equal(check(snapshot, 'dependencies.python').reason, 'executable_missing')
  assert.equal(snapshot.dependencies.ffmpeg.status, 'unknown')
  assert.equal(check(snapshot, 'dependencies.ffmpeg').system_code, 'EIO')
  assert.equal(snapshot.dependencies.ffprobe.version, '8.0.1')
  assert.equal(snapshot.dependencies.ffprobe.source, 'worker_homebrew_fallback')
  assert.equal(calls.filter(call => basename(call.file) === 'ffprobe').length, 2)
  assert.equal(snapshot.collection_status, 'partial')
})

test('a per-check timeout returns the other checks and aborts the timed-out command', async () => {
  let aborted = false
  const { input, deps } = fixture({ command: (file, args, { signal }, common) => {
    if (file !== input.pythonPath) return common(file, args)
    return new Promise(() => signal.addEventListener('abort', () => { aborted = true }, { once: true }))
  } })
  const snapshot = await collectSystemHealth({ ...input, checkTimeoutMs: 30, timeoutMs: 750 }, deps)
  assert.equal(snapshot.collection_status, 'partial')
  assert.equal(check(snapshot, 'dependencies.python').reason, 'check_timeout')
  assert.equal(snapshot.dependencies.git.version, '2.50.1')
  assert.equal(snapshot.disk.logs.status, 'ok')
  assert.equal(aborted, true)
})

test('a global deadline stops stalled checks and returns partial data with a distinct reason', async () => {
  const { input, deps } = fixture({ command: () => new Promise(() => {}),
    fs: { stat: () => new Promise(() => {}) } })
  const started = performance.now()
  const snapshot = await collectSystemHealth({ ...input, timeoutMs: 65, checkTimeoutMs: 1200 }, deps)
  assert.equal(snapshot.collection_status, 'deadline')
  assert.ok(performance.now() - started < 750)
  assert.equal(check(snapshot, 'system.macos_version').reason, 'collection_deadline')
  assert.equal(check(snapshot, 'directories.media').reason, 'collection_deadline')
  assert.equal(snapshot.media.configured, true)
  assert.equal(snapshot.media.metadata_readable, null)
  assert.equal(snapshot.system.kernel_version, '25.1.0')
})

macTest('directory denial after stat and missing log root remain local and avoid writing', async () => {
  const { input, deps } = fixture({ fs: {
    stat: async path => {
      if (path === '/synthetic/logs') throw osError('ENOENT')
      return { isFile: () => true, isDirectory: () => true }
    },
    access: async path => { if (path === '/synthetic/drive') throw osError('EACCES') },
    statfs: async path => {
      if (path === '/synthetic/logs') throw osError('ENOENT')
      return { bsize: 4096n, blocks: 1000n, bavail: 0n }
    }
  } })
  const snapshot = await collectSystemHealth(input, deps)
  assert.equal(snapshot.media.status, 'unavailable')
  assert.equal(snapshot.media.metadata_readable, true)
  assert.equal(check(snapshot, 'directories.media').system_code, 'EACCES')
  assert.equal(snapshot.directories.logs.status, 'unavailable')
  assert.equal(snapshot.disk.logs.status, 'unavailable')
  assert.equal(snapshot.disk.temporary.status, 'degraded')
  assert.equal(snapshot.disk.temporary.available_bytes, 0)
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_HOME|secret\.env|\/synthetic/)
})

test('unrecognized output and denied kernel pressure produce unknown metrics without raw errors', async () => {
  const { input, deps } = fixture({ command: (file, args, _, common) => {
    if (file.endsWith('sw_vers')) return success('private-oauth error\n')
    if (file.endsWith('sysctl')) return failed(1, 'Operation not permitted. private-token')
    if (file.endsWith('launchctl')) return success('bad launchctl output including private-token\n')
    return common(file, args)
  } })
  const snapshot = await collectSystemHealth(input, deps)
  assert.equal(snapshot.system.macos_version, null)
  assert.equal(snapshot.memory.pressure, null)
  assert.equal(check(snapshot, 'system.macos_version').reason, 'unexpected_version_output')
  assert.equal(check(snapshot, 'memory.pressure').reason, 'command_access_denied')
  assert.equal(check(snapshot, 'launch_agent').reason, 'unexpected_launch_agent_output')
  assert.doesNotMatch(JSON.stringify(snapshot), /private-token|private-oauth|not permitted/)
})

test('missing CPU and uptime metrics preserve known kernel and low free memory does not imply pressure', async () => {
  const { input, deps } = fixture({ os: {
    uptime: () => { throw osError('ERR_SYSTEM_ERROR') },
    release: () => { throw osError('ERR_SYSTEM_ERROR') },
    cpus: () => [], availableParallelism: () => 1, loadavg: () => [0, 0, 0], freemem: () => 1
  } })
  const snapshot = await collectSystemHealth(input, deps)
  assert.equal(snapshot.system.kernel_source, 'uname')
  assert.equal(snapshot.system.kernel_version, '25.1.0')
  assert.equal(snapshot.system.uptime_seconds, null)
  assert.equal(check(snapshot, 'cpu').status, 'unknown')
  assert.equal(snapshot.memory.free_bytes_reported, 1)
  assert.equal(snapshot.memory.pressure, 'normal')
  assert.ok(!snapshot.warnings.some(item => item.id.startsWith('memory')))
})

test('a denied process probe does not imply the requested PID is missing', async () => {
  const { input, deps } = fixture({ command: (file, args, _, common) => {
    if (file === '/bin/ps') return { failure: 'command_spawn_failed', systemCode: 'EPERM' }
    return common(file, args)
  } })
  const snapshot = await collectSystemHealth({ ...input, workerPid: 42 }, deps)
  assert.deepEqual(snapshot.process, { status: 'unknown', scope: 'requested_pid', pid: 42 })
  assert.equal(check(snapshot, 'process').reason, 'executable_access_denied')
})

macTest('Mac pressure warnings and missing LaunchAgent are resolved states', async () => {
  const { input, deps } = fixture({ command: (file, args, _, common) => {
    if (file.endsWith('sysctl')) return success('4\n')
    if (file.endsWith('launchctl')) return failed(113, 'Could not find service in current domain')
    return common(file, args)
  } })
  const snapshot = await collectSystemHealth(input, deps)
  assert.equal(snapshot.collection_status, 'complete')
  assert.equal(snapshot.memory.pressure, 'critical')
  assert.equal(snapshot.launch_agent.loaded, false)
  assert.equal(check(snapshot, 'launch_agent').status, 'unavailable')
  assert.deepEqual(snapshot.warnings, [{ id: 'memory.pressure', reason: 'kernel_memory_pressure' }])
})

test('a pre-aborted request does not start filesystem or subprocess operations', async () => {
  const ctrl = new AbortController()
  ctrl.abort('private-token')
  const { input, deps, calls } = fixture({ fs: { stat: () => assert.fail('Unexpected fs call') } })
  const snapshot = await collectSystemHealth({ ...input, signal: ctrl.signal }, deps)
  assert.equal(snapshot.collection_status, 'aborted')
  assert.equal(snapshot.checks.every(item => item.reason === 'collection_aborted'), true)
  assert.deepEqual(calls, [])
  assert.doesNotMatch(JSON.stringify(snapshot), /private-token/)
})

test('cancellation during collection returns completed metrics and aborts children', async () => {
  const ctrl = new AbortController()
  const started = Promise.withResolvers()
  let aborted = false
  const { input, deps } = fixture({ command: (file, _, { signal }) => {
    if (file.endsWith('sw_vers')) started.resolve()
    return new Promise(() => signal.addEventListener('abort', () => { aborted = true }, { once: true }))
  } })
  const work = collectSystemHealth({ ...input, signal: ctrl.signal }, deps)
  await started.promise
  await delay(0)
  ctrl.abort()
  const snapshot = await work
  assert.equal(snapshot.collection_status, 'aborted')
  assert.equal(snapshot.system.kernel_version, '25.1.0')
  assert.equal(check(snapshot, 'system.macos_version').reason, 'collection_aborted')
  assert.equal(aborted, true)
})

test('snapshots omit paths, unsafe branch names and command output outside allowlisted values', async () => {
  const { input, deps, calls } = fixture({ command: (file, args, _, common) => {
    if (file === 'git' && args.includes('symbolic-ref')) return success('private-token/PRIVATE_HOME\n')
    if (file.endsWith('sysctl')) return success('2\nprivate-oauth')
    if (file.endsWith('launchctl')) return success([
      '"Label" = "studio.prodakshn.worker";', '"PID" = 91;', '"LastExitStatus" = 0;',
      'EnvironmentVariables = { TOKEN=private-token }', '"ProgramArguments" = "/synthetic/PRIVATE_HOME/.env";'
    ].join('\n'))
    return common(file, args)
  } })
  const snapshot = await collectSystemHealth(input, deps)
  assert.equal(snapshot.repository.branch, null)
  assert.equal(snapshot.repository.branch_kind, 'redacted')
  assert.equal(snapshot.launch_agent.reported_pid, 91)
  const output = JSON.stringify(snapshot)
  assert.doesNotMatch(output, /private-token|private-oauth|PRIVATE_HOME|\/synthetic|ProgramArguments|\.env/)
  assert.ok(calls.every(call => !['bootstrap', 'bootout', 'kickstart'].some(word => call.args.includes(word))))
})

test('default LaunchAgent opt-out and external Windows/Linux state do not query macOS services', async () => {
  const { input, deps, calls } = fixture({ process: { platform: 'linux' } })
  const snapshot = await collectSystemHealth({ ...input, includeLaunchAgent: false, mediaRoot: undefined }, deps)
  assert.equal(snapshot.process.scope, 'collector')
  assert.equal(snapshot.launch_agent.status, 'not_applicable')
  assert.equal(check(snapshot, 'system.macos_version').status, 'not_applicable')
  assert.equal(snapshot.media.configured, false)
  assert.ok(!calls.some(call => /launchctl|sysctl|sw_vers/.test(call.file)))
})

async function temporary(t) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'studio-health-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('the native command runner bounds bytes, filters selected lines and removes environment credentials', async t => {
  process.env.STUDIO_TEST_HEALTH_PRIVATE_SENTINEL = 'hidden-test-secret'
  t.after(() => { delete process.env.STUDIO_TEST_HEALTH_PRIVATE_SENTINEL })
  const limited = await runHealthCommand(process.execPath, ['-e', 'process.stderr.write("x".repeat(65_536))'])
  assert.equal(limited.failure, 'command_output_limit')
  assert.equal(limited.stderr, undefined)
  const selected = await runHealthCommand(process.execPath, ['-e',
    'console.log(process.env.STUDIO_TEST_HEALTH_PRIVATE_SENTINEL);process.stdout.write("sta");setTimeout(()=>console.log("tus=ok"),10)'],
  { keepLine: line => line.startsWith('status=') })
  assert.deepEqual(selected, { exitCode: 0, exitSignal: null, stdout: 'status=ok', stderr: '' })
  const environment = await runHealthCommand(process.execPath, ['-e', 'console.log(process.env.STUDIO_TEST_HEALTH_PRIVATE_SENTINEL)'])
  assert.equal(environment.stdout.trim(), 'undefined')
  const missingExecutable = await runHealthCommand('/nonexistent-studio-health-executable', ['--version'])
  assert.equal(missingExecutable.systemCode, 'ENOENT')
})

test('aborted subprocess is reaped by the native command runner', { timeout: 5000 }, async t => {
  const dir = await temporary(t)
  const marker = join(dir, 'pid')
  const controller = new AbortController()
  const work = runHealthCommand(process.execPath, ['-e',
    'require("node:fs").writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},1000)', marker
  ], { signal: controller.signal })
  let pid
  try {
    for (let i = 0; i < 160 && !pid; i++) {
      pid = Number(await readFile(marker, 'utf8').catch(() => ''))
      if (!pid) await delay(10)
    }
    assert.ok(pid > 0)
  } finally {
    controller.abort()
  }
  assert.equal((await work).failure, 'command_aborted')
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
})

macTest('read-only Git probe preserves the index and separates staged, untracked and metadata evidence', async t => {
  const dir = await temporary(t)
  const git = (...args) => execFileSync('git',
    ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Synthetic Fixture')
  git('config', 'user.email', 'fixture@example.invalid')
  await mkdir(join(dir, 'tools'))
  const tracked = join(dir, 'tools', 'probe.py')
  await writeFile(tracked, 'fixture baseline')
  git('add', 'tools/probe.py')
  git('commit', '-qm', 'Initial synthetic worktree')
  const commit = git('rev-parse', 'HEAD')
  await writeFile(join(dir, 'note.md'), 'note delta')
  git('add', 'note.md')
  git('commit', '-qm', 'Notes only')
  const head = git('rev-parse', 'HEAD')

  const { input, deps } = fixture({ fs: { lstat }, command: (file, args, options, common) =>
    file === 'git' ? runHealthCommand(file, args, options) : common(file, args) })
  await mkdir(join(dir, 'tools', 'venv'))
  await writeFile(join(dir, 'tools', 'venv', 'generated.py'), 'dependency')
  await writeFile(join(dir, 'tools', '.env.local'), 'PRIVATE_ENV')
  await writeFile(join(dir, '.gitignore'), 'untracked.txt\n')
  const inspect = () => collectSystemHealth({ ...input, repoRoot: dir, includeLaunchAgent: false }, deps)
  const clean = await inspect()
  assert.equal(clean.repository.commit, head)
  assert.equal(clean.repository.engine_release, commit)
  assert.equal(clean.repository.significant_changes, false)
  assert.equal(clean.repository.working_tree_metadata_differs, false)
  assert.equal(clean.repository.untracked_files_present, false)

  await writeFile(tracked, 'unstaged private file content')
  const changed = await inspect()
  assert.equal(changed.repository.significant_changes, null)
  assert.equal(changed.repository.working_tree_metadata_differs, true)
  assert.equal(check(changed, 'repository').reason, 'worktree_metadata_differs')
  assert.doesNotMatch(JSON.stringify(changed), /private file content|probe\.py|PRIVATE_ENV|\.env\.local/)
  git('add', 'tools/probe.py')
  await writeFile(join(dir, 'tools', 'untracked.txt'), 'scratch')
  const index = join(dir, '.git', 'index')
  const original = await readFile(index)
  const indexMtime = (await stat(index)).mtimeMs
  const staged = await inspect()
  assert.equal(staged.repository.significant_changes, true)
  assert.equal(staged.repository.staged_changes, true)
  assert.equal(staged.repository.untracked_files_present, true)
  assert.deepEqual(await readFile(index), original)
  assert.equal((await stat(index)).mtimeMs, indexMtime)
  assert.equal(git('rev-parse', 'HEAD'), head)
})
