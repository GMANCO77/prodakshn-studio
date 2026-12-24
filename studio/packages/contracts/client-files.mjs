// Файлы клиента лежат в общей папке: «Библиотека Studio/Клиенты/<имя>/…». Путь к ним общий для всех роликов и компьютеров.
export const clientsFolder = 'Библиотека Studio/Клиенты'
export const isClientPath = path => typeof path === 'string' && path.startsWith(clientsFolder + '/') && !path.includes('\\') &&
  path.split('/').every(part => part && part !== '.' && part !== '..')

const mapImages = (sketch, change) => ({ ...sketch, elements: sketch.elements.map(item => item.kind === 'image' ? { ...item, asset: change(item.asset) } : item) })
// Рисунок из карты ролика хранит id картинок. На полке стилей нужны пути: у каждого ролика свои id.
export const withPaths = (sketch, assets) => mapImages(sketch, id => {
  const path = assets?.find(asset => asset?.id === id)?.path
  return isClientPath(path) ? path : id
})
// И обратно: рисунок с полки ставим в ролик.
export const withIds = (sketch, assets) => mapImages(sketch, path => assets.find(asset => asset.path === path)?.id ?? path)
export const clientImages = sketch => [...new Set((sketch?.elements ?? []).filter(item => item.kind === 'image' && isClientPath(item.asset)).map(item => item.asset))]
