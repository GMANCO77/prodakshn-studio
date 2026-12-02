const repository = 'https://github.com/GMANCO77/prodakshn-studio/blob/feat/prodakshn-studio/'
const source = path => repository + encodeURI(path)
const frames = new Set(['V01', 'V02', 'V03', 'V04', 'V05', 'V06', 'V07', 'V08', 'V09', 'V10', 'V11', 'V12', 'V13', 'V14', 'V15', 'V16', 'T01', 'T03'])

const techniques = [
  ['V01', 'Человек + факт', 'PersonFact'],
  ['V02', 'Событие, толпа', 'EventCrowd'],
  ['V03', 'Цитата из прессы', 'PressQuote'],
  ['V04', 'Место', 'PlaceCard'],
  ['V05', 'Перемещение', 'MapJourney'],
  ['V06', 'Цифра, дата', 'BigNumber'],
  ['V07', 'Вопрос', 'QuestionCard'],
  ['V08', 'Карта: где это', 'PaperMap + RegionFill + MapPin + MapRoute'],
  ['V09', 'Линия времени', 'TimelineBar + Odometer'],
  ['V10', 'Заголовок истории из обрывков', 'RansomTitle + InkText + LetterReveal'],
  ['V11', 'Сцена собирается сама', 'SceneStack'],
  ['V12', 'Экран: статья, сайт, соцсеть', 'ScreenTreatment + MarkerHighlight'],
  ['V13', 'Силуэт с картой внутри', 'SilhouetteFill'],
  ['V14', 'Параллакс из фото', 'PhotoParallax'],
  ['V15', 'Архив с плашкой', 'ArchiveTreatment + ArchiveLabel'],
  ['V16', 'Фото → эскиз', 'SketchPhoto'],
  ['V17', 'Сравнение столбиками', 'BarChart'],
  ['T01', 'Вход через рваную бумагу', 'TearReveal'],
  ['T02', 'Поиск фокуса', 'FocusHunt'],
  ['T03', 'Проход сквозь слой', 'PassThrough + CloudLayer'],
  ['T04', 'Склейка на пике скорости', 'PeakCut'],
  ['T05', 'Матч-кат по форме', 'ShapeMatchCut'],
  ['F01', 'Резкий наезд', 'punchIns + TalkingHeadWithInserts'],
  ['F02', 'Подпись имени или места', 'NameMark + TornLabel']
].map(([id, title, component]) => ({
  id, title, component,
  frame: frames.has(id) ? source(`Стили/vox/библиотека/${id}.jpg`) : null,
  ...(id === 'T05' ? { sourceInDrive: true } : {}),
  ...(id === 'V06' || id === 'F02' ? { adapted: true } : {})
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
      { title: 'Работа с говорящим', entries: techniques.filter(item => item.id.startsWith('F')) }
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
