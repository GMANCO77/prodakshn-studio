import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { maxTranscriptSize, transcriptFolder, transcriptOf } from '../../packages/contracts/transcript.mjs'

// Где лежит faster-whisper. На Маке — в tools/venv вместе с остальным, на Windows — отдельно от репозитория,
// рядом с настройками сборщика: studio/README.md, «Расшифровка речи».
export function whisperSettings(env, python, { platform = process.platform, home = homedir(), exists = existsSync } = {}) {
  if (env.STUDIO_TRANSCRIBE === '0') return null
  if (env.STUDIO_WHISPER_PYTHON) return { python: env.STUDIO_WHISPER_PYTHON, cache: env.HF_HOME }
  const folder = join(home, '.prodakshn-studio', 'whisper')
  const own = join(folder, 'venv', ...(platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))
  if (exists(own)) return { python: own, cache: env.HF_HOME ?? join(folder, 'hf-cache') }
  return platform === 'win32' ? null : { python, cache: env.HF_HOME }
}

function runPython(settings, args, { cwd, env, signal, spawnProcess = spawn }) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    // Модель уже на диске, поэтому в сеть распознавание не ходит.
    const child = spawnProcess(settings.python, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, signal,
      env: { ...env, PYTHONUTF8: '1', HF_HUB_OFFLINE: '1', ...(settings.cache ? { HF_HOME: settings.cache } : {}) } })
    let tail = ''
    child.stderr.on('data', chunk => { tail = (tail + chunk).slice(-2000) })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve() :
      reject(new Error('Расшифровка завершилась с кодом ' + code + '. ' + (tail.trim().split(/\r?\n/).at(-1) ?? ''))))
  })
}

// Готовые расшифровки этого файла, новые первыми.
async function finished(folder, sha256) {
  const names = (await readdir(folder).catch(() => [])).filter(name => name.endsWith('.json') && !name.startsWith('.'))
  const found = await Promise.all(names.map(async name => {
    const file = join(folder, name)
    return (await stat(file)).size > maxTranscriptSize ? null : transcriptOf(JSON.parse(await readFile(file, 'utf8')), sha256)
  }).map(task => task.catch(() => null)))
  return found.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt)
}

async function listen(config, asset, input, { signal, run }) {
  const work = await mkdtemp(join(tmpdir(), 'studio-transcript-'))
  try {
    const out = join(work, 'words.json')
    const env = { ...config.env }
    for (const key of Object.keys(env)) if (/^STUDIO_(?:WORKER|DRIVE)_/.test(key)) delete env[key]
    await run(config.whisper, [join(config.root, 'tools', 'transcribe.py'), input, '--out', out, '--glossary', 'none', '--vad',
      ...(asset.names ? ['--names=' + asset.names] : [])], { cwd: config.root, env, signal })
    const { language, duration, words } = JSON.parse(await readFile(out, 'utf8'))
    return { language, duration, words }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

// Расшифровка кладётся в общую папку рядом с исходниками проекта. С той же подсказкой второй раз речь не разбирается.
export async function prepareTranscript(config, { projectId, asset }, { signal, run = runPython, now = () => new Date() }) {
  if (!config.whisper) return 'off'
  const root = await realpath(config.media)
  const folder = join(root, ...transcriptFolder(projectId).split('/'))
  const names = asset.names ?? ''
  const ready = await finished(folder, asset.sha256)
  // Обычная проверка исходника подсказку не меняет: годится любая расшифровка.
  if (ready.length && (asset.names === undefined || ready[0].names === names)) return 'exists'
  const same = ready.find(item => item.names === names)
  const { language, duration, words } = same ?? await listen(config, asset, join(root, ...asset.path.split('/')), { signal, run })
  const result = { schemaVersion: 1, sourceSha256: asset.sha256, names, createdAt: now().toISOString(), language, duration, words }
  const text = JSON.stringify(result)
  if (!transcriptOf(result, asset.sha256) || Buffer.byteLength(text) > maxTranscriptSize) throw new Error('Расшифровка не прошла проверку.')
  signal.throwIfAborted()
  await mkdir(folder, { recursive: true })
  const place = relative(root, await realpath(folder))
  if (isAbsolute(place) || place.split(sep)[0] === '..') throw new Error('Папка расшифровок выходит за пределы общей папки.')
  const temporary = join(folder, '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, text, { flag: 'wx' })
    await rename(temporary, join(folder, createHash('sha256').update(text).digest('hex').slice(0, 32) + '.json'))
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
  return 'ready'
}
