export const presets = [
  {
    id: 'vox-torn-label',
    title: 'Рваная плашка',
    use: 'Обозначить короткий тезис, имя или место в момент, когда о нём говорят.',
    guidance: 'Оставь один короткий тезис. Проверь, что плашка не перекрывает лицо или субтитры.',
    exampleText: 'Главный вывод',
    durationMs: 1800,
    demo: 'vox-torn-label.mp4',
    poster: 'vox-torn-label.jpg',
    component: { name: 'TornLabel', path: 'editor/src/styles/vox/components/Labels.tsx' }
  },
  {
    id: 'vox-big-number',
    title: 'Крупная цифра',
    use: 'Подчеркнуть процент, сумму или другой ключевой показатель.',
    guidance: 'Выбери один показатель и оставь ему место в кадре. Контекст можно дать в речи или титрах.',
    exampleText: '25%',
    durationMs: 1500,
    demo: 'vox-big-number.mp4',
    poster: 'vox-big-number.jpg',
    component: { name: 'VoxBigNumber', path: 'editor/src/studio/index.tsx' }
  }
]

export const findPreset = id => presets.find(preset => preset.id === id)
