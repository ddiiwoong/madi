// Tab · ⇧Tab 들여쓰기 — macOS판 `ListEditingTests`의 Tab 사례를 그대로 옮겼다. `|`가 캐럿이다(선택은 `|` 두 개 사이).

import { test } from "node:test";
import assert from "node:assert/strict";
import { indentation, linePrefix, type IndentOptions } from "../src/core/indent.ts";
import { applyEdit, type Span } from "../src/core/formatting.ts";

function unmark(marked: string): { text: string; selection: Span } {
  const first = marked.indexOf("|");
  assert.notEqual(first, -1, "시험의 전제 — 캐럿 표시가 있다");
  const rest = marked.indexOf("|", first + 1);
  const text = marked.split("|").join("");
  return { text, selection: { from: first, to: rest < 0 ? first : rest - 1 } };
}

function mark(text: string, selection: Span): string {
  if (selection.to > selection.from) {
    return text.slice(0, selection.from) + "|" + text.slice(selection.from, selection.to) + "|" + text.slice(selection.to);
  }
  return text.slice(0, selection.from) + "|" + text.slice(selection.from);
}

function tab(marked: string, options: IndentOptions = {}): { handled: boolean; result: string | null } {
  const { text, selection } = unmark(marked);
  const { handled, edit } = indentation(text, selection, options);
  return { handled, result: edit ? mark(applyEdit(text, edit), edit.selection) : null };
}

const out = (marked: string, options: IndentOptions = {}) => tab(marked, { ...options, outdent: true });

test("Tab은 바로 위 항목의 하위로 — 표지 폭만큼", () => {
  assert.equal(tab("- 위\n- 아래|").result, "- 위\n  - 아래|");
  assert.equal(tab("1. 위\n2. 아래|").result, "1. 위\n   2. 아래|", "`1. ` 아래는 세 칸이어야 그 항목에 속한다");
  assert.equal(tab("1. 위\n- 아래|").result, "1. 위\n   - 아래|", "위 항목의 표지 폭을 따른다");
});

test("Tab은 항목 안 어디서나", () => {
  assert.equal(tab("- 위\n- 아|래").result, "- 위\n  - 아|래");
});

test("Tab은 고른 범위의 항목 모두를 들여쓴다", () => {
  assert.equal(tab("- 하나\n- |둘\n- 셋|").result, "- 하나\n  - |둘\n  - 셋|");
});

test("줄 맨 앞에서 끝나는 선택은 그 줄을 넣지 않는다", () => {
  assert.equal(tab("- 하나\n- |둘\n|- 셋").result, "- 하나\n  - |둘\n|- 셋");
});

test("탭으로 들여쓴 문서는 탭을 하나 더한다", () => {
  assert.equal(tab("- 위\n\t- 아래|").result, "- 위\n\t\t- 아래|");
});

test("⇧Tab은 위 항목의 깊이로 돌아간다", () => {
  assert.equal(out("- 위\n  - 아래|").result, "- 위\n- 아래|");
  assert.equal(out("- a\n  - b\n    - c|").result, "- a\n  - b\n  - c|");
});

test("맨 앞 항목의 ⇧Tab은 아무것도 하지 않지만 Tab을 넘기지도 않는다", () => {
  const result = out("- 맨 앞|");
  assert.equal(result.handled, true, "목록 줄의 ⇧Tab을 평소의 Tab에 넘기면 안 된다");
  assert.equal(result.result, null);
});

test("목록이 아닌 줄은 평소의 Tab에 맡긴다", () => {
  assert.equal(tab("문단|").handled, false);
  assert.equal(out("문단|").handled, false);
  // 코드 블록 안인지는 구문 트리가 정한다(`editor/indent.ts`) — 여기서는 그 전제를 적는다. 같은 글이 전제에 따라 갈린다.
  assert.equal(tab("```\n- 코드|\n```", { inCode: () => true }).handled, false);
  assert.equal(tab("```\n- 코드|\n```").handled, true, "코드 줄임을 모르면 목록으로 본다 — 트리가 알려 줘야 한다");
});

test("인용 안의 목록은 인용 막대를 그대로 두고 들여쓴다", () => {
  assert.equal(tab("> - 위\n> - 아래|").result, "> - 위\n>   - 아래|");
  assert.equal(out("> - 위\n>   - 아래|").result, "> - 위\n> - 아래|");
});

test("빈 줄과 이어지는 글은 목록 덩이를 끊지 않고, 문단은 끊는다", () => {
  assert.equal(tab("- 위\n\n- 아래|").result, "- 위\n\n  - 아래|");
  assert.equal(tab("- 위\n  이어지는 글\n- 아래|").result, "- 위\n  이어지는 글\n  - 아래|");
  assert.equal(tab("문단\n- 아래|").result, "문단\n  - 아래|", "위에 항목이 없으면 자기 표지 폭");
});

test("할 일 항목도 표지 폭은 글머리와 같다", () => {
  assert.equal(tab("- [ ] 위\n- [ ] 아래|").result, "- [ ] 위\n  - [ ] 아래|");
});

test("줄 앞머리 가르기", () => {
  assert.deepEqual(linePrefix("  - [x] 할 일"), { quote: "", indent: "  ", bullet: "-", gap: " " });
  assert.deepEqual(linePrefix("> > 1. 글"), { quote: "> > ", indent: "", bullet: "1.", gap: " " });
  assert.deepEqual(linePrefix("  들여쓴 문단"), { quote: "", indent: "", bullet: null, gap: "" },
                   "목록이 아니면 앞 공백은 글의 일부다");
});
