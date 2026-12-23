// Расшифровки речи исходника. Их пишет сборщик после проверки файла, а программа берёт самую новую. Имя файла — от его
// содержимого: версии ссылаются на расшифровку по контрольной сумме, поэтому готовый файл никогда не меняется, и два
// сборщика не перезапишут работу друг друга.
export const transcriptFolder = projectId => 'Проекты/' + projectId + '/Расшифровки'
export const isTranscriptPath = (projectId, path) => typeof path === 'string' && path.startsWith(transcriptFolder(projectId) + '/')
export const maxTranscriptSize = 20_000_000

const time = value => Number.isFinite(value) && value >= 0
const validWord = word => typeof word?.word === 'string' && time(word.start) && time(word.end) && word.end >= word.start

// null, если это не расшифровка нужного исходника: другой файл, обрыв записи, чужой формат.
export function transcriptOf(value, sha256) {
  if (value?.schemaVersion !== 1 || value.sourceSha256 !== sha256 || !Array.isArray(value.words) || !value.words.every(validWord)) return null
  return { ...value, names: typeof value.names === 'string' ? value.names : '', createdAt: Date.parse(value.createdAt) || 0 }
}

// Фразы по порядку, с номером и временем каждого слова в секундах исходника: новая после точки, паузы или десяти секунд.
// На номера опирается план ролика (plan.mjs), поэтому они считаются по всей расшифровке, а не по запрошенному куску.
export function phrasesOf(words) {
  const phrases = []
  let line = null
  for (const word of Array.isArray(words) ? words : []) {
    if (!Number.isFinite(word?.start) || typeof word.word !== 'string') continue
    const end = Number.isFinite(word.end) ? word.end : word.start
    const text = word.word.trim()
    if (!line || line.closed || word.start - line.end > 0.6 || word.start >= line.start + 10) {
      line = { number: phrases.length + 1, start: word.start, end, words: [], closed: false }
      phrases.push(line)
    }
    line.words.push({ text, start: word.start, end })
    line.end = end
    line.closed = /[.!?…]$/.test(text)
  }
  return phrases.map(({ closed: _closed, ...phrase }) => ({ ...phrase, text: phrase.words.map(word => word.text).join(' ') }))
}

// Фразы куска исходника: все, что в него попали хотя бы частью.
export const transcriptLines = (words, from = -Infinity, to = Infinity) => phrasesOf(words)
  .filter(({ start, end }) => end >= from && start <= to).map(({ number, start, end, text }) => ({ number, start, end, text }))
