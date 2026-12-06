// Tab · Shift+Tab — 목록 줄의 들여쓰기 · 내어쓰기(`core/indent.ts`). 규칙은 macOS판 그대로다.
//
// **Tab은 늘 편집기가 받는다**(`preventDefault`) — 받지 않으면 브라우저의 기본 동작으로 초점이 편집기 밖으로 나간다. 목록이 아닌 줄의
// Tab은 macOS판처럼 탭 글자를 넣고, 목록이 아닌 줄의 Shift+Tab은 아무것도 하지 않는다(macOS의 `insertBacktab`과 같다).
//
// 키맵은 `Prec.highest`로 단다 — CodeMirror의 기본 키맵보다 먼저 받는다. Alt 조합은 보지 않으므로 메뉴 막대의 Alt 처리
// (`core/menukeys.ts`, 창에서 먼저 받는다)와 부딪히지 않는다.

import { EditorSelection, Prec, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { indentation } from "../core/indent.ts";
import { frontMatterSpan } from "../core/blocks.ts";

/** 이 안의 `- x`는 목록이 아니다 — 코드 블록 · 인라인 코드 · HTML 블록(`editor/paste.ts`와 같은 목록). */
const codeNodes = new Set(["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "CommentBlock"]);

/** 그 줄이 코드 · 앞머리 안인가 — 구문 트리가 안다(펜스 안인지는 그 앞의 모든 줄에 달려 있다). */
function codeLines(state: EditorState): (lineStart: number) => boolean {
  const front = frontMatterSpan(state.doc);
  const tree = syntaxTree(state);
  return (lineStart) => {
    if (front && lineStart >= front.from && lineStart <= front.to) return true;
    for (let node: SyntaxNode | null = tree.resolveInner(lineStart, 1); node; node = node.parent) {
      if (codeNodes.has(node.name)) return true;
    }
    return false;
  };
}

function run(view: EditorView, outdent: boolean): boolean {
  if (view.state.readOnly) return true;
  const range = view.state.selection.main;
  // 편집기의 글은 줄 끝이 `\n`(자리를 한 칸으로 센다) — 규칙도 그 글로 따진다.
  const text = view.state.doc.toString();
  const result = indentation(text, { from: range.from, to: range.to },
                             { outdent, inCode: codeLines(view.state) });
  if (result.edit) {
    const { from, to, insert, selection } = result.edit;
    view.dispatch({
      changes: { from, to, insert },
      selection: EditorSelection.range(selection.from, selection.to),
      scrollIntoView: true,
      userEvent: outdent ? "delete.dedent" : "input.indent",
    });
    return true;
  }
  // 목록 줄이지만 바꿀 것이 없다(맨 앞 항목의 ⇧Tab) — 아무것도 하지 않는다. 평소의 Tab을 부르면 고른 글이 탭 글자로 바뀐다.
  if (result.handled) return true;
  if (outdent) return true;
  // 목록이 아닌 줄의 Tab — macOS판처럼 탭 글자. 여러 자리를 골랐으면 자리마다.
  view.dispatch({ ...view.state.replaceSelection("\t"), scrollIntoView: true, userEvent: "input.type" });
  return true;
}

/** 목록 들여쓰기 — 마크다운 문서에서만(`isMarkdown`). 글 파일 · 로그의 Tab은 탭 글자다. */
export function listIndentation(isMarkdown: () => boolean): Extension {
  return Prec.highest(keymap.of([
    {
      key: "Tab",
      shift: (view) => (isMarkdown() ? run(view, true) : plainTab(view, true)),
      run: (view) => (isMarkdown() ? run(view, false) : plainTab(view, false)),
    },
  ]));
}

/** 마크다운이 아닌 문서 — Tab은 탭 글자, Shift+Tab은 아무것도. 초점은 그래도 편집기에 남는다. */
function plainTab(view: EditorView, outdent: boolean): boolean {
  if (outdent || view.state.readOnly) return true;
  view.dispatch({ ...view.state.replaceSelection("\t"), scrollIntoView: true, userEvent: "input.type" });
  return true;
}
