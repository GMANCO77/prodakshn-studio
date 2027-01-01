#!/bin/bash
# Кнопка «Обновить сборщик» для Мака, где работает сборщик студии.
# Двойной щелчок в Finder: забирает утверждённый main с GitHub, доставляет зависимости, если они поменялись,
# и перезапускает сборщик. Ничего не удаляет и не перезаписывает: если в папке есть свои правки или
# открыта не main — останавливается и объясняет, что делать. Идущую сборку не обрывает: просит сборщик освободиться и ждёт.
cd "$(dirname "$0")/.." || exit 1
ROOT="$(pwd)"
LABEL="studio.prodakshn.worker"
DOMAIN="gui/$(id -u)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/prodakshn-studio-worker.log"
# Пока этот файл есть, сборщик не берёт задания (studio/apps/worker/run.mjs).
REQUEST="$HOME/.prodakshn-studio/restart-requested"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

finish() { echo; read -r -p "Нажми Enter, чтобы закрыть окно." _; exit "$1"; }
fail() { echo; echo "СТОП: $1"; finish 1; }
trap 'rm -f "$REQUEST"' EXIT
trap 'exit 1' HUP INT TERM
worker_busy() { launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -q '^[[:space:]]*state = running$'; }
step() { printf "\n== %s\n" "$1"; }
# Служба выгружается не сразу, до этого загрузка отвечает ошибкой, поэтому несколько попыток.
load_service() {
  local tries=0
  until ANSWER="$(launchctl bootstrap "$DOMAIN" "$PLIST" 2>&1)"; do
    tries=$((tries + 1))
    [ "$tries" -le "${STUDIO_LOAD_TRIES:-15}" ] || return 1
    sleep "${STUDIO_WAIT_SECONDS:-2}"
  done
}
service_runs() {
  local tries=0
  until worker_busy; do
    tries=$((tries + 1))
    [ "$tries" -le "${STUDIO_LOAD_TRIES:-15}" ] || return 1
    sleep "${STUDIO_WAIT_SECONDS:-2}"
  done
}
# Без этого разрешения macOS не даёт фоновой службе докачать видео, которое лежит только в облаке Google Диска.
# Настройки служба читает при загрузке, поэтому один раз она выгружается и загружается снова. Не вышло — возвращаются прежние.
allow_cloud_files() {
  if plutil -p "$PLIST" | grep -qE '"MaterializeDatalessFiles" => (1|true)$'; then return 0; fi
  step "Разрешаю сборщику докачивать видео с Google Диска"
  cp -p "$PLIST" "$PLIST.old" && cp -p "$PLIST" "$PLIST.new" ||
    fail "не удалось подготовить настройки службы. Сами настройки не изменены."
  plutil -remove MaterializeDatalessFiles "$PLIST.new" >/dev/null 2>&1
  if ! plutil -insert MaterializeDatalessFiles -bool true "$PLIST.new" || ! plutil -lint -s "$PLIST.new"; then
    rm -f "$PLIST.new" "$PLIST.old"
    fail "не удалось изменить настройки службы. Сами настройки не изменены."
  fi
  mv "$PLIST.new" "$PLIST" || fail "не удалось сохранить настройки службы. Сами настройки не изменены."
  launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1
  if load_service && service_runs; then rm -f "$PLIST.old"; return 0; fi
  echo "Служба с новыми настройками не заработала. Ответ macOS: ${ANSWER:-нет}"
  echo "Возвращаю прежние настройки."
  launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1
  mv "$PLIST.old" "$PLIST" || fail "прежние настройки не вернулись, они лежат в $PLIST.old. Сборщик выключен. Напиши автору или нейросети."
  load_service
  service_runs || fail "прежняя служба тоже не запустилась. Ответ macOS: ${ANSWER:-нет}. Сборщик выключен. Нажми кнопку ещё раз, не поможет — напиши автору или нейросети."
  fail "сборщик снова работает с прежними настройками, но новые видео из облака не докачает. Напиши автору или нейросети."
}

step "Папка: $ROOT"
[ "$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" = "main" ] ||
  fail "здесь открыта не main. Сборщик работает только на main. Выполни: git checkout main — и нажми кнопку снова."
[ -z "$(git status --porcelain --untracked-files=no)" ] ||
  fail "в папке сборщика есть несохранённые правки (git status). Код правят в отдельной копии, не здесь. Напиши автору или нейросети, прежде чем что-то удалять."

if worker_busy && grep -q restartRequested studio/apps/worker/run.mjs; then
  step "Жду, пока сборщик закончит текущее задание"
  mkdir -p "$(dirname "$REQUEST")"
  touch "$REQUEST"
  TRIES=0
  while worker_busy; do
    TRIES=$((TRIES + 1))
    [ "$TRIES" -le "${STUDIO_WAIT_TRIES:-900}" ] || fail "сборщик занят больше получаса. Он продолжает работать, нажми кнопку позже."
    sleep "${STUDIO_WAIT_SECONDS:-2}"
  done
  touch "$REQUEST"
fi

step "Забираю утверждённые изменения с GitHub"
# После обновления самого этого файла дальше идёт уже новая его версия, а начало отсчёта остаётся прежним.
OLD="${STUDIO_UPDATE_FROM:-$(git rev-parse HEAD)}"
git pull --ff-only origin main || fail "git pull не прошёл (нет сети или история разошлась). Ничего не изменено."
NEW="$(git rev-parse HEAD)"
if [ "$OLD" = "$NEW" ]; then
  echo "Новых изменений нет. Версия: ${NEW:0:7}"
else
  echo "Обновлено: ${OLD:0:7} → ${NEW:0:7}"
  git log --oneline "$OLD..$NEW" | sed 's/^/  /'
  CHANGED="$(git -c core.quotePath=false diff --name-only "$OLD" "$NEW")"
  if [ -z "${STUDIO_UPDATE_FROM:-}" ] && echo "$CHANGED" | grep -qx 'tools/Обновить сборщик.command'; then
    echo "Обновился и сам этот файл — продолжаю уже с новой версией."
    STUDIO_UPDATE_FROM="$OLD" exec bash "$ROOT/tools/Обновить сборщик.command"
  fi
  if echo "$CHANGED" | grep -qE '^editor/package(-lock)?\.json$'; then
    step "Поменялись модули Remotion — ставлю (editor)"
    (cd editor && npm ci --no-audit --no-fund) || fail "npm ci в editor не прошёл."
  fi
  if echo "$CHANGED" | grep -qE '^studio/.*package(-lock)?\.json$'; then
    step "Поменялись модули студии — ставлю (studio)"
    (cd studio && npm ci --no-audit --no-fund) || fail "npm ci в studio не прошёл."
  fi
  if echo "$CHANGED" | grep -qx 'tools/requirements.txt'; then
    step "Поменялись Python-пакеты — ставлю (tools/venv)"
    tools/venv/bin/pip install -r tools/requirements.txt -q || fail "pip install не прошёл."
  fi
  if echo "$CHANGED" | grep -qx 'tools/cutout.swift'; then
    step "Поменялась вырезка — пересобираю tools/bin/cutout"
    swiftc -O tools/cutout.swift -o tools/bin/cutout || fail "сборка cutout не прошла."
  fi
  if echo "$CHANGED" | grep -qx 'tools/faces.swift'; then
    step "Поменялся поиск лиц — пересобираю tools/bin/faces"
    mkdir -p tools/bin && swiftc -O tools/faces.swift -o tools/bin/faces || fail "сборка faces не прошла."
  fi
fi

step "Проверяю расшифровку речи (в первый раз скачает около 1,6 ГБ)"
tools/venv/bin/python tools/transcribe.py --prepare ||
  echo "ВНИМАНИЕ: расшифровка не готова, сборщик будет работать без неё. Проверь интернет и нажми кнопку снова."

step "Перезапускаю сборщик"
rm -f "$REQUEST"
if [ -f "$PLIST" ]; then
  allow_cloud_files
  # Служба установлена, но выключена (например, прошлое обновление прервали): включаю.
  launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || load_service || fail "служба сборщика не загрузилась. Ответ macOS: $ANSWER"
  launchctl kickstart -k "$DOMAIN/$LABEL" || fail "не удалось перезапустить сборщик."
  sleep 5
  echo "Последние строки журнала:"
  tail -n 5 "$LOG" | sed 's/^/  /'
else
  echo "Фоновый сборщик не установлен (автозапуск). Если запускаешь его вручную в Терминале —"
  echo "останови там (Ctrl+C) и запусти снова той же командой."
fi

# Версия движка — последний коммит в main, который поменял не только заметки (заметки из Obsidian её не меняют).
ENGINE="$(node studio/apps/worker/engine-release.mjs)" || fail "не удалось узнать версию движка."
echo
echo "Готово. Версия движка на этом Маке: $ENGINE"
echo "Сборщик берёт задачи, только если на сайте стоит та же версия (STUDIO_STYLE_LIBRARY_ENGINE_RELEASE)."
echo "Её обновляют после слияния, которое меняет код, — если задачи не идут, напиши автору эту версию: ${ENGINE:0:7}"
finish 0
