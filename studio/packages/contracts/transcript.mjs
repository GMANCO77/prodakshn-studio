// Расшифровка речи исходника. Её пишет сборщик после проверки файла, а программа находит по этому же пути.
export const transcriptPath = (projectId, sourceId) => 'Проекты/' + projectId + '/Расшифровки/' + sourceId + '.json'
export const maxTranscriptSize = 20_000_000

const time = value => Number.isFinite(value) && value >= 0
const validWord = word => typeof word?.word === 'string' && time(word.start) && time(word.end) && word.end >= word.start

// null, если это не расшифровка нужного исходника: другой файл, обрыв записи, чужой формат.
export function transcriptOf(value, sha256) {
  if (value?.schemaVersion !== 1 || value.sourceSha256 !== sha256 || !Array.isArray(value.words) || !value.words.every(validWord)) return null
  return value
}

// Фразы с началом и концом в секундах исходника: новая после точки, паузы или десяти секунд.
export function transcriptLines(words, from = -Infinity, to = Infinity) {
  const lines = []
  let line = null
  for (const word of Array.isArray(words) ? words : []) {
    if (!Number.isFinite(word?.start) || typeof word.word !== 'string' || word.start < from || word.start > to) continue
    const end = Number.isFinite(word.end) ? word.end : word.start
    if (!line || line.closed || word.start - line.end > 0.6 || word.start >= line.start + 10) {
      line = { start: word.start, end, words: [], closed: false }
      lines.push(line)
    }
    line.words.push(word.word.trim())
    line.end = end
    line.closed = /[.!?…]$/.test(word.word.trim())
  }
  return lines.map(({ start, end, words: spoken }) => ({ start, end, text: spoken.join(' ') }))
}
