# winget — 마디 Windows판

`winget install ddiiwoong.Madi` 한 줄로 마디가 깔리게 하는 매니페스트입니다. 이 폴더에 둔 것이 그대로
[microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs)의 `manifests/d/ddiiwoong/Madi/<판>/`로
갑니다 — 바이트 그대로 옮기므로 저장소의 이 파일이 낸 것과 같은지 늘 볼 수 있습니다.

| 파일 | 무엇 |
|---|---|
| `<판>/ddiiwoong.Madi.yaml` | 판 매니페스트 — 나머지 셋을 가리킵니다 |
| `<판>/ddiiwoong.Madi.installer.yaml` | 설치 파일 주소 · SHA-256 · 설치 방식 |
| `<판>/ddiiwoong.Madi.locale.en-US.yaml` | 기본 locale(영어) — 이름 · 설명 · 태그 |
| `<판>/ddiiwoong.Madi.locale.ko-KR.yaml` | 한국어 locale |
| `make-manifests.py` | 위 넷을 만듭니다. 판마다 이것만 돌립니다 |
| `test-make-manifests.py` | 그 스크립트가 거는 규칙을 결함을 되살려 봅니다 |

## 쓰는 명령 (Windows)

```powershell
winget install ddiiwoong.Madi     # 설치(사용자별, 관리자 권한 없이)
winget show ddiiwoong.Madi        # winget이 아는 판 확인
winget upgrade ddiiwoong.Madi     # 판 올리기
winget uninstall ddiiwoong.Madi   # 지우기
winget source update              # 목록이 낡아 보일 때 먼저
```

## 새 판

```sh
make winget                 # csproj의 판으로. 릴리스의 SHA256SUMS · published_at을 읽습니다
make winget VERSION=0.1.7   # 판을 손으로
```

릴리스(태그 `v<판>`, `Madi-<판>-windows-x64-setup.exe`, `SHA256SUMS`)가 **먼저 올라가 있어야** 합니다 —
해시를 그 `SHA256SUMS`에서 읽습니다. 순서는 [`docs/releasing.md`](../../docs/releasing.md)에 있습니다.

`.github/workflows/winget.yml`이 `winget/**` 가지에 push하거나 `windows/winget/`을 고친 PR에서 돕니다.
스크립트의 결과와 같은지(해시를 릴리스에서 다시 읽어서) 보고, `winget validate`를 지나는지 보고, **그 매니페스트로
실제로 깔아** 자리 · 제거 항목 · `winget list` · 지우기까지 봅니다.

## winget-pkgs에 내기

1. `microsoft/winget-pkgs`를 fork합니다. 저장소가 아주 크므로 전체 clone은 하지 않습니다 — 파일 넷만
   올리면 되니 GitHub API나 `--depth=1 --filter=blob:none`의 sparse clone을 씁니다.
2. 가지 하나에 `manifests/d/ddiiwoong/Madi/<판>/` 네 파일을 올리고 `microsoft/winget-pkgs`의 `master`로 PR을 엽니다.
   제목은 `New package: ddiiwoong.Madi version <판>`(처음) 또는 `Update: ddiiwoong.Madi to <판>`입니다.
3. 한 PR에 한 꾸러미 · 한 판만 담습니다. 매니페스트가 아닌 파일은 같이 고치지 않습니다.
4. PR 본문의 체크 칸은 **실제로 한 것만** 켭니다. CLA(Microsoft Contributor License Agreement) 칸은
   사람이 [cla.opensource.microsoft.com](https://cla.opensource.microsoft.com)에서 동의한 뒤에 켭니다 —
   동의하지 않으면 봇이 `Needs-CLA` 딱지를 붙이고 머지되지 않습니다.
5. 봇이 검증 파이프라인 열 단계를 돌립니다. 다 지나면 `Validation-Completed` 딱지가 붙고 자동으로 머지됩니다.
   실패하면 딱지 이름으로 [ValidationFailureGuide](https://github.com/microsoft/winget-pkgs/blob/master/doc/ValidationFailureGuide.md)를 봅니다.
6. **머지가 게시는 아닙니다.** 머지 뒤에 게시 파이프라인이 돌아야 `Publish-Pipeline-Succeeded` 딱지가 붙고 winget이
   받는 목록에 들어갑니다. 목록은 Mac에서도 볼 수 있습니다.

   ```sh
   curl -sSo source2.msix https://cdn.winget.microsoft.com/cache/source2.msix
   unzip -p source2.msix Public/index.db > index.db
   sqlite3 index.db "select id, latest_version from packages where id='ddiiwoong.Madi';"
   ```

## 매니페스트가 왜 이렇게 생겼는가

- **`InstallerType: inno`** — 설치 파일은 Inno Setup 6입니다(`windows/installer/Madi.iss`). winget이 이 값으로
  조용한 설치의 인수(`/SILENT /SP- /SUPPRESSMSGBOXES …`)를 고릅니다. `exe`로 적으면 그 인수를 못 써서 설치가 멈춥니다.
- **`Scope: user`** — `PrivilegesRequired=lowest`라 관리자 권한 없이 `%LOCALAPPDATA%\Programs\Madi`에 깔립니다.
  그래서 `ElevationRequirement`가 없습니다. winget-pkgs의 설치 검증은 관리자가 아닌 사용자로 돌므로 이것이 맞습니다.
- **`ProductCode: {6F0D6A52-…}_is1`** — Inno의 `AppId`에 `_is1`이 붙은 제거 키 이름입니다. winget이 깔린 마디와
  이 꾸러미를 맺는 열쇠이고, `winget list` · `winget upgrade`가 이것으로 판을 견줍니다.
- **`AppsAndFeaturesEntries`의 `DisplayName: 마디`** — 제거 항목에 보이는 이름은 `마디`인데 영어 매니페스트의
  `PackageName`은 `Madi`입니다. 두 이름이 다르면 winget이 맺지 못하므로 실제 이름을 따로 알려 줍니다.
- **`Dependencies`의 `Microsoft.EdgeWebView2Runtime`** — 설치 파일은 WebView2 런타임을 깔지 않고, 없으면
  마디가 켜지면서 멈춥니다(`Madi.Windows/MainWindow.cs`). winget이 먼저 그 런타임을 깔아 줍니다 —
  그 꾸러미도 사용자별 설치가 있어서 관리자 권한을 요구하지 않습니다.
- **`MinimumOSVersion: 10.0.17763.0`** — .NET 10이 받치는 가장 낮은 Windows 10이 1809이고
  ([supported-os](https://github.com/dotnet/core/blob/main/release-notes/10.0/supported-os.md)),
  WebView2는 1803부터입니다.
- **서명** — 설치 파일에는 코드 서명이 없습니다. winget-pkgs는 서명을 요구하지 않지만, 검증 파이프라인이
  설치 파일 주소의 SmartScreen 평판을 봅니다(3단계). 신뢰의 근거는 GitHub 릴리스의 SHA-256입니다.

  **이것이 CI에서 걸렸습니다.** winget은 받은 설치 파일에 '인터넷에서 왔다'는 표(`Zone.Identifier`)를 붙이고
  ShellExecute로 띄웁니다. 서명이 없는 exe는 거기서 Windows의 "알 수 없는 발행자" 창에 걸리는데, 누를 사람이
  없는 CI에서는 자식 프로세스 하나 없이 그대로 멈춥니다(실행 47493933537에서 7분을 기다렸고 Inno가 로그
  파일조차 쓰지 않았습니다). 그래서 `winget.yml`은 깔기 전에 러너의 첨부 파일 경고를 끕니다
  (`Policies\Attachments`의 `SaveZoneInformation`, `EnableSmartScreen`) — 그 뒤에는 9초에 깔립니다.
  [vim도 같은 것에 걸렸고 서명한 설치 파일로 바꿔 풀었습니다](https://github.com/vim/vim-win32-installer/issues/319).

  winget-pkgs의 설치 검증(8단계)은 자기 VM에서 사람 없이 돌면서 **지났습니다**
  ([PR #497656](https://github.com/microsoft/winget-pkgs/pull/497656)) — 그쪽 환경에는 그 창이 뜨지 않습니다.
  그래서 이것은 GitHub 러너의 설정에서만 걸린 것입니다. 설정이 기본인 실제 PC에서 그 창이 뜨는지는
  서명을 붙이면 물어볼 일이 없어집니다.
- **Microsoft Store 판** — 같은 앱이 Store에도 있고(`windows/msix/`), winget의 `msstore` 원본에 따로
  나옵니다. 두 항목은 서로 다른 꾸러미입니다 — 커뮤니티 저장소의 `ddiiwoong.Madi`는 설치 파일을 깔고,
  `msstore`의 것은 Store에서 깝니다. 섞이지 않게 Store 판은 자기 판 확인을 Store에 맡깁니다.
