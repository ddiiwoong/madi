import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { codeToHtml, markdownToHtml, rangesToHtml } from "../src/core/copyhtml.ts";
import { visibleText } from "../src/core/copytext.ts";
import { htmlToMarkdown } from "../src/core/richpaste.ts";
import { copiedContent } from "../src/editor/copy.ts";
import { parseHtml } from "./html.ts";
import { fullyParsed } from "./parsed.ts";

const body = (markdownText: string) => markdownToHtml(markdownText);

const mono = "font-family:Consolas,'Cascadia Mono','D2Coding',monospace";
const cell = "border:1px solid #c8c8c8;padding:4px 8px";

test("서식 복사 — 글 안의 서식: 굵게 · 기울임 · 취소선 · 코드 · 링크 · 자동 링크 · 이스케이프 · 줄바꿈", () => {
  assert.equal(body("앞 **굵게** *기울* ~~취소~~ `a<b` [링크](https://a.kr \"제목\") <https://b.kr> www.c.kr \\* &amp; 끝  \n둘째\n셋째"),
    `<p>앞 <strong>굵게</strong> <em>기울</em> <del>취소</del> <code style="${mono}">a&lt;b</code> <a href="https://a.kr">링크</a> `
    + `<a href="https://b.kr">https://b.kr</a> <a href="https://www.c.kr">www.c.kr</a> * &amp; 끝<br>둘째<br>셋째</p>`);
  assert.equal(body("***둘 다*** 와 **[굵은 링크](https://a.kr)**"),
    `<p><em><strong>둘 다</strong></em> 와 <strong><a href="https://a.kr">굵은 링크</a></strong></p>`);
});

test("서식 복사 — 블록: 제목 · 목록(하위 · 번호 시작 · 할 일) · 인용 · 알림 · 구분선", () => {
  assert.equal(body("# 하나\n\n제목 둘\n---\n\n### 셋"), "<h1>하나</h1><h2>제목 둘</h2><h3>셋</h3>");
  assert.equal(body("- 하나\n  - 둘\n- [x] 됨\n- [ ] 안 됨\n\n3. 셋\n4. 넷"),
    "<ul><li>하나<ul><li>둘</li></ul></li><li>☑ 됨</li><li>☐ 안 됨</li></ul><ol start=\"3\"><li>셋</li><li>넷</li></ol>");
  assert.equal(body("- 첫 문단\n\n  둘째 문단"), "<ul><li><p>첫 문단</p><p>둘째 문단</p></li></ul>");
  assert.equal(body("> 인용 **굵게**\n> 둘째\n\n---\n\n> [!WARNING]\n> 조심"),
    "<blockquote><p>인용 <strong>굵게</strong><br>둘째</p></blockquote><hr>"
    + "<blockquote><p><strong>Warning</strong></p><p>조심</p></blockquote>");
});

test("서식 복사 — 코드 블록: 언어 · 인용 안 · 목록 안 · 들여 쓴 코드 — 글은 쓴 그대로(이스케이프만)", () => {
  assert.equal(body("```js\nif (a < b) {\n  go()\n}\n```"),
    `<pre style="${mono}"><code class="language-js">if (a &lt; b) {\n  go()\n}</code></pre>`);
  assert.equal(body("> ```\n> 인용 안\n>   들여씀\n> ```"), `<blockquote><pre style="${mono}"><code>인용 안\n  들여씀</code></pre></blockquote>`);
  assert.equal(body("- 목록\n  ```sh\n  ls\n    -la\n  ```"), `<ul><li>목록<pre style="${mono}"><code class="language-sh">ls\n  -la</code></pre></li></ul>`);
  assert.equal(body("    들여 쓴\n      코드"), `<pre style="${mono}"><code>들여 쓴\n  코드</code></pre>`);
  assert.equal(codeToHtml("a < b\r\nc"), `<pre style="${mono}"><code>a &lt; b\nc</code></pre>`);
});

test("서식 복사 — 표: 머리 · 맞춤 · 빈 칸 · 칸 안의 서식과 `\\|`", () => {
  assert.equal(body("| 이름 | 수 | 비고 |\n| :--- | ---: | :---: |\n| **a** | 1 | x \\| y |\n| b |"),
    `<table style="border-collapse:collapse"><thead><tr><th style="${cell};text-align:left">이름</th><th style="${cell};text-align:right">수</th>`
    + `<th style="${cell};text-align:center">비고</th></tr></thead><tbody><tr><td style="${cell};text-align:left"><strong>a</strong></td>`
    + `<td style="${cell};text-align:right">1</td><td style="${cell};text-align:center">x | y</td></tr><tr><td style="${cell};text-align:left">b</td>`
    + `<td style="${cell};text-align:right"></td><td style="${cell};text-align:center"></td></tr></tbody></table>`);
  // 칸 안의 `<br>`은 줄바꿈(화면과 같다), 코드 안의 것은 글.
  assert.equal(body("| a |\n|---|\n| 한 줄<br>두 줄 `<br>` |"),
    `<table style="border-collapse:collapse"><thead><tr><th style="${cell}">a</th></tr></thead><tbody><tr><td style="${cell}">`
    + `한 줄<br>두 줄 <code style="${mono}">&lt;br&gt;</code></td></tr></tbody></table>`);
});

test("서식 복사 — 안전: 문서의 HTML은 글로, 스크립트 · data 주소는 링크가 아니다, 그림은 웹 주소만", () => {
  const html = markdownToHtml("<script>alert(1)</script>\n\n본문 <b onclick=x>굵게</b> [누름](javascript:alert(1)) [데이터](data:text/html,x) "
    + "![웹](https://x.kr/a.png \"t\") ![로컬](그림/a.png) ![\"따옴표\"](https://x.kr/\"><b>)");
  // 태그 · 속성은 글로만 나온다(`&lt;b onclick=x&gt;`), 주소 안의 따옴표도 속성을 끝내지 못한다.
  assert.doesNotMatch(html, /<script|<b[ >]|href="(?:javascript|data):/);
  assert.match(html, /<img src="https:\/\/x\.kr\/&quot;&gt;&lt;b" alt="&quot;따옴표&quot;">/);
  assert.match(html, /<p>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/p>/);
  assert.match(html, /본문 &lt;b onclick=x&gt;굵게&lt;\/b&gt; 누름 데이터 <img src="https:\/\/x\.kr\/a\.png" alt="웹"> 로컬 /);
  // 그냥 글 속의 `<` · `&` · `"`도.
  assert.equal(body("1 < 2 & 3 > 0 \"따옴표\" <x"), "<p>1 &lt; 2 &amp; 3 &gt; 0 &quot;따옴표&quot; &lt;x</p>");
  // 문법이 링크로 읽어도 주소가 없으면(`[글]` · 정의 없는 참조) 쓴 그대로.
  assert.equal(body("[그냥] 과 [참조][r]"), "<p>[그냥] 과 [참조][r]</p>");
});

test("서식 복사 — 앞머리는 내지 않는다, 빈 것은 빈 HTML", () => {
  assert.equal(body("---\ntitle: 글\ntags: [a]\n---\n# 본문"), "<h1>본문</h1>");
  assert.equal(markdownToHtml("---\ntitle: 글\n---\n"), "");
  assert.equal(markdownToHtml("  \n\n"), "");
  // 닫지 않은 `---`는 앞머리가 아니다 — 구분선.
  assert.equal(body("---\n본문"), "<hr><p>본문</p>");
});

test("서식 복사 → 서식 붙여넣기 — 마디가 둔 HTML을 다시 마크다운으로 옮기면 쓴 그대로(다른 앱을 거쳐 돌아와도)", () => {
  const source = [
    "# 제목",
    "",
    "앞 **굵게** *기울임* ~~취소~~ `코드` [링크](https://a.kr/) 끝",
    "",
    "- 하나",
    "  - 둘",
    "- [x] 됨",
    "- [ ] 안 됨",
    "",
    "3. 셋",
    "4. 넷",
    "",
    "> 인용 **굵게**",
    "",
    "```js",
    "let a = 1 < 2",
    "```",
    "",
    "| 이름 | 수 |",
    "| :--- | ---: |",
    "| a | 1 |",
    "| 한 줄<br>두 줄 | **굵게<br>이어서** |",
    "",
    "---",
    "",
    "마지막",
  ].join("\n");
  assert.equal(htmlToMarkdown(parseHtml(markdownToHtml(source))), source);
});

function stateOf(doc: string, from: number, to = from): EditorState {
  return fullyParsed(EditorState.create({
    doc, selection: EditorSelection.range(from, to), extensions: [markdown({ base: markdownLanguage }), EditorState.allowMultipleSelections.of(true)],
  }));
}

test("보이는 대로 복사 — 클립보드에 둘 것: 보이는 글(숨긴 표식 없이)과 HTML, 코드 블록 안이면 고정폭 한 덩이, 고른 것이 없으면 CodeMirror에", () => {
  const doc = "앞 **굵게** 뒤\n\n```py\nprint(\"**굵게 아님**\")\n```\n";
  const bold = doc.indexOf("**굵게**");
  assert.deepEqual(copiedContent(stateOf(doc, bold, bold + 6)), { text: "굵게", html: "<p><strong>굵게</strong></p>" });
  // 표식 안쪽만 골라도(화면에서 글자만 끌면 그렇다) 굵게다.
  assert.deepEqual(copiedContent(stateOf(doc, bold + 2, bold + 4)), { text: "굵게", html: "<p><strong>굵게</strong></p>" });
  const inCode = doc.indexOf("print");
  const content = copiedContent(stateOf(doc, inCode, inCode + "print(\"**굵게 아님**\")".length));
  assert.equal(content?.text, "print(\"**굵게 아님**\")");
  assert.equal(content?.html, codeToHtml("print(\"**굵게 아님**\")"));
  // 펜스 줄까지 고르면 코드 블록 째 — 글에서 울타리 줄은 빠지고, HTML은 코드 블록.
  const whole = copiedContent(stateOf(doc, doc.indexOf("```py"), doc.length))!;
  assert.equal(whole.text, "print(\"**굵게 아님**\")\n");
  assert.match(whole.html, /^<pre style="[^"]*"><code class="language-py">print\(&quot;\*\*굵게 아님\*\*&quot;\)<\/code><\/pre>$/);
  assert.equal(copiedContent(stateOf(doc, 3)), null);
  // 여러 곳을 골랐으면 줄 끝으로 잇는다 — 줄 끝은 문서의 것.
  const multi = fullyParsed(EditorState.create({
    doc: "가\r\n**나**\r\n다", selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(2, 7)]),
    extensions: [markdown({ base: markdownLanguage }), EditorState.allowMultipleSelections.of(true), EditorState.lineSeparator.of("\r\n")],
  }));
  assert.deepEqual(copiedContent(multi), { text: "가\r\n나", html: "<p>가</p><p><strong>나</strong></p>" });
});

/** 문서 전체가 고른 자리일 때 보이는 글. */
const visible = (doc: string) => visibleText(stateOf(doc, 0, doc.length), 0, doc.length);

test("보이는 글 — 제목 · 굵게 · 기울임 · 취소선 · 코드 · 링크 · 인용의 표식은 빠지고 글만", () => {
  assert.equal(visible("# 제목 하나\n\n## 둘 ##\n\n앞 **굵게** *기울* ~~취소~~ `코드` [링크](https://a.kr \"t\") <https://b.kr> 끝\n\n> 인용 **굵게**\n> 둘째"),
    "제목 하나\n\n둘\n\n앞 굵게 기울 취소 코드 링크 https://b.kr 끝\n\n인용 굵게\n둘째");
  // 이스케이프의 `\`, 줄바꿈 표시(끝의 두 칸 · `\`), 글자 참조.
  assert.equal(visible("별 \\* 하나  \n둘째\\\n셋째 &amp; &#44032; &copy"), "별 * 하나\n둘째\n셋째 & 가 &copy");
});

test("보이는 글 — 목록은 • · 번호 그대로, 할 일은 ☐ · ☑, 알림은 제목, 구분선은 빈 줄", () => {
  assert.equal(visible("- 하나\n  - 둘\n- [x] 됨\n- [ ] 안 됨\n\n3. 셋\n4. 넷"), "• 하나\n  • 둘\n☑ 됨\n☐ 안 됨\n\n3. 셋\n4. 넷");
  assert.equal(visible("> [!WARNING]\n> 조심\n\n---\n\n끝"), "Warning\n조심\n\n\n\n끝");
});

test("보이는 글 — 코드 블록은 울타리 줄 없이 코드만, 표는 탭과 줄, 그림은 설명 글, 수식 · 다이어그램은 원문, 앞머리는 없다", () => {
  assert.equal(visible("앞\n\n```js\nlet a = `b` ** 2\n```\n\n뒤"), "앞\n\nlet a = `b` ** 2\n\n뒤");
  assert.equal(visible("| 이름 | **수** |\n| :--- | ---: |\n| a \\| b | 1 |\n\n끝"), "이름\t수\na | b\t1\n\n끝");
  // 칸 안의 `<br>`은 화면에서 줄바꿈 — 글로는 빈칸 하나(줄바꿈이면 탭으로 나눈 행이 끊긴다). 굵게 안의 것도, 코드 안의 `<br>`은 글.
  assert.equal(visible("| 항목 | 내용 |\n|---|---|\n| 첫째 | 한 줄<br>두 줄 |\n| 둘 | **하나<br/>둘** `<br>` |"),
    "항목\t내용\n첫째\t한 줄 두 줄\n둘\t하나 둘 <br>");
  assert.equal(visible("![고양이](a.png)\n\n글 안 ![작은](b.png) 그림"), "고양이\n\n글 안 작은 그림");
  assert.equal(visible("$$\nx^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```"), "x^2\n\ngraph TD; A-->B");
  assert.equal(visible("---\ntitle: 글\n---\n본문 **굵게**"), "본문 굵게");
});

test("보이는 글 · HTML — 고른 자리가 서식 · 표 · 목록의 한가운데서 시작하고 끝나도", () => {
  const doc = "# 큰 제목\n\n앞 글자 **굵은 글자** 그리고 *기울임* 끝\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n\n- 하나\n- [x] 둘";
  const state = stateOf(doc, 0);
  const part = (from: number, to: number) => ({ text: visibleText(state, from, to), html: rangesToHtml(doc, [{ from, to }]) });
  // "글자 그리고 *기울" — 굵게의 가운데에서 기울임의 가운데까지.
  const from = doc.indexOf("글자**") ;
  const to = doc.indexOf("임*");
  assert.deepEqual(part(from, to), { text: "글자 그리고 기울", html: "<p><strong>글자</strong> 그리고 <em>기울</em></p>" });
  // 제목의 표식만 건드린 자리 · 제목 글의 가운데.
  assert.deepEqual(part(0, 2), { text: "", html: "" });
  assert.deepEqual(part(2, 4), { text: "큰 ", html: "<h1>큰</h1>" });
  // 표의 둘째 행 가운데부터 — 걸친 줄만, 머리는 없이. 고르지 않은 칸은 빈 칸(열이 어긋나지 않게).
  const row = doc.indexOf("| 2 |");
  assert.deepEqual(part(row, doc.indexOf("| 4 |") + 3), {
    text: "\t2\n3\t4",
    html: "<table style=\"border-collapse:collapse\"><tbody><tr><td style=\"border:1px solid #c8c8c8;padding:4px 8px\"></td>"
      + "<td style=\"border:1px solid #c8c8c8;padding:4px 8px\">2</td></tr><tr><td style=\"border:1px solid #c8c8c8;padding:4px 8px\">3</td>"
      + "<td style=\"border:1px solid #c8c8c8;padding:4px 8px\">4</td></tr></tbody></table>",
  });
  // 목록의 둘째 항목 글만 — 상자는 고르지 않았다.
  const task = doc.indexOf("둘");
  assert.deepEqual(part(task, doc.length), { text: "둘", html: "<ul><li>둘</li></ul>" });
  assert.deepEqual(part(task - 4, doc.length), { text: "☑ 둘", html: "<ul><li>☑ 둘</li></ul>" });
});
