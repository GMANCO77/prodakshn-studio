# Лица на кадрах — поиск лиц, встроенный в Windows 10 и 11, ничего не ставит. Пара к tools/faces.swift (Мак):
# те же аргументы и тот же ответ. Запускает tools/studio_render.py. Нужен Windows PowerShell 5.1 (powershell.exe):
# в PowerShell 7 нет доступа к этим функциям Windows.
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/faces.ps1 <кадр1> [<кадр2> ...]
# Печатает JSON: по списку рамок на каждый кадр, рамка — [x, y, ширина, высота] в долях кадра от левого верхнего угла.
# Кадр, который не открылся, — пустой список (вставка тогда встанет на прежнее место).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Media.FaceAnalysis.FaceDetector, Windows.Media.FaceAnalysis, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Result($operation, [type]$type) {
    $asTask.MakeGenericMethod($type).Invoke($null, @($operation)).GetAwaiter().GetResult()
}

$detector = Wait-Result ([Windows.Media.FaceAnalysis.FaceDetector]::CreateAsync()) ([Windows.Media.FaceAnalysis.FaceDetector])
$culture = [Globalization.CultureInfo]::InvariantCulture
$frames = foreach ($path in $args) {
    $boxes = @()
    $stream = $null
    try {
        $file = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync([IO.Path]::GetFullPath($path))) ([Windows.Storage.StorageFile])
        $stream = Wait-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Wait-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $gray = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bitmap, [Windows.Graphics.Imaging.BitmapPixelFormat]::Gray8)
        $found = Wait-Result ($detector.DetectFacesAsync($gray)) ([System.Collections.Generic.IList[Windows.Media.FaceAnalysis.DetectedFace]])
        $boxes = foreach ($face in $found) {
            $box = $face.FaceBox
            $numbers = ($box.X / $gray.PixelWidth), ($box.Y / $gray.PixelHeight), ($box.Width / $gray.PixelWidth), ($box.Height / $gray.PixelHeight)
            '[' + (($numbers | ForEach-Object { [Math]::Round($_, 4).ToString($culture) }) -join ',') + ']'
        }
    } catch {
        [Console]::Error.WriteLine('faces: ' + $_.Exception.GetType().Name)
    } finally {
        if ($stream) { $stream.Dispose() }
    }
    '[' + (@($boxes) -join ',') + ']'
}
[Console]::Out.Write('[' + (@($frames) -join ',') + "]`n")
