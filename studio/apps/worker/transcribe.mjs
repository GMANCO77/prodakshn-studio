import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { maxTranscriptSize, transcriptOf, transcriptPath } from '../../packages/contracts/transcript.mjs'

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

const readTranscript = async (file, sha256) => (await stat(file)).size > maxTranscriptSize ? null :
  transcriptOf(JSON.parse(await readFile(file, 'utf8')), sha256)

// Расшифровка кладётся в общую папку рядом с исходниками проекта. Готовую второй раз не делает и не переписывает:
// версии ссылаются на неё по контрольной сумме.
export async function prepareTranscript(config, { projectId, asset }, { signal, run = runPython }) {
  const settings = config.whisper
  if (!settings) return 'off'
  const root = await realpath(config.media)
  const target = join(root, ...transcriptPath(projectId, asset.id).split('/'))
  if (await readTranscript(target, asset.sha256).catch(() => null)) return 'exists'
  const work = await mkdtemp(join(tmpdir(), 'studio-transcript-'))
  try {
    const out = join(work, 'words.json')
    const env = { ...config.env }
    for (const key of Object.keys(env)) if (/^STUDIO_(?:WORKER|DRIVE)_/.test(key)) delete env[key]
    await run(settings, [join(config.root, 'tools', 'transcribe.py'), join(root, ...asset.path.split('/')),
      '--out', out, '--glossary', 'none', '--vad'], { cwd: config.root, env, signal })
    const { language, duration, words } = JSON.parse(await readFile(out, 'utf8'))
    const result = { schemaVersion: 1, sourceSha256: asset.sha256, language, duration, words }
    const text = JSON.stringify(result)
    if (!transcriptOf(result, asset.sha256) || Buffer.byteLength(text) > maxTranscriptSize) throw new Error('Расшифровка не прошла проверку.')
    signal.throwIfAborted()
    await mkdir(dirname(target), { recursive: true })
    const folder = relative(root, await realpath(dirname(target)))
    if (isAbsolute(folder) || folder.split(sep)[0] === '..') throw new Error('Папка расшифровок выходит за пределы общей папки.')
    const temporary = join(dirname(target), '.' + randomUUID() + '.tmp')
    try {
      await writeFile(temporary, text, { flag: 'wx' })
      await rename(temporary, target)
    } finally {
      await rm(temporary, { force: true }).catch(() => {})
    }
    return 'ready'
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}
