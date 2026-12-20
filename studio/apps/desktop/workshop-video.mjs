import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { readWorkshopPackage, WorkshopError } from './workshop.mjs'

export async function analyzeWorkshopVideo(filename, { packaged, resources, ffmpegPath, decodeJpeg, signal }) {
  if (ffmpegPath && (!isAbsolute(ffmpegPath) || /^[\\/]{2}/.test(ffmpegPath))) throw new WorkshopError('Укажи абсолютный локальный путь к FFmpeg.')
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
    if (error instanceof WorkshopError) throw error
    if (['FFPROBE_NOT_FOUND', 'FFPROBE_NOT_EXECUTABLE'].includes(error.code)) {
      throw new WorkshopError(packaged ? 'FFprobe недоступен. Переустанови Studio или открой готовый пакет.'
        : 'Проверь путь и права на запуск FFprobe.', 'UNAVAILABLE')
    }
    if (['FFPROBE_TIMEOUT', 'FFMPEG_TIMEOUT'].includes(error.code)) {
      throw new WorkshopError('Превышено время обработки MP4. Повтори попытку с локальной копией.', 'TIMEOUT')
    }
    if (error.code === 'INPUT_CHANGED') throw new WorkshopError('Видео изменилось. Дождись окончания записи и выбери его снова.', 'MEDIA_CHANGED')
    if (['FFMPEG_NOT_FOUND', 'FFMPEG_NOT_EXECUTABLE'].includes(error.code)) {
      throw new WorkshopError(packaged ? 'В сборке Studio отсутствует FFmpeg. Переустанови Studio или открой готовый пакет.'
        : 'FFmpeg недоступен. Настрой путь к установленному FFmpeg или открой готовый пакет.', 'UNAVAILABLE')
    }
    if (['INPUT_TOO_LARGE', 'DURATION_TOO_LONG'].includes(error.code)) throw new WorkshopError('Выбери MP4 до 5 минут и до 250 МиБ.')
    throw new WorkshopError('Не удалось разобрать MP4. Проверь, что он читается и открывается локально.', 'MEDIA_UNAVAILABLE')
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}
