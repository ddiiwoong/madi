// 글 안의 수식 `$…$` — 규칙(`src/core/inlinemath.ts`)의 사례 표를 그대로 옮긴 것. macOS판도 같은 표를 쓴다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { fullyParsed } from "./parsed.ts";
import { caretLines, previewMarks } from "../src/core/marks.ts";
import { codeSkips, inlineMathSpans, outsideMath, sourceMathSpans, stateMathSpans } from "../src/core/inlinemath.ts";
import { inlineHtml } from "../src/core/inline.ts";
import { visibleText } from "../src/core/copytext.ts";
import { markdownToHtml } from "../src/core/copyhtml.ts";

function stateOf(doc: string, caret = doc.length): EditorState {
  const state = EditorState.create({ doc, selection: EditorSelection.cursor(caret), extensions: markdown({ base: markdownLanguage }) });
  return fullyParsed(state);
}

/** 한 줄의 수식 원문들 — 백틱 코드는 글만 보고 찾는다(표 칸과 같은 길). */
function sources(line: string): string[] {
  return inlineMathSpans(line, codeSkips(line)).map((span) => span.source);
}

/** 문서 전체의 수식 원문들 — 구문 나무로(인라인 코드 · 코드 블록 · 앞머리 · HTML · 링크 주소를 가른다). 캐럿은 끝 줄. */
function docSources(doc: string): string[] {
  const state = stateOf(`${doc}\n\n끝`);
  return stateMathSpans(state, [{ from: 0, to: state.doc.length }], new Set()).map((span) => span.source);
}

// 사례 표 — 두 판(macOS · Windows)의 시험에 그대로 들어 있다. `windows/editor/test/inlinemath.test.ts`와
// macOS판의 같은 표가 어긋나면 한쪽이 규칙을 벗어난 것이다.
// `tree`를 달아 둔 사례는 구문 나무가 있어야 가른다 — 링크 주소(규칙 7)는 글만 보고는 알 수 없다.
const table: { input: string; math: string[]; tree?: true }[] = [
  { input: "$x^2$", math: ["x^2"] },
  { input: "$x$ 와 $y$", math: ["x", "y"] },
  { input: "가격은 $20이고 $30이다", math: [] },
  { input: "$20 and $30", math: [] },
  { input: "$a$1", math: [] },
  { input: "$a$b", math: ["a"] },
  { input: "$ x $", math: [] },
  { input: "$x", math: [] },
  { input: "\\$x$", math: [] },
  { input: "$a\\$b$", math: ["a\\$b"] },
  { input: "`$x$`", math: [] },
  { input: "$`a$b`$", math: ["a$b"] },
  { input: "$$", math: [] },
  { input: "# 식 $E=mc^2$", math: ["E=mc^2"] },
  { input: "| $x$ | y |", math: ["x"] },
  { input: "[$x$](https://a.b/$y$)", math: ["x"], tree: true },
];

test("인라인 수식 — 사례 표(한 줄 규칙)", () => {
  for (const { input, math, tree } of table) {
    if (tree) continue;
    assert.deepEqual(sources(input), math, `한 줄: ${JSON.stringify(input)}`);
  }
  // 나무가 가르는 사례 — 링크 주소를 '수식이 아닌 자리'로 건네면 한 줄 규칙도 같은 답을 낸다.
  assert.deepEqual(
    inlineMathSpans("[$x$](https://a.b/$y$)", [{ from: 6, to: 21, code: false }]).map((span) => span.source),
    ["x"],
  );
});

test("인라인 수식 — 사례 표(문서 · 구문 나무)", () => {
  for (const { input, math } of table) {
    // 표 한 줄만으로는 표가 되지 않는다(머리 · 구분 줄이 없다) — 글 줄로 읽히며 칸의 `$x$`가 수식이다.
    assert.deepEqual(docSources(input), math, `문서: ${JSON.stringify(input)}`);
  }
});

test("인라인 수식 — 줄을 넘지 않는다", () => {
  assert.deepEqual(docSources("$a\nb$"), []);
  assert.deepEqual(sources("$a"), []);
});

test("인라인 수식 — 표 칸 · 제목 · 목록 · 인용 · 링크 글 안에서는 수식이다", () => {
  assert.deepEqual(docSources([
    "# 제목 $a$",
    "",
    "- 목록 $b$",
    "",
    "> 인용 $c$",
    "",
    "[글 $d$](https://a.b)",
    "",
    "| 머리 $e$ | 값 |",
    "|---|---|",
    "| 칸 $f$ | 1 |",
  ].join("\n")), ["a", "b", "c", "d", "e", "f"]);
});

test("인라인 수식 — 코드 블록 · 앞머리 · HTML 태그 · 링크 주소 안에서는 수식이 아니다", () => {
  assert.deepEqual(docSources([
    "---",
    "title: $a$",
    "---",
    "",
    "```swift",
    "let x = \"$b$\"",
    "```",
    "",
    "    들여쓴 코드 $c$",
    "",
    "<span title=\"$d$\">글</span>",
    "",
    "[글](https://a.b/$e$ \"$f$\")",
  ].join("\n")), []);
});

test("인라인 수식 — 블록 수식(`$$` 줄 · ```` ```math ````)은 그대로 둔다", () => {
  assert.deepEqual(docSources(["$$", "\\int_0^1 x^2\\,dx", "$$"].join("\n")), []);
  assert.deepEqual(docSources("$$ x^2 $$"), []);
  assert.deepEqual(docSources(["```math", "e^{i\\pi} = -1", "```"].join("\n")), []);
});

test("인라인 수식 — 캐럿이 있는 줄은 원문 그대로(다른 인라인 표식과 같다)", () => {
  const doc = ["앞줄 $a$", "캐럿 줄 $b$", "뒷줄 $c$"].join("\n");
  const state = stateOf(doc, doc.indexOf("캐럿"));
  const spans = stateMathSpans(state, [{ from: 0, to: state.doc.length }], caretLines(state));
  assert.deepEqual(spans.map((span) => span.source), ["a", "c"]);
});

test("인라인 수식 — 자리는 여는 `$`부터 닫는 `$` 다음까지(원문 전체)", () => {
  const state = stateOf("곱은 $a \\times b$ 이다");
  const [span] = stateMathSpans(state, [{ from: 0, to: state.doc.length }], new Set());
  assert.ok(span);
  assert.equal(state.sliceDoc(span.from, span.to), "$a \\times b$");
  assert.equal(span.source, "a \\times b");
});

test("인라인 수식 — 수식 안의 `*`은 기울임이 아니다(구문 나무가 그렇게 읽어도 걷어 낸다)", () => {
  const doc = "곱 $a*b*c$ 와 **굵게**";
  const state = stateOf(doc, doc.length);
  const spans = stateMathSpans(state, [{ from: 0, to: state.doc.length }], new Set());
  assert.deepEqual(spans.map((span) => span.source), ["a*b*c"]);
  // 나무는 `*b*`를 기울임으로 읽는다 — 그 전제를 먼저 잰다. 그대로 두면 숨김 장식이 수식 위젯과 겹친다.
  const names: string[] = [];
  syntaxTree(state).iterate({ enter: (node) => void names.push(node.name) });
  assert.ok(names.includes("Emphasis"), "나무가 수식 안을 기울임으로 읽는다");
  // 라이브 프리뷰 · 보이는 대로 복사가 쓰는 답에는 그 꾸밈이 없다(`previewMarks`가 걷는다).
  const kept = previewMarks(state, [{ from: 0, to: state.doc.length }], new Set());
  assert.equal(kept.filter((mark) => mark.type === "inline" && mark.style === "emphasis").length, 0);
  assert.deepEqual(
    kept.filter((mark) => mark.type === "hide").map((mark) => state.sliceDoc(mark.from, mark.to)),
    ["**", "**"],
    "수식 밖의 표식은 그대로 숨는다",
  );
  assert.equal(kept.filter((mark) => mark.type === "inline" && mark.style === "strong").length, 1);
  // 걷는 규칙 자체 — 수식 안에 든 것만 뺀다.
  assert.equal(outsideMath(kept, spans).length, kept.length, "이미 걷힌 답을 다시 걷어도 그대로다");
});

test("인라인 수식 — 수식을 감싼 꾸밈(링크 글)은 남는다", () => {
  const doc = "[곱 $a*b$ 끝](https://a.b)";
  const state = stateOf(doc, doc.length);
  const spans = stateMathSpans(state, [{ from: 0, to: state.doc.length }], new Set());
  assert.deepEqual(spans.map((span) => span.source), ["a*b"]);
  const kept = previewMarks(state, [{ from: 0, to: state.doc.length }], new Set());
  assert.equal(kept.filter((mark) => mark.type === "inline" && mark.style === "link").length, 1);
});

test("인라인 수식 — 보이는 대로 복사는 원문 그대로", () => {
  for (const doc of ["식은 $x^2$ 이다", "곱 $a*b*c$ 끝", "글자 $a\\$b$ 끝", "코드 수식 $`a$b`$ 끝"]) {
    const state = stateOf(`${doc}\n`);
    assert.equal(visibleText(state, 0, doc.length), doc, doc);
  }
});

test("인라인 수식 — 복사한 HTML에도 원문 글 그대로", () => {
  assert.equal(markdownToHtml("곱 $a*b*c$ 끝"), "<p>곱 $a*b*c$ 끝</p>");
  assert.equal(markdownToHtml("글자 $a\\$b$ 끝"), "<p>글자 $a\\$b$ 끝</p>");
  // 수식 밖의 꾸밈은 그대로 서식으로.
  assert.equal(markdownToHtml("**굵게** $x^2$"), "<p><strong>굵게</strong> $x^2$</p>");
});

test("인라인 수식 — 표 칸의 HTML에는 KaTeX가 채울 자리와 원문", () => {
  const html = inlineHtml("칸 $a *b* c$ 끝", { lineBreaks: true, math: true });
  assert.equal(html, '칸 <span class="md-inline-math" data-state="pending" data-math="a *b* c">$a *b* c$</span> 끝');
  // 수식을 켜지 않으면(앞머리 값) 지금처럼 기울임으로 — 수식을 켜야 `*`이 수식의 글이 된다.
  assert.equal(inlineHtml("칸 $a *b* c$ 끝"), "칸 $a <em>b</em> c$ 끝");
  // 인라인 코드 안의 `$`는 수식이 아니다.
  assert.equal(inlineHtml("`$x$`", { math: true }), "<code>$x$</code>");
  // 칸 안의 `<br>`은 수식과 함께 써도 줄바꿈이다.
  assert.ok(inlineHtml("$a$<br>$b$", { lineBreaks: true, math: true }).includes("<br>"));
});

test("인라인 수식 — HTML의 수식 자리는 글을 이스케이프한다(문서는 남이 쓴 것일 수 있다)", () => {
  const html = inlineHtml('$x<"&>$', { math: true });
  assert.ok(!html.includes("<\""), html);
  assert.equal(html, '<span class="md-inline-math" data-state="pending" data-math="x&lt;&quot;&amp;&gt;">$x&lt;&quot;&amp;&gt;$</span>');
});

test("인라인 수식 — 상태 없이 읽는 길(클립보드 HTML)도 같은 자리를 본다", () => {
  const source = ["---", "title: $a$", "---", "", "글 $b$ 와 `$c$`"].join("\n");
  const tree = markdownLanguage.parser.parse(source);
  assert.deepEqual(sourceMathSpans(source, tree).map((span) => span.source), ["b"]);
});

// 확인 실행(`windows/Madi.Windows/Smoke.cs`의 `InlineMathDocument`)과 같은 바이트. 그 장면은 그려진 수식이 **일곱**이라고 단언한다 —
// 이 시험이 그 수를 못박는다(규칙이 바뀌어 수가 달라지면 여기가 먼저 빨개진다).
const smokeDocument = [
  "# 식 $E=mc^2$ 이야기",
  "",
  "아인슈타인은 $E=mc^2$ 이라 썼고, 오일러는 $e^{i\\pi} + 1 = 0$ 이라 썼다.",
  "",
  "- 적분 $\\int_0^1 x\\,dx$",
  "",
  "> 인용 안의 $\\alpha + \\beta$",
  "",
  "[링크 글의 $\\sqrt{2}$](https://github.com/ddiiwoong/madi/releases/$x$)",
  "",
  "| 이름 | 식 |",
  "|---|---|",
  "| 피타고라스 | $a^2 + b^2 = c^2$ |",
  "| 코드 | `$x$`는 코드다 |",
  "",
  "값은 $20이고 $30이다. 글자 `$`는 \\$100처럼 쓴다.",
  "",
  "```swift",
  "let 수식 = \"$x^2$\"",
  "```",
  "",
  "끝",
  "",
].join("\n");

test("인라인 수식 — 확인 실행 문서의 수식은 일곱(제목 · 글 둘 · 목록 · 인용 · 링크 글 · 표 칸)", () => {
  const state = stateOf(smokeDocument);
  const spans = stateMathSpans(state, [{ from: 0, to: state.doc.length }], new Set());
  assert.deepEqual(spans.map((span) => span.source), [
    "E=mc^2",
    "E=mc^2",
    "e^{i\\pi} + 1 = 0",
    "\\int_0^1 x\\,dx",
    "\\alpha + \\beta",
    "\\sqrt{2}",
    "a^2 + b^2 = c^2",
  ]);
  // 캐럿을 제목 줄에 두면 그 줄의 하나가 원문으로 — 확인 실행이 여섯을 센다.
  const onHeading = stateOf(smokeDocument, 3);
  assert.equal(stateMathSpans(onHeading, [{ from: 0, to: onHeading.doc.length }], caretLines(onHeading)).length, 6);
});

test("인라인 수식 — 백틱 다발은 같은 길이끼리 짝짓는다", () => {
  assert.deepEqual(codeSkips("`a` `b`"), [{ from: 0, to: 3, code: true }, { from: 4, to: 7, code: true }]);
  assert.deepEqual(codeSkips("``a`b``"), [{ from: 0, to: 7, code: true }]);
  assert.deepEqual(codeSkips("`열린 것"), []);
  assert.deepEqual(sources("``$x$``"), [], "두 겹 백틱 안도 코드다");
});
