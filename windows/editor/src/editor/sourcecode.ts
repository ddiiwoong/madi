// 원본 보기의 글꼴 — 본문은 라이브 프리뷰와 같은 글꼴 · 크기 · 줄 높이(사용자 — "편집용 뷰어용 두개의 글꼴이 너무 이질적이라 줄간격도 다르게
// 보임", 고른 것: "원본 보기도 Pretendard로 통일해줘"). 코드만 고정폭으로 둔다 — 코드 블록(울타리 줄까지)의 줄과 인라인 코드. 라이브 프리뷰는
// 원본 보기에서 꺼지므로(`setup.ts`) 코드 자리는 여기서 따로 단다.
//
// 전에는 원본 보기 전체가 고정폭(IBM Plex Mono · Consolas)이었다. 그 글꼴들에는 한글이 없어 한글은 Windows가 고른 다른 글꼴로 그려졌고, 글자도
// 1px 작아 줄 높이가 달랐다 — Ctrl+E를 누르면 글 전체가 다른 모양이 됐다.

import type { EditorState, Range } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

const codeLine = Decoration.line({ class: "cm-md-src-code" });
const inlineCode = Decoration.mark({ class: "cm-md-src-icode" });

/** 원본 보기에서 고정폭으로 쓸 자리 — 코드 블록 줄들의 시작 자리와 인라인 코드의 구간. `ranges`(보이는 구간) 안에서만. */
export function sourceCodeSpans(state: EditorState, ranges: readonly { from: number; to: number }[]):
  { lines: number[]; inline: { from: number; to: number }[] } {
  const lines = new Set<number>();
  const inline: { from: number; to: number }[] = [];
  const tree = syntaxTree(state);
  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name === "FencedCode" || node.name === "CodeBlock") {
          const first = state.doc.lineAt(Math.max(node.from, from)).number;
          const last = state.doc.lineAt(Math.min(node.to, to)).number;
          for (let line = first; line <= last; line++) lines.add(state.doc.line(line).from);
          return false;
        }
        if (node.name === "InlineCode") {
          inline.push({ from: node.from, to: node.to });
          return false;
        }
        return undefined;
      },
    });
  }
  return { lines: [...lines].sort((a, b) => a - b), inline: inline.sort((a, b) => a.from - b.from) };
}

function decorations(view: EditorView): DecorationSet {
  const { lines, inline } = sourceCodeSpans(view.state, view.visibleRanges);
  const ranges: Range<Decoration>[] = [
    ...lines.map((at) => codeLine.range(at)),
    ...inline.filter((span) => span.to > span.from).map((span) => inlineCode.range(span.from, span.to)),
  ];
  return Decoration.set(ranges, true);
}

/** 원본 보기(마크다운)에서만 단다 — 코드 자리를 고정폭으로. */
export const sourceCodeFont = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = decorations(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
