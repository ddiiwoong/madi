// 마크다운을 줄과 글 안의 마디로 가른다 — macOS판 `Sources/Madi/Core/MarkdownSyntax.swift`를 번역에 필요한 만큼 옮긴 것이다.
//
// 왜 CodeMirror의 구문 나무를 쓰지 않는가: 번역 계획(`plan.ts`)은 **순수 함수**여야 한다. 시험이 CodeMirror 상태 없이 돌아야 하고,
// macOS판의 시험 사례를 같은 입력 · 같은 기대값으로 옮겨야 하므로 판정도 macOS판과 같아야 한다. 그래서 macOS판의 정규식과 짝
// 찾기를 그대로 옮겼다. 자리는 UTF-16 오프셋이고, JavaScript의 문자열도 UTF-16이라 macOS판의 `NSRange`와 1대1로 맞는다.
//
// 글 안의 수식은 이미 옮겨 둔 것(`core/inlinemath.ts`)을 쓴다 — 같은 규칙을 두 번 적지 않는다.

import { inlineMathSpans, type MathSkip } from "../inlinemath.ts";
import { emphasisSpans, spanContent, spanRange, type Range } from "./emphasis.ts";

export type { Range };

// MARK: 줄

export type BlockKind =
  | "heading" | "setextUnderline" | "quote" | "listItem" | "codeFence" | "codeBody"
  | "thematicBreak" | "tableRow" | "tableDelimiter" | "linkDefinition" | "footnoteDefinition"
  | "paragraph" | "blank";

export interface LineToken {
  /** 1부터. */
  lineNumber: number;
  /** 줄 — 줄 끝 글자는 넣지 않는다. */
  range: Range;
  kind: BlockKind;
  /** 표시(`#` · `>` · 불릿 · 펜스 백틱) — 번역에서는 각주 정의의 라벨 자리를 찾는 데 쓴다. */
  markers: Range[];
  /** 표시를 뺀 나머지 — 사람이 읽는 글. */
  content: Range;
  /** 코드 펜스의 정보 문자열(```` ```swift ````의 `swift`). 코드가 아닌 줄에서는 null. */
  language: string | null;
}

const fence = /^\s*(```|~~~)\s*([\w+#-]*)\s*$/d;
const thematicBreak = /^\s{0,3}((\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/;
const heading = /^(\s{0,3})(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/d;
const quote = /^(\s{0,3}>+[ \t]?)(.*)$/d;
const listItem = /^(\s*)([-+*]|\d+[.)])[ \t]+(\[[ xX]\])?[ \t]*(.*)$/d;
const tableDelimiter = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** 각주 정의 줄. 라벨에는 공백과 `]`가 올 수 없다(GFM). 들여쓰기는 세 칸까지. */
const footnoteDefinition = /^\s{0,3}\[\^([^\]\s]+)\]:[ \t]*(.*)$/d;
/**
 * 링크 정의 줄 — `[참조]: https://example.com "제목"`. 주소는 꺾쇠로 감쌀 수 있고 제목은 따옴표 세 꼴 모두 받는다(CommonMark).
 * **이 정규식은 한 곳에만 있어야 한다**(macOS판의 교훈): 줄 판정과 정의 표가 같은 것을 보아야 둘의 판단이 갈리지 않는다.
 */
const linkDefinitionPattern =
  /^\s{0,3}\[([^\]\n]+)\]:[ \t]*(<[^>\n]*>|[^\s\n]+)(?:[ \t]+("[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/d;

interface RawLine {
  from: number;
  /** 줄 끝 글자를 뺀 끝. */
  to: number;
  /** 줄 끝 글자까지의 끝. */
  end: number;
}

/** 글을 줄로 나눈다 — `\r\n` · `\n` · `\r`를 줄 끝으로 읽는다(`core/lines.ts`와 같은 집합). */
function splitLines(text: string): RawLine[] {
  const lines: RawLine[] = [];
  let from = 0;
  let index = 0;
  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === 13 || code === 10) {
      const end = code === 13 && text.charCodeAt(index + 1) === 10 ? index + 2 : index + 1;
      lines.push({ from, to: index, end });
      from = end;
      index = end;
      continue;
    }
    index += 1;
  }
  // 끝에 줄 끝 글자가 있으면 그 뒤에 빈 줄이 하나 더 있다(macOS판과 같다). 없으면 마지막 조각이 한 줄이다.
  if (from < text.length || lines.length > 0 || text.length === 0) {
    lines.push({ from, to: text.length, end: text.length });
  }
  return lines;
}

function line(lineNumber: number, range: Range, kind: BlockKind,
  markers: Range[] = [], content?: Range, language: string | null = null): LineToken {
  return { lineNumber, range, kind, markers, content: content ?? range, language };
}

/** 정규식 짝의 한 그룹 자리 — 맞지 않은 그룹은 null. */
function group(match: RegExpExecArray, index: number): Range | null {
  const indices = match.indices?.[index];
  return indices ? { from: indices[0], to: indices[1] } : null;
}

function shift(range: Range, by: number): Range {
  return { from: range.from + by, to: range.to + by };
}

/**
 * 글 전체를 줄로 판정한다. 판정 차례는 macOS판 `scanLine`을 그대로 따른다 — 펜스 → 코드 본문 → 빈 줄 → 수평선 → 제목 → 인용 →
 * 목록 → 각주 정의 → 링크 정의 → 표 구분선 → 표 행 → 문단. setext 제목은 끝에 거슬러 적용한다.
 */
export function scanLines(text: string): LineToken[] {
  const tokens: LineToken[] = [];
  let inFence = false;
  let fenceLanguage: string | null = null;

  for (const [index, raw] of splitLines(text).entries()) {
    const range: Range = { from: raw.from, to: raw.to };
    const lineNumber = index + 1;
    const body = text.slice(raw.from, raw.to);

    const fenceMatch = fence.exec(body);
    if (fenceMatch) {
      const opening = !inFence;
      inFence = !inFence;
      const info = group(fenceMatch, 2);
      if (opening) {
        // 정보 문자열은 여는 펜스에만 있다. 닫는 펜스는 여는 쪽의 언어를 물려받아 블록 전체가 같은 언어로 보이게 한다.
        fenceLanguage = info && info.to > info.from ? body.slice(info.from, info.to) : null;
      }
      const fenceRun = group(fenceMatch, 1)!;
      const hideUpTo = info && info.to > info.from ? info.from : fenceRun.to;
      const marker: Range = { from: 0, to: Math.max(hideUpTo, fenceRun.to) };
      const token = line(lineNumber, range, "codeFence", [shift(marker, raw.from)],
        shift({ from: fenceMatch.index, to: fenceMatch.index + fenceMatch[0].length }, raw.from), fenceLanguage);
      if (!opening) fenceLanguage = null;
      tokens.push(token);
      continue;
    }
    if (inFence) {
      tokens.push(line(lineNumber, range, "codeBody", [], range, fenceLanguage));
      continue;
    }
    if (body.trim() === "") {
      tokens.push(line(lineNumber, range, "blank"));
      continue;
    }
    if (thematicBreak.test(body)) {
      tokens.push(line(lineNumber, range, "thematicBreak", [range]));
      continue;
    }
    const headingMatch = heading.exec(body);
    if (headingMatch) {
      const content = group(headingMatch, 3);
      // 표시는 앞 공백 · `#`들 · 그 뒤의 빈칸까지다.
      const markerEnd = content === null ? body.length : content.from;
      tokens.push(line(lineNumber, range, "heading", [shift({ from: 0, to: markerEnd }, raw.from)],
        shift(content ?? { from: body.length, to: body.length }, raw.from)));
      continue;
    }
    const quoteMatch = quote.exec(body);
    if (quoteMatch) {
      tokens.push(line(lineNumber, range, "quote", [shift(group(quoteMatch, 1)!, raw.from)],
        shift(group(quoteMatch, 2)!, raw.from)));
      continue;
    }
    const listMatch = listItem.exec(body);
    if (listMatch) {
      const bullet = group(listMatch, 2)!;
      const task = group(listMatch, 3);
      const markers = [shift({ from: 0, to: bullet.to }, raw.from)];
      if (task) markers.push(shift(task, raw.from));
      tokens.push(line(lineNumber, range, "listItem", markers, shift(group(listMatch, 4)!, raw.from)));
      continue;
    }
    const footnoteMatch = footnoteDefinition.exec(body);
    if (footnoteMatch) {
      // 라벨은 남긴다 — 어느 각주인지가 이 줄의 머리다. 감싼 `[^`와 `]:`만 표시다.
      const label = group(footnoteMatch, 1)!;
      const content = group(footnoteMatch, 2)!;
      tokens.push(line(lineNumber, range, "footnoteDefinition", [
        shift({ from: 0, to: label.from }, raw.from),
        shift({ from: label.to, to: content.from }, raw.from),
      ], shift(content, raw.from)));
      continue;
    }
    const definition = linkDefinition(body);
    if (definition) {
      // 라벨과 콜론은 표시다. 주소는 남겨 둔다 — 어디로 가는 링크인지가 이 줄의 내용이다.
      tokens.push(line(lineNumber, range, "linkDefinition",
        [shift({ from: 0, to: definition.url.from }, raw.from)], shift(definition.url, raw.from)));
      continue;
    }
    if (tableDelimiter.test(body)) {
      tokens.push(line(lineNumber, range, "tableDelimiter", [range]));
      continue;
    }
    tokens.push(line(lineNumber, range, body.includes("|") ? "tableRow" : "paragraph"));
  }
  return applySetextHeadings(tokens, text);
}

/** 링크 정의 줄을 가른다. 자리는 **그 줄 안의** 오프셋이다. */
export function linkDefinition(body: string): { label: Range; url: Range } | null {
  const match = linkDefinitionPattern.exec(body);
  if (!match) return null;
  const label = group(match, 1);
  const url = group(match, 2);
  if (!label || !url || url.to <= url.from) return null;
  return { label, url };
}

/**
 * setext 제목을 뒤에서 판정한다 — `제목` 다음 줄이 `===`면 제목 1, `---`면 제목 2. 줄을 하나씩 읽는 동안에는 다음 줄을 모른다.
 *
 * 이것을 안 하면 `제목` 다음의 `---`가 **수평선**이 된다. 번역에서는 밑줄을 번역기에 넘기지 않는 것이 중요하다 — `===`가
 * 되돌아오지 않으면 제목이 문단으로 떨어진다.
 */
function applySetextHeadings(tokens: LineToken[], text: string): LineToken[] {
  const out = [...tokens];
  for (let index = 1; index < out.length; index++) {
    const token = out[index]!;
    if (token.kind !== "paragraph" && token.kind !== "thematicBreak") continue;
    if (token.range.to <= token.range.from) continue;
    if (setextLevel(text.slice(token.range.from, token.range.to)) === null) continue;
    // 바로 위가 문단이어야 한다. 빈 줄 · 목록 · 인용 뒤의 `---`는 수평선이다.
    if (out[index - 1]!.kind !== "paragraph") continue;
    let first = index - 1;
    while (first > 0 && out[first - 1]!.kind === "paragraph") first -= 1;
    for (let at = first; at < index; at++) {
      const old = out[at]!;
      out[at] = line(old.lineNumber, old.range, "heading", [], old.range);
    }
    // 밑줄은 표시다 — 번역 단위가 되지 않게 내용 범위를 비운다.
    out[index] = line(token.lineNumber, token.range, "setextUnderline", [token.range],
      { from: token.range.from, to: token.range.from });
  }
  return out;
}

/** `===`면 1, `---`면 2, 아니면 null. 들여쓰기는 세 칸까지 허용한다(CommonMark). */
function setextLevel(body: string): number | null {
  const trimmed = body.trim();
  if (trimmed.length < 1) return null;
  if ((/^ */.exec(body)![0]).length > 3) return null;
  if (/^=+$/.test(trimmed)) return 1;
  if (/^-+$/.test(trimmed)) return 2;
  return null;
}

// MARK: 링크 · 각주 정의 표

/**
 * 문서에 흩어져 있는 링크 정의(`[참조]: https://example.com`)와 각주 정의(`[^1]: 글`)를 모아 둔다.
 *
 * 왜 필요한가: 참조 링크는 **줄 하나만 보고 풀 수 없다.** 정의를 모르면 `[글][참조]`와 `[^1]`이 평범한 글로 번역기에 넘어가
 * 라벨이 번역되고, 정의 줄은 번역하지 않으므로 참조가 끊어진다.
 */
export class LinkDefinitions {
  static readonly empty = new LinkDefinitions(new Map(), new Set());

  private readonly table: ReadonlyMap<string, string>;
  private readonly footnotes: ReadonlySet<string>;

  private constructor(table: ReadonlyMap<string, string>, footnotes: ReadonlySet<string>) {
    this.table = table;
    this.footnotes = footnotes;
  }

  /** 코드 블록 안의 `[a]: b`는 코드다 — 줄 종류를 이미 가려 둔 `lines`를 받는 까닭이다. */
  static scan(text: string, lines: readonly LineToken[]): LinkDefinitions {
    const footnotes = new Set<string>();
    for (const token of lines) {
      if (token.kind !== "footnoteDefinition" || token.markers.length !== 2) continue;
      const from = token.markers[0]!.to;
      const to = token.markers[1]!.from;
      if (to > from) footnotes.add(normalizeLabel(text.slice(from, to)));
    }
    const table = new Map<string, string>();
    for (const token of lines) {
      if (token.kind !== "linkDefinition" || token.range.to <= token.range.from) continue;
      const body = text.slice(token.range.from, token.range.to);
      const parts = linkDefinition(body);
      if (!parts) continue;
      const label = normalizeLabel(body.slice(parts.label.from, parts.label.to));
      const url = body.slice(parts.url.from, parts.url.to);
      if (label === "" || url === "") continue;
      // 같은 라벨이 두 번 정의되면 **먼저 나온 것**이 이긴다(CommonMark).
      if (!table.has(label)) table.set(label, url);
    }
    return new LinkDefinitions(table, footnotes);
  }

  url(label: string): string | null {
    return this.table.get(normalizeLabel(label)) ?? null;
  }

  hasFootnote(label: string): boolean {
    return this.footnotes.has(normalizeLabel(label));
  }
}

/** 라벨 정규화 — CommonMark의 규칙. 대소문자를 무시하고, 앞뒤 공백을 떼고, 가운데 이어진 공백을 한 칸으로 줄인다. */
function normalizeLabel(label: string): string {
  return label.split(/\s+/).filter((part) => part !== "").join(" ").toLowerCase();
}

// MARK: 글 안의 마디

export type InlineKind =
  | "strong" | "emphasis" | "strikethrough" | "code" | "link" | "image" | "autolink"
  | "footnoteReference" | "math";

export interface InlineToken {
  kind: InlineKind;
  /** 표시까지 넣은 전체. */
  range: Range;
  /** 보이는 글. */
  content: Range;
}

const codePattern = /`([^`\n]+)`/dg;
const imagePattern = /!\[([^\]\n]*)\]\(([^)\s]+)[^)]*\)/dg;
const linkPattern = /\[([^\]\n]+)\]\(([^)\s]+)[^)]*\)/dg;
const autolinkPattern = /<((?:https?|mailto):[^>\s]+)>/dg;
/** 각주 참조. 뒤에 `:`가 오면 정의의 머리이고, `(`가 오면 인라인 링크다. */
const footnoteReferencePattern = /\[\^([^\]\s]+)\](?![:(])/dg;
const referenceImageFull = /!\[([^\]\n]*)\]\[([^\]\n]*)\]/dg;
const referenceLinkFull = /\[([^\]\n]+)\]\[([^\]\n]*)\]/dg;
const referenceImageShortcut = /!\[([^\]\n]+)\](?![[(])/dg;
const referenceLinkShortcut = /(?<!!)\[([^\]\n]+)\](?![[(:])/dg;

function matches(pattern: RegExp, body: string): RegExpExecArray[] {
  pattern.lastIndex = 0;
  return [...body.matchAll(pattern)] as RegExpExecArray[];
}

/**
 * 한 줄의 내용 범위 안에서 글 안의 마디를 찾는다.
 *
 * 차례가 규칙이다(macOS판과 같다): 코드가 먼저 자리를 차지하고(그 안의 `*`는 글자다), 그림 · 링크 · 자동 링크 · 각주 참조 ·
 * 참조 꼴이 뒤를 잇고, 그다음 수식(코드와 링크 주소를 피해야 한다), 마지막이 강조다(수식 안의 `*`를 집어가지 않게).
 *
 * `definitions`가 없으면 참조 링크는 **평범한 글자로 둔다** — 그것이 정의가 없는 참조의 올바른 모습이다.
 */
export function scanInline(text: string, range: Range, definitions = LinkDefinitions.empty): InlineToken[] {
  if (range.to <= range.from) return [];
  const body = text.slice(range.from, range.to);
  const tokens: InlineToken[] = [];
  const claimed = new Set<number>();
  /**
   * 인라인 코드가 차지한 자리. 강조 · 링크의 **내용**에는 코드가 들어갈 수 있다 — `**문서 레벨 `NSUndoManager` 하나**`.
   * 코드가 먼저 자리를 차지하므로, 그것을 봐 주지 않으면 그런 강조가 통째로 빠져 `**`가 번역기를 그대로 지난다(macOS판 실측).
   */
  const codeClaimed = new Set<number>();
  const codeSpans: Range[] = [];

  function insert(set: Set<number>, from: number, to: number): void {
    for (let at = from; at < to; at++) set.add(at);
  }

  function intersects(from: number, to: number): boolean {
    for (let at = from; at < to; at++) if (claimed.has(at)) return true;
    return false;
  }

  function add(kind: InlineKind, match: RegExpExecArray, contentIndex: number): void {
    const full: Range = { from: match.index, to: match.index + match[0].length };
    const inner = group(match, contentIndex);
    const wrapping = kind === "strong" || kind === "emphasis" || kind === "strikethrough"
      || kind === "link" || kind === "image";
    if (wrapping && inner !== null) {
      // 내용 밖(표시)은 비어 있어야 하고, 내용 안에서 차지된 자리는 코드뿐이어야 한다.
      for (let at = full.from; at < full.to; at++) {
        if (at >= inner.from && at < inner.to) continue;
        if (claimed.has(at)) return;
      }
      for (let at = inner.from; at < inner.to; at++) {
        if (claimed.has(at) && !codeClaimed.has(at)) return;
      }
    } else if (intersects(full.from, full.to)) {
      return;
    }
    insert(claimed, full.from, full.to);
    tokens.push({
      kind,
      range: shift(full, range.from),
      content: shift(inner ?? full, range.from),
    });
  }

  // 코드가 먼저 — 그 안은 더 읽지 않는다.
  for (const match of matches(codePattern, body)) {
    const full = { from: match.index, to: match.index + match[0].length };
    add("code", match, 1);
    insert(codeClaimed, full.from, full.to);
    codeSpans.push(full);
  }
  for (const match of matches(imagePattern, body)) add("image", match, 1);
  for (const match of matches(linkPattern, body)) add("link", match, 1);
  for (const match of matches(autolinkPattern, body)) add("autolink", match, 1);

  // 각주 참조. 참조 링크의 축약 꼴(`[참조]`)보다 먼저 — 그쪽 패턴도 `[^1]`에 맞는다.
  for (const match of matches(footnoteReferencePattern, body)) {
    const label = group(match, 1);
    if (!label || !definitions.hasFootnote(body.slice(label.from, label.to))) continue;
    add("footnoteReference", match, 1);
  }

  // 참조 꼴 — 인라인 꼴 **다음**이어야 한다. 해결되는 것만 마디로 만든다(정의가 없으면 평범한 대괄호 글이다).
  for (const [pattern, isImage, labelGroup] of [
    [referenceImageFull, true, 2], [referenceLinkFull, false, 2],
    [referenceImageShortcut, true, 1], [referenceLinkShortcut, false, 1],
  ] as [RegExp, boolean, number][]) {
    for (const match of matches(pattern, body)) {
      const explicit = group(match, labelGroup);
      // 줄인 꼴 `[글][]`은 라벨 자리가 비어 있다 — 보이는 글자를 라벨로 쓴다.
      const label = explicit && explicit.to > explicit.from ? explicit : group(match, 1);
      if (!label || label.to <= label.from) continue;
      if (definitions.url(body.slice(label.from, label.to)) === null) continue;
      add(isImage ? "image" : "link", match, 1);
    }
  }

  // 글 안의 수식. 코드 다음 · 링크 다음 · 강조보다 먼저여야 한다(`core/inlinemath.ts`의 머리글에 규칙이 있다).
  const mathClaimed = new Set<number>();
  if (body.includes("$")) {
    const blocked = new Set(claimed);
    for (const token of tokens) {
      if (token.kind !== "link") continue;
      const inner = shift(token.content, -range.from);
      if (inner.to <= inner.from) continue;
      for (let at = inner.from; at < inner.to; at++) blocked.delete(at);
    }
    // 인라인 코드의 자리는 아래에서 `code: true`로 따로 넣는다 — 링크 글 안의 코드도 그 길로 다시 막히고, 규칙 6(`` $`…`$ ``)이
    // "바로 뒤가 코드인가"를 알 수 있다. 그래서 막은 자리에서는 뺀다(두 꼴로 겹치면 규칙 6이 앞의 것을 집는다).
    for (const span of codeSpans) for (let at = span.from; at < span.to; at++) blocked.delete(at);
    const skips: MathSkip[] = [
      ...codeSpans.map((span) => ({ from: span.from, to: span.to, code: true })),
      ...setRanges(blocked).map((span) => ({ from: span.from, to: span.to, code: false })),
    ].sort((a, b) => a.from - b.from);
    for (const span of inlineMathSpans(body, skips)) {
      tokens.push({
        kind: "math",
        range: shift({ from: span.from, to: span.to }, range.from),
        // 여는 · 닫는 표시를 뺀 안쪽. `` $`…`$ ``는 백틱까지 표시다.
        content: shift({ from: span.from + 1, to: span.to - 1 }, range.from),
      });
      insert(claimed, span.from, span.to);
      insert(mathClaimed, span.from, span.to);
    }
    // `` $`a$b`$ ``가 삼킨 인라인 코드는 더 이상 코드가 아니다 — 수식의 일부다.
    if (mathClaimed.size > 0) {
      for (let index = tokens.length - 1; index >= 0; index--) {
        const token = tokens[index]!;
        if (token.kind === "math") continue;
        const inner = shift(token.range, -range.from);
        if (inner.to <= inner.from) continue;
        if (rangeNumbers(inner).every((at) => mathClaimed.has(at))) tokens.splice(index, 1);
      }
    }
  }

  // 굵게 · 기울임 · 취소선 — CommonMark의 짝 찾기(`emphasis.ts`). 링크의 글은 따로 짝을 찾는다.
  const opaque = new Set(claimed);
  const groups: Range[] = [];
  for (const token of tokens) {
    if (token.kind !== "link") continue;
    const inner = shift(token.content, -range.from);
    for (let at = inner.from; at < inner.to; at++) opaque.delete(at);
    // 링크 글 안의 코드와 **수식**은 여전히 불투명하다 — 그 안의 `*` · `_`는 글자다.
    for (let at = inner.from; at < inner.to; at++) {
      if (codeClaimed.has(at) || mathClaimed.has(at)) opaque.add(at);
    }
    groups.push(inner);
  }
  for (const span of emphasisSpans(body, opaque, groups)) {
    const content = spanContent(span);
    if (content.to <= content.from) continue;
    tokens.push({ kind: span.kind, range: shift(spanRange(span), range.from), content: shift(content, range.from) });
  }

  // 같은 자리에서 시작하면 바깥(긴 것)이 먼저.
  return tokens.sort((a, b) => a.range.from !== b.range.from
    ? a.range.from - b.range.from
    : (b.range.to - b.range.from) - (a.range.to - a.range.from));
}

function rangeNumbers(range: Range): number[] {
  const out: number[] = [];
  for (let at = range.from; at < range.to; at++) out.push(at);
  return out;
}

/** 자리 집합을 이어진 구간으로. */
function setRanges(set: ReadonlySet<number>): Range[] {
  const sorted = [...set].sort((a, b) => a - b);
  const ranges: Range[] = [];
  for (const at of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last.to === at) last.to = at + 1;
    else ranges.push({ from: at, to: at + 1 });
  }
  return ranges;
}

// MARK: 표의 한 행

/**
 * 한 줄을 칸과 구분자로 나눈다 — macOS판 `MarkdownTable.parseRow`와 같다.
 *
 * 두 가지를 피해 간다: `\|`는 칸을 나누지 않는 글자 그대로의 막대이고, 인라인 코드(`` `a|b` ``) 안의 막대도 칸을 나누지 않는다.
 * 둘을 무시하면 한 칸이 둘로 쪼개져 열이 어긋난다.
 */
export function parseTableRow(text: string, range: Range): { cells: Range[]; separators: Range[] } {
  if (range.to <= range.from) return { cells: [], separators: [] };
  const separators: Range[] = [];
  let inCode = false;
  let index = range.from;
  while (index < range.to) {
    const code = text.charCodeAt(index);
    if (code === 92 && index + 1 < range.to) {       // 역슬래시 — 다음 글자를 건너뛴다
      index += 2;
      continue;
    }
    if (code === 96) {                                // 백틱 — 코드 구간 토글
      inCode = !inCode;
      index += 1;
      continue;
    }
    if (code === 124 && !inCode) {                    // 막대
      separators.push({ from: index, to: index + 1 });
      index += 1;
      continue;
    }
    index += 1;
  }

  const bounds: Range[] = [];
  let cursor = range.from;
  for (const separator of separators) {
    bounds.push({ from: cursor, to: separator.from });
    cursor = separator.to;
  }
  bounds.push({ from: cursor, to: range.to });

  const cells: Range[] = [];
  for (const [index, bound] of bounds.entries()) {
    const isEdge = index === 0 || index === bounds.length - 1;
    const trimmed = trimSpaces(text, { from: bound.from, to: Math.max(bound.from, bound.to) });
    // 양 끝의 막대 바깥이 비어 있으면 칸이 아니다(`| a | b |`는 두 칸이다).
    if (isEdge && trimmed.to === trimmed.from && separators.length > 0) continue;
    cells.push(trimmed);
  }
  return { cells, separators };
}

/** 범위 앞뒤의 빈칸 · 탭을 깎는다. 다 깎이면 길이 0인 범위다(시작 자리는 유지한다). */
export function trimSpaces(text: string, range: Range): Range {
  let from = range.from;
  let to = range.to;
  const isBlank = (at: number) => {
    const code = text.charCodeAt(at);
    return code === 32 || code === 9;
  };
  while (from < to && isBlank(from)) from += 1;
  while (to > from && isBlank(to - 1)) to -= 1;
  return { from, to };
}

// MARK: `$$` 수식 블록

/**
 * `$$` 수식 블록이 차지한 줄 번호. 그 줄들은 번역하지 않는다.
 *
 * 왜: `$$` 블록의 줄은 줄 판정으로는 **문단**이다(펜스가 아니므로). 그대로 두면 번역기가 `\int_0^1`을 글로 받아 옮기고, `_` · `*`를
 * 기울임 표시로 보호하면서 수식을 망가뜨린다. 펜스 수식(```` ```math ````)은 코드 줄이라 이미 건너뛴다 — 같은 수식이 쓰는 꼴에
 * 따라 번역되고 안 되면 안 된다. 찾는 규칙은 macOS판 `RenderedBlock`의 `$$` 블록과 같다.
 */
export function mathBlockLines(text: string, lines: readonly LineToken[]): Set<number> {
  const blocked = new Set<number>();
  let index = 0;
  while (index < lines.length) {
    const token = lines[index]!;
    if (token.kind !== "paragraph") {
      index += 1;
      continue;
    }
    const trimmed = text.slice(token.range.from, token.range.to).trim();
    if (!trimmed.startsWith("$$")) {
      index += 1;
      continue;
    }
    if (trimmed !== "$$") {
      // 한 줄짜리 `$$ x $$`. `$$`로 끝나야 하고 안이 비어 있으면 안 된다.
      if (trimmed.length > 4 && trimmed.endsWith("$$") && trimmed.slice(2, -2).trim() !== "") {
        blocked.add(token.lineNumber);
      }
      index += 1;
      continue;
    }
    // 여는 `$$`만 있는 줄 — 다음 `$$`만 있는 줄까지. **빈 줄 · 코드를 만나면 블록이 아니다**(짝 없는 `$$` 하나가 문서 끝까지를
    // 삼키지 않게).
    let close = index + 1;
    let broke = false;
    while (close < lines.length) {
      const next = lines[close]!;
      if (next.kind === "blank" || next.kind === "codeFence" || next.kind === "codeBody") {
        broke = true;
        break;
      }
      if (text.slice(next.range.from, next.range.to).trim() === "$$") break;
      close += 1;
    }
    if (broke || close >= lines.length || close <= index + 1) {
      index += 1;
      continue;
    }
    for (let at = index; at <= close; at++) blocked.add(lines[at]!.lineNumber);
    index = close + 1;
  }
  return blocked;
}

