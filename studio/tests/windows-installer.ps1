$ErrorActionPreference = 'Stop'
$setup = @(Get-ChildItem 'apps/desktop/out/make' -Recurse -File -Filter '*Setup.exe')
if ($setup.Count -ne 1) { throw "Expected one Windows installer, found $($setup.Count)" }
$install = Start-Process -FilePath $setup[0].FullName -ArgumentList '--silent' -PassThru -Wait
if ($install.ExitCode -ne 0) { throw "Installer exited with $($install.ExitCode)" }

$root = Join-Path $env:LOCALAPPDATA 'prodakshn_studio'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$shell = New-Object -ComObject WScript.Shell
$links = @(Get-ChildItem -LiteralPath $desktop -File -Filter '*.lnk' | Where-Object {
    $target = $shell.CreateShortcut($_.FullName).TargetPath
    $target.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase)
})
if ($links.Count -ne 1) { throw "Expected one Продакшн Студио shortcut on the desktop, found $($links.Count)" }

function Get-StudioWindow {
    Get-Process -Name 'prodakshn-studio' -ErrorAction SilentlyContinue | Where-Object {
        $_.Path -and $_.Path.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase) -and
        $_.MainWindowTitle -eq 'Продакшн Студио'
    } | Select-Object -First 1
}

$existing = Get-StudioWindow
if ($existing) {
    $null = $existing.CloseMainWindow()
    if (-not $existing.WaitForExit(10000)) { throw 'Installer opened a window that did not close' }
}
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
Write-Output "Installed Продакшн Студио and opened its desktop shortcut."
if ($env:STUDIO_TEST_PACKAGED_PROBE -eq '1') {
    $env:STUDIO_TEST_DESKTOP_EXECUTABLE = $installed
    node tests/packaged-startup.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Installed Studio integration test failed' }
}
