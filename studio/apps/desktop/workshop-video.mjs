import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { readWorkshopPackage } from './workshop.mjs'

export async function analyzeWorkshopVideo(filename, { packaged, resources, ffmpegPath, decodeJpeg, signal }) {
  if (ffmpegPath && (!isAbsolute(ffmpegPath) || /^[\\/]{2}/.test(ffmpegPath))) throw new Error('Укажи абсолютный локальный путь к FFmpeg.')
  const module = new URL(packaged ? './reference-media/index.mjs' : '../../packages/reference-media/index.mjs', import.meta.url)
  const { analyzeReferenceMedia } = await import(module.href)
  const ffprobePath = packaged
    ? join(resources, 'ffprobe', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
    : process.env.STUDIO_FFPROBE_PATH
  const ffmpeg = packaged
    ? join(resources, 'ffprobe', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    : ffmpegPath
  const scratch = await mkdtemp(join(tmpdir(), 'studio-workshop-video-'))
  try {
    const output = join(scratch, 'bundle')
    await analyzeReferenceMedia(filename, output, { ffprobePath, ffmpegPath: ffmpeg, signal })
    return await readWorkshopPackage(join(output, 'report.json'), decodeJpeg)
  } catch (error) {
    if (signal.aborted) return null
    if (['FFMPEG_NOT_FOUND', 'FFMPEG_NOT_EXECUTABLE'].includes(error.code)) {
      throw new Error(packaged ? 'В сборке Studio отсутствует FFmpeg. Переустанови Studio или открой готовый пакет.'
        : 'FFmpeg недоступен. Настрой путь к установленному FFmpeg или открой готовый пакет.')
    }
    if (['INPUT_TOO_LARGE', 'DURATION_TOO_LONG'].includes(error.code)) throw new Error('Выбери MP4 до 5 минут и до 250 МиБ.')
    throw new Error('Не удалось разобрать MP4. Проверь, что он читается и открывается локально.')
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}
