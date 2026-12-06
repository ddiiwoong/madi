// 마크다운을 **번역할 단위**와 **건드리지 않을 조각**으로 가른다 — macOS판 `Sources/Madi/Core/MarkdownTranslationPlan.swift`를
// 그대로 옮긴 것이다. 번역기가 Apple 번역에서 Bergamot으로 바뀌어도 이 규칙은 그대로다: 어떤 번역기든 마크업을 통과시키면
// 안 되고, 마커마다 잘라 넘기면 문장의 문맥이 사라진다.
//
// macOS판이 실측으로 적어 둔 것(Apple 번역 ko→en):
//
//     본문은 **굵게**와 `인라인 코드`, [문서 링크](…)를 포함합니다.
//     → The main text is**Boldly**Wow`인라인 코드`,[Document link](…)Includes.
//
// 13조각이 각각 문맥 없이 번역돼 말이 되지 않았다. 그래서 **문장을 통째로 넘기고 보호할 구간만 자리표로 바꾼다.**
//
// 번역기는 자리표를 **가끔 잃는다**. 그래서 번역 뒤에 자리표가 온전한지 보고(`Unit.isIntact`), 아니면 다른 꼴로 다시 번역하고,
// 그래도 안 되면 자리표 없이 글 조각마다 따로 번역한다(`Unit.runTexts`). 마지막 길은 문맥을 잃지만 **링크와 각주가 깨지지
// 않는다** — 깨진 문장보다 어색한 문장이 낫다.
//
// 불변식: **모든 조각을 이으면 원문과 글자 하나까지 같다**(`source`). 번역을 하나도 하지 않아도 문서가 그대로 복원된다.

import {
  LinkDefinitions, mathBlockLines, parseTableRow, scanInline, scanLines, trimSpaces,
  type InlineToken, type LineToken, type Range,
} from "./syntax.ts";

// MARK: 자리표의 꼴

/**
 * 자리표의 꼴. 번호를 감싸는 표시가 다르다.
 *
 * macOS판 실측(Apple 번역, macOS 27.0.1). 링크 · 강조 · 각주가 든 문장마다 자리표가 **모두 정확히 한 번, 여는 것이 닫는 것보다
 * 앞에** 돌아왔는지 센 것:
 *
 *     꼴            ko→en   ko→ja   en→ko
 *     {{0}}         13/14   14/14   6/6
 *     ⟦0⟧           13/14   14/14   6/6
 *     §0§           13/14   14/14   6/6
 *     <g0>…</g0>     9/14   10/14   3/6
 *
 * 어느 꼴도 늘 통과하지는 않고 **잃는 문장이 꼴마다 다르다** — 그래서 다시 번역할 때 꼴을 바꾼다. 끝 표시가 있어야 한다:
 * `X1` 같은 꼴은 뒤에 숫자가 오면(`X12026년`) 어디까지가 자리표인지 알 수 없다.
 */
export type TokenForm = "braces" | "brackets" | "section";

/** 써 볼 순서. */
export const tokenFormPreference: readonly TokenForm[] = ["braces", "brackets", "section"];

export function formToken(form: TokenForm, index: number): string {
  switch (form) {
    case "braces": return `{{${index}}}`;
    case "brackets": return `⟦${index}⟧`;
    case "section": return `§${index}§`;
  }
}

/** 이 꼴의 표시. 단위의 글에 이것이 있으면 그 꼴은 쓰지 않는다 — 문서에 원래 있던 `{{0}}`를 자리표로 잘못 되돌리게 된다. */
function formMarkers(form: TokenForm): readonly string[] {
  switch (form) {
    case "braces": return ["{{", "}}"];
    case "brackets": return ["⟦", "⟧"];
    case "section": return ["§"];
  }
}

const loosePatterns: Record<TokenForm, RegExp> = {
  braces: /\{\{\s*(\d+)\s*\}\}/g,
  brackets: /⟦\s*(\d+)\s*⟧/g,
  section: /§\s*(\d+)\s*§/g,
};

/** 번역기가 자리표 안에 넣은 공백을 걷는다(`{{ 0 }}` → `{{0}}`). */
export function normalizeTokens(form: TokenForm, text: string): string {
  return text.replace(loosePatterns[form], formToken(form, 0).replace("0", "$1"));
}

/** 어느 꼴이든 자리표 하나에 맞는 정규식. 조각기가 이 안에서 자르지 않는다. */
export const anyTokenPattern = /\{\{\d+\}\}|⟦\d+⟧|§\d+§/g;

// MARK: 보호 구간

/**
 * 보호 구간 하나.
 *
 * 번역기가 자리표 주변에 공백을 넣는 것을 macOS판이 실측했다 — `[문서 링크]`의 여는 `[`를 자리표로 바꿔 넘기면
 * `⟦3⟧ document links`로 돌아와 `[ document links]`가 됐다.
 *
 * 그런데 "원문에 공백이 없었으니 지운다"는 규칙만으로는 **틀린다.** 한국어는 조사가 붙어 `**굵게**와`처럼 공백이 없지만 영어는
 * `**bold** and`처럼 공백이 있어야 한다. 그래서 **구분자가 여는 쪽인지 닫는 쪽인지**를 함께 들고, 지우는 방향을 그것으로 정한다:
 *
 * - 여는 구분자(`[`, 여는 `**`): 자리표 **뒤**의 공백을 지운다 → `[document`
 * - 닫는 구분자(`](url)`, 닫는 `**`): 자리표 **앞**의 공백을 지운다 → `links]`
 * - 그 자체로 완결된 구간(인라인 코드, 자동 링크): 공백을 건드리지 않는다
 */
export type SpanRole = "opening" | "closing" | "standalone";

export interface ProtectedSpan {
  readonly text: string;
  readonly role: SpanRole;
  /** 원문에서 **지울 쪽**(opening이면 뒤, closing이면 앞)에 공백이 있었는가. 있었다면 번역기가 넣은 것이 아니다. */
  readonly hadAdjacentSpace: boolean;
  /** 표의 칸 구분자 `|`인가. 이것이 옮겨지면 칸 수가 바뀐다(`Unit.keepsStructure`). */
  readonly isCellSeparator: boolean;
}

// MARK: 단위

export type Piece =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "token"; readonly index: number };

const letter = /\p{L}/u;
const letterOrNumber = /[\p{L}\p{N}]/u;

/** 글자가 하나라도 있는가. 문장부호 · 공백 · 숫자뿐인 조각은 번역기에 넘기지 않는다. */
export function isTranslatable(text: string): boolean {
  return letter.test(text);
}

/** 앞뒤의 빈칸 · 탭만 뗀 글(줄바꿈은 줄 안에 없다). */
function core(value: string): string {
  return value.replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
}

/** 번역기에 넘기는 단위 하나. 보통 한 줄의 본문 또는 표의 한 행이다. */
export class Unit {
  readonly pieces: readonly Piece[];
  /** 자리표 번호 순서대로의 보호 구간. */
  readonly protectedSpans: readonly ProtectedSpan[];
  /**
   * 표의 행일 때만: 같은 행을 **칸마다** 나눈 계획. 행 번역이 칸 구조를 지키지 못했을 때(`keepsStructure`가 거짓) 그 행만
   * 이것으로 다시 번역한다.
   */
  readonly cellFallback: TranslationPlan | null;
  /** 처음 쓸 자리표 꼴 — 이 단위의 글과 부딪히지 않는 첫 꼴. */
  readonly form: TokenForm;

  constructor(pieces: readonly Piece[], protectedSpans: readonly ProtectedSpan[], cellFallback: TranslationPlan | null = null) {
    this.pieces = pieces;
    this.protectedSpans = protectedSpans;
    this.cellFallback = cellFallback;
    this.form = usableForms(pieces)[0] ?? "braces";
  }

  /** 번역기에 넘기는 글. 보호 구간은 자리표로 바뀌어 있다. */
  get text(): string {
    return this.textIn(this.form);
  }

  textIn(form: TokenForm): string {
    return this.pieces.map((piece) => piece.kind === "text" ? piece.value : formToken(form, piece.index)).join("");
  }

  /** 다시 번역할 때 써 볼 다른 꼴들. */
  get alternateForms(): TokenForm[] {
    return usableForms(this.pieces).filter((form) => form !== this.form);
  }

  /**
   * 여는 구간 → 그것을 닫는 구간(번호). 인라인 토큰은 서로 겹치지 않으므로 짝은 스택으로 찾으면 된다.
   */
  private get pairs(): { open: number; close: number }[] {
    const stack: number[] = [];
    const out: { open: number; close: number }[] = [];
    for (const [index, span] of this.protectedSpans.entries()) {
      if (span.role === "opening") stack.push(index);
      else if (span.role === "closing") {
        const open = stack.pop();
        if (open !== undefined) out.push({ open, close: index });
      }
    }
    return out;
  }

  /**
   * 번역문의 자리표가 온전한가 — 자리표마다 **정확히 한 번** 나오고, 여는 것이 닫는 것보다 앞이다. 거짓이면 그대로 되돌리면
   * 링크 · 강조 · 각주가 깨진다(잃은 구간은 단위 끝에 붙는다).
   */
  isIntact(translated: string, form: TokenForm = this.form): boolean {
    if (this.protectedSpans.length === 0) return true;
    const text = normalizeTokens(form, translated);
    const positions: number[] = [];
    for (let index = 0; index < this.protectedSpans.length; index++) {
      const token = formToken(form, index);
      const found = text.indexOf(token);
      if (found < 0 || text.indexOf(token, found + token.length) >= 0) return false;
      positions.push(found);
    }
    for (const pair of this.pairs) {
      if (!(positions[pair.open]! < positions[pair.close]!)) return false;
      // 감싼 글이 있었으면 번역문에도 있어야 한다. 번역기가 글을 밖으로 빼고 표시만 남기면 `with ****`가 된다(실측).
      if (!this.hasContentBetween(pair)) continue;
      const openToken = formToken(form, pair.open);
      const from = text.indexOf(openToken) + openToken.length;
      const to = text.indexOf(formToken(form, pair.close));
      let inner = text.slice(from, to);
      for (let index = 0; index < this.protectedSpans.length; index++) {
        inner = inner.split(formToken(form, index)).join("");
      }
      if (inner.trim() === "") return false;
    }
    return true;
  }

  /** 원문에서 이 짝이 감싼 글에 글자가 있는가. */
  private hasContentBetween(pair: { open: number; close: number }): boolean {
    let inside = false;
    for (const piece of this.pieces) {
      if (piece.kind === "token") {
        if (piece.index === pair.open) inside = true;
        else if (piece.index === pair.close) return false;
      } else if (inside && isTranslatable(piece.value)) {
        return true;
      }
    }
    return false;
  }

  /**
   * 번역문이 표의 칸 구조를 지키는가. 칸 구분자가 없는 단위는 늘 참이다.
   *
   * 왜 있는가(macOS판 실측): 행을 통째로 넘기면 문맥이 살아 번역이 나아지지만, 번역기가 자리표를 **옮기거나 복제한다.**
   * 저장소 문서 다섯을 번역했더니 표 두 개의 열 수가 바뀌었다 — 닫는 `**`가 마지막 `|` 뒤로 가 칸이 하나 늘었고, 다른 행에서는
   * 구분자 하나가 두 번 나와 `|`가 다섯 개가 됐다.
   *
   * 검사하는 것: 자리표가 **각각 정확히 한 번** 나온다, 구분자가 **순서대로** 나온다, 인라인 자리표가 원문과 **같은 칸**에
   * 있다, 원문에서 구분자 앞뒤에 글이 없었으면 번역문에도 없다(있으면 칸이 생긴다).
   */
  keepsStructure(translated: string): boolean {
    const separators: number[] = [];
    for (const [index, span] of this.protectedSpans.entries()) if (span.isCellSeparator) separators.push(index);
    if (separators.length === 0) return true;
    const source = this.text;
    const text = normalizeTokens(this.form, translated);

    const positions: number[] = [];
    for (let index = 0; index < this.protectedSpans.length; index++) {
      const token = formToken(this.form, index);
      const found = text.indexOf(token);
      if (found < 0 || text.indexOf(token, found + token.length) >= 0) return false;
      positions.push(found);
    }

    const separatorPositions = separators.map((index) => positions[index]!);
    for (let at = 1; at < separatorPositions.length; at++) {
      if (separatorPositions[at - 1]! >= separatorPositions[at]!) return false;
    }
    for (let index = 0; index < this.protectedSpans.length; index++) {
      if (this.protectedSpans[index]!.isCellSeparator) continue;
      const sourceCell = separators.filter((at) => at < index).length;
      const translatedCell = separatorPositions.filter((at) => at < positions[index]!).length;
      if (sourceCell !== translatedCell) return false;
    }

    const isBlank = (value: string) => /^[ \t]*$/.test(value);
    const firstToken = formToken(this.form, separators[0]!);
    const lastToken = formToken(this.form, separators[separators.length - 1]!);
    const sourceFirst = source.indexOf(firstToken);
    const translatedFirst = text.indexOf(firstToken);
    if (sourceFirst >= 0 && isBlank(source.slice(0, sourceFirst))
      && translatedFirst >= 0 && !isBlank(text.slice(0, translatedFirst))) return false;
    const sourceLast = source.indexOf(lastToken);
    const translatedLast = text.indexOf(lastToken);
    if (sourceLast >= 0 && isBlank(source.slice(sourceLast + lastToken.length))
      && translatedLast >= 0 && !isBlank(text.slice(translatedLast + lastToken.length))) return false;
    return true;
  }

  /**
   * 번역문의 자리표를 원문 조각으로 되돌린다.
   *
   * 번역기가 자리표를 잃었으면 그 조각은 되살릴 자리가 없다 — 끝에 붙인다. 잃는 쪽이 지우는 쪽보다 낫다(코드나 링크가 조용히
   * 사라지지 않는다). 번역기에서 온 글은 `isIntact`로 먼저 걸러 이 길에 거의 오지 않는다.
   */
  restored(translated: string, form: TokenForm = this.form): string {
    let out = normalizeTokens(form, translated);
    const missing: string[] = [];

    for (const [index, span] of this.protectedSpans.entries()) {
      const token = formToken(form, index);
      if (!out.includes(token)) {
        missing.push(span.text);
        continue;
      }
      if (!span.hadAdjacentSpace) {
        if (span.role === "opening") out = removingSpaceAfter(token, out);
        else if (span.role === "closing") out = removingSpaceBefore(token, out);
      }
      out = out.split(token).join(span.text);
    }
    return missing.length === 0 ? out : out + missing.join("");
  }

  /**
   * 자리표 없이 따로 번역할 글 조각들(글자가 있는 것만, 앞뒤 공백을 뗀 것). 꼴을 바꿔도 자리표가 온전하지 않을 때 쓴다 —
   * 문맥을 잃지만 보호 구간은 번역기를 거치지 않으므로 **깨질 수가 없다.**
   */
  get runTexts(): string[] {
    const out: string[] = [];
    for (const piece of this.pieces) {
      if (piece.kind !== "text") continue;
      const value = core(piece.value);
      if (isTranslatable(value)) out.push(value);
    }
    return out;
  }

  /**
   * `runTexts`를 번역한 것으로 단위를 다시 짓는다. 원문의 공백은 그대로 둔다.
   *
   * @param wordSpacing 대상 언어가 낱말 사이를 띄우는가. 한국어는 조사가 붙어 `**굵게**와`처럼 공백이 없지만, 따로 번역한
   *   `and`는 `**bold** and`로 띄워야 한다 — 닫는 구간 뒤, 여는 구간 앞에서 글자끼리 붙으면 띄운다. 일본어 · 중국어는 띄우지 않는다.
   */
  reassembled(runs: readonly string[], wordSpacing: boolean): string {
    let out = "";
    let next = 0;
    /** 바로 앞에 놓은 것이 닫는(또는 독립) 구간인가. */
    let afterClosing = false;
    for (const piece of this.pieces) {
      if (piece.kind === "token") {
        const span = this.protectedSpans[piece.index]!;
        if (wordSpacing && span.role === "opening" && !span.hadAdjacentSpace
          && out.length > 0 && letterOrNumber.test(out[out.length - 1]!)) {
          out += " ";
        }
        out += span.text;
        afterClosing = span.role !== "opening";
        continue;
      }
      const value = piece.value;
      const inner = core(value);
      const leading = (/^[ \t]*/.exec(value)![0]);
      const trailing = (/[ \t]*$/.exec(value.slice(leading.length))![0]);
      let body = inner;
      if (isTranslatable(inner)) {
        body = core(runs[next] ?? inner);
        next += 1;
      }
      if (wordSpacing && afterClosing && leading === "" && body.length > 0 && letterOrNumber.test(body[0]!)) {
        out += " ";
      }
      out += leading + body + trailing;
      afterClosing = false;
    }
    return out;
  }
}

/** 글에 표시가 나오지 않는 꼴들(선호 순). */
function usableForms(pieces: readonly Piece[]): TokenForm[] {
  const text = pieces.map((piece) => piece.kind === "text" ? piece.value : "").join("");
  return tokenFormPreference.filter((form) => !formMarkers(form).some((marker) => text.includes(marker)));
}

/** 자리표는 번호마다 유일하므로 첫 등장만 보면 된다. */
function removingSpaceAfter(token: string, text: string): string {
  const at = text.indexOf(token);
  const after = at + token.length;
  if (at < 0 || after >= text.length || text[after] !== " ") return text;
  return text.slice(0, after) + text.slice(after + 1);
}

function removingSpaceBefore(token: string, text: string): string {
  const at = text.indexOf(token);
  if (at <= 0 || text[at - 1] !== " ") return text;
  return text.slice(0, at - 1) + text.slice(at);
}

// MARK: 계획

export type Segment =
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "unit"; readonly unit: Unit };

export class AssemblyCountMismatch extends Error {
  readonly expected: number;
  readonly got: number;

  constructor(expected: number, got: number) {
    super(`번역한 조각 수가 맞지 않습니다: ${expected}개를 기다렸는데 ${got}개입니다`);
    this.name = "AssemblyCountMismatch";
    this.expected = expected;
    this.got = got;
  }
}

export class TranslationPlan {
  readonly segments: readonly Segment[];

  constructor(segments: readonly Segment[]) {
    this.segments = segments;
  }

  get units(): Unit[] {
    return this.segments.flatMap((segment) => segment.kind === "unit" ? [segment.unit] : []);
  }

  /** 번역기에 넘길 글들. `assembled`에 같은 개수 · 순서로 돌려준다. */
  get translatableTexts(): string[] {
    return this.units.map((unit) => unit.text);
  }

  /** 조각을 모두 이은 원문. 불변식 검사의 대상이다. */
  get source(): string {
    return this.segments
      .map((segment) => segment.kind === "literal" ? segment.value : segment.unit.restored(segment.unit.text))
      .join("");
  }

  get translatableCharacterCount(): number {
    return this.units.reduce((sum, unit) => sum + unit.text.length, 0);
  }

  /**
   * @param replacing 단위 번호 → **이미 복원된** 글. 칸 구조를 지키지 못한 표 행을 칸 단위로 다시 번역한 결과가 여기로 온다.
   */
  assembled(translations: readonly string[], replacing: ReadonlyMap<number, string> = new Map()): string {
    const expected = this.units.length;
    if (translations.length !== expected) throw new AssemblyCountMismatch(expected, translations.length);
    let index = 0;
    let out = "";
    for (const segment of this.segments) {
      if (segment.kind === "literal") {
        out += segment.value;
        continue;
      }
      out += replacing.get(index) ?? segment.unit.restored(translations[index]!);
      index += 1;
    }
    return out;
  }
}

// MARK: 짓기

export function makePlan(text: string): TranslationPlan {
  if (text.length === 0) return new TranslationPlan([]);
  const lines = scanLines(text);
  // 정의를 알아야 참조 링크(`[글][참조]`)와 각주 참조(`[^1]`)를 인라인 토큰으로 받는다. 모르면 둘 다 평범한 글로 번역기에
  // 넘어가 라벨이 번역되고, 정의 줄은 번역하지 않으므로 참조가 끊어진다.
  const definitions = LinkDefinitions.scan(text, lines);
  const mathLines = mathBlockLines(text, lines);

  const builder = new Builder(text, definitions);
  let cursor = 0;
  for (const token of lines) {
    if (token.range.from > cursor) builder.literal({ from: cursor, to: token.range.from });
    if (mathLines.has(token.lineNumber)) {
      if (token.range.to > token.range.from) builder.literal(token.range);
    } else {
      appendLine(token, builder, text);
    }
    cursor = Math.max(cursor, token.range.to);
  }
  if (cursor < text.length) builder.literal({ from: cursor, to: text.length });
  return new TranslationPlan(builder.finish());
}

function appendLine(token: LineToken, builder: Builder, text: string): void {
  if (token.range.to <= token.range.from) return;

  switch (token.kind) {
    case "codeFence":
    case "codeBody":
    case "thematicBreak":
    case "tableDelimiter":
    case "blank":
      builder.literal(token.range);
      return;

    case "setextUnderline":
      // 밑줄은 번역할 글이 아니라 표시다. 번역기에 넘기면 `===`가 되돌아오지 않아 제목이 문단으로 떨어진다.
      builder.literal(token.range);
      return;

    case "linkDefinition":
      // 라벨도 주소도 번역하지 않는다. 주소를 번역기에 넘기면 링크가 깨지고, **라벨을 번역하면 그 라벨을 가리키던 본문의
      // 참조가 전부 끊어진다** — 본문 쪽은 인라인 단위로 번역되므로 둘이 따로 번역돼 서로 어긋난다.
      builder.literal(token.range);
      return;

    case "tableRow":
      appendTableRow(token.range, builder, text);
      return;

    case "heading":
    case "quote":
    case "listItem":
    case "paragraph":
    case "footnoteDefinition": {
      // 각주 정의는 머리(`[^1]: `)가 앞머리로 남고 각주 글만 번역된다 — 목록 표지와 같다.
      //
      // 내용 앞뒤의 공백은 번역기에 넘기지 않는다(macOS판 실측). 목록 항목의 이어지는 줄 `   링크는 파란 밑줄.`은 문단 줄이라
      // 내용이 줄 전체인데, 앞 공백까지 넘기면 번역기가 버리고 그 줄이 **목록 밖으로 떨어진다** — 저장소 문서 다섯 중 셋이
      // 그렇게 블록 구조가 바뀌었다. 뒤 공백 둘(하드 줄바꿈)도 같은 이유로 지킨다.
      const content = trimSpaces(text, token.content);
      const hasContent = content.to > content.from;
      const contentStart = hasContent ? content.from : token.range.to;
      if (contentStart > token.range.from) builder.literal({ from: token.range.from, to: contentStart });
      if (!hasContent) return;
      builder.unit(content);
      if (content.to < token.range.to) builder.literal({ from: content.to, to: token.range.to });
      return;
    }
  }
}

/**
 * 표의 한 행. **행 전체를 한 단위로** 넘기고 `|`만 자리표로 지킨다.
 *
 * 왜 그런가(macOS판 실측): 전에는 칸마다 독립된 단위였다. 번역기에 `검색` 한 낱말만 넘어가니 문맥이 없어 `reference`가 나오고,
 * `항목`은 `a head`가 됐다. 사람도 낱말 하나만 보면 그렇게 읽는다 — 정보가 없는 것이 문제였다.
 *
 * 행을 통째로 넘기면 같은 행의 다른 칸이 문맥이 된다. 칸 경계는 `|`를 자리표로 바꿔 지키지만 **번역기가 자리표를 옮기면 칸
 * 수가 바뀐다.** 그래서 칸마다 나눈 옛 방식의 계획을 함께 들고 있다가, 행 번역이 구조를 지키지 못한 행만 그것으로 다시 번역한다.
 */
function appendTableRow(range: Range, builder: Builder, text: string): void {
  const parsed = parseTableRow(text, range);

  const cells = new Builder(text, builder.definitions);
  let cursor = range.from;
  for (const cell of parsed.cells) {
    if (cell.to <= cell.from) continue;
    if (cell.from > cursor) cells.literal({ from: cursor, to: cell.from });
    cells.unit(cell);
    cursor = cell.to;
  }
  if (cursor < range.to) cells.literal({ from: cursor, to: range.to });
  const fallback = new TranslationPlan(cells.finish());

  builder.unit(range, parsed.separators, fallback);
}

interface Step {
  range: Range;
  role: SpanRole;
  separator: boolean;
}

class Builder {
  private segments: Segment[] = [];
  private readonly text: string;
  readonly definitions: LinkDefinitions;

  constructor(text: string, definitions: LinkDefinitions) {
    this.text = text;
    this.definitions = definitions;
  }

  literal(range: Range): void {
    this.addLiteral(this.text.slice(range.from, range.to));
  }

  /**
   * 한 줄의 본문(또는 표의 한 행)을 단위 하나로 만든다. 보호 구간은 자리표가 된다.
   *
   * @param extra 인라인 마크업 **말고도** 지켜야 하는 구간. 표의 `|`가 여기로 온다.
   */
  unit(range: Range, extra: readonly Range[] = [], cellFallback: TranslationPlan | null = null): void {
    if (range.to <= range.from) return;
    const text = this.text;
    const pieces: Piece[] = [];
    const protectedSpans: ProtectedSpan[] = [];

    const appendText = (value: string) => {
      if (value === "") return;
      const last = pieces[pieces.length - 1];
      if (last && last.kind === "text") pieces[pieces.length - 1] = { kind: "text", value: last.value + value };
      else pieces.push({ kind: "text", value });
    };

    /** 원문에서 그 자리의 글자가 공백인가. 줄 밖이면 true로 본다 — 경계에는 지울 공백이 없다. */
    const isSpace = (at: number) => {
      if (at < 0 || at >= text.length) return true;
      const code = text.charCodeAt(at);
      return code === 32 || code === 9 || code === 10 || code === 13;
    };

    const protect = (span: Range, role: SpanRole, separator: boolean) => {
      if (span.to <= span.from) return;
      pieces.push({ kind: "token", index: protectedSpans.length });
      // 지울 쪽의 공백만 본다 — 여는 구간은 뒤, 닫는 구간은 앞.
      const adjacent = role === "opening" ? isSpace(span.to)
        : role === "closing" ? isSpace(span.from - 1)
        : true;
      protectedSpans.push({
        text: text.slice(span.from, span.to), role, hadAdjacentSpace: adjacent, isCellSeparator: separator,
      });
    };

    // 지킬 자리를 한 목록으로 모아 **위치 순으로** 적용한다. 인라인 토큰과 바깥에서 들어온 구간(표의 `|`)을 따로 돌면 순서가
    // 섞여 자리표 번호와 실제 위치가 어긋난다.
    const steps: Step[] = [];
    const tokenRanges: Range[] = [];

    for (const token of scanInline(text, range, this.definitions)) {
      if (token.range.from < range.from || token.range.to > range.to) continue;
      tokenRanges.push(token.range);
      pushStep(token, steps);
    }

    for (const candidate of extra) {
      if (candidate.to <= candidate.from || candidate.from < range.from || candidate.to > range.to) continue;
      // 인라인 토큰과 겹치면 넘긴다 — 코드 구간 안의 `|`는 칸을 나누지 않는다.
      if (tokenRanges.some((other) => other.from < candidate.to && other.to > candidate.from)) continue;
      steps.push({ range: candidate, role: "standalone", separator: true });
    }

    steps.sort((a, b) => a.range.from - b.range.from);

    let cursor = range.from;
    for (const step of steps) {
      if (step.range.from < cursor) continue;
      if (step.range.from > cursor) appendText(text.slice(cursor, step.range.from));
      protect(step.range, step.role, step.separator);
      cursor = step.range.to;
    }
    if (cursor < range.to) appendText(text.slice(cursor, range.to));

    // 번역할 글자가 하나도 없으면(보호 구간 · 공백 · 숫자 · 문장부호뿐) 번역기를 부르지 않는다.
    const bare = pieces.map((piece) => piece.kind === "text" ? piece.value : "").join("");
    if (!isTranslatable(bare)) {
      this.addLiteral(text.slice(range.from, range.to));
      return;
    }
    this.segments.push({ kind: "unit", unit: new Unit(pieces, protectedSpans, cellFallback) });
  }

  private addLiteral(value: string): void {
    if (value === "") return;
    const last = this.segments[this.segments.length - 1];
    if (last && last.kind === "literal") this.segments[this.segments.length - 1] = { kind: "literal", value: last.value + value };
    else this.segments.push({ kind: "literal", value });
  }

  finish(): Segment[] {
    return this.segments;
  }
}

/** 마디 하나가 어떤 보호 구간이 되는가. */
function pushStep(token: InlineToken, steps: Step[]): void {
  switch (token.kind) {
    // 인라인 수식은 인라인 코드와 같다 — **통째로** 지킨다. 번역기에 넘기면 `\frac`을 낱말로 옮기고 `_` · `^`를 손대 수식이 깨진다.
    case "code":
    case "autolink":
    case "footnoteReference":
    case "math":
      steps.push({ range: token.range, role: "standalone", separator: false });
      return;
    case "link":
    case "image":
    case "strong":
    case "emphasis":
    case "strikethrough": {
      const content = token.content;
      if (content.to > content.from && content.from >= token.range.from && content.to <= token.range.to) {
        // 내용은 따로 넣지 않는다 — 구간 사이의 글은 그대로 이어 붙는다. 그래야 내용 안의 인라인 코드(`**문서 `x` 하나**`)도
        // 제 자리에서 지켜진다.
        steps.push({ range: { from: token.range.from, to: content.from }, role: "opening", separator: false });
        steps.push({ range: { from: content.to, to: token.range.to }, role: "closing", separator: false });
      } else {
        steps.push({ range: token.range, role: "standalone", separator: false });
      }
      return;
    }
  }
}
