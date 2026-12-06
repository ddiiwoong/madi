// 번역 계획 — macOS판 `Tests/MadiTests/MarkdownTranslationPlanTests.swift`와 `TranslationStructureTests.swift`의 사례를
// **같은 입력 · 같은 기대값으로** 옮겼다. 두 판의 약속이 갈리면 빨개진다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { AssemblyCountMismatch, makePlan, type Unit } from "../src/core/translation/plan.ts";

/** 자리표의 기본 꼴 — `{{0}}`. */
const open = "{{";
const close = "}}";
const token = (index: number) => `${open}${index}${close}`;

/** 이 타입의 전부인 불변식: 조각을 이으면 원문과 같고, 항등 번역이면 문서가 복원된다. */
function assertRoundTrips(text: string): void {
  const made = makePlan(text);
  assert.equal(made.source, text, "조각을 이은 결과가 원문과 다르다");
  assert.equal(made.assembled(made.translatableTexts), text, "항등 조립이 원문과 다르다");
}

test("불변식 — 한 문단", () => {
  assertRoundTrips("그냥 한 문단입니다.\n");
});

test("불변식 — 모든 것이 든 문서", () => {
  assertRoundTrips([
    "# 제목",
    "",
    "**굵게**와 *기울임*, `인라인 코드`, [링크](https://example.com), <https://auto.link>,",
    "![그림](./a.png) 그리고 ~~취소선~~.",
    "",
    "> 인용문",
    "",
    "- 목록",
    "- [x] 완료",
    "1. 번호",
    "",
    "```swift",
    'let code = "번역되지 않는다"',
    "```",
    "",
    "| 열 하나 | 열 둘 |",
    "| --- | ---: |",
    "| 값 하나 | 값 둘 |",
    "",
    "---",
    "",
    "마지막 문단.",
  ].join("\n"));
});

test("불변식 — CRLF · 끝의 빈 줄 · 빈 글", () => {
  assertRoundTrips("# 제목\r\n\r\n본문\r\n");
  assertRoundTrips("본문\n\n\n");
  assertRoundTrips("");
});

test("불변식 — setext 제목과 그 밑줄", () => {
  assertRoundTrips("제목\n===\n\n본문\n");
  assertRoundTrips("제목\n---\n\n본문\n");
});

test("불변식 — 참조 링크와 각주 정의", () => {
  assertRoundTrips("본문에 각주[^1]와 [참조 링크][ref]가 있다.\n\n[^1]: 각주의 글.\n[ref]: https://example.com\n");
});

// MARK: 문맥 — 이 설계의 이유

test("문장 하나는 번역기에 단위 하나로 간다", () => {
  // 마커마다 쪼개 넘겼을 때 "The main text is**Boldly**Wow…"가 나왔다(macOS판 실측).
  const made = makePlan("본문은 **굵게**와 `인라인 코드`, [문서 링크](https://example.com)를 포함합니다.\n");
  assert.equal(made.units.length, 1, `문장이 쪼개졌다: ${JSON.stringify(made.translatableTexts)}`);

  const unit = made.units[0]!;
  assert.equal(unit.text,
    `본문은 ${token(0)}굵게${token(1)}와 ${token(2)}, ${token(3)}문서 링크${token(4)}를 포함합니다.`);
  assert.deepEqual(unit.protectedSpans.map((span) => span.text),
    ["**", "**", "`인라인 코드`", "[", "](https://example.com)"]);
  assert.deepEqual(unit.protectedSpans.map((span) => span.role),
    ["opening", "closing", "standalone", "opening", "closing"]);
});

test("여는 구분자 뒤에 끼워 넣은 공백은 지운다", () => {
  // 실측된 결함: `[문서 링크]`가 `[ document links]`로 나왔다.
  const unit = makePlan("자세한 것은 [문서 링크](https://example.com)를 보세요\n").units[0]!;
  const out = unit.restored(unit.text.replace("문서 링크", " document links"));
  assert.ok(out.includes("[document links]"), `끼워 넣은 공백이 남았다: ${out}`);
});

test("닫는 구분자 뒤의 공백은 지키다", () => {
  // 두 번째로 실측된 결함: `**굵게**와`를 번역하면 영어는 `**bold** and`처럼 공백이 있어야 하는데, "원문에 공백이
  // 없었으니 지운다"는 규칙이 `**bold**and`를 만들었다. 닫는 구분자는 **앞**의 공백만 본다.
  const unit = makePlan("본문은 **굵게**와 함께\n").units[0]!;
  const out = unit.restored(unit.text.replace("굵게", "bold").replace("와 함께", " and together"));
  assert.ok(out.includes("**bold** and"), `닫는 구분자 뒤 공백이 지워졌다: ${out}`);
});

test("독립 구간의 공백은 건드리지 않는다", () => {
  const made = makePlan("값은 `code` 입니다\n");
  const unit = made.units[0]!;
  assert.deepEqual(unit.protectedSpans.map((span) => span.role), ["standalone"]);
  const out = unit.restored(unit.text.replace("값은", "The value is"));
  assert.ok(out.includes("`code` "), `독립 구간의 공백이 사라졌다: ${out}`);
});

test("번역기는 코드와 주소를 보지 않는다", () => {
  const texts = makePlan([
    "값은 `let x = 1`이고 [문서](https://example.com/ko/guide)를 보세요.",
    "",
    "```swift",
    'let secret = "코드"',
    "```",
  ].join("\n")).translatableTexts.join("");
  assert.ok(!texts.includes("let x = 1"));
  assert.ok(!texts.includes("example.com"));
  assert.ok(!texts.includes("let secret"));
});

// MARK: 무엇이 단위 밖에 남는가

test("코드 블록은 단위가 되지 않는다", () => {
  assert.deepEqual(makePlan("앞 문단\n\n```swift\nlet a = 1\n```\n\n뒤 문단\n").translatableTexts,
    ["앞 문단", "뒤 문단"]);
});

test("`$$` 수식 블록은 단위가 되지 않는다", () => {
  // 줄 판정으로는 문단이라, 그대로 두면 `\int_0^1 x\,dx`가 번역기로 간다.
  const source = "앞 문단\n\n$$\n\\int_0^1 x\\,dx = \\frac12\n$$\n\n$$ E = mc^2 $$\n\n```math\na^2\n```\n\n뒤 문단\n";
  assert.deepEqual(makePlan(source).translatableTexts, ["앞 문단", "뒤 문단"]);
  assertRoundTrips(source);
});

test("짝 없는 `$$`는 수식이 아니다 — 그 줄은 번역한다", () => {
  assert.deepEqual(makePlan("$$ 로 시작하는 문장\n\n다음 문단\n").translatableTexts,
    ["$$ 로 시작하는 문장", "다음 문단"]);
});

test("줄의 표시는 단위 밖에 남는다", () => {
  assert.deepEqual(makePlan("## 검색 기능\n").translatableTexts, ["검색 기능"]);
  assert.deepEqual(makePlan("- 항목 하나\n").translatableTexts, ["항목 하나"]);
  assert.deepEqual(makePlan("- [x] 완료된 항목\n").translatableTexts, ["완료된 항목"]);
  assert.deepEqual(makePlan("> 인용문\n").translatableTexts, ["인용문"]);
  assert.deepEqual(makePlan("3. 세 번째\n").translatableTexts, ["세 번째"]);
});

test("수평선과 표 구분선은 글자 그대로다", () => {
  assert.equal(makePlan("---\n").units.length, 0);
  assert.equal(makePlan("| --- | ---: |\n").units.length, 0);
});

test("각주 정의의 머리는 남고 각주 글만 번역된다", () => {
  assert.deepEqual(makePlan("[^1]: 각주의 글이다.\n").translatableTexts, ["각주의 글이다."]);
});

test("링크 정의 줄은 라벨도 주소도 번역하지 않는다", () => {
  assert.equal(makePlan("[ref]: https://example.com \"제목\"\n").units.length, 0);
});

test("표의 한 행은 단위 하나 — 칸끼리 문맥이 된다", () => {
  const made = makePlan("| 열 하나 | 열 둘 |\n");
  assert.equal(made.units.length, 1, "행이 여러 단위로 쪼개졌다");
  const unit = made.units[0]!;
  assert.equal(unit.protectedSpans.length, 3, "막대 셋이 지켜지지 않았다");
  assert.deepEqual(unit.protectedSpans.map((span) => span.text), ["|", "|", "|"]);
  const sent = made.translatableTexts[0]!;
  assert.ok(sent.includes("열 하나"), sent);
  assert.ok(sent.includes("열 둘"), sent);
});

test("칸 경계는 글을 섞는 번역기에도 남는다", () => {
  const unit = makePlan("| 가 | 나 | 다 |\n").units[0]!;
  const translated = unit.text.replace("가", "one").replace("나", "two").replace("다", "three");
  const restored = unit.restored(translated);
  assert.equal([...restored].filter((char) => char === "|").length, 4, `막대 수가 달라졌다: ${restored}`);
  assert.ok(restored.includes("| one |"), restored);
  assert.ok(restored.includes("| three |"), restored);
});

test("인라인 코드 안의 막대는 칸 경계가 아니다", () => {
  const unit = makePlan("| `a|b` | 다 |\n").units[0]!;
  assert.ok(unit.protectedSpans.some((span) => span.text === "`a|b`"),
    `인라인 코드가 지켜지지 않았다: ${JSON.stringify(unit.protectedSpans.map((span) => span.text))}`);
});

test("표도 원문으로 되돌아온다", () => {
  assertRoundTrips("| 열 하나 | 열 둘 |\n| --- | --- |\n| 가 | 나 |\n");
  assertRoundTrips("| **굵게** | `코드` | [링크](https://a.b) |\n| --- | --- | --- |\n");
  assertRoundTrips("| a   | b     |\n| --- | ----- |\n| 1   | 2     |\n");
});

test("자동 링크뿐인 줄은 번역하지 않는다", () => {
  assert.equal(makePlan("<https://example.com/path>\n").units.length, 0);
});

test("공백뿐인 자리는 단위가 아니다", () => {
  assert.equal(makePlan("\n\n   \n\n").units.length, 0);
});

// MARK: 조립

test("조립은 자리표를 되돌린다", () => {
  const made = makePlan("본문은 **굵게**를 포함합니다.\n");
  assert.equal(made.assembled([`The body contains ${token(0)}bold${token(1)}.`]),
    "The body contains **bold**.\n");
});

test("번역기가 잃은 자리표는 끝에 붙고 사라지지 않는다", () => {
  const made = makePlan("값은 `code`입니다\n");
  assert.equal(made.units.length, 1);
  const out = made.assembled(["The value is"]);
  assert.ok(out.includes("`code`"), `잃은 보호 구간이 사라졌다: ${out}`);
});

test("조립은 개수가 틀리면 막는다", () => {
  const made = makePlan("## 제목\n");
  assert.throws(() => made.assembled(["a", "b"]), (error: unknown) => {
    assert.ok(error instanceof AssemblyCountMismatch);
    assert.equal(error.expected, 1);
    assert.equal(error.got, 2);
    return true;
  });
});

// MARK: 블록 구조 — macOS판 `TranslationStructureTests`

/** 번역기를 흉내 낸다: 자리표는 그대로 두고, 앞뒤 공백은 **버린다**(실제 Apple 번역이 그렇게 했다). */
function trimmingTranslator(text: string): string {
  return text.trim().replace("이어지는 줄", "continued line").replace("첫 줄", "first line");
}

test("들여쓴 이어지는 줄은 들여쓰기 없이 넘어간다", () => {
  assert.deepEqual(makePlan("1. 첫 줄\n   이어지는 줄\n").translatableTexts, ["첫 줄", "이어지는 줄"]);
});

test("앞 공백을 버리는 번역기에도 목록 안에 남는다", () => {
  const source = "1. 첫 줄\n   이어지는 줄\n2. 둘째\n\n문단.\n";
  const made = makePlan(source);
  assert.equal(made.assembled(made.translatableTexts.map(trimmingTranslator)),
    "1. first line\n   continued line\n2. 둘째\n\n문단.\n");
});

test("뒤 공백 둘(하드 줄바꿈)은 단위 밖에 남는다", () => {
  const made = makePlan("첫 줄  \n이어지는 줄\n");
  assert.deepEqual(made.translatableTexts, ["첫 줄", "이어지는 줄"]);
  assert.equal(made.assembled(made.translatableTexts.map(trimmingTranslator)), "first line  \ncontinued line\n");
});

test("공백을 버려도 왕복이 깨지지 않는다", () => {
  for (const text of ["  들여쓴 문단\n", "- 항목  \n    더 들여쓴 줄\n", "> 인용  \n", "   \n"]) {
    assertRoundTrips(text);
  }
});

function rowUnit(row: string): Unit {
  const made = makePlan(row);
  assert.equal(made.units.length, 1, "전제: 행 하나가 단위 하나");
  return made.units[0]!;
}

test("구분자만 칸 구분자로 표시된다", () => {
  const unit = rowUnit("| **가** | 나 |\n");
  assert.deepEqual(unit.protectedSpans.map((span) => span.text), ["|", "**", "**", "|", "|"]);
  assert.deepEqual(unit.protectedSpans.map((span) => span.isCellSeparator), [true, false, false, true, true]);
});

test("건드리지 않은 행은 구조를 지킨다", () => {
  const unit = rowUnit("| **가** | 나 |\n");
  assert.ok(unit.keepsStructure(unit.text));
});

test("인라인 자리표가 다른 칸으로 옮겨가면 구조가 깨진다", () => {
  // 실측 1: 닫는 `**`가 마지막 `|` 뒤로 갔다 → 칸이 하나 늘었다.
  const unit = rowUnit("| **가** | 나 |\n");
  assert.equal(unit.keepsStructure(`${token(0)} ${token(1)}A ${token(3)} B ${token(4)}${token(2)}`), false);
});

test("구분자가 복제되거나 순서가 바뀌면 구조가 깨진다", () => {
  // 실측 2: 구분자 하나가 두 번 나와 `|`가 다섯 개가 됐다.
  const unit = rowUnit("| 가 | 나 | 다 |\n");
  assert.equal(unit.keepsStructure(`${token(0)} A ${token(1)} B ${token(2)} word ${token(2)} C ${token(3)}`), false);
  assert.equal(unit.keepsStructure(`${token(0)} A ${token(2)} B ${token(1)} C ${token(3)}`), false);
});

test("빠진 자리표도 구조를 깨뜨린다 — 행 끝에 붙어 칸을 만든다", () => {
  const unit = rowUnit("| `코드` | 나 |\n");
  assert.equal(unit.keepsStructure(`${token(0)} A ${token(2)} B ${token(3)}`), false);
});

test("양 끝 막대 바깥의 글은 구조를 깨뜨린다", () => {
  const unit = rowUnit("| 가 | 나 |\n");
  assert.equal(unit.keepsStructure(`The ${token(0)} A ${token(1)} B ${token(2)}`), false);
  assert.equal(unit.keepsStructure(`${token(0)} A ${token(1)} B ${token(2)} here`), false);
  assert.equal(unit.keepsStructure(` ${token(0)} A ${token(1)} B ${token(2)} `), true);
});

test("한 칸 안에서 순서가 바뀌는 것은 괜찮다", () => {
  const unit = rowUnit("| `a` 와 `b` | 나 |\n");
  assert.equal(unit.keepsStructure(`${token(0)} ${token(2)} and ${token(1)} ${token(3)} B ${token(4)}`), true);
});

test("표가 아닌 단위는 늘 구조를 지킨다", () => {
  const unit = makePlan("**가** 나\n").units[0]!;
  assert.equal(unit.cellFallback, null);
  assert.equal(unit.keepsStructure("anything"), true);
});

test("칸 단위 대비 계획은 행을 칸으로 나눈다", () => {
  const unit = rowUnit("|  가 | **나** |\n");
  assert.ok(unit.cellFallback !== null);
  assert.deepEqual(unit.cellFallback.translatableTexts, ["가", `${token(0)}나${token(1)}`]);
  assert.equal(unit.cellFallback.source, "|  가 | **나** |");
});

// MARK: 강조 안의 코드, 비어 버린 강조 — macOS판 `TranslationTokenRepairTests`의 사례

test("강조 안에 인라인 코드가 있어도 강조가 지켜진다", () => {
  // 저장소 설계 문서에서 실제로 잃은 것: 코드가 먼저 자리를 차지해 강조가 통째로 빠졌고, `**`가 번역기에 지워졌다.
  const unit = makePlan("**문서 레벨 `NSUndoManager` 하나**에 등록한다.\n").units[0]!;
  assert.deepEqual(unit.protectedSpans.map((span) => span.text), ["**", "`NSUndoManager`", "**"]);
  assert.deepEqual(unit.protectedSpans.map((span) => span.role), ["opening", "standalone", "closing"]);
  assert.equal(unit.text, `${token(0)}문서 레벨 ${token(1)} 하나${token(2)}에 등록한다.`);
});

test("감싼 글이 밖으로 빠진 짝은 온전하지 않다", () => {
  // 실측: `**서로를 가린다**`가 `cover each other with ****`가 됐다 — 자리표는 다 있지만 글이 빠졌다.
  const unit = makePlan("가드가 둘이고 **서로를 가린다**.\n").units[0]!;
  assert.equal(unit.isIntact(`two guards cover each other with ${token(0)}${token(1)}.`), false);
  assert.equal(unit.isIntact(`two guards ${token(0)}  ${token(1)} cover each other.`), false, "공백만 남아도 비었다");
  assert.equal(unit.isIntact(`two guards ${token(0)}cover each other${token(1)}.`), true);
  const empty = makePlan("빈 링크 [](https://example.com)는 그대로.\n").units[0]!;
  assert.equal(empty.isIntact(`An empty link ${token(0)} stays.`), true, "원래 비었던 것은 비어도 된다");
});

test("글 안의 수식은 통째로 지켜진다", () => {
  const unit = makePlan("공식은 $x^2 + y^2$ 입니다.\n").units[0]!;
  assert.deepEqual(unit.protectedSpans.map((span) => span.text), ["$x^2 + y^2$"]);
  assert.deepEqual(unit.protectedSpans.map((span) => span.role), ["standalone"]);
});
