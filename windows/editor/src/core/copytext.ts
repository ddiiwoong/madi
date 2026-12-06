// 라이브 프리뷰에서 보이는 글 — 복사할 때 `text/plain`으로 둔다(사용자 — "뷰 상태에서는 복사하면 ` 이나 # 같은 문자열도 모두 복사되는데 이것들을
// 없애 달라는거임 … 뷰어모드에서는 그냥 실제 문자만 보이면서, 문자만 복사되게"). 원본 보기에서는 쓴 그대로(마크다운)를 복사한다(`editor/copy.ts`).
//
// 화면이 숨기는 것을 화면과 같은 규칙으로 뺀다 — 라이브 프리뷰가 쓰는 `previewMarks`를 캐럿 줄 없이 불러(모든 줄이 꾸민 모습) 숨긴 표식은
// 빼고, 그림으로 바꾼 것은 보이는 글자로: 글머리 `-` → •, 할 일 `[ ]` · `[x]` → ☐ · ☑, 알림 `[!NOTE]` → Note. 화면이 숨기지 않지만 마크다운의
// 문법인 것도 뺀다 — 코드 블록의 울타리 줄(언어 이름까지), 이스케이프의 `\`, 줄바꿈 표시(끝의 두 칸 · `\`). 블록 그림은 그 글로: 표는 칸을 탭 ·
// 줄을 줄바꿈으로(Excel · Word의 표에 그대로 붙는다), 수식 · 다이어그램은 원문, 그림은 설명 글. 맨 위의 앞머리는 내지 않는다.

import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { previewMarks } from "./marks.ts";
import { frontMatterSpan, renderedBlocks } from "./blocks.ts";
import { insideMath, stateMathSpans } from "./inlinemath.ts";

const alertTitles: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** `from`~`to`의 보이는 글. 상태의 나무가 문서 끝까지 읽혀 있어야 한다(`editor/copy.ts`가 읽힌 상태를 준다). 줄 끝은 `\n`. */
export function visibleText(state: EditorState, from: number, to: number): string {
  if (to <= from) return "";
  const doc = state.doc;
  const source = doc.sliceString(from, to);
  const dropped = new Uint8Array(to - from);
  const inserted = new Map<number, string>();
  /** `a`~`b`를 빼고, `replacement`가 있으면 그 자리(고른 자리 안의 첫 글자)에 넣는다. */
  const cut = (a: number, b: number, replacement?: string) => {
    const low = Math.max(a, from);
    const high = Math.min(b, to);
    if (high <= low) return;
    for (let at = low; at < high; at++) dropped[at - from] = 1;
    if (replacement) inserted.set(low - from, (inserted.get(low - from) ?? "") + replacement);
  };
  const text = (a: number, b: number) => {
    let out = "";
    for (let at = Math.max(a, from); at < Math.min(b, to); at++) {
      out += inserted.get(at - from) ?? "";
      if (!dropped[at - from]) out += source[at - from];
    }
    return out;
  };

  // 글 안의 수식(`$x^2$`)은 원문 그대로 간다 — 표식을 빼지도, 그린 모습을 쓰지도 않는다(수식 안을 꾸밈으로 읽은 것은 `previewMarks`가
  // 이미 걷어 냈다). 남은 것은 나무가 따로 주는 이스케이프 · 글자 참조다.
  const math = stateMathSpans(state, [{ from, to }], new Set());
  for (const mark of previewMarks(state, [{ from, to }], new Set())) {
    switch (mark.type) {
      case "hide":
      case "rule":
        cut(mark.from, mark.to);
        break;
      case "bullet":
        cut(mark.from, mark.to, "•");
        break;
      case "task":
        cut(mark.from, mark.to, mark.checked ? "☑" : "☐");
        break;
      case "alertTitle":
        cut(mark.from, mark.to, alertTitles[mark.kind]);
        break;
    }
  }

  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      switch (node.name) {
        case "FencedCode": {
          // 울타리 줄은 통째로(여는 줄의 언어 이름까지, 닫는 줄은 앞의 줄 끝과 함께).
          const open = doc.lineAt(node.from);
          cut(open.from, Math.min(open.to + 1, doc.length));
          const marks = node.node.getChildren("CodeMark");
          const close = marks.length >= 2 ? doc.lineAt(marks.at(-1)!.from) : null;
          if (close && close.number > open.number) cut(close.from - 1, close.to);
          return;
        }
        case "Escape":
          // 수식 안의 `\$`는 수식의 글이다(`$a\$b$`) — `\`를 떼지 않는다.
          if (!insideMath(math, node.from, node.to)) cut(node.from, node.from + 1);
          return false;
        case "HardBreak":
          cut(node.from, node.to - 1);
          return false;
        case "Entity": {
          if (insideMath(math, node.from, node.to)) return false;
          const name = doc.sliceString(node.from + 1, node.to - 1);
          const code = /^#x([\da-f]+)$/i.exec(name)?.[1] ?? null;
          const decimal = /^#(\d+)$/.exec(name)?.[1] ?? null;
          const value = code !== null ? safeCodePoint(Number.parseInt(code, 16))
            : decimal !== null ? safeCodePoint(Number.parseInt(decimal, 10)) : entities[name.toLowerCase()];
          if (value) cut(node.from, node.to, value);
          return false;
        }
        case "Image": {
          // 글 안의 그림 — 설명 글만(그림 한 줄은 아래 블록 그림이 다룬다).
          const marks = node.node.getChildren("LinkMark");
          const alt = marks.length >= 2 ? doc.sliceString(marks[0]!.to, marks[1]!.from) : "";
          cut(node.from, node.to, alt || undefined);
          return false;
        }
      }
      return undefined;
    },
  });

  // 블록 그림 — 표는 칸마다 보이는 글(위에서 뺀 표식을 뺀 것)을 탭으로.
  const front = frontMatterSpan(doc);
  if (front) cut(front.from, Math.min(front.to + 1, doc.length));
  for (const block of renderedBlocks(state)) {
    if (block.kind === "frontmatter" || block.to <= from || block.from >= to) continue;
    switch (block.kind) {
      case "table": {
        // 칸 안의 `<br>`은 화면에서 줄바꿈이다(`TableWidget`) — 글로는 빈칸 하나(줄바꿈은 탭으로 나눈 행을 끊는다).
        const cellText = (cell: { from: number; to: number }) => {
          let out = "";
          let at = cell.from;
          syntaxTree(state).iterate({
            from: cell.from,
            to: cell.to,
            enter(node) {
              if (node.name !== "HTMLTag" || node.from < at || node.to > cell.to) return undefined;
              if (!/^<br\s*\/?>$/i.test(state.sliceDoc(node.from, node.to))) return undefined;
              out += `${text(at, node.from)} `;
              at = node.to;
              return false;
            },
          });
          return (out + text(at, cell.to)).replace(/ {2,}/g, " ");
        };
        const rows: string[] = [];
        syntaxTree(state).iterate({
          from: block.from,
          to: block.to,
          enter(node) {
            if (node.name !== "TableHeader" && node.name !== "TableRow") return undefined;
            if (node.to > from && node.from < to) {
              rows.push(node.node.getChildren("TableCell").map((cell) => cellText(cell).trim()).join("\t"));
            }
            return false;
          },
        });
        cut(block.from, block.to, rows.join("\n") || undefined);
        break;
      }
      case "mermaid":
      case "math":
        cut(block.from, block.to, block.source);
        break;
      case "image":
        // 설명 글은 위의 `Image`가 이미 넣었다 — 줄의 나머지(앞뒤 빈칸)만 뺀다.
        cut(block.from, block.to);
        break;
    }
  }

  return text(from, to);
}

function safeCodePoint(value: number): string | undefined {
  return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : undefined;
}
