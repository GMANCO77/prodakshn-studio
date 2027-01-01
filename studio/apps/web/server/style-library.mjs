import { styleTechniques } from '../../../packages/contracts/style-techniques.mjs'

const repository = 'https://github.com/GMANCO77/prodakshn-studio/blob/main/'
const guide = repository + 'docs/styles.md'

const techniques = styleTechniques.map(({ code, title, component }) => ({
  id: code, title, component,
  frame: null
}))

export const styleLibrary = {
  vox: {
    rules: guide,
    library: guide,
    reference: guide,
    assets: guide,
    demos: [],
    groups: [
      { title: 'Вставки', entries: techniques.filter(item => item.id.startsWith('V')) },
      { title: 'Переходы', entries: techniques.filter(item => item.id.startsWith('T')) },
      { title: 'Работа с говорящим', entries: techniques.filter(item => item.id.startsWith('F')) },
      { title: 'Обработка фото', entries: techniques.filter(item => item.id.startsWith('H')) }
    ]
  },
  demo: {
    rules: guide,
    storyboard: guide
  },
  cases: []
}
