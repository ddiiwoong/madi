#!/usr/bin/env python3
"""마디 Windows판의 winget 매니페스트를 만든다 — microsoft/winget-pkgs 커뮤니티 저장소에 낼 네 파일.

판마다 바뀌는 것은 넷뿐이다: 판 번호, 설치 파일 주소, 그 파일의 SHA-256, 릴리스 날짜. 나머지(이름 · 라이선스 ·
태그 · 제거 키 · 의존성)는 이 파일의 표에 한 번만 적혀 있다. 그래서 새 판은 이 스크립트를 한 번 돌리면 된다.

    python3 windows/winget/make-manifests.py                  # csproj의 판으로, 릴리스에서 해시 · 날짜를 읽어 만든다
    python3 windows/winget/make-manifests.py --version 0.1.7  # 판을 손으로 주기
    python3 windows/winget/make-manifests.py --check          # 이미 있는 파일이 이 스크립트의 결과와 같은지만 본다

해시는 릴리스에 올린 `SHA256SUMS`에서 읽는다(`--sha256`으로 덮어쓸 수 있다). 날짜는 릴리스의 `published_at`
(`--release-date`로 덮어쓸 수 있다). 둘 다 손으로 주면 네트워크를 쓰지 않는다.

내는 자리는 `windows/winget/<판>/`이고, winget-pkgs에서는 `manifests/d/ddiiwoong/Madi/<판>/`이다.
파일은 CRLF · UTF-8(BOM 없음) — winget-pkgs의 `.editorconfig`가 그렇게 요구한다.

새 판을 내는 순서는 `docs/releasing.md`에 있다.
"""

from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

# 이 글의 한국어를 어디서나 찍을 수 있게 — Windows의 python은 기본이 cp1252/cp949여서
# 그대로 두면 print 한 줄에서 UnicodeEncodeError로 죽는다(CI에서 실제로 밟았다).
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

REPO = "ddiiwoong/madi"
PACKAGE_ID = "ddiiwoong.Madi"
SCHEMA = "1.28.0"
INSTALLER_NAME = "Madi-{version}-windows-x64-setup.exe"

# Inno Setup의 AppId(`windows/installer/Madi.iss`). 제거 키는 거기에 `_is1`이 붙은 것이고,
# winget은 그 이름을 ProductCode로 써서 깔린 마디와 이 매니페스트를 맺는다.
PRODUCT_CODE = "{6F0D6A52-3C1B-4E5B-9D7A-2A9E1C4B8F31}_is1"
# 제거 항목에 보이는 이름 · 게시자(Madi.iss의 UninstallDisplayName · AppPublisher). 영어 매니페스트의
# PackageName(`Madi`)과 다르므로 AppsAndFeaturesEntries로 알려 준다 — 없으면 winget list가 맺지 못한다.
ARP_DISPLAY_NAME = "마디"
ARP_PUBLISHER = "ddiiwoong"
# PrivilegesRequired=lowest + DefaultDirName={autopf}\Madi → 사용자별 설치.
INSTALL_LOCATION = r"%LOCALAPPDATA%\Programs\Madi"
# WebView2 런타임이 없으면 마디가 켜지면서 멈춘다(`Madi.Windows/MainWindow.cs`의 WebView2RuntimeNotFoundException).
# winget의 이 꾸러미는 사용자별 설치를 제공하므로 관리자 권한을 요구하지 않는다.
WEBVIEW2 = "Microsoft.EdgeWebView2Runtime"
# .NET 10이 받치는 가장 낮은 Windows 10은 1809(10.0.17763), WebView2는 1803부터다.
# https://github.com/dotnet/core/blob/main/release-notes/10.0/supported-os.md
MINIMUM_OS = "10.0.17763.0"

FILE_EXTENSIONS = ["log", "markdown", "md", "mdown", "mdx", "mkd", "mkdn", "text", "txt"]
PROTOCOLS = ["madi"]

EN = {
    "locale": "en-US",
    "author": "Jinwoong Kim",
    "package_name": "Madi",
    "short": (
        "A Markdown editor where the rendered document is the thing you edit. Only the line with "
        "the caret shows its markup, and what gets saved is the Markdown you wrote."
    ),
    "description": (
        "Madi is a Markdown editor for Windows and macOS. There is no separate source pane and "
        "preview pane. Headings, tables, code blocks, task lists, Mermaid diagrams and KaTeX "
        "formulas are drawn in place, and only the line holding the caret reveals its markers. "
        "The file on disk stays the Markdown you typed, byte for byte. Madi opens .md, .markdown, "
        ".txt and .log files, follows madi:// links, and prints to PDF. Free and open source "
        "under the MIT license."
    ),
    "tags": [
        "codemirror",
        "editor",
        "katex",
        "korean",
        "live-preview",
        "markdown",
        "markdown-editor",
        "md",
        "mermaid",
        "notes",
        "open-source",
        "text-editor",
        "writing",
        "wysiwyg",
    ],
    "doc_label": "Windows guide",
}

KO = {
    "locale": "ko-KR",
    "author": "Jinwoong Kim",
    "package_name": "마디",
    "short": (
        "보고 있는 화면에서 바로 고치는 마크다운 편집기입니다. 캐럿이 있는 줄만 표식이 보이고, "
        "저장되는 것은 쓴 마크다운 그대로입니다."
    ),
    "description": (
        "마디는 Windows와 macOS의 마크다운 편집기입니다. 소스 창과 미리보기 창이 따로 있지 않고, "
        "렌더된 문서 자체가 편집 대상입니다. 제목 · 표 · 코드 블록 · 할 일 목록 · Mermaid 다이어그램 · "
        "KaTeX 수식이 그 자리에 그려지고, 캐럿이 있는 줄만 `**` 같은 표식을 보여 줍니다. 저장되는 파일은 "
        "쓴 마크다운 그대로이고 한 바이트도 바뀌지 않습니다. .md · .markdown · .txt · .log 파일을 열고, "
        "madi:// 링크를 따르고, PDF로 인쇄합니다. 무료이고 MIT 라이선스의 오픈 소스입니다."
    ),
    "tags": [
        "markdown",
        "madi",
        "editor",
        "마디",
        "마크다운",
        "마크다운편집기",
        "편집기",
        "메모",
        "글쓰기",
    ],
    "doc_label": "Windows판 안내",
}

LICENSE = "MIT"
COPYRIGHT = "Copyright (c) 2026 Jinwoong Kim"
PUBLISHER = "ddiiwoong"
PUBLISHER_URL = f"https://github.com/{REPO.split('/')[0]}"
SUPPORT_URL = f"https://github.com/{REPO}/issues"
PRIVACY_URL = f"https://github.com/{REPO}/blob/master/windows/PRIVACY.md"
LICENSE_URL = f"https://github.com/{REPO}/blob/master/LICENSE"
DOC_URL = f"https://github.com/{REPO}/blob/master/windows/README.md"
PACKAGE_URL = "https://ddiiwoong.github.io/madi/"


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def curl(url: str, *, accept: str | None = None) -> bytes:
    """https는 curl로 받는다 — 이 저장소를 다루는 환경의 python에는 CA 묶음이 없을 수 있다."""
    command = ["curl", "-fsSL"]
    if accept:
        command += ["-H", f"Accept: {accept}"]
    command.append(url)
    done = subprocess.run(command, capture_output=True)
    if done.returncode != 0:
        raise SystemExit(f"받지 못했다: {url}\n{done.stderr.decode('utf-8', 'replace').strip()}")
    return done.stdout


def version_from_csproj() -> str:
    csproj = repo_root() / "windows" / "Madi.Windows" / "Madi.Windows.csproj"
    found = re.search(r"<Version>([^<]+)</Version>", csproj.read_text(encoding="utf-8"))
    if not found:
        raise SystemExit(f"{csproj}에 <Version>이 없다")
    return found.group(1).strip()


def release(version: str) -> dict:
    url = f"https://api.github.com/repos/{REPO}/releases/tags/v{version}"
    return json.loads(curl(url, accept="application/vnd.github+json"))


def sha256_from_release(version: str) -> str:
    """릴리스에 올린 `SHA256SUMS`에서 설치 파일 줄을 읽는다."""
    name = INSTALLER_NAME.format(version=version)
    sums = curl(
        f"https://github.com/{REPO}/releases/download/v{version}/SHA256SUMS"
    ).decode("utf-8")
    for line in sums.replace("\r", "").splitlines():
        parts = line.split()
        if len(parts) == 2 and Path(parts[1].lstrip("*")).name == name:
            return parts[0].lower()
    raise SystemExit(f"v{version}의 SHA256SUMS에 {name} 줄이 없다:\n{sums}")


# YAML의 평범한(따옴표 없는) 값에 들어가면 그 줄이 값이 아닌 다른 것으로 읽히는 것들.
# `: `가 들어 있으면 YAML이 그 줄을 맵으로 읽어 "mapping values are not allowed here"로 멈춘다 —
# 설명 문장을 쓰다가 실제로 한 번 밟았다. 따옴표를 붙이기보다 문장을 고치게 한다(winget-pkgs의 다른
# 매니페스트도 설명을 따옴표 없이 적는다).
UNSAFE_PLAIN = (": ", " #", "\t")


def check_plain(key: str, value: str) -> str:
    """따옴표 없이 적을 한 줄 값. YAML이 값으로 읽지 못할 글자가 있으면 멈춘다."""
    if value != value.strip():
        raise SystemExit(f"{key}의 값 앞뒤에 빈칸이 있다: {value!r}")
    if value.endswith(":"):
        raise SystemExit(f"{key}의 값이 ':'로 끝난다: {value!r}")
    if value[:1] in "-?:,[]{}#&*!|>'\"%@`":
        raise SystemExit(f"{key}의 값이 YAML 기호로 시작한다: {value!r}")
    for mark in UNSAFE_PLAIN:
        if mark in value:
            raise SystemExit(
                f"{key}의 값에 {mark!r}가 있다 — YAML이 값으로 읽지 못한다. 문장을 고쳐라: {value!r}"
            )
    return value


def plain(key: str, value: str) -> str:
    return f"{key}: {check_plain(key, value)}"


def yaml_list(key: str, values: list[str]) -> list[str]:
    return [f"{key}:"] + [f"- {check_plain(key, value)}" for value in values]


def block(key: str, text: str) -> list[str]:
    """여러 줄 값은 winget의 다른 매니페스트와 같은 `|-` 꼴로 적는다.

    덩이 값 안에서는 `: `가 안전하지만, 빈 줄 · 탭 · 줄 끝 빈칸은 들여쓰기를 깨거나
    winget-pkgs의 `.editorconfig`(줄 끝 빈칸 없음)를 어긴다.
    """
    lines = text.splitlines()
    if not lines:
        raise SystemExit(f"{key}의 값이 비었다")
    for line in lines:
        if not line.strip():
            raise SystemExit(f"{key}에 빈 줄이 있다")
        if "\t" in line or line.rstrip() != line:
            raise SystemExit(f"{key}에 탭이나 줄 끝 빈칸이 있다: {line!r}")
    return [f"{key}: |-"] + [f"  {line}" for line in lines]


def header(kind: str) -> str:
    return (
        f"# yaml-language-server: $schema=https://aka.ms/winget-manifest.{kind}.{SCHEMA}.schema.json"
    )


def version_manifest(version: str) -> str:
    lines = [
        header("version"),
        "",
        f"PackageIdentifier: {PACKAGE_ID}",
        f"PackageVersion: {version}",
        f"DefaultLocale: {EN['locale']}",
        "ManifestType: version",
        f"ManifestVersion: {SCHEMA}",
    ]
    return "\n".join(lines) + "\n"


def installer_manifest(version: str, sha256: str, release_date: str | None) -> str:
    installer_url = (
        f"https://github.com/{REPO}/releases/download/v{version}/"
        + INSTALLER_NAME.format(version=version)
    )
    lines = [
        header("installer"),
        "",
        f"PackageIdentifier: {PACKAGE_ID}",
        f"PackageVersion: {version}",
        f"MinimumOSVersion: {MINIMUM_OS}",
        "InstallerType: inno",
        "Scope: user",
    ]
    lines += yaml_list("InstallModes", ["silent", "silentWithProgress"])
    lines.append("UpgradeBehavior: install")
    lines += yaml_list("FileExtensions", FILE_EXTENSIONS)
    lines += yaml_list("Protocols", PROTOCOLS)
    lines += [
        "Dependencies:",
        "  PackageDependencies:",
        f"  - PackageIdentifier: {WEBVIEW2}",
        f"ProductCode: '{PRODUCT_CODE}'",
        "AppsAndFeaturesEntries:",
        f"- {plain('DisplayName', ARP_DISPLAY_NAME)}",
        f"  {plain('Publisher', ARP_PUBLISHER)}",
        f"  ProductCode: '{PRODUCT_CODE}'",
        "InstallationMetadata:",
        f"  DefaultInstallLocation: '{INSTALL_LOCATION}'",
    ]
    if release_date:
        lines.append(f"ReleaseDate: {release_date}")
    lines += [
        "Installers:",
        "- Architecture: x64",
        f"  InstallerUrl: {installer_url}",
        f"  InstallerSha256: {sha256.upper()}",
        "ManifestType: installer",
        f"ManifestVersion: {SCHEMA}",
    ]
    return "\n".join(lines) + "\n"


def locale_manifest(version: str, text: dict, *, default: bool) -> str:
    kind = "defaultLocale" if default else "locale"
    lines = [
        header(kind),
        "",
        f"PackageIdentifier: {PACKAGE_ID}",
        f"PackageVersion: {version}",
        f"PackageLocale: {text['locale']}",
        f"Publisher: {PUBLISHER}",
        f"PublisherUrl: {PUBLISHER_URL}",
        f"PublisherSupportUrl: {SUPPORT_URL}",
        f"PrivacyUrl: {PRIVACY_URL}",
        plain("Author", text["author"]),
        plain("PackageName", text["package_name"]),
        f"PackageUrl: {PACKAGE_URL}",
        f"License: {LICENSE}",
        f"LicenseUrl: {LICENSE_URL}",
        f"Copyright: {COPYRIGHT}",
        plain("ShortDescription", text["short"]),
    ]
    lines += block("Description", text["description"])
    if default:
        lines.append("Moniker: madi")
    lines += yaml_list("Tags", text["tags"])
    lines += [
        "Documentations:",
        f"- {plain('DocumentLabel', text['doc_label'])}",
        f"  DocumentUrl: {DOC_URL}",
        f"ReleaseNotesUrl: https://github.com/{REPO}/releases/tag/v{version}",
        f"ManifestType: {kind}",
        f"ManifestVersion: {SCHEMA}",
    ]
    return "\n".join(lines) + "\n"


def build(version: str, sha256: str, release_date: str | None) -> dict[str, str]:
    return {
        f"{PACKAGE_ID}.yaml": version_manifest(version),
        f"{PACKAGE_ID}.installer.yaml": installer_manifest(version, sha256, release_date),
        f"{PACKAGE_ID}.locale.{EN['locale']}.yaml": locale_manifest(version, EN, default=True),
        f"{PACKAGE_ID}.locale.{KO['locale']}.yaml": locale_manifest(version, KO, default=False),
    }


def as_bytes(text: str) -> bytes:
    """CRLF · UTF-8, BOM 없음 — winget-pkgs의 `.editorconfig`."""
    return text.replace("\n", "\r\n").encode("utf-8")


def check_lengths(files: dict[str, str]) -> None:
    """스키마가 거는 한도 — 틀리면 winget validate가 아니라 여기서 멈춘다."""
    for text in (EN, KO):
        if not 3 <= len(text["short"]) <= 256:
            raise SystemExit(
                f"{text['locale']}의 ShortDescription이 3~256자를 벗어난다: {len(text['short'])}자"
            )
        if len(text["tags"]) > 16:
            raise SystemExit(f"{text['locale']}의 Tags가 16개를 넘는다: {len(text['tags'])}개")
    for name, body in files.items():
        for line in body.splitlines():
            if line.rstrip() != line:
                raise SystemExit(f"{name}에 줄 끝 빈칸이 있다: {line!r}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--version", help="판 번호. 없으면 Madi.Windows.csproj의 <Version>")
    parser.add_argument("--sha256", help="설치 파일의 SHA-256. 없으면 릴리스의 SHA256SUMS에서 읽는다")
    parser.add_argument(
        "--release-date", help="YYYY-MM-DD. 없으면 릴리스의 published_at. 'none'이면 넣지 않는다"
    )
    parser.add_argument("--out", help="낼 자리. 없으면 windows/winget/<판>")
    parser.add_argument(
        "--check", action="store_true", help="쓰지 않고, 이미 있는 파일과 같은지만 본다"
    )
    arguments = parser.parse_args()

    version = arguments.version or version_from_csproj()
    sha256 = arguments.sha256
    release_date = arguments.release_date
    if sha256 is None:
        sha256 = sha256_from_release(version)
    if release_date is None:
        release_date = release(version)["published_at"][:10]
    if release_date == "none":
        release_date = None
    if not re.fullmatch(r"[0-9a-f]{64}", sha256.lower()):
        raise SystemExit(f"SHA-256이 64자리 16진수가 아니다: {sha256}")
    if release_date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", release_date):
        raise SystemExit(f"날짜가 YYYY-MM-DD가 아니다: {release_date}")

    files = build(version, sha256, release_date)
    check_lengths(files)

    out = Path(arguments.out) if arguments.out else repo_root() / "windows" / "winget" / version
    if arguments.check:
        bad = 0
        for name, body in files.items():
            path = out / name
            if not path.exists():
                print(f"없다: {path}")
                bad += 1
                continue
            have = path.read_bytes()
            want = as_bytes(body)
            if have != want:
                bad += 1
                print(f"다르다: {path}")
                diff = difflib.unified_diff(
                    have.decode("utf-8", "replace").splitlines(),
                    want.decode("utf-8", "replace").splitlines(),
                    fromfile=f"{name} (저장소)",
                    tofile=f"{name} (스크립트)",
                    lineterm="",
                )
                for line in diff:
                    print(line)
        if bad:
            print(f"\n{bad}개가 스크립트의 결과와 다르다 — `make winget`을 돌려 다시 만든다.")
            return 1
        print(f"같다: {out} ({len(files)}개, 판 {version}, SHA-256 {sha256[:12]}…)")
        return 0

    out.mkdir(parents=True, exist_ok=True)
    for name, body in files.items():
        (out / name).write_bytes(as_bytes(body))
        print(f"썼다: {out / name}")
    print(
        f"\n판 {version} · SHA-256 {sha256}"
        + (f" · 릴리스 {release_date}" if release_date else "")
        + f"\nwinget-pkgs에서는 manifests/d/ddiiwoong/Madi/{version}/ 에 둔다."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
