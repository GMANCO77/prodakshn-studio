param([string]$LegacySetup)

$ErrorActionPreference = 'Stop'
$setup = @(Get-ChildItem 'apps/desktop/out/make' -Recurse -File -Filter '*Setup.exe')
if ($setup.Count -ne 1) { throw "Expected one Windows installer, found $($setup.Count)" }
$version = (Get-Content 'apps/desktop/package.json' -Raw | ConvertFrom-Json).version

$root = Join-Path $env:LOCALAPPDATA 'prodakshn_studio'

function Install-Studio([string]$Installer) {
    $process = Start-Process -FilePath $Installer -ArgumentList '--silent' -PassThru -Wait -WindowStyle Hidden
    if ($process.ExitCode -ne 0) { throw "Installer exited with $($process.ExitCode)" }
}

function Get-StudioWindow {
    Get-Process -Name 'prodakshn-studio' -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and $_.Path.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase) -and
        $_.MainWindowTitle -eq 'Продакшн Студио'
    } | Select-Object -First 1
}

function Close-StudioWindow {
    $existing = Get-StudioWindow
    if ($existing) {
        $null = $existing.CloseMainWindow()
        if (-not $existing.WaitForExit(10000)) { throw 'Installer opened a window that did not close' }
    }
}

if ($LegacySetup) {
    if ($env:GITHUB_ACTIONS -ne 'true') { throw 'The installer upgrade test requires an isolated GitHub runner' }
    Install-Studio $LegacySetup
    Close-StudioWindow
    $legacy = Get-Item -LiteralPath (Join-Path $root 'app-0.1.9/prodakshn-studio.exe')
    if ($legacy.VersionInfo.ProductVersion -ne '0.1.9') { throw 'The previous installer must be version 0.1.9' }
    $profile = Join-Path $env:RUNNER_TEMP "studio-upgrade-$env:GITHUB_RUN_ATTEMPT"
    node tests/installed-upgrade.mjs seed $legacy.FullName $profile
    if ($LASTEXITCODE -ne 0) { throw 'Unable to create a profile with 0.1.9' }
}

Install-Studio $setup[0].FullName
Close-StudioWindow
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$shell = New-Object -ComObject WScript.Shell
$links = @(Get-ChildItem -LiteralPath $desktop -File -Filter '*.lnk' | Where-Object {
    $target = $shell.CreateShortcut($_.FullName).TargetPath
    $target.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase)
})
if ($links.Count -ne 1) { throw "Expected one Продакшн Студио shortcut on the desktop, found $($links.Count)" }
Start-Process -FilePath $links[0].FullName
$deadline = (Get-Date).AddSeconds(30)
do {
    $window = Get-StudioWindow
    if ($window) { break }
    Start-Sleep -Milliseconds 250
} while ((Get-Date) -lt $deadline)
if (-not $window) { throw 'Продакшн Студио did not open from the desktop shortcut' }
$installed = $window.Path
$null = $window.CloseMainWindow()
if (-not $window.WaitForExit(10000)) { throw 'Installed Studio did not close' }
if ((Get-Item -LiteralPath $installed).VersionInfo.ProductVersion -ne $version) { throw "The shortcut did not launch $version" }
Write-Output "Installed Продакшн Студио and opened its desktop shortcut."
if ($LegacySetup) {
    node tests/installed-upgrade.mjs verify $installed $profile
    if ($LASTEXITCODE -ne 0) { throw 'The installed 0.2.0 could not reopen the isolated 0.1.9 profile' }
}
if ($env:STUDIO_TEST_PACKAGED_PROBE -eq '1') {
    $env:STUDIO_TEST_DESKTOP_EXECUTABLE = $installed
    node tests/packaged-startup.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Installed Studio integration test failed' }
    node tests/installed-workshop.mjs (Join-Path (Split-Path -Parent $installed) 'resources')
    if ($LASTEXITCODE -ne 0) { throw 'Installed Workshop could not analyze an MP4 with its bundled tools' }
}
