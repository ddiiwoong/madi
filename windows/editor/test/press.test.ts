import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorSelection, EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { caretLines } from "../src/core/marks.ts";
import { heldSelection, holdReveal, revealedSelection } from "../src/core/reveal.ts";
import { fullyParsed } from "./parsed.ts";

const doc = "첫 줄 **굵게**\n\n가운데 *기울임*\n\n끝 줄 [링크](https://a.kr)";

function stateOf(caret: number): EditorState {
  return fullyParsed(EditorState.create({ doc, selection: EditorSelection.cursor(caret), extensions: [markdown({ base: markdownLanguage }), heldSelection] }));
}

test("누르는 동안 펼치지 않는다 — 묶으면 펼칠 줄은 누르기 전의 줄, 풀면 지금 선택의 줄", () => {
  let state = stateOf(doc.length); // 끝 줄(5)
  assert.deepEqual([...caretLines(state)], [5]);
  // 누른다 — 누르기 전의 선택(끝 줄)으로 묶고, CodeMirror가 캐럿을 첫 줄에 놓는다.
  state = state.update({ effects: holdReveal.of(state.selection) }).state;
  state = state.update({ selection: EditorSelection.cursor(3), userEvent: "select.pointer" }).state;
  assert.deepEqual([...caretLines(state)], [5], "누른 줄(1)을 펼치면 글이 밀려 뗀 자리가 다른 글자가 된다");
  assert.equal(state.selection.main.head, 3, "캐럿은 누른 자리에");
  // 끈다(같은 묶음 안에서 선택이 넓어져도 펼칠 줄은 그대로).
  state = state.update({ selection: EditorSelection.range(3, 20), userEvent: "select.pointer" }).state;
  assert.deepEqual([...caretLines(state)], [5]);
  // 뗀다 — 고른 것은 펼치지 않는다(고른 글은 꾸민 모습 그대로 — 보이는 대로 복사된다).
  state = state.update({ effects: holdReveal.of(null) }).state;
  assert.deepEqual([...caretLines(state)], []);
  // 캐럿만 있으면(고른 글 없음) 그 줄을 펼친다 — 여러 캐럿이면 줄마다.
  state = state.update({ selection: EditorSelection.cursor(3) }).state;
  assert.deepEqual([...caretLines(state)], [1]);
  const many = EditorState.create({
    doc, selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.range(16, 20), EditorSelection.cursor(doc.length)]),
    extensions: [EditorState.allowMultipleSelections.of(true)],
  });
  assert.deepEqual([...caretLines(many)], [1, 5]);
});

test("누르는 동안 — 묶은 선택은 글이 바뀌면 따라 옮긴다, 묶지 않은 상태 · 확장이 없는 상태는 지금 선택", () => {
  let state = stateOf(doc.length);
  state = state.update({ effects: holdReveal.of(state.selection) }).state;
  state = state.update({ changes: { from: 0, insert: "새 줄\n" } }).state;
  assert.equal(revealedSelection(state).main.head, doc.length + "새 줄\n".length);
  assert.deepEqual([...caretLines(state)], [6]);
  const plain = fullyParsed(EditorState.create({ doc, selection: EditorSelection.cursor(2), extensions: markdown({ base: markdownLanguage }) }));
  assert.equal(revealedSelection(plain), plain.selection);
  assert.deepEqual([...caretLines(plain)], [1]);
});

test("누르는 동안 — 블록 그림(표 · 다이어그램 …)도 누르기 전의 선택으로 정한다", async () => {
  const { blockEnv, renderedBlockField } = await import("../src/editor/blocks.ts");
  const text = "| a | b |\n| --- | --- |\n| 1 | 2 |\n\n끝";
  let state = fullyParsed(EditorState.create({
    doc: text, selection: EditorSelection.cursor(text.length),
    extensions: [markdown({ base: markdownLanguage }), heldSelection,
      blockEnv.of({ dark: false, loadsRemoteImages: false, collapsesFrontMatter: false, output: false }), renderedBlockField],
  }));
  const widgets = (current: EditorState) => current.field(renderedBlockField).decorations.size;
  assert.equal(widgets(state), 1, "캐럿이 표 밖 — 표는 그림");
  state = state.update({ effects: holdReveal.of(state.selection) }).state;
  state = state.update({ selection: EditorSelection.range(text.length, 2), userEvent: "select.pointer" }).state;
  assert.equal(widgets(state), 1, "끌어 표까지 골라도 누르는 동안은 그림 그대로");
  state = state.update({ effects: holdReveal.of(null) }).state;
  assert.equal(widgets(state), 0, "떼면 — 움직인 끝(head)이 표 안이면 원문(표의 원문을 Shift+화살표로 고를 수 있게)");
  // 표를 가로질러 고른 것(끝이 표 밖)은 그림 그대로.
  state = state.update({ selection: EditorSelection.range(0, text.length) }).state;
  assert.equal(widgets(state), 1, "표를 가로질러 고르면 그림 그대로");
  state = state.update({ selection: EditorSelection.cursor(3) }).state;
  assert.equal(widgets(state), 0, "캐럿이 표 안이면 원문");
});
