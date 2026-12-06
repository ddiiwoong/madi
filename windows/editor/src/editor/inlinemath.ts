// 글 안의 수식 `$…$`를 KaTeX로 — `core/inlinemath.ts`가 찾은 자리를 CodeMirror 장식으로 갈아 끼운다. 라이브 프리뷰가 같은
// 장식 묶음에 담는다(`editor/preview.ts`) — 수식 안을 꾸밈으로 읽은 장식은 그 자리에서 걷힌다.
//
// 블록 수식과 같은 KaTeX · 같은 설정(`editor/diagrams.ts`, `trust: false`)이고 `displayMode`만 끈다 — 글자 크기는 둘레 본문과 같고
// (`style.css`의 `.md-inline-math .katex { font-size: 1em }`), 기준선은 글줄에 앉는다(KaTeX의 `.katex`는 inline-block이다).
// 캐럿이 닿은 줄은 원문(`core/inlinemath.ts`가 그 줄을 내지 않는다), 못 그리면 원문 그대로다.

import type { EditorState, Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { MathSpan } from "../core/inlinemath.ts";
import { cachedDiagram, renderDiagram, type DiagramResult } from "./diagrams.ts";

/** 둘레 글줄에 앉는 수식 한 조각. 그리는 동안과 못 그렸을 때는 원문(`$x^2$`)이 보인다 — 자리가 비지 않는다. */
class InlineMathWidget extends WidgetType {
  readonly source: string;
  readonly raw: string;
  constructor(source: string, raw: string) {
    super();
    this.source = source;
    this.raw = raw;
  }
  override eq(other: InlineMathWidget): boolean {
    return other.source === this.source && other.raw === this.raw;
  }
  toDOM(view: EditorView): HTMLElement {
    const dom = document.createElement("span");
    dom.className = "md-inline-math";
    fillMath(dom, this.source, this.raw, view);
    // 누르면 캐럿이 그 자리로 — 곧 원문이 된다(블록 그림의 `enterOnPress`와 같은 결).
    dom.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const pos = view.posAtDOM(dom);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: false, userEvent: "select.pointer" });
      view.focus();
    });
    return dom;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** 한 자리를 채운다 — 받아 둔 것이 있으면 바로, 없으면 원문을 두고 그린 뒤 바꿔 넣는다. */
function fillMath(dom: HTMLElement, source: string, raw: string, view?: EditorView): void {
  const show = (result: DiagramResult) => {
    if (result.ok) {
      dom.innerHTML = result.html;
      dom.dataset.state = "ready";
    } else {
      dom.textContent = raw;
      dom.dataset.state = "error";
    }
  };
  const cached = cachedDiagram("mathInline", source, false);
  if (cached) {
    show(cached);
    return;
  }
  dom.textContent = raw;
  dom.dataset.state = "pending";
  void renderDiagram("mathInline", source, false).then((result) => {
    show(result);
    view?.requestMeasure();
  });
}

/**
 * 그려진 HTML 안의 수식 자리(`core/inline.ts`의 `mathSpanHtml`)를 채운다 — 표 칸처럼 마크다운을 HTML로 옮겨 놓은 곳.
 * 채우기 전에는 원문이 들어 있다.
 */
export function fillMathSpans(root: HTMLElement, view?: EditorView): void {
  for (const dom of root.querySelectorAll<HTMLElement>('.md-inline-math[data-math][data-state="pending"]')) {
    fillMath(dom, dom.dataset.math!, dom.textContent ?? "", view);
  }
}

/** 수식 자리를 갈아 끼울 장식들. */
export function mathDecorations(spans: readonly MathSpan[], state: EditorState): Range<Decoration>[] {
  return spans.map((span) => Decoration
    .replace({ widget: new InlineMathWidget(span.source, state.sliceDoc(span.from, span.to)) })
    .range(span.from, span.to));
}

/**
 * 확인 실행이 보는 것 — 그린 수식마다 상태 · KaTeX가 들었는지 · 블록으로 그려지지 않았는지(`.katex-display`가 있으면 글줄을 깬다) ·
 * 글자 크기가 **그 자리의 둘레 글자 크기**와 같은지(`sameSize` — 제목은 제목 크기, 표 칸은 칸 크기다) · 그 글줄 상자 안에 들어
 * 있는지(`onLine` — 기준선이 어긋나면 글줄 밖으로 나간다). `around`는 둘레의 종류(`cm-line` · `td` …).
 */
export function inlineMathReport(view: EditorView): {
  spans: { state: string; katex: boolean; display: number; fontSize: number; aroundFontSize: number; sameSize: boolean; onLine: boolean; around: string }[];
} {
  const size = (element: Element) => Math.round(parseFloat(getComputedStyle(element).fontSize) * 100) / 100;
  const spans = [...view.dom.querySelectorAll<HTMLElement>(".md-inline-math")].map((dom) => {
    const around = dom.parentElement;
    const line = dom.closest<HTMLElement>(".cm-line, td, th");
    const box = dom.getBoundingClientRect();
    const lineBox = line?.getBoundingClientRect();
    const katex = dom.querySelector<HTMLElement>(".katex");
    const fontSize = size(katex ?? dom);
    const aroundFontSize = around ? size(around) : fontSize;
    return {
      state: dom.dataset.state ?? "?",
      katex: katex !== null,
      display: dom.querySelectorAll(".katex-display").length,
      fontSize,
      aroundFontSize,
      sameSize: Math.abs(fontSize - aroundFontSize) <= 0.1,
      onLine: lineBox !== undefined && box.top >= lineBox.top - 1 && box.bottom <= lineBox.bottom + 1,
      around: line?.tagName.toLowerCase() === "div" ? "cm-line" : (line?.tagName.toLowerCase() ?? "?"),
    };
  });
  return { spans };
}
