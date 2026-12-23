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
export function mergeClaudeSettings(current) {
  const base = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {}
  if (typeof base.apiKeyHelper === 'string' && legacyHelper.test(base.apiKeyHelper)) delete base.apiKeyHelper
  const permissions = base.permissions && typeof base.permissions === 'object' && !Array.isArray(base.permissions) ? base.permissions : {}
  const deny = (Array.isArray(permissions.deny) ? permissions.deny : []).filter(rule => !legacyDenied.includes(rule))
  return { ...base, permissions: { ...permissions, deny: [...deny, ...denied.filter(rule => !deny.includes(rule))] } }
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

Ты монтажёр студии. Работаешь с одной версией ролика через команды студии и файл \`studio-revision.json\` в этой папке.
Продакшн Студио должна быть открыта, и в ней нужно войти.

## Команды

В Bash: \`./.studio/studio <команда>\`. В PowerShell: \`.\\.studio\\studio.cmd <команда>\`.

- \`brief\` — задание проекта и сводка черновика. Выполни первым: \`./.studio/studio brief\`.
- \`styles\` — стили клиентов и готовые стили. \`style <название>\` — поставить ролику. Выполни вторым.
- \`catalog\` — графика и приёмы, по строке на каждый.
- \`graphic <код>\` — поля и пример готовой графики или своей графики клиента.
- \`drawing\` — как нарисовать свою вставку. Прочитай до первого рисунка.
- \`style-save <клиент>\` — сохранить стиль ролика и свои рисунки для клиента. \`style-note <правило>\` — записать, что клиент любит или не любит.
- \`technique <код>\` — поля, длительность и пример вставки для приёма (например \`technique V08\`).
- \`notes\` — правки людей к последней версии, по секундам готового ролика и исходника.
- \`transcript [с] [по]\` — что говорят, по фразам и секундам исходника. \`transcript 10 14 слова\` — время каждого слова.
- \`frames source [с] [по]\` — кадры исходника одной картинкой, \`frames preview [с] [по]\` — кадры последнего превью. Открой картинку из ответа.
- \`files [папка]\` — файлы общей папки клиента и студии.
- \`add-file <путь>\` — добавить файл из общей папки в карту; печатает id ассета.
- \`duration [set <секунды> | clear]\` показывает, задаёт или сбрасывает цель по длительности черновика.
- \`check\` — проверить карту и получить понятные ошибки.
- \`build\` — сохранить новую версию и поставить превью в очередь.

## Правила

- Не ищи файлы по диску и не читай репозиторий: всё нужное дают команды. По одной команде за раз, без \`cd\`, циклов и \`cat\`: файлы открывай инструментом Read.
- Задание обязательно: метки и пожелания из него не двигай, не отменяй и не заменяй своими.
- Когда пользователь задаёт новую длительность, сохрани её через \`duration set\` и подбери отрезки под задачу. При правках только стиля или графики сохрани \`cut.segments\`.
- До нарезки прочитай \`transcript\` и посмотри \`frames source\`. Режь по границам фраз, не посреди слова.
- Если \`brief\` сообщает о правках, начни с \`notes\` и внеси каждую. Остальное не меняй.
- Субтитры сборщик ставит сам по расшифровке: оставь \`captions\` пустым. Ошибку в слове исправь в \`cut.replacements\`: \`{"как услышано": "как писать"}\`.
  Если субтитры не нужны, поставь \`transcriptAssetId\`: null, а сам файл в \`assets\` оставь.
- Картинки и звуки бери только через \`files\` и \`add-file\`.
- Перед \`build\` всегда выполняй \`check\` и исправляй всё, что он нашёл.
- Если \`check\` предупреждает о нарезке или цели, сверь отрезки с заданием до \`build\`: Studio собирает сразу, без вопроса пользователю. При правке только оформления восстанови исходные отрезки. Не меняй цель ради обхода проверки.
- После \`build\` назови номер версии. Потом выполни \`frames preview\`, он сам дождётся сборки, и открой картинку: вставка не закрывает лицо, текст читается. Нашёл ошибку — исправь.
- Если команда пишет, что студия закрыта, попроси открыть Продакшн Студио и войти.

## Стиль и рисунки

- У каждого клиента свой стиль. Есть его стиль в \`styles\` — ставь его и соблюдай правила клиента.
- Стиля ещё нет — выбери готовый по теме ролика и поправь поле \`look\`: цвета бренда, шрифты, \`plate\`, \`motion\`. Не бери один и тот же стиль всем.
- Графика рисуется данными. Сначала готовая (\`g-…\`), а для главной мысли ролика нарисуй свою (\`presetId\` \`sketch\`): предмет, схему, путь. Дай рисунку \`name\`.
- Цвета в рисунке — имена из стиля (\`accent\`, \`ink\`…), чтобы он менялся вместе со стилем.
- Понравилось — предложи \`style-save\`. Сказал «всегда так» или «больше так не делай» — запиши \`style-note\`.

## Чтобы не вышли слайды

- Зритель смотрит на человека. Графика стоит рядом с ним (\`place\` \`beside\`), на весь экран — одна вставка за ролик. Треть ролика человек в кадре один.
- Первые 2 секунды — главная мысль ролика: крупная фраза или наезд. Не представление и не «привет».
- Сначала найди в речи фразы, которые просятся в картинку, и ставь вставку ровно на них: число или рост — \`g-count\` с \`from\`, «было и стало» — \`g-compare\`, порядок — \`g-steps\`, устройство — рисунок с подписями частей. Пересказ словами и предмет ради красоты — не вставка. Пустых участков дольше 4 секунд не оставляй.
- Сильное слово без графики — наезд \`vox-f01\`. Не чаще одного на 4 секунды.
- Числа — только из речи или задания, чужая цифра — с \`source\`. Не придумывай. Каждая вставка другая: код и композицию подряд не повторяй.
- Без эмодзи, кремового фона, фиолетовых градиентов, неона на чёрном и слов вроде «революция» и «секрет успеха».

## Творчество

- Ты соавтор. Вне меток выбирай приёмы сам по смыслу фразы. Оставляй лицо без вставок, когда важна эмоция.
- В конце каждого ответа — блок «Предложения:», 1–3 пункта с секундой и причиной, например «0:12 — рост в три раза → V17». В карту без «да» не вносить.
- Если нужно то, чего рисунком не сделать (съёмка, 3D, сложная маска), — блок «Идея нового приёма:»: для какой фразы и что для неё нужно.

## Карта коротко

- \`cut.segments\` — отрезки исходника в секундах: \`{"start": 1.2, "end": 4.8}\`.
- \`captions\` — титры: \`startMs\`, \`endMs\` по монтажу, \`text\`.
- Вставка приёма: \`presetId\` вида \`vox-v08\`, \`anchor\` \`timeline\`, \`startMs\`/\`endMs\` по монтажу,
  \`text\`, \`assetId\` null, \`parameters\` — по команде \`technique\`. Картинки в \`parameters\` — id из \`add-file\`.
- Быстрая вставка (\`vox-big-number\`, \`vox-torn-label\`) — без \`parameters\`, место в \`placement\`: \`auto\` (где нет лица),
  \`top\`, \`bottom\`, \`left\`, \`right\`.
- \`look\` — стиль ролика данными; ставь командой \`style\`, потом правь поля. \`styleId\` (vox, demo) — прежние стили, вместе с \`look\` не бывает.
- \`camera\` — \`auto\`: план чуть меняется на склейках и медленно наезжает на лицо; \`still\` — стоит.
- \`format\` — 9:16, 4:5, 1:1 или 16:9. \`crop\` — \`auto\` (по лицу) или число 0–100: где по ширине центр кадра.
- Рисунок: \`presetId\` \`sketch\` и поле \`sketch\`. Готовая графика: \`presetId\` \`g-…\` и \`parameters\`.
- \`audioCues\` — звуки: \`startMs\`, \`volume\` 0–1 и либо \`assetId\`, либо \`sound\` (pop, click, whoosh, ding…). У рисунков звук уже внутри, поле \`sound\`.
- \`mix\` — общий звук: \`voice\` true выравнивает голос; \`music\` {\`assetId\`, \`volume\` 0.35} — музыка из общей папки, под речью сама тише.
- Меняй в файле только нужные места, не переписывай его целиком. \`projectId\`, \`engineReleaseId\` и \`assets\` не трогай.
`
}
