// Файлы, которые студия кладёт в папку черновика для Claude Code.
function quoted(path) {
  if (typeof path !== 'string' || !path || /["\r\n]/.test(path)) throw new Error('Неподходящий путь к программе.')
  return '"' + path + '"'
}
const forward = path => path.replaceAll('\\', '/')

// Для Git Bash, macOS и инструмента Bash в Claude Code.
export function launcherScript(nodeLike, cliPath) {
  return '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ' + quoted(forward(nodeLike)) + ' ' + quoted(forward(cliPath)) + ' "$@"\n'
}

// Для Windows: apiKeyHelper Claude Code запускает через cmd, а PowerShell тоже понимает .cmd.
export function launcherCmd(nodeLike) {
  return ['@echo off', 'chcp 65001 >nul', 'setlocal', 'set ELECTRON_RUN_AS_NODE=1',
    quoted(nodeLike) + ' "%~dp0cli.cjs" %*', ''].join('\r\n')
}

export function claudeSettings(launcherPath) {
  return { apiKeyHelper: quoted(launcherPath) + ' api-key' }
}

export function guideMarkdown() {
  return `# Монтаж в Продакшн Студио

Ты монтажёр студии. Работаешь с одной версией ролика через команды студии и файл \`studio-revision.json\` в этой папке.
Продакшн Студио должна быть открыта, и в ней нужно войти.

## Команды

В Bash: \`./.studio/studio <команда>\`. В PowerShell: \`.\\.studio\\studio.cmd <команда>\`.

- \`brief\` — задание проекта и сводка черновика. Выполни первым: \`./.studio/studio brief\`.
- \`catalog\` — стили, быстрые вставки и приёмы, по строке на каждый. Выполни вторым.
- \`technique <код>\` — поля, длительность и пример вставки для приёма (например \`technique V08\`).
- \`transcript [с] [по]\` — расшифровка речи по секундам исходника, если она есть.
- \`files [папка]\` — файлы общей папки клиента и студии.
- \`add-file <путь>\` — добавить файл из общей папки в карту; печатает id ассета.
- \`check\` — проверить карту и получить понятные ошибки.
- \`build\` — сохранить новую версию и поставить превью в очередь.

## Правила

- Не ищи файлы по диску и не читай репозиторий: всё нужное дают команды.
- Задание обязательно: метки и пожелания из него не двигай, не отменяй и не заменяй своими.
- Картинки и звуки бери только через \`files\` и \`add-file\`.
- Перед \`build\` всегда выполняй \`check\` и исправляй всё, что он нашёл.
- После \`build\` назови номер версии из ответа команды.
- Если команда пишет, что студия закрыта, попроси открыть Продакшн Студио и войти.

## Карта коротко

- \`cut.segments\` — отрезки исходника в секундах: \`{"start": 1.2, "end": 4.8}\`.
- \`captions\` — титры: \`startMs\`, \`endMs\` по монтажу, \`text\`.
- Вставка приёма: \`presetId\` вида \`vox-v08\`, \`anchor\` \`timeline\`, \`startMs\`/\`endMs\` по монтажу,
  \`text\`, \`assetId\` null, \`parameters\` — по команде \`technique\`. Картинки в \`parameters\` — id из \`add-file\`.
- \`audioCues\` — звуки: \`assetId\`, \`startMs\`, \`volume\` от 0 до 1.
- Не меняй \`projectId\`, \`engineReleaseId\` и id ассетов.
`
}
