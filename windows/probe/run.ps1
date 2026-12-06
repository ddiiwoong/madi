# 마디(WebView2)에서 확인 스크립트를 한 번 돌린다 — translator.json을 찍는다. 브라우저 인수는 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS로.
# -Script로 다른 스크립트를 고르면 그것을 translator-probe.js라는 이름으로 넣는다(껍데기는 그 이름만 읽는다).
param([Parameter(Mandatory)] [string] $Name, [string] $Script = "translator-probe.js", [int] $Minutes = 20)

$dir = Join-Path $env:RUNNER_TEMP "probe-$Name"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item (Join-Path "windows/probe" $Script) (Join-Path $dir "translator-probe.js")
Write-Host "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=$($env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS)"
$process = Start-Process -FilePath "out/Madi/Madi.exe" -ArgumentList @("--probe-translator", "`"$dir`"") -PassThru
$null = $process.Handle
$deadline = (Get-Date).AddMinutes($Minutes)
while (-not (Test-Path "$dir/translator.json") -and -not $process.HasExited -and (Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 1
}
if (-not $process.WaitForExit(30000)) { $process.Kill() }
if (Test-Path "$dir/translator.json") { Get-Content "$dir/translator.json" -Encoding utf8 } else { Write-Warning "translator.json이 없다 — 끝 코드 $($process.ExitCode)" }
