# 把最新的 dist\白板.html 重新打包成 app\白板.exe (WebView2 桌面版)
# 用法: 改完 src/ 并 node build.mjs 之后, 右键"使用 PowerShell 运行"本脚本
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

if (-not (Test-Path "dist\白板.html")) { throw "找不到 dist\白板.html, 请先运行 node build.mjs" }
if (-not (Test-Path "app\Microsoft.Web.WebView2.Core.dll")) { throw "app 目录缺少 WebView2 SDK DLL" }

Copy-Item "dist\白板.html" "_build\board.html" -Force

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { throw "找不到 .NET 编译器 csc.exe" }

& $csc /nologo /target:winexe /out:"app\白板.exe" /resource:_build\board.html,board.html `
    /r:System.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll `
    /r:"app\Microsoft.Web.WebView2.Core.dll" /r:"app\Microsoft.Web.WebView2.WinForms.dll" `
    "_wv2\App.cs"

if ($LASTEXITCODE -ne 0) { throw "编译失败" }

Remove-Item -Recurse -Force "app\www","app\白板数据" -ErrorAction SilentlyContinue
Remove-Item "app\launch.log" -Force -ErrorAction SilentlyContinue

$kb = [math]::Round((Get-Item "app\白板.exe").Length / 1KB, 1)
Write-Host ""
Write-Host "已生成 app\白板.exe ($kb KB)" -ForegroundColor Green
Write-Host "整个 app 文件夹约 1.2 MB, 可整体拷贝; 数据保存在 app\白板数据。"
