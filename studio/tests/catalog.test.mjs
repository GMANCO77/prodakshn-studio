import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalogText, techniqueText } from '../packages/contracts/catalog.mjs'
import { StudioError } from '../packages/contracts/revision.mjs'
import { styleTechniques } from '../packages/contracts/style-techniques.mjs'

test('every VOX technique says in one short line what it is for', () => {
  assert.equal(styleTechniques.length, 25)
  for (const item of styleTechniques) {
    assert.equal(typeof item.use, 'string', item.code)
    assert.ok(item.use.trim().length > 0 && item.use.length <= 120, item.code)
  }
})

test('the VOX catalog lists techniques with their fields and both quick presets', () => {
  const text = catalogText('vox')
  const v08 = text.split('\n').find(line => line.startsWith('V08 · Карта: где это ·'))
  assert.ok(v08, 'строка V08')
  assert.match(v08, /place \(точка, обязательно\)/)
  assert.match(v08, /region \(регион, можно пропустить\)/)
  assert.match(text, /vox-torn-label/)
  assert.match(text, /vox-big-number/)
  assert.match(text, /placement: auto .*top, bottom, left, right/, 'Claude знает про место быстрой вставки')
  assert.ok(text.length < 6000, 'каталог раздулся: ' + text.length)
})

test('without a style the catalog starts with both styles and their descriptions', () => {
  const text = catalogText()
  assert.ok(text.startsWith('Стили:'))
  const head = text.split('\n\n')[0]
  assert.match(head, /vox.*Журнальный коллаж/)
  assert.match(head, /demo.*Montserrat/)
  assert.equal(catalogText('нет-такого'), text)
})

test('a technique card gives duration, typed fields and a ready parameters example', () => {
  for (const code of ['v08', 'V08', 'vox-v08']) {
    const text = techniqueText(code)
    assert.match(text, /durationMs 2700/)
    assert.match(text, /place \(точка, обязательно\)/)
    assert.match(text, /text \(текст, обязательно\)/)
    assert.match(text, /region \(регион, можно пропустить\)/)
    assert.ok(text.includes('{"place":[37.62,55.75],"text":"…"}'), text)
  }
  assert.match(techniqueText('V01'), /id ассета из карты; добавить файл — команда add-file/)
})

test('an unknown technique code is a 404 that points to catalog', () => {
  assert.throws(() => techniqueText('Z99'), error => error instanceof StudioError && error.status === 404 &&
    error.message === 'Приём не найден: Z99. Список — команда catalog.')
})
