import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = new URL('../../packages/media-probe/probe.mjs', import.meta.url)
const bundled = new URL('./media-probe/probe.mjs', import.meta.url)

export async function probeDesktopSource(file, { packaged = false, resources, signal } = {}) {
  const executable = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  const installed = packaged ? join(resources, 'ffprobe', executable) : undefined
  if (installed && !existsSync(installed)) throw new Error('В сборке Studio отсутствует FFprobe.')
  const ffprobePath = installed ?? process.env.STUDIO_FFPROBE_PATH
  const module = existsSync(fileURLToPath(source)) ? source : bundled
  const { probeMedia } = await import(module.href)
  try {
    return await probeMedia(file, { ffprobePath, signal })
  } catch (error) {
    if (error?.code === 'FFPROBE_NOT_FOUND') {
      throw new Error('Studio не смогла запустить FFprobe. Проверь, что он входит в сборку или доступен в системе.')
    }
    throw new Error('Не удалось определить параметры видео (' + (error?.code ?? 'MEDIA_UNAVAILABLE') + ').')
  }
}
