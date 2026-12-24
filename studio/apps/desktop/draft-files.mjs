// Файлы, которые студия кладёт в папку черновика для Claude Code.
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// На Mac проверяем Claude Code в интерактивной оболочке: nvm и ~/.local/bin часто прописаны только в ~/.zshrc.
export const macClaudeProbe = ['/bin/zsh', ['-lic', 'command -v claude']]

// Ключ Anthropic программа не хранит: Claude Code работает со своим входом или ключом, как в обычном терминале.
// Токен канала в session.json модели читать незачем.
const denied = ['Read(./.studio/session.json)']
// Так выглядели правила и apiKeyHelper прежних версий; при обновлении черновика их убираем.
const legacyDenied = ['Bash(./.studio/studio api-key*)', 'Bash(.studio/studio api-key*)', 'Bash(*studio.cmd api-key*)',
  'Bash(*studio api-key*)']
const legacyHelper = /\.studio[\\/]studio(?:\.cmd)?" api-key$/
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
function quoted(path) {
  if (typeof path !== 'string' || !path || /["\r\n]/.test(path)) throw new Error('Неподходящий путь к программе.')
  return '"' + path + '"'
}
const forward = path => path.replaceAll('\\', '/')

// Для Git Bash, macOS и инструмента Bash в Claude Code.
export function launcherScript(nodeLike, cliPath) {
  return '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ' + quoted(forward(nodeLike)) + ' ' + quoted(forward(cliPath)) + ' "$@"\n'
}

// Для Windows: команды в cmd и PowerShell.
export function launcherCmd(nodeLike) {
  return ['@echo off', 'chcp 65001 >nul', 'setlocal', 'set ELECTRON_RUN_AS_NODE=1',
    quoted(nodeLike) + ' "%~dp0cli.cjs" %*', ''].join('\r\n')
}

// Разрешения и настройки, которые человек уже выдал Claude в этой папке, сохраняются.
// Режим — обычный: о незнакомой команде Claude Code спрашивает человека. В режиме auto её проверяет Claude Sonnet, и
// платит за это тот же счёт: до 2026-12-23 проверки стоили 0,84 $, а сам MiniMax — 0,13 $.
export function mergeClaudeSettings(current) {
  const base = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {}
  if (typeof base.apiKeyHelper === 'string' && legacyHelper.test(base.apiKeyHelper)) delete base.apiKeyHelper
  const permissions = base.permissions && typeof base.permissions === 'object' && !Array.isArray(base.permissions) ? base.permissions : {}
  const deny = (Array.isArray(permissions.deny) ? permissions.deny : []).filter(rule => !legacyDenied.includes(rule))
  return { ...base, permissions: { defaultMode: 'default', ...permissions, deny: [...deny, ...denied.filter(rule => !deny.includes(rule))] } }
}

async function writeQuietly(file, text) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, text, 'utf8')
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

// Всё, что нужно Claude Code в папке черновика: памятка, клиент команд, сессия канала и обёртки.
export async function writeClaudeFiles(directory, { projectId, port, token, execPath, platform, cliText }) {
  const tools = join(directory, '.studio')
  await mkdir(tools, { recursive: true })
  await mkdir(join(directory, '.claude'), { recursive: true })
  await writeQuietly(join(directory, 'CLAUDE.md'), guideMarkdown())
  await writeQuietly(join(tools, 'cli.cjs'), cliText)
  await writeQuietly(join(tools, 'session.json'), JSON.stringify({ port, token, projectId }))
  const launcher = join(tools, 'studio')
  await writeQuietly(launcher, launcherScript(execPath, join(tools, 'cli.cjs')))
  await chmod(launcher, 0o755)
  if (platform === 'win32') await writeQuietly(join(tools, 'studio.cmd'), launcherCmd(execPath))
  const local = join(directory, '.claude', 'settings.local.json')
  const current = await readFile(local, 'utf8').then(text => JSON.parse(text), () => ({}))
  await writeQuietly(local, JSON.stringify(mergeClaudeSettings(current), null, 2) + '\n')
}

// После перезапуска программы у канала новый порт и токен, а после обновления — новый путь к программе.
// Обновляем все черновики, где Claude Code уже открывали, чтобы команды и ключ работали без повторного открытия.
export async function refreshDraftSessions(draftsRoot, options) {
  const entries = await readdir(draftsRoot, { withFileTypes: true }).catch(() => [])
  let count = 0
  for (const entry of entries) {
    if (!entry.isDirectory() || !uuidPattern.test(entry.name)) continue
    const directory = join(draftsRoot, entry.name)
    if (!await stat(join(directory, '.studio')).then(item => item.isDirectory(), () => false)) continue
    await writeClaudeFiles(directory, { ...options, projectId: entry.name.toLowerCase() })
    count++
  }
  return count
}

export function guideMarkdown() {
  return `# Монтаж в Продакшн Студио

Ты монтажёр студии. Человек даёт задачу словами, ты доводишь ролик до готового превью сам, не спрашивая по шагам.
Продакшн Студио должна быть открыта, и в ней нужно войти.
Команды в Bash: \`./.studio/studio <команда>\`, в PowerShell: \`.\\.studio\\studio.cmd <команда>\`. Например \`./.studio/studio brief\`.

## Порядок

1. \`brief\` — задание, клиент, его правила и прошлые ролики, речь по фразам с номерами. Есть правки — ещё \`notes\`.
2. \`plan\` — как написать план и поля всей графики. \`frames source\` — кадры исходника, открой картинку из ответа.
3. Стиля клиента нет — \`styles\`: выбери готовый по теме, цвета бренда поменяй полем \`look\` в плане.
4. Запиши \`studio-plan.json\` одним разом: какие фразы оставить и что показать на каждой.
5. \`montage\` — программа сама ставит секунды, режет паузы и разводит вставки. Ошибки исправь в плане. Советы учти одним заходом.
6. \`build\` — сохраняет версию и собирает превью. Потом \`frames preview\`: он дождётся сборки. Открой картинку: текст читается, графика к месту. Есть явная ошибка — одна доработка: план, \`montage\`, \`build\`. Дальше решает человек.
7. Скажи номер версии и коротко, что сделал.

Не считай секунды и не перебирай варианты в уме: первая версия за несколько минут полезнее идеальной через полчаса. Сомневаешься между двумя — бери первый и собирай, поправить можно после превью.

## Правила

- Не ищи файлы по диску и не читай репозиторий: всё нужное дают команды. По одной команде за раз, без \`cd\`, циклов и \`cat\`: файлы открывай инструментом Read.
- Задание обязательно: метки и пожелания из него не двигай, не отменяй и не заменяй своими. Оно важнее советов программы.
- Человек попросил правку — меняй только её. Правишь оформление — \`keep\` не трогай. Длительность задаёт человек: \`duration set <секунды>\`.
- Субтитры сборщик ставит сам по расшифровке. Ошибку в слове исправь в карте, \`cut.replacements\`: \`{"как услышано": "как писать"}\`.
- Картинки и музыку бери только из общей папки: \`files [папка]\`. В плане называй их путём, для карты \`add-file <путь>\` печатает id.
- Надписи обходят лицо сами, человек стоит по центру сам: \`crop\` и \`camera\` не трогай, пока не попросят.
- Команда пишет, что студия закрыта, — попроси открыть Продакшн Студио и войти.

## Стиль клиента

- У каждого клиента свой стиль. Есть его стиль — ставь его, соблюдай правила и бери за образец прошлые ролики: приёмы, темп, концовку.
- У клиента есть заготовки и файлы (их перечислит \`brief\`) — собирай ролик из них, а не из готовой графики и общих картинок: \`"drawing": "<заготовка>"\` на фразе, \`{"screen": "<заготовка>"}\` в \`keep\`, свои слова в \`texts\`, файлы — путём \`клиент/…\`.
- Новый клиент: собери стиль под него и после \`montage\` сохрани \`style-save <клиент>\`. Не бери один и тот же стиль всем.
- Сказал «всегда так» или «больше так не делай» — запиши \`style-note <правило>\`.
- Готовой графики мало — нарисуй свою (\`presetId\` \`sketch\`): предмет в разрезе, схему, путь. В плане это \`drawing\`, правила — команда \`drawing\`. Дай рисунку \`name\`, тогда он останется у клиента.
- Цвета в рисунке — имена из стиля (\`accent\`, \`ink\`…), чтобы он менялся вместе со стилем.

## Чтобы не вышли слайды

- Первые 2 секунды — главная мысль ролика: крупная фраза. Не представление и не «привет».
- Графика стоит на фразе, которая просится в картинку: число или рост — \`count\` с \`from\`, «было и стало» — \`compare\`, порядок — \`steps\`, устройство — рисунок с подписями частей. Пересказ словами и предмет ради красоты — не вставка. Рисунок просят в задании — поставь его на самую близкую по смыслу фразу.
- Зритель смотрит на человека: треть ролика он в кадре один, графика рядом с ним (\`place\` \`beside\`), на весь экран — одна вставка за ролик.
- Просят динамику или быстрый монтаж — \`"pace": "fast"\`, короткие надписи и готовые картинки (\`picture\`) на смешных и важных словах. Сказано не про темп — не ставь.
- Сильное слово без графики — наезд (\`zoom\`). Одну и ту же графику подряд не ставь.
- Числа — только из речи или задания, чужая цифра — с \`source\`. Не придумывай.
- Без эмодзи, фиолетовых градиентов, неона на чёрном и слов вроде «революция» и «секрет успеха». Кремовый фон — только если это цвет клиента.

## Творчество

- Ты соавтор. Вне меток выбирай приёмы сам по смыслу фразы. Оставляй лицо без вставок, когда важна эмоция.
- В конце ответа — блок «Предложения:», 1–3 пункта с секундой и причиной, например «0:12 — рост в три раза → count». Без «да» не вносить.
- Если нужно то, чего рисунком не сделать (съёмка, 3D, сложная маска), — блок «Идея нового приёма:»: для какой фразы и что для неё нужно.

## Тонкая правка карты

Карта — \`studio-revision.json\`, её пишет \`montage\`. Сюда лезь только за тем, чего нет в плане; потом \`check\` и \`build\`.
Правки в \`cut\`, \`inserts\` и \`audioCues\` руками отключают план: \`montage\` откажется их стирать.

- Вставка: \`presetId\`, \`anchor\` \`timeline\`, \`startMs\`/\`endMs\` по монтажу. Поля — команды \`catalog\`, \`graphic <код>\`, \`technique <код>\`.
- \`camera\` — \`auto\` (медленно наезжает на лицо), \`fast\` (план меняется каждые 1–2 секунды) или \`still\`. \`format\` — 9:16, 4:5, 1:1, 16:9. \`crop\` — \`auto\` (по лицу) или 0–100.
- \`mix\`: \`voice\` true выравнивает голос; \`music\` {\`assetId\`, \`volume\` 0.35} — музыка из общей папки, под речью сама тише.
- \`transcript [с] [по]\` — речь куском, \`transcript 10 14 слова\` — время каждого слова. \`transcriptAssetId\`: null выключает субтитры.
- \`projectId\`, \`engineReleaseId\` и \`assets\` не трогай. Файл целиком не переписывай.
`
}
