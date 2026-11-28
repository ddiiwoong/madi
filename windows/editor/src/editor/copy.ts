// 복사 · 잘라내기 — 마크다운 글(`text/plain`)과 함께 그 서식의 HTML(`text/html`)을 클립보드에 둔다(`core/copyhtml.ts`). HTML을 받는 앱은
// 서식으로, 글만 받는 앱(옛 메모장 · 터미널)은 전처럼 마크다운 글로 받는다.
//
// CodeMirror의 복사는 `text/plain`만 둔다 — 그 앞에서 받아 둘 다 두고 CodeMirror의 것은 건너뛴다(그것이 클립보드를 비우고 다시 쓰므로 뒤에
// 보탤 수 없다). 고른 것이 없을 때(캐럿 줄 통째 복사)는 CodeMirror에 맡긴다. 마크다운이 아닌 파일(.txt · .log)도.

import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { codeToHtml, markdownToHtml } from "../core/copyhtml.ts";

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

/** 클립보드에 둘 것 — 고른 글(마크다운)과 HTML. 고른 것이 없으면 null. */
export function copiedContent(state: EditorState): { text: string; html: string } | null {
  const ranges = state.selection.ranges.filter((range) => !range.empty);
  if (ranges.length === 0) return null;
  const text = ranges.map((range) => state.sliceDoc(range.from, range.to)).join(state.lineBreak);
  return { text, html: insideCode(state) ? codeToHtml(text) : markdownToHtml(text) };
}

export function richCopy(isMarkdown: () => boolean): Extension {
  const write = (event: ClipboardEvent, view: EditorView, cut: boolean): boolean => {
    const data = event.clipboardData;
    if (!data || !isMarkdown()) return false;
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
