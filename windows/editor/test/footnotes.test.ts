// 각주 — macOS판 `Tests/MadiTests/FootnoteTests.swift`의 사례를 옮겼다. 여기 적힌 HTML · 보이는 글은 macOS판을 실제로 돌려 받은 값이다
// (`MarkdownHTML` · `MarkdownVisibleText`에 같은 글을 넣어 재 보았다) — 두 판의 약속이 갈리면 빨개진다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { footnoteJump, footnoteScan, isFootnoteBracket, normalizeLabel } from "../src/core/footnotes.ts";
import { previewMarks, type PreviewMark } from "../src/core/marks.ts";
import { visibleText } from "../src/core/copytext.ts";
import { markdownToHtml } from "../src/core/copyhtml.ts";
import { fullyParsed } from "./parsed.ts";

const stateOf = (doc: string, caret?: number) =>
  fullyParsed(EditorState.create({
    doc,
    extensions: markdown({ base: markdownLanguage }),
    ...(caret === undefined ? {} : { selection: EditorSelection.cursor(caret) }),
  }));

const scanOf = (doc: string) => {
  const state = stateOf(doc);
  return footnoteScan(state.doc, syntaxTree(state));
};

/** 라이브 프리뷰가 그 문서에 다는 각주 규칙 — 캐럿 줄은 `caret`으로(없으면 모든 줄이 꾸민 모습). */
function marks(doc: string, caret?: number): PreviewMark[] {
  const state = stateOf(doc, caret);
  const lines = new Set<number>();
  if (caret !== undefined) lines.add(state.doc.lineAt(caret).number);
  return previewMarks(state, [{ from: 0, to: doc.length }], lines);
}

const hidden = (doc: string, caret?: number) =>
  marks(doc, caret).flatMap((mark) => (mark.type === "hide" ? [doc.slice(mark.from, mark.to)] : []));
const labels = (doc: string, caret?: number) =>
  marks(doc, caret).flatMap((mark) => (mark.type === "footnote" ? [`${mark.role}:${mark.label}`] : []));
const linked = (doc: string) =>
  marks(doc).flatMap((mark) => (mark.type === "inline" && mark.style === "link" ? [doc.slice(mark.from, mark.to)] : []));

// MARK: 정의 줄

test("각주 정의 줄 — 링크 정의가 아니라 각주다(주소 하나뿐이어도), 라벨은 대소문자를 가리지 않는다", () => {
  const scan = scanOf("본문[^1]과 둘[^web]\n\n[^1]: 각주 글\n[^web]: https://example.com\n");
  assert.deepEqual([...scan.definitions.keys()], ["1", "web"]);
  assert.equal(scan.definitions.get("web")?.label, "web");
  // 라벨을 정규화해 찾는다 — `[^WEB]`도 같은 각주다(macOS판 `hasFootnote("WEB")`).
  assert.ok(scan.definitions.has(normalizeLabel("WEB")));
  assert.equal(normalizeLabel("  Foo   Bar "), "foo bar");
  assert.deepEqual(scan.references.map((reference) => reference.key), ["1", "web"]);
});

test("각주 정의 줄 — 접히는 표식은 `[^`와 `]: `, 라벨과 각주 글은 남는다", () => {
  const doc = "[^note]: 각주 글\n\n본문[^note]\n";
  const definition = scanOf(doc).definitions.get("note")!;
  assert.equal(doc.slice(definition.from, definition.labelFrom), "[^");
  assert.equal(doc.slice(definition.labelFrom, definition.labelTo), "note");
  assert.equal(doc.slice(definition.labelTo, definition.contentFrom), "]: ");
  assert.equal(doc.slice(definition.contentFrom, definition.to), "각주 글");
  assert.deepEqual(hidden(doc), ["[^", "]: ", "[^", "]"]);
  assert.deepEqual(labels(doc), ["definition:note", "reference:note"]);
});

test("각주 — 라벨에 공백이 있으면 각주가 아니다(링크도 아니고 평범한 대괄호 글이다)", () => {
  const doc = "본문[^두 낱말] 글\n\n[^두 낱말]: 공백 라벨\n";
  const scan = scanOf(doc);
  assert.equal(scan.definitions.size, 0);
  assert.deepEqual(labels(doc), []);
  assert.deepEqual(linked(doc), [], "정의 없는 참조는 링크가 아니다 — macOS판과 같은 약속");
  // macOS판: "본문[^두 낱말] 글\n\n[^두 낱말]: 공백 라벨\n"
  assert.equal(visibleText(stateOf(doc), 0, doc.length), "본문[^두 낱말] 글\n\n[^두 낱말]: 공백 라벨\n");
});

test("각주 정의 줄 — 울타리 안 · 앞머리 안의 `[^1]: 글`은 정의가 아니다", () => {
  const fenced = "코드 안\n\n```\n[^1]: 울타리 안\n```\n\n본문[^1]\n";
  assert.equal(scanOf(fenced).definitions.size, 0);
  assert.deepEqual(labels(fenced), []);
  // macOS판: "코드 안\n\n[^1]: 울타리 안\n\n본문[^1]\n"(울타리 줄만 빠진다 — `[^1]`은 글 그대로)
  assert.equal(visibleText(stateOf(fenced), 0, fenced.length), "코드 안\n\n[^1]: 울타리 안\n\n본문[^1]\n");
  const front = "---\n[^1]: 앞머리 값\n---\n\n본문[^1]\n";
  assert.equal(scanOf(front).definitions.size, 0, "앞머리는 마크다운이 아니라 YAML이다");
});

// MARK: 참조

test("각주 참조 — 정의가 있으면 각주(괄호가 접히고 라벨이 위첨자), 없으면 평범한 대괄호 글", () => {
  const doc = "본문[^1]입니다.\n\n[^1]: 각주 글\n";
  const reference = scanOf(doc).references[0]!;
  assert.equal(doc.slice(reference.from, reference.to), "[^1]");
  assert.equal(doc.slice(reference.labelFrom, reference.labelTo), "1");
  assert.deepEqual(labels(doc), ["definition:1", "reference:1"]);

  const alone = "본문[^없음] 입니다.\n";
  assert.deepEqual(labels(alone), []);
  assert.deepEqual(hidden(alone), [], "괄호도 접지 않는다 — 쓴 그대로 보인다");
  assert.deepEqual(linked(alone), [], "밑줄 친 링크로 보이지 않는다");
});

test("각주 참조 — 축약 참조 링크가 먼저 집어가지 않는다, 코드 안의 `[^1]`은 각주가 아니다", () => {
  // `[^1]`은 참조 링크의 축약 꼴에도 맞는다(문법은 `Link`로 읽는다) — 각주가 가져간다.
  const doc = "본문[^1]\n\n[^1]: https://example.com\n";
  assert.deepEqual(labels(doc), ["definition:1", "reference:1"]);
  assert.deepEqual(linked(doc), [], "참조가 밑줄 친 링크로 보이지 않는다");

  const inCode = "`[^1]` 코드와 본문[^1]\n\n[^1]: 각주 글\n";
  assert.deepEqual(labels(inCode), ["definition:1", "reference:1"], "코드 조각 안의 것은 세지 않는다");
  assert.equal(scanOf(inCode).references.length, 1);
});

test("각주 — `[^…]` 괄호 하나만 링크에서 뺀다(`[^a](주소)` · `[글][라벨]`은 전처럼 링크)", () => {
  assert.equal(isFootnoteBracket("[^1]"), true);
  assert.equal(isFootnoteBracket("[^두 낱말]"), true);
  assert.equal(isFootnoteBracket("[^1](https://a.kr)"), false);
  assert.equal(isFootnoteBracket("[글][라벨]"), false);
  assert.equal(isFootnoteBracket("[보류]"), false);
  assert.deepEqual(linked("앞 [마디](https://a.kr) 뒤[^1]\n\n[^1]: 글\n"), ["마디"]);
});

// MARK: 캐럿 줄 · 오가기

test("각주 — 캐럿이 있는 줄은 표식을 드러내고(고칠 수 있게) 위첨자는 그대로", () => {
  const doc = "첫 문단[^1]이다.\n\n둘째 문단\n\n[^1]: 각주 글\n";
  assert.deepEqual(hidden(doc, 0), ["[^", "]: "], "참조 줄(캐럿)의 괄호는 드러나고 정의 줄은 접힌다");
  assert.deepEqual(labels(doc, 0), ["definition:1", "reference:1"], "꾸밈은 캐럿 줄에서도 남는다");
  assert.deepEqual(hidden(doc, doc.indexOf("[^1]: ")), ["[^", "]"], "정의 줄에 캐럿 — 참조 줄만 접힌다");
});

test("각주 — Ctrl+클릭으로 오간다: 참조에서 정의의 글 앞으로, 정의의 라벨에서 첫 참조 뒤로", () => {
  const doc = "첫 문단[^1]이다.\n\n둘째 문단\n\n[^1]: 각주 글\n";
  const state = stateOf(doc);
  const tree = syntaxTree(state);
  const jump = (at: number) => footnoteJump(state.doc, tree, at);
  assert.equal(jump(doc.indexOf("[^1]") + 2), doc.indexOf("각주 글"), "정의의 글 앞으로");
  assert.equal(jump(doc.indexOf("[^1]: ") + 2), doc.indexOf("[^1]") + "[^1]".length, "첫 참조 뒤로");
  assert.equal(jump(doc.indexOf("둘째")), null, "각주가 아닌 자리는 그냥 캐럿이다");
  assert.equal(footnoteJump(Text.of(["각주 없는 글"]), tree, 2), null);
});

test("각주 — 참조가 아직 없는 정의의 라벨은 아무 데도 가지 않는다", () => {
  const doc = "본문만 있다.\n\n[^1]: 각주 글\n";
  const state = stateOf(doc);
  assert.equal(footnoteJump(state.doc, syntaxTree(state), doc.indexOf("[^1]") + 2), null);
});

// MARK: 복사 · HTML

test("각주 — 보이는 대로 복사하면 표식이 빠지고 번호만 남는다(macOS판과 같은 글)", () => {
  const doc = "본문[^1]과 둘[^note]입니다.\n\n없는[^x] 참조.\n\n`[^1]` 코드.\n\n[^1]: 첫 각주 **굵게**\n[^note]: 두 번째 각주\n";
  // macOS판 `MarkdownVisibleText`가 낸 글과 같다.
  assert.equal(visibleText(stateOf(doc), 0, doc.length),
    "본문1과 둘note입니다.\n\n없는[^x] 참조.\n\n[^1] 코드.\n\n1첫 각주 굵게\nnote두 번째 각주\n");
});

test("각주 — HTML로 복사하면 참조는 <sup>, 정의 줄은 머리를 떼고 각주 글만(macOS판과 같다)", () => {
  // macOS판: <p>첫 문단<sup>1</sup>이다.</p><p>둘째 문단</p><p>각주 글</p>
  assert.equal(markdownToHtml("첫 문단[^1]이다.\n\n둘째 문단\n\n[^1]: 각주 글\n"),
    "<p>첫 문단<sup>1</sup>이다.</p><p>둘째 문단</p><p>각주 글</p>");
  // 이어진 정의 두 줄은 한 문단이고 사이는 `<br>`. 꾸밈은 각주 글 안에서 살아 있다.
  assert.equal(markdownToHtml("본문[^1]과 둘[^note]입니다.\n\n[^1]: 첫 각주 **굵게**\n[^note]: 두 번째 각주\n"),
    "<p>본문<sup>1</sup>과 둘<sup>note</sup>입니다.</p><p>첫 각주 <strong>굵게</strong><br>두 번째 각주</p>");
  // 정의가 없는 참조는 쓴 그대로, 라벨은 대소문자를 가리지 않는다.
  assert.equal(markdownToHtml("제목[^1]만\n\n[^Foo]: 큰 글자 라벨\n\n쓰기[^foo]\n"),
    "<p>제목[^1]만</p><p>큰 글자 라벨</p><p>쓰기<sup>foo</sup></p>");
});

test("각주 — 한 자리만 골라 복사해도 그 자리의 각주만, 글이 한 낱말인 정의도 각주 글이 남는다", () => {
  // `[^1]: 하나`처럼 각주 글이 한 낱말이면 문법이 그 줄을 링크 정의로 읽는다 — 그래도 머리만 떼고 글을 낸다(전에는 링크 정의라 통째로
  // 사라졌다). macOS판은 이어진 정의를 한 문단에 `<br>`로 잇고, 여기서는 줄마다 문단이다(아래 `windows/README.md`의 다른 점).
  const doc = "앞[^1] 가운데[^2] 뒤\n\n[^1]: 하나\n[^2]: 둘\n";
  const state = stateOf(doc);
  assert.equal(visibleText(state, doc.indexOf("가운데"), doc.indexOf(" 뒤")), "가운데2");
  assert.equal(markdownToHtml(doc), "<p>앞<sup>1</sup> 가운데<sup>2</sup> 뒤</p><p>하나</p><p>둘</p>");
  assert.equal(markdownToHtml("본문[^1]\n\n[^1]: https://example.com\n"),
    "<p>본문<sup>1</sup></p><p>https://example.com</p>", "주소 하나뿐인 정의도 각주다(GFM) — 링크 정의로 삼키지 않는다");
});
