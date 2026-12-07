import { presets } from './presets.mjs'
import { StudioError } from './revision.mjs'
import { styleTechniques, styles } from './style-techniques.mjs'

// Короткий каталог для Claude: одна строка на приём, чтобы не читать библиотеку стиля целиком.
const typeNames = { point: 'точка', anchor: 'якорь', number: 'число', zoom: 'масштаб', series: 'ряд чисел',
  region: 'регион', image: 'изображение', text: 'текст' }
const examples = { point: [37.62, 55.75], anchor: [0.5, 0.5], number: 10, zoom: 20, series: [10, 25, 40],
  region: 'RUS', image: '<id ассета>', text: '…' }
const fieldText = field => field.key + ' (' + typeNames[field.type] + ', ' + (field.required ? 'обязательно' : 'можно пропустить') + ')'
const fieldsText = fields => fields.length ? fields.map(fieldText).join(', ') : 'нет'

function stylesBlock() {
  return ['Стили:', ...styles.map(style => style.id + ' — ' + style.title + ': ' + style.description)].join('\n')
}

export function catalogText(styleId) {
  const blocks = [stylesBlock()]
  const show = id => !styles.some(style => style.id === styleId) || styleId === id
  if (show('vox')) {
    blocks.push(['Быстрые вставки VOX (presetId · название · для чего · поле text):',
      ...presets.map(preset => preset.id + ' · ' + preset.title + ' · ' + preset.use),
      'Место — поле placement: auto (по умолчанию, где нет лица), top, bottom, left, right. ' +
      'Если человек сказал, что вставка закрыла лицо, — поставь место вручную.'].join('\n'))
    blocks.push(['Приёмы VOX (presetId = vox-<код>; подробно — команда technique <код>):',
      ...styleTechniques.map(item => item.code + ' · ' + item.title + ' · ' + item.use + ' · поля: ' + fieldsText(item.fields))].join('\n'))
  }
  if (show('demo')) blocks.push('Demo: отдельных приёмов нет, стиль применяется ко всему ролику (styleId "demo").')
  return blocks.join('\n\n')
}

export function techniqueText(code) {
  const key = String(code ?? '').trim().toLowerCase().replace(/^vox-/, '')
  const item = styleTechniques.find(technique => technique.code.toLowerCase() === key)
  if (!item) throw new StudioError(404, 'Приём не найден: ' + code + '. Список — команда catalog.')
  const parameters = Object.fromEntries(item.fields.filter(field => field.required).map(field => [field.key, examples[field.type]]))
  const lines = [
    item.code + ' · ' + item.title,
    'Для чего: ' + item.use,
    'presetId ' + item.id + ' · durationMs ' + item.durationMs + ' · компонент ' + item.component,
    'Поля:',
    ...(item.fields.length ? item.fields.map(field => '- ' + fieldText(field) + ' — ' + field.label +
      (field.type === 'image' ? '; id ассета из карты; добавить файл — команда add-file' : '')) : ['- нет']),
    'Пример parameters: ' + JSON.stringify(parameters),
    'Вставка в карте: {"presetId":"' + item.id + '","startMs":…,"endMs":…,"anchor":"timeline","text":"…","assetId":null,"parameters":…}'
  ]
  return lines.join('\n')
}
