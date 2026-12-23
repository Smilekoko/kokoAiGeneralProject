# 编译 LeiGodAutoPause.exe
# 只需要 Windows 自带的 .NET Framework 4.x（Win7 以上都有），不用装 SDK。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $root 'src'
$out = Join-Path $root 'LeiGodAutoPause.exe'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) {
    throw '找不到 csc.exe，请确认系统装了 .NET Framework 4.x'
}

# 源码统一转成 UTF-8 带 BOM，否则 csc 会按 ANSI 读，中文全乱
$bom = New-Object System.Text.UTF8Encoding($true)
Get-ChildItem (Join-Path $src '*.cs') | ForEach-Object {
    $text = [System.IO.File]::ReadAllText($_.FullName, [System.Text.Encoding]::UTF8)
    [System.IO.File]::WriteAllText($_.FullName, $text, $bom)
}

# 没有图标就现场画一个（蓝底白色暂停符号）
$ico = Join-Path $root 'app.ico'
if (-not (Test-Path $ico)) {
    Add-Type -AssemblyName System.Drawing
    $bmp = New-Object System.Drawing.Bitmap 64, 64
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(37, 99, 235))
    $g.FillEllipse($brush, 2, 2, 60, 60)
    $g.FillRectangle([System.Drawing.Brushes]::White, 20, 18, 8, 28)
    $g.FillRectangle([System.Drawing.Brushes]::White, 36, 18, 8, 28)
    $handle = $bmp.GetHicon()
    $icon = [System.Drawing.Icon]::FromHandle($handle)
    $fs = [System.IO.File]::Create($ico)
    $icon.Save($fs)
    $fs.Close()
    $g.Dispose()
    $bmp.Dispose()
}

& $csc /nologo /target:winexe /platform:anycpu /optimize+ "/out:$out" "/win32icon:$ico" `
    /reference:System.dll `
    /reference:System.Windows.Forms.dll `
    /reference:System.Drawing.dll `
    /reference:System.Web.Extensions.dll `
    (Join-Path $src '*.cs')

if ($LASTEXITCODE -ne 0) {
    throw "编译失败，csc 退出码 $LASTEXITCODE"
}

$size = (Get-Item $out).Length
Write-Host "已生成 $out（$size 字节）" -ForegroundColor Green
