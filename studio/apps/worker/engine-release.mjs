import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Версия движка — последний коммит, который поменял не заметки. Заметки из Obsidian уходят прямо в main
// (docs/КАК-РАБОТАЕМ-ВДВОЁМ.md, «Obsidian»); если считать версией просто HEAD, после каждой такой заметки сборщик
// перестал бы брать задачи, пока на сайте не обновят STUDIO_STYLE_LIBRARY_ENGINE_RELEASE.
// Тот же список — в studio/apps/web/vercel.json (ignoreCommand) и в tools/«Обновить сборщик.command».
export const notEngine = [':(top,exclude)*.md', ':(top,exclude).obsidian', ':(top,exclude)Вложения']

export function engineRelease(root) {
  const id = execFileSync('git', ['log', '-1', '--first-parent', '--format=%H', 'HEAD', '--', ':/', ...notEngine],
    { cwd: root, encoding: 'utf8' }).trim()
  if (!/^[0-9a-f]{40}$/.test(id)) throw new Error('Не удалось узнать версию движка (git log).')
  return id
}

// node studio/apps/worker/engine-release.mjs — напечатать версию движка этой папки (кнопка «Обновить сборщик», автору
// для STUDIO_STYLE_LIBRARY_ENGINE_RELEASE после слияния).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(engineRelease(process.cwd()))
