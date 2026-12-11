import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, realpath, rename, rm, rmdir, stat } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { inside } from './commands.mjs'
import { maxSourceSize, mediaPath, sourceExtensions, uuid } from './contracts.mjs'

function relativeMediaPath(root, file) {
  return mediaPath(relative(root, file).split(sep).join('/'))
}

async function copyOrHash(file, target, size, phase, report) {
  const hash = createHash('sha256')
  let bytes = 0
  let lastReport = 0
  function progress(chunk) {
    bytes += chunk.length
    if (bytes > size) throw new Error('Исходник изменился во время чтения. Выбери его снова.')
    hash.update(chunk)
    if (Date.now() - lastReport >= 200) {
      lastReport = Date.now()
      report({ phase, percent: Math.min(99, Math.floor(bytes / size * 100)) })
    }
  }
  const input = createReadStream(file)
  if (target) {
    const meter = new Transform({
      transform(chunk, encoding, done) {
        try { progress(chunk); done(null, chunk) } catch (error) { done(error) }
      }
    })
    await pipeline(input, meter, createWriteStream(target, { flags: 'wx' }))
  } else {
    for await (const chunk of input) progress(chunk)
  }
  if (bytes !== size) throw new Error('Исходник изменился во время чтения. Выбери его снова.')
  return hash.digest('hex')
}

async function subdirectory(parent, name, root) {
  const path = join(parent, name)
  await mkdir(path).catch(error => { if (error.code !== 'EEXIST') throw error })
  const directory = await realpath(path)
  if (!inside(root, directory) || !(await stat(directory)).isDirectory()) {
    throw new Error('Папка исходников должна находиться внутри общей папки медиа.')
  }
  return directory
}

export async function importSource(root, selected, projectId, report = () => {}, inspect) {
  projectId = uuid(projectId)
  root = await realpath(root)
  const file = await realpath(selected)
  const info = await stat(file)
  const extension = extname(file).slice(1).toLowerCase()
  if (!info.isFile() || !sourceExtensions.includes(extension) || !info.size || info.size > maxSourceSize) {
    throw new Error('Выбери видео MP4, MOV, M4V, WebM или MKV размером до 100 ГБ.')
  }
  const metadata = inspect ? { probeResult: await inspect(file) } : {}
  const id = randomUUID()
  const shared = inside(root, file)
  const phase = shared ? 'reading' : 'copying'
  report({ phase, percent: 0 })
  const digest = target => copyOrHash(file, target, info.size, phase, report)
  const checkOriginal = async () => {
    const current = await stat(file)
    if (current.size !== info.size || current.mtimeMs !== info.mtimeMs || current.ino !== info.ino) {
      throw new Error('Исходник изменился во время чтения. Выбери его снова.')
    }
  }
  if (shared) {
    const path = relativeMediaPath(root, file)
    const sha256 = await digest(null)
    await checkOriginal()
    return { id, path, sha256, size: info.size, ...metadata }
  }

  const projects = await subdirectory(root, 'Проекты', root)
  const project = await subdirectory(projects, projectId, root)
  const sources = await subdirectory(project, 'Исходники', root)
  const directory = await mkdtemp(join(sources, 'upload-'))
  const temporary = join(directory, 'upload.partial')
  let renamed = false
  try {
    let name = basename(file).normalize('NFC')
    try { name = mediaPath(name) } catch { name = 'Видео.' + extension }
    const destination = join(directory, name)
    const path = relativeMediaPath(root, destination)
    const sha256 = await digest(temporary)
    await checkOriginal()
    await rename(temporary, destination)
    renamed = true
    return { id, path, sha256, size: info.size, ...metadata }
  } finally {
    if (!renamed) {
      await rm(temporary, { force: true }).catch(() => {})
      await rmdir(directory).catch(() => {})
    }
  }
}
