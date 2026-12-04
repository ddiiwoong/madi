# 마디(WebView2)에서 번역 API 확인을 한 번 돌린다 — translator.json을 찍는다. 브라우저 인수는 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS로.
param([Parameter(Mandatory)] [string] $Name, [int] $Minutes = 20)

$dir = Join-Path $env:RUNNER_TEMP "probe-$Name"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item windows/probe/translator-probe.js $dir
Write-Host "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$($env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS)"
$process = Start-Process -FilePath "out/Madi/Madi.exe" -ArgumentList @("--probe-translator", "`"$dir`"") -PassThru
$null = $process.Handle
$deadline = (Get-Date).AddMinutes($Minutes)
while (-not (Test-Path "$dir/translator.json") -and -not $process.HasExited -and (Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 1
}
if (-not $process.WaitForExit(30000)) { $process.Kill() }
if (Test-Path "$dir/translator.json") { Get-Content "$dir/translator.json" -Encoding utf8 } else { Write-Warning "translator.json이 없다 — 끝 코드 $($process.ExitCode)" }
