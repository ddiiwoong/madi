// 복사 · 잘라내기 — 라이브 프리뷰에서는 **보이는 대로**: 보이는 글(`text/plain`, 숨긴 `**` · `#` · `` ` `` 없이 — `core/copytext.ts`)과 그 서식의
// HTML(`text/html` — `core/copyhtml.ts`)을 함께 둔다. 원본 보기에서는 쓴 그대로(마크다운 글만) — CodeMirror가 하던 대로(사용자 — "편집모드에서만
// 복사되게 하고 뷰어모드에서는 그냥 실제 문자만 보이면서, 문자만 복사되게"). HTML을 받는 앱은 서식으로, 글만 받는 앱(메모장 · 터미널)은 보이는 글로
// 받는다. 마디에 다시 붙이면 HTML을 마크다운으로 옮긴다(`editor/paste.ts`) — 굵게는 다시 `**`가 된다.
//
// CodeMirror의 복사는 `text/plain`(마크다운)만 둔다 — 그 앞에서 받아 둘 다 두고 CodeMirror의 것은 건너뛴다(그것이 클립보드를 비우고 다시 쓰므로
// 뒤에 보탤 수 없다). 고른 것이 없을 때(캐럿 줄 통째 복사)는 CodeMirror에 맡긴다.

import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { codeToHtml, rangesToHtml } from "../core/copyhtml.ts";
import { visibleText } from "../core/copytext.ts";

const codeNodes = new Set(["FencedCode", "CodeBlock"]);

/** 고른 것이 모두 한 코드 블록의 글 안인가 — 그러면 마크다운으로 읽지 않고 고정폭 한 덩이로. */
function insideCode(state: EditorState): boolean {
  const tree = syntaxTree(state);
  return state.selection.ranges.filter((range) => !range.empty).every((range) => {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(range.from, 1); node; node = node.parent) {
      if (codeNodes.has(node.name)) {
        const open = node.firstChild?.name === "CodeMark" ? state.doc.lineAt(node.from).to : node.from;
        const close = node.lastChild?.name === "CodeMark" && node.lastChild !== node.firstChild ? state.doc.lineAt(node.to).from : node.to;
        return range.from > open && range.to <= close;
      }
    }
    return false;
  });
}

/**
 * 나무가 문서 끝까지 읽힌 상태 — 보이는 대로 내려면 고른 자리의 마크다운을 다 읽어야 한다. CodeMirror는 보이는 데까지만 읽어 두고,
 * `ensureSyntaxTree`가 더 읽어도 이미 있는 상태의 나무는 그대로라 빈 바꿈으로 새 상태를 만든다(보내지 않는다). 시간 안에 못 읽으면 읽힌 데까지.
 */
function parsed(state: EditorState): EditorState {
  ensureSyntaxTree(state, state.doc.length, 500);
  return state.update({}).state;
}

/** 클립보드에 둘 것 — 보이는 글과 HTML. 고른 것이 없으면 null. */
export function copiedContent(current: EditorState): { text: string; html: string } | null {
  const ranges = current.selection.ranges.filter((range) => !range.empty);
  if (ranges.length === 0) return null;
  const state = parsed(current);
  const text = ranges.map((range) => visibleText(state, range.from, range.to)).join("\n");
  const html = insideCode(state) ? codeToHtml(text) : rangesToHtml(state.doc.toString(), ranges);
  return { text: text.replace(/\n/g, current.lineBreak), html };
}

/** `rendered`가 참일 때(라이브 프리뷰)만 — 원본 보기에서는 CodeMirror가 쓴 그대로 복사한다. */
export function richCopy(rendered: () => boolean): Extension {
  const write = (event: ClipboardEvent, view: EditorView, cut: boolean): boolean => {
    const data = event.clipboardData;
    if (!data || !rendered()) return false;
    const content = copiedContent(view.state);
    if (!content) return false;
    event.preventDefault();
    data.clearData();
    data.setData("text/plain", content.text);
    if (content.html !== "") data.setData("text/html", content.html);
    if (cut && !view.state.readOnly) {
      const ranges = view.state.selection.ranges.filter((range) => !range.empty);
      view.dispatch({ changes: ranges.map((range) => ({ from: range.from, to: range.to })), scrollIntoView: true, userEvent: "delete.cut" });
    }
    return true;
  };
  return EditorView.domEventHandlers({
    copy: (event, view) => write(event, view, false),
    cut: (event, view) => write(event, view, true),
  });
}
