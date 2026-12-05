// 글 안의 수식 `$…$` — 어디까지가 수식인가(순수 규칙)와, 수식 안의 표식은 수식의 글이라는 것. DOM 없이 돌아 Node로 시험한다.
// 그리는 일은 `editor/inlinemath.ts`(KaTeX 인라인 모드), 라이브 프리뷰에 다는 일은 `editor/preview.ts`.
//
// 기준은 GitHub의 수식 문법(`$…$`, `` $`…`$ ``)과 pandoc의 `tex_math_dollars`다. macOS판과 같은 규칙:
// 1. 한 줄 안의 `$…$`(줄을 넘지 않는다). 2. 여는 `$` 바로 오른쪽은 공백이 아니다. 3. 닫는 `$` 바로 왼쪽은 공백이 아니고, 바로 오른쪽이
// 숫자면 닫지 않는다(`$20 and $30`). 4. `\$`는 글자 `$`다 — 여는 것도 닫는 것도 아니고, 수식 안에서는 `\$`로 남는다. 5. 내용이 비면(`$$`)
// 수식이 아니다 — 블록 수식(`$$` 줄 · ```` ```math ````)은 `core/blocks.ts`의 것이다. 6. `` $`…`$ ``는 그 코드의 내용이 수식이다(GitHub —
// 내용에 `$`가 있어도 된다). 7. 인라인 코드 · 코드 블록 · 앞머리 · HTML 태그 · 링크 주소 안에서는 수식이 아니다(표 칸 · 제목 · 목록 · 인용 ·
// 링크 글 안에서는 수식이다). 8. 왼쪽부터 짝을 찾고, 짝을 못 찾은 `$`는 글자로 두고 다음 `$`부터 다시 본다.

import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import type { Tree } from "@lezer/common";
import { renderedBlocks } from "./blocks.ts";
import { parseFrontMatter } from "./frontmatter.ts";
import type { PreviewMark } from "./marks.ts";

export interface MathSpan {
  /** 여는 `$`부터 닫는 `$` 다음까지 — 원문 전체(복사 · 저장은 이 글자들을 그대로 둔다). */
  from: number;
  to: number;
  /** KaTeX에 줄 원문(표식을 뗀 것). */
  source: string;
}

/** 수식이 아닌 자리. `code`면 인라인 코드다 — 바로 앞뒤에 `$`가 붙으면 그 안이 수식이다(규칙 6). */
export interface MathSkip {
  from: number;
  to: number;
  code: boolean;
}

/** 인라인 코드의 내용 — 앞뒤의 백틱 다발을 떼고, 양쪽에 빈칸이 하나씩 있으면 그것도 뗀다(CommonMark). */
function codeContent(text: string): string {
  const fence = /^`+/.exec(text)?.[0].length ?? 0;
  if (fence === 0 || text.length < fence * 2) return text;
  const body = text.slice(fence, text.length - fence);
  return /^ .*\S.* $/s.test(body) ? body.slice(1, -1) : body;
}

/** 여는 `$`(`open`)의 짝 자리 — 없으면 -1. */
function closingDollar(line: string, open: number, skips: readonly MathSkip[]): number {
  const next = line[open + 1];
  // 규칙 2 — 여는 `$` 바로 오른쪽은 공백이 아니어야 하고, 뒤에 글자가 있어야 한다.
  if (next === undefined || /\s/.test(next)) return -1;
  for (let at = open + 1; at < line.length; ) {
    const skip = skips.find((range) => at >= range.from && at < range.to);
    if (skip) {
      at = skip.to;
      continue;
    }
    const char = line[at]!;
    if (char === "\\") {
      // 규칙 4 — `\$`는 닫지 않는다(수식 내용에 `\$`로 남는다).
      at += 2;
      continue;
    }
    if (char !== "$") {
      at += 1;
      continue;
    }
    const after = line[at + 1];
    const closes = at > open + 1 // 규칙 5 — 내용이 비면 수식이 아니다
      && !/\s/.test(line[at - 1]!) // 규칙 3 — 닫는 `$` 바로 왼쪽은 공백이 아니다
      && !(after !== undefined && /\d/.test(after)); // 규칙 3 — 바로 오른쪽이 숫자면 닫지 않는다
    if (closes) return at;
    at += 1;
  }
  return -1;
}

/** 한 줄의 수식들 — `skips`는 그 줄 안의 자리(0부터)다. */
export function inlineMathSpans(line: string, skips: readonly MathSkip[] = []): MathSpan[] {
  const ranges = skips.filter((skip) => skip.to > skip.from).sort((a, b) => a.from - b.from);
  const spans: MathSpan[] = [];
  let at = 0;
  while (at < line.length) {
    const covering = ranges.find((skip) => at >= skip.from && at < skip.to);
    if (covering) {
      at = covering.to;
      continue;
    }
    const char = line[at]!;
    if (char === "\\") {
      at += 2;
      continue;
    }
    if (char !== "$") {
      at += 1;
      continue;
    }
    // 규칙 6 — `` $`…`$ ``: 바로 뒤가 인라인 코드고 그 뒤에 `$`가 붙으면 코드의 내용이 수식이다.
    const code = ranges.find((skip) => skip.code && skip.from === at + 1);
    if (code && line[code.to] === "$") {
      const source = codeContent(line.slice(code.from, code.to)).trim();
      if (source !== "") {
        spans.push({ from: at, to: code.to + 1, source });
        at = code.to + 1;
        continue;
      }
    }
    const close = closingDollar(line, at, ranges);
    if (close < 0) {
      // 규칙 8 — 짝을 못 찾은 `$`는 글자다. 다음 글자부터 다시 본다.
      at += 1;
      continue;
    }
    spans.push({ from: at, to: close + 1, source: line.slice(at + 1, close) });
    at = close + 1;
  }
  return spans;
}

/**
 * 백틱 코드 조각 — 구문 나무 없이 글만 보고 찾는다(표 칸 · 앞머리 값처럼 짧은 마크다운 — `core/inline.ts`). 같은 길이의 백틱 다발끼리
 * 짝짓는다(CommonMark).
 */
export function codeSkips(text: string): MathSkip[] {
  const runs = [...text.matchAll(/`+/g)].map((match) => ({ at: match.index, length: match[0].length }));
  const skips: MathSkip[] = [];
  for (let open = 0; open < runs.length; open++) {
    const start = runs[open]!;
    const close = runs.findIndex((run, index) => index > open && run.length === start.length);
    if (close < 0) continue;
    skips.push({ from: start.at, to: runs[close]!.at + runs[close]!.length, code: true });
    open = close;
  }
  return skips;
}

const skipNodes: Record<string, boolean | undefined> = {
  // 인라인 코드만 `$`에 감싸일 수 있다(규칙 6) — 나머지는 그냥 수식이 아닌 자리.
  InlineCode: true,
  FencedCode: false,
  CodeBlock: false,
  HTMLBlock: false,
  CommentBlock: false,
  ProcessingInstructionBlock: false,
  HTMLTag: false,
  Comment: false,
  ProcessingInstruction: false,
  URL: false,
  LinkTitle: false,
};

/** 구문 나무가 말하는, 수식이 아닌 자리들(문서의 자리). */
function treeSkips(tree: Tree, from: number, to: number): MathSkip[] {
  const skips: MathSkip[] = [];
  tree.iterate({
    from,
    to,
    enter(node) {
      const code = skipNodes[node.name];
      if (code === undefined) return undefined;
      skips.push({ from: node.from, to: node.to, code });
      return false;
    },
  });
  return skips;
}

interface MathLine {
  from: number;
  to: number;
  number: number;
  text: string;
}

function spansInLines(lines: readonly MathLine[], tree: Tree, skipLine: (line: number) => boolean): MathSpan[] {
  const spans: MathSpan[] = [];
  for (const line of lines) {
    if (!line.text.includes("$") || skipLine(line.number)) continue;
    const skips = treeSkips(tree, line.from, line.to).map((skip) => ({
      from: Math.max(skip.from - line.from, 0),
      to: Math.min(skip.to - line.from, line.text.length),
      // 줄을 넘는 코드 조각은 이 줄에서 잘렸다 — 잘린 것을 `` $`…`$ ``의 코드로 보지 않는다.
      code: skip.code && skip.from >= line.from && skip.to <= line.to,
    }));
    for (const span of inlineMathSpans(line.text, skips)) {
      spans.push({ from: line.from + span.from, to: line.from + span.to, source: span.source });
    }
  }
  return spans;
}

/**
 * 문서의 수식 — `ranges`에 걸친 줄마다 찾는다(라이브 프리뷰는 보이는 구간만). **캐럿이 있는 줄은 빼고** 돌려준다 — 다른 인라인 표식
 * (`**` · 백틱)과 같은 약속이다. 그림으로 바꾼 블록(앞머리 · 블록 수식 · 다이어그램 · 그림)의 줄은 그 블록의 것이라 보지 않는다 — 표만
 * 칸 안에서 수식을 본다(원문으로 펼친 줄도, 그림이 된 칸은 `core/inline.ts`가 본다).
 */
export function stateMathSpans(
  state: EditorState,
  ranges: readonly { from: number; to: number }[],
  caret: ReadonlySet<number>,
): MathSpan[] {
  const doc = state.doc;
  const blocked = new Set<number>();
  for (const block of renderedBlocks(state)) {
    if (block.kind === "table") continue;
    for (let line = block.firstLine; line <= block.lastLine; line++) blocked.add(line);
  }
  const lines: MathLine[] = [];
  const seen = new Set<number>();
  for (const range of ranges) {
    for (let pos = range.from; pos <= range.to; ) {
      const line = doc.lineAt(pos);
      if (!seen.has(line.number)) {
        seen.add(line.number);
        lines.push({ from: line.from, to: line.to, number: line.number, text: line.text });
      }
      pos = line.to + 1;
    }
  }
  return spansInLines(lines, syntaxTree(state), (line) => caret.has(line) || blocked.has(line));
}

/** 글 하나의 수식 — 상태 없이 읽는 길(클립보드 HTML — `core/copyhtml.ts`). 맨 위의 앞머리는 보지 않는다. */
export function sourceMathSpans(source: string, tree: Tree): MathSpan[] {
  const lines: MathLine[] = [];
  let at = 0;
  for (const text of source.split("\n")) {
    lines.push({ from: at, to: at + text.length, number: lines.length + 1, text });
    at += text.length + 1;
  }
  const front = lines[0]?.text === "---" ? (parseFrontMatter(lines.map((line) => line.text))?.closingLine ?? -1) + 1 : 0;
  return spansInLines(lines, tree, (line) => line <= front);
}

/**
 * 수식 안의 표식은 수식의 글이다 — 구문 나무가 꾸밈으로 읽은 것(`$a*b*c$`의 `*`은 기울임이 아니다)을 걷어 낸다. 글자를 갈아 끼우는
 * 장식(숨김 · 글머리 · 할 일 …)은 수식 위젯과 겹칠 수 없어 걸치기만 해도 빼고, 꾸밈(굵게 · 링크)은 수식을 감싼 것일 수 있어 수식 안에
 * 든 것만 뺀다. 줄의 꼴(제목 크기 · 인용)은 수식과 상관없다.
 */
export function outsideMath(marks: readonly PreviewMark[], spans: readonly MathSpan[]): PreviewMark[] {
  if (spans.length === 0) return [...marks];
  return marks.filter((mark) => {
    if (mark.type === "line") return true;
    if (!spans.some((span) => mark.from < span.to && mark.to > span.from)) return true;
    return mark.type === "inline" && !spans.some((span) => mark.from >= span.from && mark.to <= span.to);
  });
}

/** 그 자리가 수식 안인가 — 보이는 대로 복사(`core/copytext.ts`)가 수식의 글자를 건드리지 않게. */
export function insideMath(spans: readonly MathSpan[], from: number, to = from + 1): boolean {
  return spans.some((span) => from >= span.from && to <= span.to);
}
