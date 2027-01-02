# 릴리스하기

`make release` 한 줄이 검사부터 공증 · 스테이플까지 하고 `.build/release/<판>/`에 내려놓습니다.
**태그를 달거나 올리거나 공개하지는 않습니다.** 결과물을 사람이 확인한 뒤에 손으로 합니다.

| 나오는 것 | |
|---|---|
| `Madi-<판>.dmg` | 받는 사람이 여는 것. 열면 `Madi.app`과 `Applications` 바로 가기가 있고, 끌어 넣으면 설치됩니다 |
| `Madi-<판>.zip` | 같은 앱의 ZIP. **앱의 업데이트가 이것을 받습니다** — 이름(`Madi-<태그에서 v를 뗀 것>.zip`)을 바꾸면 업데이트가 이 판을 찾지 못합니다 |
| `SHA256SUMS` | 위 둘의 SHA-256 |
| `release-notes.md` | `CHANGELOG.md`의 그 판 절 + 판 · 빌드 · 커밋 · 체크섬 + 포함된 오픈 소스 |
| `madi.rb` | Homebrew cask. 판과 DMG 체크섬이 이번 빌드에서 들어갑니다 — 탭에 그대로 옮깁니다(아래 7) |
| `*.log`, `notary-*.plist` | 단계마다의 기록. 실패하면 여기를 봅니다 |

## 한 번만 할 일

### 1. 서명 인증서

키체인에 **Developer ID Application** 인증서가 있어야 합니다.

```sh
security find-identity -v -p codesigning | grep "Developer ID Application"
```

하나도 안 나오면 Apple Developer 계정의 Certificates에서 만들어 키체인에 넣습니다. 스크립트는
인증서를 실행할 때 키체인에서 찾습니다. **이름과 팀 ID를 저장소에 적지 않기 위해서입니다.**
여러 개라면 `SIGN_IDENTITY=<SHA-1>`로 고릅니다.

### 2. 공증 자격 증명

1. [appleid.apple.com](https://appleid.apple.com) ▸ 로그인 및 보안 ▸ 앱 암호에서 앱 암호를 하나 만듭니다.
2. 키체인에 넣습니다. 앱 암호는 명령이 물을 때 붙여 넣습니다. 그러면 셸 기록에 남지 않습니다.

   ```sh
   xcrun notarytool store-credentials madi --apple-id <Apple ID> --team-id <팀 ID>
   ```

3. 확인합니다. 오류 없이 지난 제출 목록(처음이면 빈 목록)이 나오면 됩니다.

   ```sh
   xcrun notarytool history --keychain-profile madi
   ```

값은 키체인에만 있고 스크립트는 프로필 이름만 압니다. 이름을 바꿨다면 `NOTARY_PROFILE=<이름>`을 씁니다.

## 판 하나를 내는 순서

1. `project.yml`의 `MARKETING_VERSION`을 올립니다([유의적 버전](https://semver.org/lang/ko/)).
   빌드 번호(`CFBundleVersion`)는 손대지 않습니다. 스크립트가 커밋 수로 넣습니다.
2. `CHANGELOG.md`에 `## [x.y.z] - YYYY-MM-DD` 절을 씁니다. 그 절이 그대로 릴리스 노트가 됩니다.
3. 커밋합니다. 커밋하지 않은 변경이 있으면 스크립트가 멈춥니다.
4. `make release`를 돌립니다. 공증 전까지 1분 반쯤(시험 40초 포함, 2026-11-09)이고, 공증은 두 번
   기다리며 보통 한 번에 몇 분씩입니다.
5. **다른 Mac이나 새로 만든 사용자 계정에서** DMG를 브라우저로 받아(그래야 격리 표시가 붙습니다)
   열고, 앱을 끌어 넣고, 띄워 봅니다. "확인되지 않은 개발자" 창 없이 바로 열려야 합니다.
   문서 하나를 열어 다이어그램 · 수식 · 그림이 보이는지도 봅니다(`docs/samples/madi-sample.md`).
6. 태그를 달고 올립니다.

   ```sh
   git tag -a vX.Y.Z -m "마디 X.Y.Z"
   git push origin vX.Y.Z
   gh release create vX.Y.Z \
     .build/release/X.Y.Z/Madi-X.Y.Z.dmg \
     .build/release/X.Y.Z/Madi-X.Y.Z.zip \
     .build/release/X.Y.Z/SHA256SUMS \
     --title "마디 X.Y.Z" --notes-file .build/release/X.Y.Z/release-notes.md
   ```

   **Windows판도 같은 판으로 낼 때**(0.1.5부터): `windows/Madi.Windows/Madi.Windows.csproj`의 `Version`과
   `windows/installer/Madi.iss`의 `AppVersion`도 1에서 같은 판으로 올립니다. 머지한 master로 Actions ▸ windows ▸ Run workflow를
   돌려 `Madi-windows-x64-setup` 산출물의 `Madi-X.Y.Z-windows-x64-setup.exe`를 받고, 위의 `gh release create`에 그 파일을 더하고
   `SHA256SUMS`에 그 줄(`shasum -a 256`)을 더합니다. 이름을 바꾸면 Windows판의 새 판 확인이 이 판을 찾지 못합니다
   (`ReleaseFeed.InstallerName`). `make release`는 Windows 파일을 만들지도 확인하지도 않습니다 — 올린 뒤 받아서 `shasum -c`로 봅니다.

7. **winget**(Windows판을 같은 판으로 냈을 때). Release를 올린 **뒤에** 합니다 — 매니페스트의 SHA-256을
   릴리스에 올린 `SHA256SUMS`에서 읽습니다.

   ```sh
   make winget VERSION=X.Y.Z    # windows/winget/X.Y.Z/ 네 파일을 만듭니다
   git add windows/winget/X.Y.Z && git commit -m "winget X.Y.Z"
   git push origin winget/X.Y.Z   # .github/workflows/winget.yml이 validate · 설치 · 지우기까지 봅니다
   ```

   CI가 초록이면 그 네 파일을 [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs)의
   fork에 `manifests/d/ddiiwoong/Madi/X.Y.Z/`로 올리고 `master`로 PR을 엽니다(제목
   `Update: ddiiwoong.Madi to X.Y.Z`). 저장소가 아주 크니 전체 clone은 하지 않습니다 — 자세한 것은
   [`windows/winget/README.md`](../windows/winget/README.md). `make release`도 릴리스 확인 스크립트도
   이 단계를 보지 않습니다. 빠뜨리면 `winget install ddiiwoong.Madi`는 그 앞 판을 계속 깝니다.
   PR이 머지된 뒤 게시까지 됐는지는 같은 문서 「winget-pkgs에 내기」 6번의 명령으로 봅니다.

8. Homebrew 탭([ddiiwoong/homebrew-tap](https://github.com/ddiiwoong/homebrew-tap))을 갱신합니다. Release를
   올린 **뒤에** 합니다 — cask가 가리키는 DMG 주소가 그때 생깁니다.

   ```sh
   cp .build/release/X.Y.Z/madi.rb <탭 복제본>/Casks/madi.rb
   cd <탭 복제본> && git commit -am "madi X.Y.Z" && git push origin main
   brew update && brew upgrade --cask ddiiwoong/tap/madi   # 받아지는지 확인
   ```

   손으로 고치지 말고 스크립트가 만든 파일을 그대로 옮깁니다. 체크섬을 손으로 옮기다 틀리면 `brew`가
   설치를 거절합니다.

태그가 이미 있는 판은 스크립트가 만들지 않습니다. 같은 판 번호로 다른 바이너리가 두 번 나가는
일을 막기 위해서입니다.

## 크롬북판 내기

크롬북판은 Mac · Windows와 **따로** 냅니다. 태그는 `chromeos-vX.Y.Z.N`이고 반드시 **pre-release**로 올립니다. 정식
릴리스로 올리면 `releases/latest`가 이 판이 되어, Mac · Windows의 새 판 확인과 소개 페이지의 받기 단추가 설치 파일이
없는 판을 가리킵니다.

1. 판 번호 `X.Y.Z`는 Windows판의 것이고, `N`은 `chromeos/build.mjs`의 `chromeosRevision`입니다. 고쳐서 머지합니다.
2. 머지한 master에서 `make chromeos-test && make chromeos`를 돌립니다.
3. 올립니다.

   ```sh
   cd .build && shasum -a 256 madi-chromeos.zip > madi-chromeos.zip.sha256
   gh release create chromeos-vX.Y.Z.N madi-chromeos.zip madi-chromeos.zip.sha256 \
     --target <머지 커밋> --prerelease --latest=false \
     --title "마디 크롬북판 X.Y.Z.N" --notes-file <릴리스 노트>
   gh api repos/ddiiwoong/madi/releases/latest --jq .tag_name   # vX.Y.Z 그대로여야 합니다
   ```

이 판은 스스로 업데이트하지 않습니다. 설치 방법은 [`chromeos/README.md`](../chromeos/README.md)에 있습니다.

## `make release`가 하는 일

| 단계 | 하는 일 | 멈추는 경우 |
|---|---|---|
| 전제 | 판 번호, 태그, 커밋 안 된 변경, `CHANGELOG.md`의 절, 인증서, 공증 자격 증명 | 하나라도 없으면 빌드 전에 멈춥니다 |
| 검사 | `make test` · `make l10n-check` · `make core-only` · 공개 점검(지금 파일) | 하나라도 실패 |
| 빌드 | Release, arm64 + x86_64. 판과 빌드 번호를 넣고 `lipo`로 두 아키텍처를 확인합니다 | 한쪽이 빠졌거나, Info.plist의 판이 다르거나, 디버그용 `Madi.debug.dylib`가 들어 있음 |
| 서명 | Developer ID, 강화된 런타임, 타임스탬프 | 강화된 런타임 · 타임스탬프가 없거나 `get-task-allow`(디버그 권한)가 있음 — 셋 다 공증이 거절합니다 |
| 묶기 | DMG(`hdiutil`, 서명), ZIP(`ditto`) | |
| 공증 | DMG를 올리고 기다린 뒤, 앱에 표를 붙이고(staple), 그 앱으로 DMG를 다시 만들어 다시 공증하고 DMG에도 붙입니다 | `Accepted`가 아님. 이유는 `notary-log.json` |
| 확인 | ZIP을 풀고 DMG를 붙여 그 안의 앱 서명을 다시 확인, `spctl`이 둘 다 `Notarized Developer ID`로 보는지 | 다르면 멈춤 |
| 노트 | `SHA256SUMS`, `release-notes.md`, `madi.rb`(Homebrew cask) | 최소 macOS가 cask에 적을 이름을 모르는 판이면 멈춤 |

공증을 두 번 하는 이유: DMG 안의 앱에도 표가 붙어 있어야, 받은 사람이 앱을 꺼내 오프라인에서 처음
열어도 Gatekeeper가 통과시킵니다. 처음 DMG의 앱은 표를 붙이기 전의 앱입니다.

### 권한(entitlements) 파일이 없는 이유

샌드박스를 쓰지 않고(`ENABLE_APP_SANDBOX: NO`), 앱 안에 남이 서명한 라이브러리가 없고,
다이어그램을 그리는 웹뷰의 자바스크립트 JIT는 WebKit의 별도 프로세스에서 돕니다. 그래서 강화된
런타임에 예외를 둘 것이 없습니다. 2026-11-09에 Release 빌드를 강화된 런타임으로 서명해 띄워
Mermaid · KaTeX · 앱에 든 글꼴 · 문서 옆 그림 · `madi://` 열기가 모두 되는 것을 봤습니다.
기능을 더하다 막히면(예: 다른 앱을 조종하는 Apple Events) 그때 필요한 권한 하나만 더합니다.

## 시험 삼아 돌리기

```sh
make release NOTARIZE=0                             # 공증만 빼고 끝까지 — 자격 증명 없이
ALLOW_DIRTY=1 SKIP_CHECKS=1 NOTARIZE=0 bash scripts/release.sh   # 고치는 중에 빌드 · 서명 · 묶기만
```

`NOTARIZE=0`으로 만든 것은 이 Mac에서는 열리지만 다른 Mac에서는 Gatekeeper가 막습니다.
`ALLOW_DIRTY=1`로 만든 것은 커밋에 `-dirty`가 붙습니다. 둘 다 배포하지 않습니다.

| 환경 변수 | 기본 | |
|---|---|---|
| `NOTARIZE` | `1` | `0`이면 공증 · 스테이플을 건너뜁니다 |
| `NOTARY_PROFILE` | `madi` | 공증 자격 증명의 키체인 프로필 이름 |
| `SIGN_IDENTITY` | 키체인의 첫 Developer ID Application | 인증서 이름이나 SHA-1 |
| `SKIP_CHECKS` | `0` | `1`이면 시험 · 점검을 건너뜁니다 |
| `ALLOW_DIRTY` | `0` | `1`이면 커밋 안 된 변경이 있어도 만듭니다 |

## 처음 공개하기 전에

판을 처음 낼 때 한 번 볼 것들입니다. 스크립트는 이것을 검사하지 않습니다.

- **커밋 이력.** 정리했습니다(2026-11-09). 소스는 공개 저장소 `ddiiwoong/madi`에 두고 Releases도 거기에
  올립니다. 공개 뒤에도 `make public-check`(이력 포함)가 통과해야 합니다. 걸리면 그 커밋을 올리기 전에 고칩니다.
  한 번 올린 이력은 되돌릴 수 없습니다.
- **앱 아이콘.** `Sources/Madi/Resources/AppIcon.icns`입니다(`make icon`이 그린다). 0.1.0에는 없었고
  다음 판부터 들어갑니다. 빠지면 스크립트가 경고합니다.
- **라이선스.** Mermaid 번들에 elkjs(EPL-2.0)가 들어 있습니다. EPL-2.0은 받는 사람에게 원본을 얻는 길을
  알리라고 해서, 스크립트가 릴리스 노트 끝에 '포함된 오픈 소스' 절을 붙입니다(글꼴 · 다이어그램 라이선스
  목록과 elkjs 원본 저장소로 가는 링크). 자세한 것은 `Sources/Madi/Resources/Diagrams/README.md`.
- **AI 교정 키.** 지금은 탭을 숨겨 해당이 없습니다(`SettingsPanel.showsAITab`). 다시 켜면 — 개발 빌드(ad-hoc
  서명)에서 키체인에 넣은 키는 서명이 다른 Release 앱이 처음 꺼낼 때 "키체인의 정보를 쓰려고 합니다" 창이 한 번
  뜹니다. 받은 사람에게는 해당이 없습니다.
- **업데이트.** 0.1.1부터 앱이 `releases/latest`를 보고 ZIP을 받아 바꿔 넣습니다(기능 안내 '업데이트'). 그래서
  올릴 때 지킬 것이 셋입니다: ZIP을 **꼭** 붙인다(DMG만 올리면 앱은 받는 페이지만 엽니다), 정식 판으로 올린다
  (초안 · 미리 보기 판은 `releases/latest`에 나오지 않습니다), 같은 인증서로 서명한다(팀이 다르면 앱이 거절합니다 —
  인증서를 바꾸면 그 앞 판들은 스스로 업데이트하지 못합니다). 0.1.0에는 업데이트가 없어서 0.1.0을 쓰는 사람은 한 번은
  직접 받아야 합니다.
