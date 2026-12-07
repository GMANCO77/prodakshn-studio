import { styleTechniques } from '../../../packages/contracts/style-techniques.mjs'

const repository = 'https://github.com/GMANCO77/prodakshn-studio/blob/main/'
const source = path => repository + encodeURI(path)
// Кадр приёма в студии, собранный editor/scripts/studio-demos.mjs и лежащий на сайте студии (apps/web/public/techniques).
const frame = code => 'https://studio.example.invalid/techniques/' + code + '.jpg'

const techniques = styleTechniques.map(({ code, title, component }) => ({
  id: code, title, component,
  frame: frame(code)
}))

export const styleLibrary = {
  vox: {
    rules: source('Стили/vox/STYLE.md'),
    library: source('Стили/vox/библиотека.md'),
    reference: source('Стили/vox/приёмы.md'),
    assets: source('Стили/vox/Ассеты/каталог.md'),
    demos: [
      'vox-templates-vertical.mp4',
      'vox-templates.mp4',
      'vox-kit-3-vertical.mp4',
      'vox-kit-3.mp4',
      'vox-kit.mp4',
      'vox-demo-720p30.mp4',
      'vox-kit-2.mp4'
    ],
    groups: [
      { title: 'Вставки', entries: techniques.filter(item => item.id.startsWith('V')) },
      { title: 'Переходы', entries: techniques.filter(item => item.id.startsWith('T')) },
      { title: 'Работа с говорящим', entries: techniques.filter(item => item.id.startsWith('F')) },
      { title: 'Обработка фото', entries: techniques.filter(item => item.id.startsWith('H')) }
    ]
  },
  demo: {
    rules: source('Стили/demo/STYLE.md'),
    storyboard: source('docs/demo.md')
  },
  cases: [
    { title: 'Demo', description: 'Первое пробное превью' },
    { title: 'Demo v2', description: 'Пробный монтаж с превью' },
    { title: 'Demo v3', description: 'Сториборд и замысел' }
  ]
}
