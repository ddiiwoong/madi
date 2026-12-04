@echo off
rem 마디(WebView2)에서 Edge의 내장 번역이 되는지 확인한다 — 마디 창이 잠깐 떴다가(약 4분) 닫히고 결과를 보인다.
rem 켜 둔 마디 · 설정 · 최근 문서는 건드리지 않는다(이 폴더 안의 probe\에만 쓴다).
chcp 65001 >nul
cd /d "%~dp0"
if not exist "%~dp0probe" mkdir "%~dp0probe"
copy /y "%~dp0translator-probe.js" "%~dp0probe\" >nul
echo 마디의 WebView2에서 번역 API를 확인합니다. 마디 창이 뜨고 약 4분 뒤 닫힙니다...
start "" /wait "%~dp0Madi\Madi.exe" --probe-translator "%~dp0probe"
echo.
type "%~dp0probe\translator.json"
echo.
echo 결과는 %~dp0probe\translator.json 에 있습니다.
pause
