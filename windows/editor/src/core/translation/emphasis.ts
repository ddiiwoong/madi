// 강조 구분자(`*` · `_` · `~~`)를 **CommonMark의 짝 찾기**로 푼다 — macOS판 `Sources/Madi/Core/EmphasisDelimiters.swift`를 옮긴 것이다.
//
// 번역에 이것이 필요한 까닭: 강조 표시(`**`)를 자리표로 바꿔 지켜야 하는데, 정규식으로 맞추면 겹친 강조가 깨진다. macOS판이
// Notion에서 내보낸 마크다운에서 본 것 — `***굵고 기울임***`이 별표를 남기고, `*바깥 **안** 바깥*`은 기울임이 아예 없었다.
// 지키지 못한 `**`는 번역기를 그대로 지나가고, 번역기는 그것을 지운다.
//
// CommonMark 0.31의 "process emphasis"에서 macOS판이 바꾼 두 가지를 그대로 둔다:
// 1. **한중일 글자 옆의 구분자** — CommonMark는 닫는 `**` 앞이 문장 부호이고 뒤가 글자면 닫지 않아 `**"값"**은`이 굵어지지 않는다.
//    한국어는 조사가 바로 붙으므로 늘 걸린다. 그래서 반대편이 한중일 글자면 공백이나 문장 부호처럼 본다. `_`는 그대로 둔다 —
//    `snake_case`가 기울면 안 된다.
// 2. **짝을 못 찾은 `****`** — 양쪽으로 열고 닫을 수 있는 `****`가 한 번도 쓰이지 않았으면 닫는 `**`와 여는 `**`로 나눠 한 번 더 푼다.

export interface Range {
  from: number;
  to: number;
}

export type EmphasisKind = "strong" | "emphasis" | "strikethrough";

export interface EmphasisSpan {
  kind: EmphasisKind;
  /** 여는 표시와 닫는 표시 — 줄 안의 자리(UTF-16). */
  opener: Range;
  closer: Range;
}

export function spanRange(span: EmphasisSpan): Range {
  return { from: span.opener.from, to: span.closer.to };
}

export function spanContent(span: EmphasisSpan): Range {
  return { from: span.opener.to, to: span.closer.from };
}

const STAR = 0x2a;
const UNDERSCORE = 0x5f;
const TILDE = 0x7e;

interface Run {
  character: number;
  /** 남은 구분자의 시작과 길이. 짝을 지으면 여는 쪽은 끝에서, 닫는 쪽은 앞에서 줄어든다. */
  start: number;
  length: number;
  /** 처음 길이 — 셋의 규칙이 본다. */
  originalLength: number;
  canOpen: boolean;
  canClose: boolean;
  group: number;
}

/**
 * `line` 안의 강조.
 *
 * - `opaque`: 구분자를 찾지 않는 자리 — 인라인 코드 · 자동 링크 · 그림 · 링크의 대괄호와 주소. 그 안의 `*`는 글자다.
 * - `groups`: 따로 짝을 찾는 자리 — 링크의 글. 링크 안과 밖의 구분자는 짝이 되지 않는다(CommonMark와 같다).
 */
export function emphasisSpans(line: string, opaque: ReadonlySet<number>, groups: readonly Range[] = []): EmphasisSpan[] {
  const runs = delimiterRuns(line, opaque, groups);
  if (runs.length === 0) return [];
  const result: EmphasisSpan[] = [];
  for (const group of [...new Set(runs.map((run) => run.group))].sort((a, b) => a - b)) {
    const own = runs.filter((run) => run.group === group);
    let resolved = processEmphasis(own);
    // 짝을 못 찾은 `****`가 있으면 나눠서 한 번 더.
    const unusedQuadruples = [...resolved.unused].filter((index) => {
      const run = own[index]!;
      return run.character === STAR && run.originalLength === 4 && run.canOpen && run.canClose;
    });
    if (unusedQuadruples.length > 0) {
      const split: Run[] = [];
      for (const [index, run] of own.entries()) {
        if (unusedQuadruples.includes(index)) {
          split.push({ character: STAR, start: run.start, length: 2, originalLength: 2, canOpen: false, canClose: true, group });
          split.push({ character: STAR, start: run.start + 2, length: 2, originalLength: 2, canOpen: true, canClose: false, group });
        } else {
          split.push(run);
        }
      }
      resolved = processEmphasis(split);
    }
    result.push(...resolved.spans);
  }
  return result.sort((a, b) => a.opener.from - b.opener.from);
}

function delimiterRuns(line: string, opaque: ReadonlySet<number>, groups: readonly Range[]): Run[] {
  const runs: Run[] = [];
  let index = 0;
  while (index < line.length) {
    const unit = line.charCodeAt(index);
    if ((unit !== STAR && unit !== UNDERSCORE && unit !== TILDE) || opaque.has(index)) {
      index += 1;
      continue;
    }
    if (isEscaped(index, line)) {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < line.length && line.charCodeAt(end) === unit && !opaque.has(end)) end += 1;
    const count = end - index;
    const start = index;
    index = end;
    // `~~`만 취소선이다(GFM). 하나 · 셋 이상은 글자다.
    if (unit === TILDE && count !== 2) continue;

    const before = scalarBefore(start, line);
    const after = scalarAt(end, line);
    const left = isLeftFlanking(before, after, true);
    const right = isRightFlanking(before, after, true);
    let canOpen: boolean;
    let canClose: boolean;
    if (unit === UNDERSCORE) {
      // 낱말 안의 `_`는 강조가 아니다(CommonMark). 한중일 예외도 주지 않는다.
      const strictLeft = isLeftFlanking(before, after, false);
      const strictRight = isRightFlanking(before, after, false);
      canOpen = strictLeft && (!strictRight || isPunctuation(before));
      canClose = strictRight && (!strictLeft || isPunctuation(after));
    } else {
      canOpen = left;
      canClose = right;
    }
    if (!canOpen && !canClose) continue;
    const groupIndex = groups.findIndex((range) => start >= range.from && start < range.to);
    runs.push({
      character: unit, start, length: count, originalLength: count, canOpen, canClose,
      group: groupIndex < 0 ? 0 : groupIndex + 1,
    });
  }
  return runs;
}

/** 앞의 역슬래시가 홀수 개면 이 글자는 `\*`처럼 이스케이프된 글자다. */
export function isEscaped(index: number, line: string): boolean {
  let count = 0;
  let cursor = index - 1;
  while (cursor >= 0 && line.charCodeAt(cursor) === 0x5c) {
    count += 1;
    cursor -= 1;
  }
  return count % 2 === 1;
}

interface Resolution {
  spans: EmphasisSpan[];
  /** 한 번도 쓰이지 않은 구분자 줄(번호). */
  unused: Set<number>;
}

/** CommonMark의 "process emphasis". 닫는 구분자마다 가장 가까운 여는 구분자를 찾고, 그 사이의 구분자는 버린다. */
function processEmphasis(input: readonly Run[]): Resolution {
  const runs = input.map((run) => ({ ...run }));
  const active = runs.map(() => true);
  const used = new Set<number>();
  const spans: EmphasisSpan[] = [];

  for (let closer = 0; closer < runs.length; closer++) {
    if (!active[closer] || !runs[closer]!.canClose) continue;
    while (runs[closer]!.length > 0) {
      const opener = findOpener(closer, runs, active);
      if (opener === null) break;
      const character = runs[closer]!.character;
      const use = character === TILDE ? 2 : (runs[opener]!.length >= 2 && runs[closer]!.length >= 2 ? 2 : 1);
      const openerStart = runs[opener]!.start + runs[opener]!.length - use;
      spans.push({
        kind: character === TILDE ? "strikethrough" : (use === 2 ? "strong" : "emphasis"),
        opener: { from: openerStart, to: openerStart + use },
        closer: { from: runs[closer]!.start, to: runs[closer]!.start + use },
      });
      used.add(opener);
      used.add(closer);
      // 사이의 구분자는 글자가 된다 — 짝이 엇갈리지 않게.
      for (let between = opener + 1; between < closer; between++) active[between] = false;
      runs[opener]!.length -= use;
      runs[closer]!.start += use;
      runs[closer]!.length -= use;
      if (runs[opener]!.length === 0) active[opener] = false;
    }
    if (runs[closer]!.length === 0 || !runs[closer]!.canOpen) active[closer] = false;
  }
  const unused = new Set<number>();
  for (let index = 0; index < runs.length; index++) if (!used.has(index)) unused.add(index);
  return { spans, unused };
}

function findOpener(closer: number, runs: readonly Run[], active: readonly boolean[]): number | null {
  const close = runs[closer]!;
  for (let index = closer - 1; index >= 0; index--) {
    const open = runs[index]!;
    if (active[index] && open.length > 0 && open.canOpen && open.character === close.character
      && !(close.character === TILDE && open.length !== close.length)
      && !breaksRuleOfThree(open, close)) {
      return index;
    }
  }
  return null;
}

/**
 * 셋의 규칙 — 한쪽이 열고 닫기를 다 할 수 있으면, 두 줄의 길이 합이 3의 배수일 때 짝이 아니다(둘 다 3의 배수면 된다).
 * `*foo**bar**baz*`가 기울임 안의 굵게로 읽히는 까닭이다.
 */
function breaksRuleOfThree(open: Run, close: Run): boolean {
  if (open.character === TILDE || (!open.canClose && !close.canOpen)) return false;
  const sum = open.originalLength + close.originalLength;
  return sum % 3 === 0 && !(open.originalLength % 3 === 0 && close.originalLength % 3 === 0);
}

/** 줄 끝은 공백으로 본다(CommonMark) — 그래서 `null`이다. 대리 쌍은 한 글자로 읽는다. */
function scalarBefore(index: number, line: string): string | null {
  if (index <= 0) return null;
  const unit = line.charCodeAt(index - 1);
  if (unit >= 0xdc00 && unit <= 0xdfff && index >= 2) {
    const lead = line.charCodeAt(index - 2);
    if (lead >= 0xd800 && lead <= 0xdbff) return line.slice(index - 2, index);
  }
  return line[index - 1]!;
}

function scalarAt(index: number, line: string): string | null {
  if (index >= line.length) return null;
  const unit = line.charCodeAt(index);
  if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < line.length) {
    const trail = line.charCodeAt(index + 1);
    if (trail >= 0xdc00 && trail <= 0xdfff) return line.slice(index, index + 2);
  }
  return line[index]!;
}

function isLeftFlanking(before: string | null, after: string | null, cjkFriendly: boolean): boolean {
  if (isWhitespace(after)) return false;
  return !isPunctuation(after) || isWhitespace(before) || isPunctuation(before) || (cjkFriendly && isCJK(before));
}

function isRightFlanking(before: string | null, after: string | null, cjkFriendly: boolean): boolean {
  if (isWhitespace(before)) return false;
  return !isPunctuation(before) || isWhitespace(after) || isPunctuation(after) || (cjkFriendly && isCJK(after));
}

const spaceSeparator = /\p{Zs}/u;
/** CommonMark 0.31의 문장 부호 — 유니코드 P(문장 부호)와 S(기호) 갈래. */
const punctuation = /[\p{P}\p{S}]/u;
/** 한글 · 한자 · 가나 · 한중일 기호와 전각 꼴. */
const cjk = new RegExp(
  "[\\u1100-\\u11FF\\u3130-\\u318F\\uA960-\\uA97F\\uAC00-\\uD7FF"
  + "\\u2E80-\\u2FDF\\u3000-\\u303F\\u3040-\\u30FF\\u3100-\\u312F\\u31A0-\\u31FF"
  + "\\u3200-\\u32FF\\u3300-\\u33FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF"
  + "\\uFE30-\\uFE4F\\uFF00-\\uFFEF]|[\\u{20000}-\\u{3134F}]",
  "u",
);

function isWhitespace(scalar: string | null): boolean {
  if (scalar === null) return true;
  if (scalar === "\t" || scalar === "\n" || scalar === "\f" || scalar === "\r" || scalar === " ") return true;
  return spaceSeparator.test(scalar);
}

export function isPunctuation(scalar: string | null): boolean {
  return scalar !== null && punctuation.test(scalar);
}

function isCJK(scalar: string | null): boolean {
  return scalar !== null && cjk.test(scalar);
}
