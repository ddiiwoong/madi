import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { sourceCodeSpans } from "../src/editor/sourcecode.ts";
import { fullyParsed } from "./parsed.ts";

const stateOf = (doc: string) => fullyParsed(EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) }));
const lineStarts = (doc: string, numbers: number[]) => numbers.map((number) => stateOf(doc).doc.line(number).from);

test("원본 보기의 고정폭 자리 — 코드 블록의 줄(울타리 줄 · 들여 쓴 코드 · 목록 안까지)과 인라인 코드만, 나머지 글은 본문 글꼴", () => {
  const doc = "# 제목 `코드`\n\n본문 **굵게** `a` 와 ``b`c``\n\n```js\nlet 한글 = 1\n```\n\n    들여 쓴 코드\n\n- 목록\n  ```sh\n  ls\n  ```\n\n| 표 | `칸` |\n| --- | --- |";
  const spans = sourceCodeSpans(stateOf(doc), [{ from: 0, to: doc.length }]);
  assert.deepEqual(spans.lines, lineStarts(doc, [5, 6, 7, 9, 12, 13, 14]));
  assert.deepEqual(spans.inline.map((span) => doc.slice(span.from, span.to)), ["`코드`", "`a`", "``b`c``", "`칸`"]);
});

test("원본 보기의 고정폭 자리 — 보이는 구간 밖은 세지 않는다(걸친 코드 블록은 구간 안의 줄만)", () => {
  const doc = "앞\n\n```\n하나\n둘\n셋\n```\n\n뒤 `끝`";
  const state = stateOf(doc);
  const from = state.doc.line(5).from;
  const spans = sourceCodeSpans(state, [{ from, to: state.doc.line(6).to }]);
  assert.deepEqual(spans.lines, [state.doc.line(5).from, state.doc.line(6).from]);
  assert.deepEqual(spans.inline, []);
});
