// 원문과 번역본의 블록을 짝짓고, 한쪽의 스크롤 자리를 다른 쪽 자리로 옮긴다 — macOS판
// `Sources/Madi/Core/BlockAlignment.swift`를 그대로 옮긴 것이다(같은 입력 · 같은 기대값의 시험도 함께 옮겼다).
//
// **자리는 픽셀이 아니라 블록 좌표다.** `3.4`는 네 번째 블록(0부터 센다)의 40% 지점이다. 번역하면 문장 길이가 달라져 같은
// 블록이 두 창에서 높이가 다르다 — 그래서 문서 전체의 비율로 맞추면 갈수록 어긋나고, 블록 번호로 맞춰야 한다. 픽셀로 바꾸는
// 일은 각 창의 레이아웃을 아는 `editor/sidebyside.ts`가 한다.
//
// **짝짓기**는 종류 배열의 최장 공통 부분열(LCS)이다. 번역은 블록 구조를 지키므로 보통 두 배열이 같고, 그때는 앞뒤를 깎는
// 것만으로 끝난다(O(n)). 사람이 한쪽을 고치면 고친 자리 근처만 다르므로 LCS는 그 가운데 구간에만 돈다.
//
// **옮기기**는 짝마다 꼭짓점 두 개((i, j), (i+1, j+1))를 찍은 **단조 구간 선형 사상**이다. 짝지어진 블록 안에서는 비율이
// 그대로 옮겨지고, 짝이 없는 블록이 낀 구간은 둘레의 짝 사이에서 고르게 늘어나거나 줄어든다. 번역본에만 있는 블록은 원문 쪽에서
// 보면 폭이 0인 구간이라, 번역본을 굴려 그 블록을 지나는 동안 원문은 제자리에 서 있다.

import { scanLines, type BlockKind, type LineToken } from "./translation/syntax.ts";

/**
 * 짝을 지을 때 보는 블록의 꼴 — 문자열 하나로 적는다(JavaScript에는 값으로 견주는 enum이 없다). 내용은 보지 않는다 —
 * 번역하면 내용은 전부 다르다.
 *
 * 표의 행 · 열 수와 코드 블록의 언어는 **일부러 뺐다.** 한쪽 창에서 행을 하나 더하거나 언어 이름을 고쳐도 같은 블록이다.
 * 제목 수준은 남겼다 — 번역이 바꾸지 않고, 남겨야 `## 가`와 `### 나`가 엇갈려 짝지어지지 않는다.
 */
export type BlockKey =
  | "paragraph" | `heading:${number}` | "quote" | "list:ordered" | "list:bullet"
  | "codeBlock" | "table" | "thematicBreak" | "blankLines";

/** 블록 하나 — 종류와 그 블록이 차지한 줄(1부터, 끝 줄을 넣는다). */
export interface DocumentBlock {
  key: BlockKey;
  firstLine: number;
  lastLine: number;
}

export interface BlockPair {
  source: number;
  target: number;
}

/**
 * LCS 표의 칸 수 상한. 넘으면 그 가운데 구간은 짝을 짓지 않고 비율로 옮긴다.
 *
 * 앞뒤를 깎은 뒤의 구간이 이만큼 크다는 것은 두 문서가 블록 수천 개에 걸쳐 다르다는 뜻이다 — 짝이 무엇이든 그 구간의 스크롤
 * 맞추기는 근사일 수밖에 없고, 수천만 칸의 표를 스크롤 중에 만드는 비용을 치를 이유가 없다.
 */
export const cellLimit = 2_000_000;

interface Anchor {
  x: number;
  y: number;
}

/** 짝지어진 블록. 원문 번호와 번역본 번호가 **둘 다** 엄격히 늘어난다. */
export class BlockAlignment {
  readonly pairs: readonly BlockPair[];
  readonly sourceCount: number;
  readonly targetCount: number;
  private readonly forward: readonly Anchor[];
  private readonly backward: readonly Anchor[];

  constructor(pairs: readonly BlockPair[], sourceCount: number, targetCount: number) {
    this.pairs = pairs;
    this.sourceCount = sourceCount;
    this.targetCount = targetCount;
    const anchors = anchorsOf(pairs, sourceCount, targetCount);
    this.forward = anchors;
    this.backward = anchors.map((anchor) => ({ x: anchor.y, y: anchor.x }));
  }

  /** 원문 자리 → 번역본 자리. */
  targetPositionForSource(position: number): number {
    return interpolate(this.forward, position, this.sourceCount);
  }

  /** 번역본 자리 → 원문 자리. */
  sourcePositionForTarget(position: number): number {
    return interpolate(this.backward, position, this.targetCount);
  }
}

export function alignBlockKeys(source: readonly BlockKey[], target: readonly BlockKey[]): BlockAlignment {
  const n = source.length;
  const m = target.length;
  const pairs: BlockPair[] = [];

  // 앞을 깎는다.
  let head = 0;
  while (head < n && head < m && source[head] === target[head]) {
    pairs.push({ source: head, target: head });
    head += 1;
  }
  // 뒤를 깎는다. 앞에서 짝지은 것과 겹치지 않게 head에서 멈춘다.
  let tail = 0;
  while (tail < n - head && tail < m - head && source[n - 1 - tail] === target[m - 1 - tail]) {
    tail += 1;
  }

  const a = source.slice(head, n - tail);
  const b = target.slice(head, m - tail);
  if (a.length > 0 && b.length > 0 && (a.length + 1) * (b.length + 1) <= cellLimit) {
    for (const pair of lcs(a, b)) {
      pairs.push({ source: head + pair.source, target: head + pair.target });
    }
  }

  for (let k = 0; k < tail; k++) {
    pairs.push({ source: n - tail + k, target: m - tail + k });
  }
  return new BlockAlignment(pairs, n, m);
}

export function alignBlocks(source: readonly DocumentBlock[], target: readonly DocumentBlock[]): BlockAlignment {
  return alignBlockKeys(source.map((block) => block.key), target.map((block) => block.key));
}

/**
 * 꼭짓점: 문서 처음(0, 0), 짝마다 블록의 처음과 끝, 문서 끝(n, m).
 *
 * 짝이 두 좌표 모두에서 엄격히 늘어나므로 꼭짓점도 두 좌표 모두에서 줄지 않는다 — 그래서 (x, y) 순으로 정렬한 배열과
 * (y, x) 순으로 정렬한 배열이 같은 순서다.
 */
function anchorsOf(pairs: readonly BlockPair[], sourceCount: number, targetCount: number): Anchor[] {
  const out: Anchor[] = [{ x: 0, y: 0 }];
  const push = (point: Anchor): void => {
    const last = out[out.length - 1]!;
    if (last.x !== point.x || last.y !== point.y) out.push(point);
  };
  for (const pair of pairs) {
    push({ x: pair.source, y: pair.target });
    push({ x: pair.source + 1, y: pair.target + 1 });
  }
  push({ x: sourceCount, y: targetCount });
  return out;
}

/**
 * 단조 구간 선형 보간. x가 같은 꼭짓점이 여럿이면(상대 쪽에만 있는 블록) **가장 뒤의 것**을 쓴다 — 짝지어진 블록의 처음에
 * 서 있으면 상대도 그 블록의 처음에 서야 하고, 상대 쪽에만 있는 블록 앞에 서면 안 된다.
 */
function interpolate(anchors: readonly Anchor[], raw: number, upper: number): number {
  const first = anchors[0];
  if (first === undefined) return 0;
  const x = Math.min(Math.max(Number.isFinite(raw) ? raw : 0, 0), upper);
  // x 이하인 마지막 꼭짓점을 찾는다.
  let lo = 0;
  let hi = anchors.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (anchors[mid]!.x <= x) lo = mid;
    else hi = mid - 1;
  }
  const left = anchors[lo]!;
  if (left.x > x) return first.y;
  const right = anchors[lo + 1];
  if (right === undefined) return left.y;
  const width = right.x - left.x;
  if (width <= 0) return left.y;
  return left.y + ((x - left.x) / width) * (right.y - left.y);
}

/** 고전적인 LCS. 짝을 앞에서부터 돌려준다. */
function lcs(a: readonly BlockKey[], b: readonly BlockKey[]): BlockPair[] {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  // table[i][j] = a[i…]와 b[j…]의 LCS 길이. 뒤에서부터 채워야 앞에서부터 짝을 뽑는다.
  const table = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1]! + 1
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const out: BlockPair[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ source: i, target: j });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return out;
}

// MARK: 글 → 블록

/**
 * 마크다운을 블록으로 나눈다. 줄 판정은 `core/translation/syntax.ts`의 `scanLines`가 하고(번역이 쓰는 그 판정 그대로),
 * 여기서는 **이어진 같은 종류의 줄을 한 덩어리로 묶는** 일만 한다.
 *
 * CodeMirror의 구문 나무를 쓰지 않는 까닭은 `syntax.ts`와 같다 — 이 함수는 순수 함수여야 하고, 시험이 편집기 상태 없이
 * 돌아야 한다. 그리고 두 창의 블록을 **같은 규칙**으로 세어야 짝짓기가 맞는다.
 */
export function documentBlocks(text: string): DocumentBlock[] {
  const lines = scanLines(text);
  const blocks: DocumentBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    const body = (from: number, to: number, key: BlockKey): void => {
      blocks.push({ key, firstLine: lines[from]!.lineNumber, lastLine: lines[to]!.lineNumber });
    };
    switch (line.kind) {
      case "blank": {
        let end = index;
        while (end + 1 < lines.length && lines[end + 1]!.kind === "blank") end += 1;
        body(index, end, "blankLines");
        index = end + 1;
        break;
      }
      case "codeFence": {
        // 여는 펜스부터 닫는 펜스까지. 닫히지 않은 펜스는 문서 끝까지가 한 블록이다(`scanLines`도 그렇게 읽는다).
        let close = index + 1;
        while (close < lines.length && lines[close]!.kind !== "codeFence") close += 1;
        const end = Math.min(close, lines.length - 1);
        body(index, end, "codeBlock");
        index = end + 1;
        break;
      }
      case "heading": {
        // setext 제목은 밑줄 한 줄이 따라온다 — 수준은 밑줄의 글자가 정한다(`=`는 1, `-`는 2).
        const next = lines[index + 1];
        if (next?.kind === "setextUnderline") {
          const underline = text.slice(next.range.from, next.range.to).trim();
          body(index, index + 1, `heading:${underline.startsWith("=") ? 1 : 2}`);
          index += 2;
        } else {
          body(index, index, `heading:${headingLevel(text, line)}`);
          index += 1;
        }
        break;
      }
      case "thematicBreak":
        body(index, index, "thematicBreak");
        index += 1;
        break;
      case "quote": {
        const end = runEnd(lines, index, (kind) => kind === "quote");
        body(index, end, "quote");
        index = end + 1;
        break;
      }
      case "listItem": {
        // 목록은 이어진 항목 전체가 한 블록이다. 항목 사이의 문단 줄(이어 쓴 줄)도 그 목록에 든다.
        const ordered = /^\s*\d/.test(text.slice(line.range.from, line.range.to));
        const end = runEnd(lines, index, (kind) => kind === "listItem" || kind === "paragraph");
        body(index, end, ordered ? "list:ordered" : "list:bullet");
        index = end + 1;
        break;
      }
      case "tableRow":
      case "tableDelimiter": {
        const end = runEnd(lines, index, (kind) => kind === "tableRow" || kind === "tableDelimiter");
        body(index, end, "table");
        index = end + 1;
        break;
      }
      default: {
        // 문단 · 링크 정의 · 각주 정의 · 짝 없는 setext 밑줄 — 이어진 것을 한 문단으로.
        const end = runEnd(lines, index, (kind) =>
          kind === "paragraph" || kind === "linkDefinition" || kind === "footnoteDefinition" || kind === "setextUnderline");
        body(index, end, "paragraph");
        index = end + 1;
        break;
      }
    }
  }
  return blocks;
}

function runEnd(lines: readonly LineToken[], from: number, inRun: (kind: BlockKind) => boolean): number {
  let end = from;
  while (end + 1 < lines.length && inRun(lines[end + 1]!.kind)) end += 1;
  return end;
}

function headingLevel(text: string, line: LineToken): number {
  const body = text.slice(line.range.from, line.range.to);
  const hashes = /^\s{0,3}(#{1,6})/.exec(body);
  return hashes ? hashes[1]!.length : 1;
}

/** 블록의 글 안 자리 — 블록의 처음 · 끝(픽셀이 아니라 그 창이 잰 값). `editor/sidebyside.ts`가 채운다. */
export interface BlockExtent {
  top: number;
  bottom: number;
}

/**
 * 잰 높이에서 블록 좌표로 — `y`가 든 블록 번호 + 그 블록 안의 비율.
 *
 * 블록이 없으면 0이다. `y`가 마지막 블록보다 아래면 블록 수(문서 끝)다.
 */
export function blockPositionAt(y: number, extents: readonly BlockExtent[]): number {
  if (extents.length === 0) return 0;
  for (const [index, extent] of extents.entries()) {
    if (y < extent.bottom || index === extents.length - 1) {
      const height = extent.bottom - extent.top;
      if (height <= 0) return index;
      return index + Math.min(Math.max((y - extent.top) / height, 0), 1);
    }
  }
  return extents.length;
}

/** 블록 좌표에서 잰 높이로 — `blockPositionAt`의 반대. */
export function yForBlockPosition(position: number, extents: readonly BlockExtent[]): number {
  if (extents.length === 0) return 0;
  const clamped = Math.min(Math.max(Number.isFinite(position) ? position : 0, 0), extents.length);
  const index = Math.min(Math.floor(clamped), extents.length - 1);
  const extent = extents[index]!;
  return extent.top + (clamped - index) * (extent.bottom - extent.top);
}
