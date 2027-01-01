# Сборщик студии на Windows: проверяет папку, забирает утверждённый main, доставляет модули и запускает сборщик.
# Запускать двойным щелчком по «tools/Сборщик Windows.cmd». Пара к «tools/Обновить сборщик.command» на Маке.
# Ничего не удаляет и не перезаписывает: если в папке есть свои правки или открыта не main — останавливается.
# Настройки и ключ сборщика лежат вне репозитория: %USERPROFILE%\.prodakshn-studio\worker.env
#   -Autostart on|off   включить или выключить запуск вместе с Windows
#   -Config <файл>      другой файл настроек (для проверки)
#   -NetworkWait <сек>  сколько ждать интернет перед обновлением (для проверки, вместе с -Inside)
# Кнопка «Обновить сборщик» в программе Продакшн Студио кладёт рядом с настройками файл restart-requested: сборщик
# заканчивает задание и выходит, а этот файл начинает всё сначала — уже с новым кодом. Кнопка «Остановить» кладёт тот же
# файл со словом stop внутри: сборщик заканчивает задание и больше не запускается.
# Окно видно только при запуске: сборщик уходит в фон (-Background), окно показывает его журнал (builder.log рядом с
# настройками) и закрывается, когда он готов. Не вышло — остаётся с причиной. -Background и -Inside он ставит себе сам.
param(
    [ValidateSet('', 'on', 'off')][string]$Autostart = '',
    [string]$Config = (Join-Path $env:USERPROFILE '.prodakshn-studio\worker.env'),
    [int]$NetworkWait = 300,
    [switch]$Background,
    [switch]$Inside
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$Root = Split-Path -Parent $PSScriptRoot
$Button = Join-Path $PSScriptRoot 'Сборщик Windows.cmd'
$StudioUrl = $env:STUDIO_URL
$utf8 = New-Object Text.UTF8Encoding $false

# Get-FileHash не находится, если окно открыто из PowerShell 7, поэтому хеш считает .NET.
function Get-Sha256([byte[]]$data) {
    -join ([Security.Cryptography.SHA256]::Create().ComputeHash($data) | ForEach-Object { $_.ToString('x2') })
}
function Step($text) { Write-Host ''; Write-Host "== $text" }
function Stop-Here($text) { Write-Host ''; Write-Host "СТОП: $text"; exit 1 }
function Find-Program($name, $hint) {
    $found = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) { Stop-Here "не найдена программа $name. $hint" }
    $found.Source
}

# После включения компьютера сеть появляется не сразу. Адрес берём из git; у локальной папки ждать нечего.
function Wait-Network($address, $seconds) {
    if ($address -notmatch '^https://') { return }
    $uri = [Uri]$address
    $until = (Get-Date).AddSeconds($seconds)
    $said = $false
    while ($true) {
        $client = New-Object Net.Sockets.TcpClient
        try {
            if ($client.ConnectAsync($uri.Host, $uri.Port).Wait(3000)) { return }
        } catch {
        } finally { $client.Close() }
        if ((Get-Date) -ge $until) { return }
        if (-not $said) { Write-Host 'Интернета пока нет. Жду, пока он появится.'; $said = $true }
        Start-Sleep -Seconds 3
    }
}

if ($Autostart) {
    $link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Сборщик Продакшн Студио.lnk'
    if ($Autostart -eq 'on') {
        $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
        $shortcut.TargetPath = $Button
        $shortcut.WorkingDirectory = $Root
        $shortcut.WindowStyle = 7
        $shortcut.Save()
        Write-Host 'Автозапуск включён: сборщик откроется при входе в Windows.'
    } else {
        if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link }
        Write-Host 'Автозапуск выключен.'
    }
    exit 0
}

$again = 75
$ready = 'Сборщик работает в фоне'
$request = Join-Path (Split-Path -Parent $Config) 'restart-requested'
$log = Join-Path (Split-Path -Parent $Config) 'builder.log'
$lockName = 'Local\ProdakshnStudioWorker'
$already = 'сборщик уже работает. Обновить или остановить его можно в программе Продакшн Студио.'
$shell = (Get-Process -Id $PID).Path

# Фоновый слой только перезапускает внутренний: так после обновления работает новая версия этого файла.
if ($Background) {
    $ErrorActionPreference = 'Continue' # предупреждения git и npm приходят сюда как ошибки, это не повод выходить
    $file = New-Object IO.FileStream $log, 'Create', 'Write', 'Read'
    $writer = New-Object IO.StreamWriter $file, $utf8
    $writer.AutoFlush = $true
    do {
        & $shell -NoProfile -ExecutionPolicy Bypass -File $PSCommandPath -Config $Config -NetworkWait $NetworkWait -Inside 2>&1 | ForEach-Object {
            if ($file.Length -gt 5MB) { $file.SetLength(0) }
            $writer.WriteLine("$_")
        }
        $code = $LASTEXITCODE
    } while ($code -eq $again)
    $writer.Close()
    exit $code
}
# Окно: первая настройка идёт прямо в нём (там вопросы и код), а готовый сборщик уходит в фон.
if (-not $Inside -and (Test-Path -LiteralPath $Config)) {
    $quoted = { param($text) '"' + $text + '"' }
    $other = $null
    if ([Threading.Mutex]::TryOpenExisting($lockName, [ref]$other)) { $other.Dispose(); Stop-Here $already }
    # Прошлый журнал оставляем рядом: по нему видно, на чём сборщик оборвался.
    if (Test-Path -LiteralPath $log) {
        try { Move-Item -LiteralPath $log -Destination ($log -replace '\.log$', '.old.log') -Force } catch { Stop-Here 'сборщик как раз запускается или заканчивает работу. Подожди минуту.' }
    }
    try {
        $worker = Start-Process $shell -WindowStyle Hidden -PassThru -WorkingDirectory $Root -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass',
            '-File', (& $quoted $PSCommandPath), '-Config', (& $quoted $Config), '-NetworkWait', $NetworkWait, '-Background')
    } catch { Stop-Here "сборщик не запустился: $_" }
    [void]$worker.Handle # иначе Windows не отдаст код выхода
    Write-Host 'Запускаю сборщик. Окно закроется само, сборщик останется работать в фоне.'
    $shown = 0
    while ($true) {
        $over = $worker.HasExited
        $text = ''
        if (Test-Path -LiteralPath $log) {
            try {
                $reader = New-Object IO.StreamReader (New-Object IO.FileStream $log, 'Open', 'Read', 'ReadWrite'), $utf8
                $text = $reader.ReadToEnd()
                $reader.Close()
            } catch [IO.IOException] {}
        }
        if ($text.Length -gt $shown) { Write-Host $text.Substring($shown) -NoNewline; $shown = $text.Length }
        if ($text.Contains($ready)) { Start-Sleep -Seconds 2; exit 0 }
        if ($over) { if ($worker.ExitCode) { exit $worker.ExitCode } else { exit 1 } }
        Start-Sleep -Milliseconds 400
    }
}

$mutex = New-Object Threading.Mutex $false, $lockName
try { $free = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $free = $true }
if (-not $free) { Stop-Here $already }

Step "Папка: $Root"
$git = Find-Program 'git.exe' 'Установи Git для Windows.'
$node = Find-Program 'node.exe' 'Установи Node.js 22 или новее.'
$npm = Find-Program 'npm.cmd' 'Установи Node.js 22 или новее.'
[void](Find-Program 'ffmpeg.exe' 'Установи FFmpeg.')
[void](Find-Program 'ffprobe.exe' 'Установи FFmpeg.')
Set-Location -LiteralPath $Root
$branch = & $git rev-parse --abbrev-ref HEAD
if ($branch -ne 'main') { Stop-Here "здесь открыта ветка $branch, а сборщик работает только на main. Для сборщика нужна отдельная папка." }
if (& $git status --porcelain --untracked-files=no) {
    Stop-Here 'в папке сборщика есть несохранённые правки. Код правят в другой папке. Напиши нейросети, прежде чем что-то удалять.'
}

Step 'Забираю утверждённые изменения с GitHub'
Wait-Network (& $git config --get remote.origin.url) $NetworkWait
& $git fetch origin main
if ($LASTEXITCODE) {
    Write-Host 'ВНИМАНИЕ: обновление не скачалось. Сборщик работает на прежней версии, новую возьмёт при следующем запуске.'
} else {
    & $git merge --ff-only FETCH_HEAD
    if ($LASTEXITCODE) {
        if (-not (Test-Path -LiteralPath $request)) { Stop-Here 'обновление не легло на эту папку: история разошлась или мешает файл. Ничего не изменено.' }
        Write-Host 'Обновление не прошло. Сборщик продолжит на прежней версии, чтобы не оставить студию без сборки.'
    }
}

$folder = Split-Path -Parent $Config
[void](New-Item -ItemType Directory -Force -Path $folder)
$stamp = Join-Path $folder 'editor-lock.txt'
$lock = Get-Sha256 ([IO.File]::ReadAllBytes((Join-Path $Root 'editor\package-lock.json')))
$known = if (Test-Path -LiteralPath $stamp) { [IO.File]::ReadAllText($stamp).Trim() } else { '' }
if (-not (Test-Path -LiteralPath 'editor\node_modules') -or $known -ne "$lock $Root") {
    Step 'Ставлю модули Remotion (первый раз — несколько минут)'
    Push-Location editor
    try { & $npm ci --no-audit --no-fund; $failed = $LASTEXITCODE } finally { Pop-Location }
    if ($failed) { Stop-Here 'модули Remotion не поставились.' }
    [IO.File]::WriteAllText($stamp, "$lock $Root", $utf8)
}
Push-Location editor
try { & $node 'node_modules\@remotion\cli\remotion-cli.js' browser ensure; $failed = $LASTEXITCODE } finally { Pop-Location }
if ($failed) { Stop-Here 'не поставился браузер для Remotion.' }

if (-not (Test-Path -LiteralPath $Config)) {
    if (!$StudioUrl) { throw 'Set STUDIO_URL for your own deployment.' }
    Step 'Первая настройка'
    $python = ''
    foreach ($candidate in 'python.exe', 'python3.exe', 'py.exe') {
        if (-not (Get-Command $candidate -CommandType Application -ErrorAction SilentlyContinue)) { continue }
        $answer = & $candidate -c "import sys; print(sys.executable if sys.version_info >= (3, 11) else '')"
        if (-not $LASTEXITCODE -and $answer) { $python = "$answer".Trim(); break }
    }
    if (-not $python) { Stop-Here 'нужен Python 3.11 или новее.' }
    $media = ''
    $settings = Join-Path $env:APPDATA '@studio\desktop\studio-settings.json'
    if (Test-Path -LiteralPath $settings) { $media = ([IO.File]::ReadAllText($settings) | ConvertFrom-Json).media }
    if (-not $media -or -not (Test-Path -LiteralPath $media)) {
        $media = (Read-Host 'Вставь путь к общей папке StudioMedia в Google Drive').Trim('"', ' ')
    }
    if (-not $media -or -not (Test-Path -LiteralPath $media -PathType Container)) { Stop-Here 'папка StudioMedia не найдена. Запусти Google Drive и попробуй снова.' }
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $lines = @(
        '# Настройки сборщика Windows. Файл секретный: не отправлять и не коммитить.',
        "STUDIO_URL=$StudioUrl",
        "STUDIO_WORKER_TOKEN=$token",
        ('STUDIO_MEDIA_ROOT="' + $media.Replace('\', '/') + '"'),
        ('STUDIO_PYTHON="' + $python.Replace('\', '/') + '"'),
        '# Для финала в Google Drive нужны те же четыре значения, что в настройках сборщика на Маке:',
        '# STUDIO_DRIVE_CLIENT_ID=', '# STUDIO_DRIVE_CLIENT_SECRET=', '# STUDIO_DRIVE_REFRESH_TOKEN=', '# STUDIO_DRIVE_FOLDER_ID='
    )
    # Сначала пустой файл только для этого пользователя, потом ключ.
    [IO.File]::WriteAllText($Config, '', $utf8)
    & icacls.exe $Config /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().Name):F" | Out-Null
    if ($LASTEXITCODE) { Remove-Item -LiteralPath $Config; Stop-Here 'не удалось закрыть доступ к файлу настроек.' }
    [IO.File]::WriteAllText($Config, ($lines -join "`r`n") + "`r`n", $utf8)
    $code = Get-Sha256 $utf8.GetBytes($token)
    Write-Host 'Настройки созданы. Чтобы студия узнала этот сборщик, отправь нейросети код (он не секретный):'
    Write-Host ''
    Write-Host "  $code"
    Write-Host ''
    Write-Host 'После подключения запусти сборщик ещё раз.'
    exit 2 # не ноль: окно останется, чтобы код успели скопировать
}

# Расшифровка речи: свой Python рядом с настройками, около 1,8 ГБ. Не получилось — сборщик работает без неё.
$settings = @{}
foreach ($line in [IO.File]::ReadAllLines($Config)) {
    if ($line -match '^\s*(STUDIO_TRANSCRIBE|STUDIO_WHISPER_PYTHON|STUDIO_PYTHON)\s*=\s*"?([^"]*)"?\s*$') { $settings[$Matches[1]] = $Matches[2].Trim() }
}
if ($settings['STUDIO_TRANSCRIBE'] -ne '0' -and -not $settings['STUDIO_WHISPER_PYTHON']) {
    $whisper = Join-Path $env:USERPROFILE '.prodakshn-studio\whisper'
    $speech = Join-Path $whisper 'venv\Scripts\python.exe'
    $needs = Join-Path $Root 'tools\requirements.txt'
    $stamp = Join-Path $whisper 'requirements.sha256'
    $lock = Get-Sha256 ([IO.File]::ReadAllBytes($needs))
    Step 'Проверяю расшифровку речи (в первый раз скачает около 1,8 ГБ)'
    $failed = 0
    if (-not (Test-Path -LiteralPath $speech)) {
        $python = if ($settings['STUDIO_PYTHON']) { $settings['STUDIO_PYTHON'] } else { 'python.exe' }
        try { & $python -m venv (Join-Path $whisper 'venv'); $failed = $LASTEXITCODE } catch { $failed = 1 }
    }
    if (-not $failed -and (-not (Test-Path -LiteralPath $stamp) -or [IO.File]::ReadAllText($stamp) -ne $lock)) {
        & $speech -m pip install --quiet --disable-pip-version-check -r $needs
        $failed = $LASTEXITCODE
        if (-not $failed) { [IO.File]::WriteAllText($stamp, $lock, $utf8) }
    }
    if (-not $failed) {
        $before = $env:HF_HOME, $env:PYTHONUTF8
        if (-not $env:HF_HOME) { $env:HF_HOME = Join-Path $whisper 'hf-cache' }
        $env:PYTHONUTF8 = '1'
        & $speech 'tools\transcribe.py' --prepare
        $failed = $LASTEXITCODE
        $env:HF_HOME, $env:PYTHONUTF8 = $before
    }
    if ($failed) { Write-Host 'ВНИМАНИЕ: расшифровка не готова, сборщик работает без неё. Проверь интернет и запусти сборщик снова.' }
}

# Пока сборщик работает, Windows не засыпает: иначе сборка оборвётся.
Add-Type -Namespace Studio -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
[void][Studio.Power]::SetThreadExecutionState([uint32]2147483649)

# Просьбу снимаем только сейчас: до этой строки программа показывает «Обновляем сборщик…».
function Test-Stop { (Test-Path -LiteralPath $request) -and [IO.File]::ReadAllText($request).Trim() -eq 'stop' }
function Stop-Asked { Remove-Item -LiteralPath $request; Step 'Сборщик остановлен по просьбе из программы'; exit 0 }
if (Test-Stop) { Stop-Asked }
if (Test-Path -LiteralPath $request) { Remove-Item -LiteralPath $request }
Step "$ready. Обновить или остановить его можно в программе Продакшн Студио"
$env:STUDIO_RESTART_REQUEST = $request
while ($true) {
    & $node "--env-file=$Config" 'studio\apps\worker\run.mjs'
    if (Test-Stop) { Stop-Asked }
    if (Test-Path -LiteralPath $request) { Step 'Обновляю сборщик'; exit $again }
    Write-Host "Сборщик остановился (код $LASTEXITCODE). Запускаю снова через 10 секунд."
    Start-Sleep -Seconds 10
}
