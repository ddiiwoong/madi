// Tab · Shift+Tab — 목록 줄의 들여쓰기 · 내어쓰기. macOS판 `ListEditing.indentation`을 그대로 옮겼다(규칙 · 캐럿 자리가 같다 —
// 시험도 macOS판의 것을 옮겼다).
//
// 순수 계산이다. 글(줄 끝이 `\n`인 편집기의 글)과 고른 범위만 보고 편집 하나(`FormatEdit`)를 돌려준다.
//
// 어느 줄이 목록인가는 **줄의 글만으로 정하지 않는다** — 코드 블록 안의 `- x`는 목록이 아니다. 코드 · 앞머리 안인지는 그 앞의 모든 줄에
// 달려 있어서 구문 트리가 안다(`editor/indent.ts`가 넘긴다). 시험은 그 전제를 직접 적는다.

import type { FormatEdit, Span } from "./formatting.ts";

/** 줄 앞머리 — 인용 막대, 들여쓰기, 목록 표지, 체크박스. macOS판 `ListEditing.Prefix`. */
export interface Prefix {
  /** 인용 막대를 쓴 그대로(`> `, `>> `, `> > `). */
  quote: string;
  /** 목록 표지 앞의 공백. 인용 안이면 막대 뒤의 공백이다. */
  indent: string;
  /** `-` `*` `+` 또는 `3.` `3)`. 목록이 아니면 null. */
  bullet: string | null;
  /** 표지 뒤의 공백. */
  gap: string;
}

/** 인용 막대들 · 들여쓰기 · 표지 · 표지 뒤 공백 · 체크박스 · 그 뒤 공백 — macOS판과 같은 패턴. */
const pattern = /^((?:[ ]{0,3}>[ \t]?)*)([ \t]*)(?:([-+*]|\d{1,9}[.)])([ \t]+)(?:(\[[ xX]\])([ \t]*))?)?/;

/** 줄 앞머리를 가른다. 목록 판정은 라이브 프리뷰의 목록과 같다(표지 뒤에 공백이 하나 이상). */
export function linePrefix(line: string): Prefix {
  const match = pattern.exec(line)!;
  const bullet = match[3] ?? null;
  return {
    quote: match[1] ?? "",
    // 목록이 아니면 앞 공백은 글의 일부다 — 앞머리로 세지 않는다.
    indent: bullet === null ? "" : match[2] ?? "",
    bullet,
    gap: match[4] ?? "",
  };
}

/** 표지와 그 뒤 공백의 폭 — 하위 항목은 이만큼 들여써야 이 항목에 속한다(CommonMark). */
function markerWidth(parts: Prefix): number {
  return ((parts.bullet ?? "") + parts.gap).length;
}

interface Line {
  from: number;
  /** 줄 끝 글자는 넣지 않는다. */
  to: number;
  text: string;
}

function scanLines(text: string): Line[] {
  const lines: Line[] = [];
  let from = 0;
  for (;;) {
    const newline = text.indexOf("\n", from);
    const to = newline < 0 ? text.length : newline;
    lines.push({ from, to, text: text.slice(from, to) });
    if (newline < 0) break;
    from = newline + 1;
  }
  return lines;
}

function lineIndex(lines: Line[], position: number): number {
  let low = 0;
  let high = lines.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (lines[mid]!.from <= position) low = mid;
    else high = mid - 1;
  }
  return low;
}

const isBlank = (line: string) => /^[ \t]*$/.test(line);
const isIndented = (line: string) => line.startsWith(" ") || line.startsWith("\t");

/** 위로 거슬러 올라가며 본 줄의 꼴 — 목록 항목 · 지나치는 줄(빈 줄 · 이어지는 글) · 덩이의 끝. */
type LineKind = "item" | "skip" | "stop";

export interface IndentOptions {
  /** ⇧Tab인가. */
  outdent?: boolean;
  /** 이 줄(줄 시작의 자리)이 코드 · 앞머리 안인가 — 그 줄의 `- x`는 목록이 아니다. 기본은 아니다. */
  inCode?: (lineStart: number) => boolean;
}

/**
 * Tab · ⇧Tab의 편집.
 *
 * - `handled`가 false면 이 규칙의 일이 아니다(목록이 아닌 줄) — 평소의 Tab에 맡긴다(글 안에 탭 글자).
 * - true인데 `edit`이 null이면 목록 줄이지만 바꿀 것이 없다(맨 앞 항목의 ⇧Tab). 그때 평소의 Tab을 부르면 고른 글이 탭 글자로
 *   바뀌므로, 아무것도 하지 않는다.
 */
export function indentation(text: string, selection: Span, options: IndentOptions = {}):
  { handled: boolean; edit: FormatEdit | null } {
  const outdent = options.outdent === true;
  const inCode = options.inCode ?? (() => false);
  const lines = scanLines(text);
  const kindOf = (index: number): LineKind => {
    const line = lines[index]!;
    if (inCode(line.from)) return "stop";
    if (linePrefix(line.text).bullet !== null) return "item";
    // 빈 줄과 들여쓴 글줄(항목의 이어지는 글)은 목록 덩이 안이다. 그 밖(문단 · 제목)이면 덩이가 끝났다.
    return isBlank(line.text) || isIndented(line.text) ? "skip" : "stop";
  };
  const isListLine = (index: number) => kindOf(index) === "item";

  const first = lineIndex(lines, Math.max(0, Math.min(selection.from, text.length)));
  let lastPosition = Math.max(0, Math.min(selection.to, text.length));
  // 다음 줄의 맨 앞에서 끝나는 선택은 그 줄을 포함하지 않는다(편집기 관례).
  if (selection.to > selection.from && text[lastPosition - 1] === "\n") lastPosition -= 1;
  const last = lineIndex(lines, lastPosition);

  const targets: number[] = [];
  for (let index = first; index <= last; index++) if (isListLine(index)) targets.push(index);
  if (targets.length === 0) return { handled: false, edit: null };

  // 줄마다 새 들여쓰기를 **편집 전 글**로 정한다. 여러 항목을 함께 들여써도 서로의 결과에 기대지 않으므로 같은 만큼 움직인다.
  const changes: { line: Line; oldPrefix: number; newPrefix: string }[] = [];
  for (const index of targets) {
    const line = lines[index]!;
    const parts = linePrefix(line.text);
    const target = outdent
      ? outdentedIndent(index, parts, lines, kindOf)
      : indentedIndent(index, parts, lines, kindOf);
    if (target === null || target === parts.indent) continue;
    changes.push({ line, oldPrefix: (parts.quote + parts.indent).length, newPrefix: parts.quote + target });
  }
  if (changes.length === 0) return { handled: true, edit: null };
  return { handled: true, edit: rewrite(changes, text, selection) };
}

/**
 * 들여쓴 뒤의 공백. 바로 위의 같은 깊이 항목의 표지 폭만큼 더한다 — 그래야 위 항목의 하위가 된다(`1. ` 아래는 세 칸, `- ` 아래는
 * 두 칸). 위에 없으면 자기 표지 폭. 탭으로 들여쓴 문서는 탭을 하나 더한다.
 */
function indentedIndent(index: number, parts: Prefix, lines: Line[], kindOf: (index: number) => LineKind): string {
  if (parts.indent.includes("\t")) return parts.indent + "\t";
  const sibling = previousItem(index, lines, kindOf,
    (other) => other.quote === parts.quote && other.indent === parts.indent);
  const width = sibling ? markerWidth(sibling) : markerWidth(parts);
  return parts.indent + " ".repeat(Math.max(1, width));
}

/**
 * 내어 쓴 뒤의 공백 — 위 항목(이것보다 덜 들여쓴 가장 가까운 항목)과 같은 깊이. 위 항목이 없으면 맨 앞으로.
 * 이미 맨 앞이면 null(바꿀 것이 없다).
 */
function outdentedIndent(index: number, parts: Prefix, lines: Line[], kindOf: (index: number) => LineKind): string | null {
  if (parts.indent === "") return null;
  const depth = parts.indent.length;
  const parent = previousItem(index, lines, kindOf,
    (other) => other.quote === parts.quote && other.indent.length < depth);
  return parent ? parent.indent : "";
}

/** 바로 위의 목록 항목 가운데 `matches`를 만족하는 가장 가까운 것. 목록 덩이를 벗어나면(`stop`) 멈춘다. */
function previousItem(index: number, lines: Line[], kindOf: (index: number) => LineKind,
                      matches: (parts: Prefix) => boolean): Prefix | null {
  for (let cursor = index - 1; cursor >= 0; cursor--) {
    switch (kindOf(cursor)) {
      case "item": {
        const parts = linePrefix(lines[cursor]!.text);
        if (matches(parts)) return parts;
        break;
      }
      case "skip":
        break;
      case "stop":
        return null;
    }
  }
  return null;
}

/** 줄들의 들여쓰기를 바꾸는 편집 하나. 첫 줄의 시작부터 마지막 줄의 끝까지를 통째로 바꾸고, 선택은 같은 글자를 가리키도록 옮긴다. */
function rewrite(changes: { line: Line; oldPrefix: number; newPrefix: string }[], text: string,
                 selection: Span): FormatEdit {
  const start = changes[0]!.line.from;
  const end = changes[changes.length - 1]!.line.to;
  let replacement = "";
  let cursor = start;
  /** (줄 시작, 옛 앞머리 길이, 새 앞머리 길이) */
  const shifts: [number, number, number][] = [];
  for (const change of changes) {
    const lineStart = change.line.from;
    replacement += text.slice(cursor, lineStart);
    replacement += change.newPrefix;
    shifts.push([lineStart, change.oldPrefix, change.newPrefix.length]);
    cursor = lineStart + change.oldPrefix;
  }
  replacement += text.slice(cursor, end);

  function map(position: number): number {
    let delta = 0;
    for (const [lineStart, old, fresh] of shifts) {
      if (position >= lineStart + old) {
        delta += fresh - old;
      } else if (position > lineStart) {
        // 옛 앞머리 안이었다 — 새 앞머리 안의 같은 칸(넘으면 끝).
        return position + delta - (position - lineStart) + Math.min(position - lineStart, fresh);
      } else {
        break;
      }
    }
    return position + delta;
  }

  const from = map(selection.from);
  const to = map(selection.to);
  return { from: start, to: end, insert: replacement, selection: { from, to: Math.max(from, to) } };
}
