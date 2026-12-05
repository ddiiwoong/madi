// 블록을 그림으로 — `core/blocks.ts`가 찾은 앞머리 · 표 · 다이어그램 · 수식 · 그림을 위젯으로 갈아 끼운다. 캐럿(선택)이 블록에 닿으면
// 원문이 보인다(macOS판과 같은 약속). 위젯을 누르면 캐럿이 그 블록으로 들어간다 — 곧 원문이 된다.
//
// 줄을 통째로 갈아 끼우는 장식(`block: true`)은 ViewPlugin이 아니라 StateField가 내야 한다(CodeMirror의 규칙).

import { Facet, StateEffect, StateField, type EditorState, type Range, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { renderedBlocks, type RenderedBlock } from "../core/blocks.ts";
import type { FrontMatterField } from "../core/frontmatter.ts";
import { columnFloors, type Table } from "../core/table.ts";
import { inlineHtml } from "../core/inline.ts";
import { holdChanged, revealedSelection } from "../core/reveal.ts";
import { imageSource } from "../core/image.ts";
import { cachedDiagram, renderDiagram, type DiagramKind, type DiagramResult } from "./diagrams.ts";
import { fillMathSpans } from "./inlinemath.ts";

export interface BlockEnv {
  dark: boolean;
  loadsRemoteImages: boolean;
  collapsesFrontMatter: boolean;
  /**
   * PDF · 프린트로 내보내는 중 — 캐럿이 어디 있든 모두 그림으로(캐럿 줄의 표식도 숨긴다), 메타데이터는 내보내지 않는다(macOS판
   * `isRenderingForOutput`과 같다). 색은 그동안 흰 종이의 기본 테마다(`main.ts`).
   */
  output: boolean;
}

export const blockEnv = Facet.define<BlockEnv, BlockEnv>({
  combine: (values) => values[0] ?? { dark: false, loadsRemoteImages: false, collapsesFrontMatter: false, output: false },
});

/** 편집기 밖의 일 — 링크 열기, 로컬 그림 읽기(껍데기가 한다). main.ts가 채운다. */
export const blockServices = {
  openUrl: (_url: string) => {},
  loadImage: (_path: string): Promise<string> => Promise.reject(new Error("그림을 읽을 수 없습니다")),
};

/** 앞머리 카드를 접고 편다 — 사람이 머리 줄을 누를 때. */
export const setFrontMatterCollapsed = StateEffect.define<boolean>();

// MARK: 위젯

/** 누르면 그 블록으로 캐럿을 넣는다. 단추 · 링크 · 스크롤 막대는 제 일을 한다. */
function enterOnPress(dom: HTMLElement, view: EditorView): void {
  dom.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    const link = target.closest<HTMLElement>("a[data-url]");
    if (link && event.ctrlKey) {
      event.preventDefault();
      blockServices.openUrl(link.dataset.url!);
      return;
    }
    if (target.closest("button")) return;
    // 가로 스크롤 막대를 누른 것(넓은 표) — 칸이 아니라 그릇이 받는다.
    if (target.classList.contains("md-table-scroll") && event.offsetY > target.clientHeight) return;
    event.preventDefault();
    const pos = view.posAtDOM(dom);
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: false, userEvent: "select.pointer" });
    view.focus();
  });
}

function block(kind: string): HTMLDivElement {
  const dom = document.createElement("div");
  dom.className = `md-block md-${kind}`;
  dom.dataset.kind = kind;
  return dom;
}

const visibleListItems = 8;

class FrontMatterWidget extends WidgetType {
  readonly fields: FrontMatterField[];
  readonly collapsed: boolean;
  private readonly json: string;
  constructor(fields: FrontMatterField[], collapsed: boolean) {
    super();
    this.fields = fields;
    this.collapsed = collapsed;
    this.json = JSON.stringify(fields);
  }
  override eq(other: FrontMatterWidget): boolean {
    return other.json === this.json && other.collapsed === this.collapsed;
  }
  toDOM(view: EditorView): HTMLElement {
    // 바깥(`.md-block`)은 자리만, 테두리 · 바탕은 안쪽 카드 — 바깥에 margin을 두면 CodeMirror가 높이를 잘못 잰다(style.css).
    const dom = block("frontmatter");
    dom.dataset.state = "ready";
    const card = document.createElement("div");
    card.className = "md-card";
    dom.append(card);
    const head = document.createElement("button");
    head.type = "button";
    head.className = "md-card-head";
    head.setAttribute("aria-expanded", String(!this.collapsed));
    head.textContent = `${this.collapsed ? "▸" : "▾"} 문서 메타데이터 · ${this.fields.length}개 항목`;
    head.addEventListener("mousedown", (event) => event.preventDefault());
    head.addEventListener("click", () => view.dispatch({ effects: setFrontMatterCollapsed.of(!this.collapsed) }));
    card.append(head);
    if (this.collapsed) return dom;
    const grid = document.createElement("dl");
    grid.className = "md-card-grid";
    for (const field of this.fields) {
      const key = document.createElement("dt");
      key.textContent = field.key;
      const value = document.createElement("dd");
      if (field.value.kind === "scalar") {
        value.innerHTML = inlineHtml(field.value.text);
      } else {
        const chips = field.value.items.map((item) => {
          const chip = document.createElement("span");
          chip.className = "md-chip";
          chip.innerHTML = inlineHtml(item);
          return chip;
        });
        value.append(...chips);
        const hidden = chips.slice(visibleListItems);
        if (hidden.length > 0) {
          for (const chip of hidden) chip.hidden = true;
          const more = document.createElement("button");
          more.type = "button";
          more.className = "md-chip-more";
          const collapsedLabel = `외 ${hidden.length}개`;
          more.textContent = collapsedLabel;
          more.addEventListener("mousedown", (event) => event.preventDefault());
          more.addEventListener("click", () => {
            const expand = hidden[0]!.hidden;
            for (const chip of hidden) chip.hidden = !expand;
            more.textContent = expand ? "접기" : collapsedLabel;
            view.requestMeasure();
          });
          value.append(more);
        }
      }
      grid.append(key, value);
    }
    card.append(grid);
    enterOnPress(dom, view);
    return dom;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

class TableWidget extends WidgetType {
  readonly table: Table;
  private readonly json: string;
  constructor(table: Table) {
    super();
    this.table = table;
    this.json = JSON.stringify(table);
  }
  override eq(other: TableWidget): boolean {
    return other.json === this.json;
  }
  override get estimatedHeight(): number {
    return (this.table.rows.length + 1) * 34;
  }
  toDOM(view: EditorView): HTMLElement {
    const dom = block("table");
    dom.dataset.state = "ready";
    const scroll = document.createElement("div");
    scroll.className = "md-table-scroll";
    const table = document.createElement("table");
    const cell = (tag: "th" | "td", text: string, column: number) => {
      const element = document.createElement(tag);
      element.innerHTML = inlineHtml(text, { lineBreaks: true, math: true });
      const align = this.table.align[column];
      if (align) element.style.textAlign = align;
      return element;
    };
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    this.table.header.forEach((text, column) => headRow.append(cell("th", text, column)));
    head.append(headRow);
    const body = document.createElement("tbody");
    for (const row of this.table.rows) {
      const tr = document.createElement("tr");
      row.forEach((text, column) => tr.append(cell("td", text, column)));
      body.append(tr);
    }
    table.append(head, body);
    scroll.append(table);
    dom.append(scroll);
    // 칸 안의 수식(`$…$`)은 KaTeX가 실린 뒤 채워진다 — 그 전에는 원문이 보인다.
    fillMathSpans(table, view);
    fitColumns(table, view);
    enterOnPress(dom, view);
    return dom;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const rowHeightsChanged = {};

/** 칸의 글 폭(여백 빼고) — 머리 줄의 칸마다, 곧 열마다. */
function contentWidths(table: HTMLTableElement): number[] {
  // clientWidth는 정수로 깎여 글이 실제 폭보다 좁게 잰다 — 그 폭을 한으로 두면 `열3`이 `열 / 3`으로 꺾였다. 소수까지 잰다.
  return [...(table.rows[0]?.cells ?? [])].map((cell) => {
    const style = getComputedStyle(cell);
    const edges = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"] as const;
    return edges.reduce((width, edge) => width - (parseFloat(style[edge]) || 0), cell.getBoundingClientRect().width);
  });
}

/**
 * 열이 좁아질 수 있는 한(`columnFloors`)을 머리 줄의 칸에 `min-width`로 단다 — 브라우저의 표는 그보다 좁히지 않고, 다 합쳐 글 칸을 넘으면
 * 그릇(`.md-table-scroll`)이 가로로 굴린다. 표를 잠깐 제 폭(한 줄로)과 가장 좁은 폭(낱말을 꺾지 않고)으로 놓아 잰다(style.css의
 * `md-measure-*`). 값은 칸 글자 크기의 em이라 글자 크기를 바꿔도 맞는다. 앱에 든 글꼴이 아직이면 실린 뒤에 다시 잰다.
 */
function fitColumns(table: HTMLTableElement, view: EditorView): void {
  const measure = () => view.requestMeasure({
    key: table,
    read: () => {
      if (!table.isConnected || !table.rows[0]) return null;
      table.classList.add("md-measure-natural");
      const natural = contentWidths(table);
      table.classList.replace("md-measure-natural", "md-measure-words");
      const words = contentWidths(table);
      table.classList.remove("md-measure-words");
      // 잰 순간 글꼴이 아직 실리는 중이면(처음 쓰는 굵은 글꼴은 이 재기가 처음 부른다) 대신 글꼴로 잰 것이다 — 실린 뒤 다시. 확인 실행에서
      // 그렇게 잰 한이 실제 글보다 0.5px 좁아 `열3`이 `열 / 3`으로 꺾였다.
      if (document.fonts.status === "loading") void document.fonts.ready.then(measure);
      const fontSize = parseFloat(getComputedStyle(table.rows[0].cells[0]!).fontSize) || 15;
      // 올려서 1px 더 — em으로 옮기며 생기는 끝수 때문에 꼭 맞게 두면 마지막 글자가 다음 줄로 떨어진다.
      return columnFloors(natural, words, fontSize).map((width) => (Math.ceil(width) + 1) / fontSize);
    },
    write: (floors) => {
      if (!floors) return;
      [...table.rows[0]!.cells].forEach((cell, column) => {
        cell.style.minWidth = `${floors[column]!.toFixed(3)}em`;
      });
      // 행 높이가 바뀌었다 — 요청을 하나 더 두어 이 측정 고리가 한 번 더 돌며 블록 높이를 다시 재게 한다(빈 `requestMeasure()`는 고리를
      // 잇지 않는다).
      view.requestMeasure({ key: rowHeightsChanged, read: () => null });
    },
  });
  measure();
}

class DiagramWidget extends WidgetType {
  readonly kind: DiagramKind;
  readonly source: string;
  readonly dark: boolean;
  constructor(kind: DiagramKind, source: string, dark: boolean) {
    super();
    this.kind = kind;
    this.source = source;
    // 수식은 글자색을 물려받는다 — 다크가 바뀌어도 다시 그리지 않는다.
    this.dark = kind === "mermaid" && dark;
  }
  override eq(other: DiagramWidget): boolean {
    return other.kind === this.kind && other.source === this.source && other.dark === this.dark;
  }
  override get estimatedHeight(): number {
    return this.kind === "math" ? 60 : 240;
  }
  toDOM(view: EditorView): HTMLElement {
    const dom = block(this.kind);
    const fill = (result: DiagramResult) => {
      if (result.ok) {
        dom.innerHTML = result.html;
        dom.dataset.state = "ready";
      } else {
        const title = document.createElement("div");
        title.className = "md-block-error-title";
        title.textContent = this.kind === "math" ? "수식을 그리지 못했습니다" : "다이어그램을 그리지 못했습니다";
        const detail = document.createElement("pre");
        detail.className = "md-block-error";
        detail.textContent = result.message;
        // 테두리 · 바탕은 안쪽 상자에 — 바깥(`.md-block`)은 padding뿐이어야 높이를 바르게 잰다(style.css).
        const box = document.createElement("div");
        box.className = "md-error-box";
        box.append(title, detail);
        dom.replaceChildren(box);
        dom.dataset.state = "error";
      }
    };
    const cached = cachedDiagram(this.kind, this.source, this.dark);
    if (cached) fill(cached);
    else {
      dom.dataset.state = "pending";
      dom.textContent = this.kind === "math" ? "수식을 그리는 중…" : "다이어그램을 그리는 중…";
      void renderDiagram(this.kind, this.source, this.dark).then((result) => {
        fill(result);
        view.requestMeasure();
      });
    }
    enterOnPress(dom, view);
    return dom;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** 로컬 그림은 껍데기가 읽어 `data:` 주소로 준다. 같은 경로는 한 번만(문서를 새로 열면 비운다). */
const images = new Map<string, Promise<string>>();
/** 받아 둔 것 — 위젯을 다시 만들 때(내보내기에서 문서 전체를 그릴 때) 기다리지 않고 바로 채운다. */
const loadedImages = new Map<string, string>();

export function forgetImages(): void {
  images.clear();
  loadedImages.clear();
}

class ImageWidget extends WidgetType {
  readonly src: string;
  readonly alt: string;
  readonly remote: boolean;
  constructor(src: string, alt: string, remote: boolean) {
    super();
    this.src = src;
    this.alt = alt;
    this.remote = remote;
  }
  override eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt && other.remote === this.remote;
  }
  override get estimatedHeight(): number {
    return 200;
  }
  toDOM(view: EditorView): HTMLElement {
    const dom = block("image");
    const note = (text: string, state: "blocked" | "error") => {
      const span = document.createElement("span");
      span.className = "md-image-note";
      span.textContent = `${this.alt ? `${this.alt} — ` : ""}${text}`;
      dom.replaceChildren(span);
      dom.dataset.state = state;
    };
    const show = (url: string) => {
      const image = document.createElement("img");
      image.alt = this.alt;
      image.decoding = "async";
      image.addEventListener("load", () => {
        dom.dataset.state = "ready";
        view.requestMeasure();
      });
      image.addEventListener("error", () => note("그림을 보일 수 없습니다", "error"));
      image.src = url;
      dom.replaceChildren(image);
    };
    dom.dataset.state = "pending";
    const source = imageSource(this.src);
    if (!source) note(`쓸 수 없는 주소입니다: ${this.src}`, "error");
    else if (source.kind === "remote") {
      if (this.remote) show(source.url);
      else note("원격 그림은 받지 않습니다(명령 팔레트 › 원격 그림 받기)", "blocked");
    } else if (loadedImages.has(source.path)) {
      show(loadedImages.get(source.path)!);
    } else {
      let pending = images.get(source.path);
      if (!pending) {
        pending = blockServices.loadImage(source.path);
        images.set(source.path, pending);
        pending.then((url) => loadedImages.set(source.path, url), () => images.delete(source.path));
      }
      pending.then(show, (error: unknown) => note(error instanceof Error ? error.message : String(error), "error"));
    }
    enterOnPress(dom, view);
    return dom;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

// MARK: 장식

/**
 * 캐럿이 그 블록 안인가 — 그러면 원문. 고른 것은 움직이는 끝(head)이 블록 안일 때만: 블록을 가로질러 고른 것은 그림 그대로(보는 것), 표의
 * 원문 안에서 Shift+화살표로 고르는 것은 원문 그대로(그림이 되면 캐럿이 갈 곳이 없다). 마우스를 누르는 동안은 누르기 전의 선택(`core/reveal.ts`).
 */
function touches(state: EditorState, block: RenderedBlock): boolean {
  return revealedSelection(state).ranges.some((range) => range.head >= block.from && range.head <= block.to);
}

function widgetFor(block: RenderedBlock, env: BlockEnv, collapsed: boolean): WidgetType {
  switch (block.kind) {
    case "frontmatter":
      return new FrontMatterWidget(block.fields, collapsed);
    case "table":
      return new TableWidget(block.table);
    case "mermaid":
    case "math":
      return new DiagramWidget(block.kind, block.source, env.dark);
    case "image":
      return new ImageWidget(block.src, block.alt, env.loadsRemoteImages);
  }
}

interface BlockState {
  blocks: RenderedBlock[];
  decorations: DecorationSet;
  collapsed: boolean;
}

const hiddenBlock = Decoration.replace({ block: true });

function decorate(state: EditorState, blocks: RenderedBlock[], collapsed: boolean): DecorationSet {
  const env = state.facet(blockEnv);
  const ranges: Range<Decoration>[] = [];
  for (const block of blocks) {
    if (env.output) {
      ranges.push(block.kind === "frontmatter"
        ? hiddenBlock.range(block.from, block.to)
        : Decoration.replace({ widget: widgetFor(block, env, collapsed), block: true }).range(block.from, block.to));
      continue;
    }
    if (touches(state, block)) continue;
    ranges.push(Decoration.replace({ widget: widgetFor(block, env, collapsed), block: true }).range(block.from, block.to));
  }
  return Decoration.set(ranges);
}

function needsBlocks(tr: Transaction): boolean {
  return tr.docChanged || tr.reconfigured || syntaxTree(tr.startState) !== syntaxTree(tr.state);
}

export const renderedBlockField = StateField.define<BlockState>({
  create(state) {
    const blocks = renderedBlocks(state);
    const collapsed = state.facet(blockEnv).collapsesFrontMatter;
    return { blocks, collapsed, decorations: decorate(state, blocks, collapsed) };
  },
  update(value, tr) {
    let { blocks, collapsed } = value;
    for (const effect of tr.effects) if (effect.is(setFrontMatterCollapsed)) collapsed = effect.value;
    if (tr.startState.facet(blockEnv).collapsesFrontMatter !== tr.state.facet(blockEnv).collapsesFrontMatter) {
      collapsed = tr.state.facet(blockEnv).collapsesFrontMatter;
    }
    const reparsed = needsBlocks(tr);
    if (reparsed) blocks = renderedBlocks(tr.state);
    if (!reparsed && !tr.selection && !holdChanged(tr.effects) && collapsed === value.collapsed) return value;
    return { blocks, collapsed, decorations: decorate(tr.state, blocks, collapsed) };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/**
 * 확인 실행이 보는 표 — 열 수, 그릇이 가로로 굴러야 하는지(`scrolls`), 머리 칸이 가장 많이 꺾인 줄 수(`headerLines` — 음절마다 꺾이면
 * 늘어난다), 칸 안의 줄바꿈(`<br>`) 수, 좁아질 한을 단 머리 칸 수. `editorFits`는 글 칸이 표 때문에 창보다 넓어지지 않았는지.
 */
export function tableReport(view: EditorView): {
  tables: { columns: number; scrolls: boolean; headerLines: number; breaks: number; floors: number }[];
  editorFits: boolean;
} {
  const tables = [...view.dom.querySelectorAll<HTMLTableElement>(".md-table table")].map((table) => {
    const head = [...(table.rows[0]?.cells ?? [])];
    const lines = head.map((cell) => {
      const style = getComputedStyle(cell);
      const content = cell.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      return Math.round(content / (parseFloat(style.lineHeight) || 1));
    });
    const scroll = table.parentElement!;
    return {
      columns: head.length,
      scrolls: scroll.scrollWidth > scroll.clientWidth + 1,
      headerLines: Math.max(0, ...lines),
      breaks: table.querySelectorAll("td br, th br").length,
      floors: head.filter((cell) => cell.style.minWidth !== "").length,
    };
  });
  return { tables, editorFits: view.contentDOM.getBoundingClientRect().width <= view.scrollDOM.clientWidth + 1 };
}

/** 확인 실행이 보는 것 — 그림으로 바꾼 블록 수(종류별) · 그린 상태. */
export function blockReport(view: EditorView): { kinds: Record<string, number>; states: Record<string, number>; errors: string[] } {
  const kinds: Record<string, number> = {};
  const states: Record<string, number> = {};
  const errors: string[] = [];
  for (const dom of view.dom.querySelectorAll<HTMLElement>(".md-block")) {
    const kind = dom.dataset.kind ?? "?";
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    const state = dom.dataset.state ?? "?";
    states[state] = (states[state] ?? 0) + 1;
    if (state === "error") errors.push(`${kind}: ${dom.textContent ?? ""}`.slice(0, 300));
  }
  return { kinds, states, errors };
}
