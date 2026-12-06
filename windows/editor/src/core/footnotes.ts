// 각주 — 참조 `[^1]`과 정의 줄 `[^1]: 글`(GFM). macOS판의 각주 규칙을 그대로 옮겼다(`MarkdownSyntax`의 두 정규식, `LinkDefinitions`의 각주 표,
// `MarkdownStyler`의 위첨자, `MarkdownEditorView.followFootnote`의 오가기). DOM 없이 돌아 Node로 시험한다.
//
// 참조 링크와 같은 약속을 지킨다: **정의가 없는 참조는 각주가 아니다.** `[^없음]`은 평범한 대괄호 글로 남는다 — 그 규칙이 없으면 아직 정의를
// 쓰지 않은 참조가 위첨자로 뜬다. 그리고 정의 줄은 링크 정의 꼴(`[^1]: https://…`)과 겹쳐도 각주로 읽는다(GFM).
//
// **왜 구문 트리가 아니라 줄 스캐너인가**: `@lezer/markdown`에는 각주가 없다 — `[^1]`을 축약 참조 링크(`Link`)로, `[^1]: 글`을 그냥 글줄로
// 읽는다. 그래서 라이브 프리뷰 · 보이는 대로 복사 · HTML 복사 · 오가기가 한 표를 보도록 각주만 여기서 따로 가린다(macOS판도 줄 스캐너가
// 가린다). 무엇이 **코드인가**는 트리에 묻는다 — 코드 블록 · 코드 조각 안의 `[^1]`은 각주가 아니고, 그 판정이 편집기와 갈리면 안 된다.

import type { Text } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { frontMatterSpan } from "./blocks.ts";

/** 각주 정의 줄의 머리. 라벨에는 공백과 `]`가 올 수 없다(GFM). 들여쓰기는 세 칸까지. macOS판 `footnoteDefinition`과 같다. */
const definitionHead = /^\s{0,3}\[\^([^\]\s]+)\]:[ \t]*/;
/** 각주 참조. 뒤에 `:`가 오면 정의의 머리이고, `(`가 오면 인라인 링크다. macOS판 `footnoteReference`와 같다. */
const referencePattern = /\[\^([^\]\s]+)\](?![:(])/g;
/** `[^…]` 괄호 하나 — 주소도 다른 괄호도 붙지 않은 것. 라벨의 꼴은 보지 않는다(아래 `isFootnoteBracket`). */
const bracketOnly = /^\[\^[^\]\n]*\]$/;

export interface FootnoteDefinition {
  /** 쓴 그대로의 라벨(`1` · `note`). */
  label: string;
  /** 정규화한 라벨 — 표의 열쇠. */
  key: string;
  /** 정의 줄의 시작 · 끝. */
  from: number;
  to: number;
  /** 라벨 — `[^` 다음부터 `]` 앞까지. */
  labelFrom: number;
  labelTo: number;
  /** 각주 글의 시작(`]: ` 다음) — 참조에서 Ctrl+클릭하면 캐럿이 오는 자리. */
  contentFrom: number;
}

export interface FootnoteReference {
  label: string;
  key: string;
  /** `[^라벨]` 전체. */
  from: number;
  to: number;
  labelFrom: number;
  labelTo: number;
}

export interface FootnoteScan {
  /** 정규화한 라벨 → 정의. 같은 라벨이 두 번이면 **먼저 나온 것**이 이긴다(macOS판 · CommonMark와 같다). */
  definitions: Map<string, FootnoteDefinition>;
  /** 정의가 있는 참조만, 문서 순서로. */
  references: FootnoteReference[];
}

export type FootnoteMark =
  /** 접히는 표식 — 참조의 `[^` · `]`, 정의의 `[^` · `]: `. `core/marks.ts`의 `hide`와 같은 꼴이다. */
  | { type: "hide"; from: number; to: number }
  /** 각주 라벨 — 작은 위첨자. `role`은 이 라벨이 참조인가 정의인가다(누르면 가는 곳이 서로 반대). */
  | { type: "footnote"; from: number; to: number; label: string; role: "reference" | "definition" };

/**
 * 라벨 정규화 — CommonMark의 규칙이다(macOS판 `LinkDefinitions.normalize`). 대소문자를 무시하고, 앞뒤 공백을 떼고, 가운데 이어진 공백을 한 칸으로
 * 줄인다. 그래서 `[^Foo]`와 `[^foo]`가 같은 각주다.
 */
export function normalizeLabel(label: string): string {
  return label.split(/\s+/).filter((part) => part !== "").join(" ").toLowerCase();
}

/**
 * `[^…]` 하나인가 — 주소가 붙은 `[^a](b)`나 글이 든 `[글][라벨]`은 아니다. **라벨의 꼴은 보지 않는다**: 각주면 위첨자로, 각주가 아니면
 * (정의가 없거나 라벨에 공백이 있거나) 평범한 대괄호 글로 둔다. 어느 쪽이든 링크로 그리지 않으므로 `core/marks.ts`는 이것만 물으면 된다.
 */
export function isFootnoteBracket(text: string): boolean {
  return bracketOnly.test(text);
}

/** 코드인 자리 — 코드 블록 · 코드 조각 · HTML 블록. 그 안의 `[^1]`은 각주가 아니다(무엇이 코드인지는 편집기의 문법이 정한다). */
const codeNodes = new Set(["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "CommentBlock", "Comment", "ProcessingInstructionBlock"]);

function codeSpans(tree: Tree, length: number): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = [];
  tree.iterate({
    from: 0,
    to: length,
    enter(node) {
      if (!codeNodes.has(node.name)) return undefined;
      spans.push({ from: node.from, to: node.to });
      return false;
    },
  });
  return spans;
}

/** 문서의 각주를 모은다 — 정의를 먼저 찾고(참조가 각주인지는 정의가 있는가로 갈린다), 그 다음 참조를. */
export function footnoteScan(doc: Text, tree: Tree): FootnoteScan {
  const code = codeSpans(tree, doc.length);
  // 앞머리(YAML)는 마크다운이 아니다 — 거기 적힌 `[^1]: 글`은 각주 정의가 아니라 YAML 값이다(`core/marks.ts`도 앞머리를 꾸미지 않는다).
  const front = frontMatterSpan(doc);
  const skipped = (from: number, to: number) =>
    (front !== null && from <= front.to) || code.some((span) => from < span.to && to > span.from);

  const definitions = new Map<string, FootnoteDefinition>();
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number);
    const head = definitionHead.exec(line.text);
    if (!head || skipped(line.from, line.to)) continue;
    const label = head[1]!;
    const key = normalizeLabel(label);
    if (definitions.has(key)) continue;
    const labelFrom = line.from + head[0]!.indexOf("[^") + 2;
    definitions.set(key, {
      label,
      key,
      from: line.from,
      to: line.to,
      labelFrom,
      labelTo: labelFrom + label.length,
      contentFrom: line.from + head[0]!.length,
    });
  }

  const references: FootnoteReference[] = [];
  if (definitions.size > 0) {
    for (let number = 1; number <= doc.lines; number++) {
      const line = doc.line(number);
      if (!line.text.includes("[^")) continue;
      referencePattern.lastIndex = 0;
      for (let match = referencePattern.exec(line.text); match; match = referencePattern.exec(line.text)) {
        const label = match[1]!;
        const key = normalizeLabel(label);
        const from = line.from + match.index;
        const to = from + match[0]!.length;
        // 정의가 없으면 아무것도 내지 않는다 — 그 글은 평범한 대괄호 글로 남는다.
        if (!definitions.has(key) || skipped(from, to)) continue;
        references.push({ label, key, from, to, labelFrom: from + 2, labelTo: to - 1 });
      }
    }
  }
  return { definitions, references };
}

/**
 * 라이브 프리뷰의 각주 규칙 — 참조는 괄호가 접히고 라벨이 작은 위첨자로, 정의 줄은 `[^`와 `]: `가 접히고 라벨이 위첨자 머리로. macOS판과 같다.
 * 캐럿이 있는 줄은 표식을 접지 않는다(원문을 고칠 수 있게) — 위첨자는 그 줄에서도 그대로다.
 */
export function footnoteMarks(doc: Text, tree: Tree, ranges: readonly { from: number; to: number }[],
  caret: Set<number>): FootnoteMark[] {
  const marks: FootnoteMark[] = [];
  const shown = (from: number, to: number) => ranges.some((range) => from <= range.to && to >= range.from);
  const onCaretLine = (pos: number) => caret.has(doc.lineAt(pos).number);
  const hide = (from: number, to: number) => {
    if (to > from && !onCaretLine(from)) marks.push({ type: "hide", from, to });
  };
  const { definitions, references } = footnoteScan(doc, tree);

  for (const definition of definitions.values()) {
    if (!shown(definition.from, definition.to)) continue;
    // 라벨은 남긴다 — 어느 각주인지가 이 줄의 머리다. 감싼 `[^`와 `]: `만 접힌다.
    hide(definition.from, definition.labelFrom);
    hide(definition.labelTo, definition.contentFrom);
    marks.push({ type: "footnote", from: definition.labelFrom, to: definition.labelTo, label: definition.label, role: "definition" });
  }
  for (const reference of references) {
    if (!shown(reference.from, reference.to)) continue;
    hide(reference.from, reference.labelFrom);
    hide(reference.labelTo, reference.to);
    marks.push({ type: "footnote", from: reference.labelFrom, to: reference.labelTo, label: reference.label, role: "reference" });
  }
  return marks;
}

/**
 * 그 자리에서 Ctrl+클릭이 갈 곳 — 참조의 라벨에서는 정의의 글 앞으로, 정의의 라벨에서는 그 각주의 **첫 참조 뒤로**. 각주가 아닌 자리는 null
 * (그냥 캐럿을 놓는다). macOS판 `followFootnote`와 같다.
 */
export function footnoteJump(doc: Text, tree: Tree, pos: number): number | null {
  const { definitions, references } = footnoteScan(doc, tree);
  const inLabel = (from: number, to: number) => pos >= from && pos <= to;
  for (const reference of references) {
    if (!inLabel(reference.labelFrom, reference.labelTo)) continue;
    return definitions.get(reference.key)?.contentFrom ?? null;
  }
  for (const definition of definitions.values()) {
    if (!inLabel(definition.labelFrom, definition.labelTo)) continue;
    // 문서 순서로 첫 참조. 참조가 아직 없으면 아무 데도 가지 않는다(캐럿을 함부로 옮기지 않는다).
    return references.find((reference) => reference.key === definition.key)?.to ?? null;
  }
  return null;
}
