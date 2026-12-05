#!/usr/bin/env python3
"""`make-manifests.py`가 거는 규칙이 실제로 잡는지 — 결함을 하나씩 되살려 본다.

기준선(아무것도 망가뜨리지 않은 것)이 초록인지도 같이 본다. 기준선이 없으면 뼈대가 고장났을 때
모든 변형이 '잡혔다'로 보인다.

    python3 windows/winget/test-make-manifests.py

네트워크를 쓰지 않는다 — 해시 · 날짜를 손으로 넣는다.
"""

from __future__ import annotations

import importlib.util
import io
import re
import sys
import tempfile
from contextlib import redirect_stdout
from pathlib import Path

for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SHA = "981c6aa5fa613596bf862822ceb31d938d2404c7fa4db490ed3f2f819cd34926"
DATE = "2026-12-03"
VERSION = "0.1.6"


def load():
    """매번 새로 읽는다 — 변형이 표를 고치므로 모듈을 공유하면 안 된다."""
    spec = importlib.util.spec_from_file_location("mm", HERE / "make-manifests.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def generate(mutate=None) -> tuple[int, str]:
    """매니페스트 네 개를 만든다. 끝 코드와 찍힌 글을 돌려준다."""
    module = load()
    if mutate:
        mutate(module)
    out = io.StringIO()
    try:
        with redirect_stdout(out):
            files = module.build(VERSION, SHA, DATE)
            module.check_lengths(files)
            for name, body in files.items():
                module.as_bytes(body)
            # YAML로 읽히는지도 본다 — 표준 라이브러리만으로 보는 거친 검사:
            # 값 줄에 따옴표 없는 `: `가 있으면 YAML이 그 줄을 맵으로 읽는다.
            for name, body in files.items():
                for line in body.splitlines():
                    if line.startswith("#") or line.startswith("  "):
                        continue
                    key, _, value = line.partition(": ")
                    if value and ": " in value and not value.startswith("'"):
                        raise SystemExit(f"{name}: {line}")
    except SystemExit as stop:
        return 1, f"{out.getvalue()}{stop}"
    return 0, out.getvalue()


# ---- 되살릴 결함 --------------------------------------------------------------
# 각 변형은 (이름, 표를 망가뜨리는 함수)다. 전부 끝 코드가 0이 아니어야 한다.


def colon_in_short_description(module):
    module.EN["short"] = "A Markdown editor: you edit the rendered document itself."


def colon_in_tag(module):
    module.EN["tags"] = list(module.EN["tags"]) + ["note: markdown"]


def trailing_space_in_description(module):
    module.KO["description"] = "마디는 마크다운 편집기입니다. \n두 줄입니다."


def blank_line_in_description(module):
    module.EN["description"] = "첫 줄입니다.\n\n셋째 줄입니다."


def short_description_too_long(module):
    module.KO["short"] = "가" * 257


def too_many_tags(module):
    module.EN["tags"] = [f"tag-{n}" for n in range(17)]


def hash_in_package_name(module):
    module.KO["package_name"] = "마디 #1"


def yaml_marker_first(module):
    module.EN["author"] = "@jinwoong"


MUTATIONS = [
    ("ShortDescription에 ': '", colon_in_short_description),
    ("태그에 ': '", colon_in_tag),
    ("Description 줄 끝 빈칸", trailing_space_in_description),
    ("Description 빈 줄", blank_line_in_description),
    ("ShortDescription 257자", short_description_too_long),
    ("태그 17개", too_many_tags),
    ("PackageName에 ' #'", hash_in_package_name),
    ("Author가 YAML 기호로 시작", yaml_marker_first),
]


def check_mode_catches_edit() -> bool:
    """`--check`가 손으로 고친 파일을 잡는지. 손대지 않은 파일에는 초록이어야 한다."""
    module = load()
    files = module.build(VERSION, SHA, DATE)
    with tempfile.TemporaryDirectory() as temporary:
        out = Path(temporary)
        for name, body in files.items():
            (out / name).write_bytes(module.as_bytes(body))
        import subprocess

        def check() -> int:
            done = subprocess.run(
                [
                    sys.executable,
                    str(HERE / "make-manifests.py"),
                    "--version",
                    VERSION,
                    "--sha256",
                    SHA,
                    "--release-date",
                    DATE,
                    "--out",
                    str(out),
                    "--check",
                ],
                capture_output=True,
                text=True,
            )
            return done.returncode

        clean = check()
        target = out / f"{module.PACKAGE_ID}.installer.yaml"
        edited = target.read_bytes().replace(b"Scope: user", b"Scope: machine")
        target.write_bytes(edited)
        dirty = check()
    print(f"  --check 손대지 않은 파일 → 끝 코드 {clean} (0이어야 한다)")
    print(f"  --check 손으로 고친 파일 → 끝 코드 {dirty} (0이 아니어야 한다)")
    return clean == 0 and dirty != 0


def main() -> int:
    failures = 0

    print("기준선 — 망가뜨리지 않은 표")
    code, output = generate()
    if code != 0:
        failures += 1
        print(f"  X 기준선이 빨갛다: {output.strip()}")
    else:
        print("  OK 네 매니페스트가 만들어졌다")

    print("\n판별 매니페스트가 저장소의 것과 같은지")
    module = load()
    files = module.build(VERSION, SHA, DATE)
    stored = ROOT / "windows" / "winget" / VERSION
    different = [
        name
        for name, body in files.items()
        if not (stored / name).exists() or (stored / name).read_bytes() != module.as_bytes(body)
    ]
    if different:
        failures += len(different)
        for name in different:
            print(f"  X {stored / name}가 스크립트의 결과와 다르다")
    else:
        print(f"  OK {len(files)}개가 같다 ({stored})")

    print("\n망가뜨려 보기 — 하나씩 되살린다")
    for label, mutate in MUTATIONS:
        code, output = generate(mutate)
        first = next((line for line in output.strip().splitlines() if line), "")
        if code == 0:
            failures += 1
            print(f"  X 못 잡았다 — {label}")
        else:
            print(f"  OK 잡았다 — {label}: {first[:90]}")

    print("\n--check")
    if not check_mode_catches_edit():
        failures += 1
        print("  X --check가 손으로 고친 파일을 잡지 못했다")

    print()
    if failures:
        print(f"실패 {failures}개")
        return 1
    print(f"모두 지났다 — 변형 {len(MUTATIONS)}개 + 기준선 + --check")
    return 0


if __name__ == "__main__":
    sys.exit(main())
