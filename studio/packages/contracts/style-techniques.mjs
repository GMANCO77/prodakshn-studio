const field = (key, label, type = 'text', required = true) => ({ key, label, type, required })
const text = (label, key = 'text') => field(key, label)
const photo = (label = 'Изображение', key = 'image', required = true) => field(key, label, 'image', required)
const point = (key, label) => field(key, label, 'point')

export const styles = [
  { id: 'vox', title: 'VOX', description: 'Журнальный коллаж, бумажная графика и сдержанные субтитры.' },
  { id: 'demo', title: 'Demo (1.4)', description: 'Тема ролика 1.4 с Montserrat и жёлтым акцентом.' }
]

export const styleTechniques = [
  ['V01', 'Человек и факт', 'PersonFact', 2600, [photo('Портрет'), text('Факт'), field('name', 'Имя', 'text', false)]],
  ['V02', 'Событие, толпа', 'EventCrowd', 2500, [photo('Первое фото'), photo('Второе фото', 'image2', false), photo('Третье фото', 'image3', false), text('Подпись события')]],
  ['V03', 'Цитата из прессы', 'PressQuote', 2700, [text('Цитата'), text('Источник', 'source'), photo('Вырезка из статьи', 'image', false)]],
  ['V04', 'Место', 'PlaceCard', 2500, [photo('Фото места'), text('Название места'), field('date', 'Год или подпись', 'text', false)]],
  ['V05', 'Перемещение', 'MapJourney', 3000, [point('from', 'Откуда, долгота широта'), text('Название отправления', 'fromLabel'), point('to', 'Куда, долгота широта'), text('Название назначения', 'toLabel'), photo('Вырезка для маршрута', 'image', false)]],
  ['V06', 'Цифра, дата', 'BigNumber', 2000, [text('Число, процент или дата'), field('caption', 'Подпись', 'text', false)]],
  ['V07', 'Вопрос', 'QuestionCard', 2400, [text('Вопрос'), photo('Вырезка', 'image', false)]],
  ['V08', 'Карта: где это', 'PaperMap, RegionFill, MapPin', 2700, [point('place', 'Место, долгота широта'), text('Название места'), field('region', 'Подсветка региона, код ISO', 'region', false)]],
  ['V09', 'Линия времени', 'TimelineBar, Odometer', 2700, [text('Начальная отметка', 'fromLabel'), text('Конечная отметка', 'toLabel'), field('value', 'Число для счётчика', 'number', false)]],
  ['V10', 'Заголовок из обрывков', 'RansomTitle', 2200, [text('Заголовок'), field('caption', 'Подзаголовок', 'text', false)]],
  ['V11', 'Сцена собирается сама', 'SceneStack', 2800, [photo('Фон'), photo('Передний план, лучше прозрачный PNG', 'image2', false), text('Подпись')]],
  ['V12', 'Экран: статья, сайт, соцсеть', 'ScreenTreatment, MarkerHighlight', 2300, [photo('Скриншот'), text('Подпись')]],
  ['V13', 'Силуэт с картой внутри', 'SilhouetteFill', 2500, [photo('Силуэт, прозрачный PNG'), point('place', 'Место, долгота широта'), text('Подпись')]],
  ['V14', 'Параллакс из фото', 'PhotoParallax', 2800, [photo('Исходное фото'), photo('Вырезка из этого фото, прозрачный PNG', 'image2'), photo('Чистый фон', 'image3', false)]],
  ['V15', 'Архив с плашкой', 'ArchiveTreatment, ArchiveLabel', 2300, [photo('Архивное фото'), text('Подпись'), field('date', 'Дата', 'text', false)]],
  ['V16', 'Фото в эскиз', 'SketchPhoto', 2200, [photo('Фото')]],
  ['V17', 'Сравнение столбиками', 'BarChart', 2600, [text('Название графика'), field('values', 'Значения через пробел', 'series')]],
  ['T01', 'Вход через рваную бумагу', 'TearReveal', 850, [photo('Фото, которое появляется')]],
  ['T02', 'Поиск фокуса', 'FocusHunt', 700, []],
  ['T03', 'Проход сквозь слой', 'PassThrough, CloudLayer', 1400, [photo('Фото за облаками')]],
  ['T04', 'Склейка на пике скорости', 'PeakCut', 900, []],
  ['T05', 'Матч-кат по форме', 'ShapeMatchCut', 1500, [photo('Первый кадр'), photo('Второй кадр', 'image2'),
    field('anchor1', 'Центр объекта в первом кадре, X Y от 0 до 1', 'anchor', false),
    field('anchor2', 'Центр объекта во втором кадре, X Y от 0 до 1', 'anchor', false),
    field('size1', 'Ширина объекта в первом кадре, %', 'zoom', false),
    field('size2', 'Ширина объекта во втором кадре, %', 'zoom', false)]],
  ['F01', 'Резкий наезд', 'punchIns', 900, [field('zoom', 'Увеличение в процентах', 'zoom', false)]],
  ['F02', 'Подпись имени или места', 'NameMark', 1900, [text('Имя'), field('place', 'Место или должность', 'text', false)]],
  ['H01', 'Обработка исторического фото', 'HistoricPhoto', 2400, [photo('Историческое фото')]]
].map(([code, title, component, durationMs, fields]) => ({
  id: 'vox-' + code.toLowerCase(), code, title, component, durationMs, fields
}))

export const findTechnique = id => styleTechniques.find(item => item.id === id)
