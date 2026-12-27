import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw new Error('Автозапуск устанавливается на Mac.')
if (!process.argv[2]) throw new Error('Передай путь к локальному файлу настроек исполнителя.')
const config = resolve(process.argv[2])
const entry = join(dirname(fileURLToPath(import.meta.url)), 'run.mjs')
const root = resolve(dirname(entry), '../../..')
const label = 'studio.prodakshn.worker'
const file = join(homedir(), 'Library', 'LaunchAgents', label + '.plist')
const log = join(homedir(), 'Library', 'Logs', 'prodakshn-studio-worker.log')
// Видео на Google Диске часто лежит в облаке. Фоновой службе macOS по умолчанию не даёт его докачать (ошибка EDEADLK),
// MaterializeDatalessFiles это разрешает: ей, FFmpeg и Remotion, которых она запускает.
const xml = text => '<string>' + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</string>'
const plist = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
  '<plist version="1.0"><dict><key>Label</key>' + xml(label) + '<key>ProgramArguments</key><array>' +
  [process.execPath, '--env-file=' + config, entry].map(xml).join('') + '</array>' +
  '<key>WorkingDirectory</key>' + xml(root) +
  '<key>EnvironmentVariables</key><dict><key>PATH</key>' + xml('/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin') + '</dict>' +
  '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>MaterializeDatalessFiles</key><true/><key>ThrottleInterval</key><integer>10</integer>' +
  '<key>StandardOutPath</key>' + xml(log) + '<key>StandardErrorPath</key>' + xml(log) + '</dict></plist>\n'
await mkdir(dirname(file), { recursive: true })
await writeFile(file, plist, { flag: 'wx', mode: 0o600 })
execFileSync('/bin/launchctl', ['bootstrap', 'gui/' + process.getuid(), file], { stdio: 'inherit' })
console.log('Исполнитель установлен. Журнал:', log)
