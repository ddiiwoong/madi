// 고른 자리를 HTML로 — 라이브 프리뷰에서 복사할 때 보이는 글(`core/copytext.ts`)과 함께 클립보드에 둔다(사용자 — "마크다운 상태에서 복사하면
// 서식이 그대로 복사되었으면 좋겠는데.. 예를 들면 메모장이나 다른 앱으로 복사할때"). HTML을 받는 앱(Word · Outlook · Google 문서 · 메일)은
// 굵게 · 제목 · 목록 · 표를 서식으로 받는다. 원본 보기에서는 HTML을 두지 않는다 — 마크다운 글 그대로(`editor/copy.ts`).
//
// 마디의 편집기가 읽는 그대로 읽는다 — 같은 GFM 문법(`@codemirror/lang-markdown`)의 나무를 **문서 전체에서** 짓고 고른 자리만 낸다. 고른
// 자리가 `**굵은 글자**`의 한가운데서 시작해도 그 글은 굵게다(고른 글만 따로 읽으면 짝 잃은 `**`가 글로 남았다). 글은 모두 이스케이프하고,
// 문서 안의 HTML은 그대로 내지 않는다(글로 보인다 — `<br>`만 줄바꿈). 링크 · 그림의 주소는 `http` · `https` · `mailto`만. 맨 위의
// 앞머리(`---` … `---`)는 내지 않는다(PDF처럼). 한 줄 바꿈은 `<br>` — 마디에서 보던 대로 줄이 나뉜다(GFM은 띄어쓰기로 본다).

import { markdownLanguage } from "@codemirror/lang-markdown";
import { Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { footnoteScan, isFootnoteBracket, type FootnoteScan } from "./footnotes.ts";
import { parseFrontMatter } from "./frontmatter.ts";
import { escapeHtml } from "./inline.ts";
import { insideMath, sourceMathSpans, type MathSpan } from "./inlinemath.ts";
import { parseAlign } from "./table.ts";

const alertTitles: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };
const cellStyle = "border:1px solid #c8c8c8;padding:4px 8px";
const monospace = "font-family:Consolas,'Cascadia Mono','D2Coding',monospace";

/** 지금 내는 자리 — 이 밖의 글 · 마디는 내지 않는다. 한 번 부르는 동안만(`rangesToHtml`). */
let clip = { from: 0, to: Number.POSITIVE_INFINITY };
/** 글 안의 수식 자리 — 그 안은 원문 글 그대로 낸다(꾸밈으로 읽은 `*`도, `\$`의 `\`도 그대로). 한 번 부르는 동안만. */
let math: MathSpan[] = [];
/** 이 문서의 각주 — 참조는 위첨자로, 정의 줄은 머리(`[^1]: `)를 떼고 글만. 한 번 부르는 동안만. */
let footnotes: FootnoteScan = { definitions: new Map(), references: [] };
const footnoteAt = (node: { from: number; to: number }) =>
  footnotes.references.find((reference) => reference.from === node.from && reference.to === node.to) ?? null;
/** 그 자리에서 시작하는 각주 정의 — `[^`의 자리로 찾는다(`Link` · `LinkReference` 둘 다 거기서 시작한다). */
const footnoteHeadAt = (from: number) => {
  for (const definition of footnotes.definitions.values()) {
    if (definition.labelFrom - 2 === from) return definition;
  }
  return null;
};
const overlaps = (node: { from: number; to: number }) => node.to > clip.from && node.from < clip.to;
const clipped = (source: string, from: number, to: number) => source.slice(Math.max(from, clip.from), Math.min(to, clip.to));

/** 마크다운 글 하나를 통째로 HTML로. 아무것도 없으면(빈 글 · 앞머리뿐) 빈 문자열. */
export function markdownToHtml(markdown: string): string {
  const source = markdown.replace(/\r\n?/g, "\n");
  return rangesToHtml(source, [{ from: 0, to: source.length }]);
}

/**
 * 문서(`source` — 줄 끝은 `\n`)의 몇 자리를 HTML로. 나무는 문서 전체에서 한 번 읽는다(`tree`를 주면 그것). 자리마다의 HTML을 차례로 잇는다.
 * 아무것도 없으면 빈 문자열.
 */
export function rangesToHtml(source: string, ranges: readonly { from: number; to: number }[],
  tree: Tree = markdownLanguage.parser.parse(source)): string {
  const front = frontMatterEnd(source);
  let body = "";
  try {
    math = sourceMathSpans(source, tree);
    footnotes = footnoteScan(Text.of(source.split("\n")), tree);
    for (const range of ranges) {
      const from = Math.max(range.from, front);
      if (range.to <= from) continue;
      clip = { from, to: range.to };
      body += blocks(tree.topNode, source);
    }
  } finally {
    clip = { from: 0, to: Number.POSITIVE_INFINITY };
    math = [];
    footnotes = { definitions: new Map(), references: [] };
  }
  return body;
}

/** 코드 블록 안에서 고른 글 — 고정폭 한 덩이로. */
export function codeToHtml(code: string): string {
  const text = code.replace(/\r\n?/g, "\n");
  return text === "" ? "" : `<pre style="${monospace}"><code>${escapeHtml(text)}</code></pre>`;
}

/** 맨 위 앞머리의 끝(닫는 줄의 줄 끝 다음) — 앞머리가 없으면 0. */
function frontMatterEnd(source: string): number {
  if (!source.startsWith("---\n")) return 0;
  const lines = source.split("\n");
  const front = parseFrontMatter(lines);
  return front ? Math.min(source.length, lines.slice(0, front.closingLine + 1).join("\n").length + 1) : 0;
}

// MARK: 블록

function blocks(parent: SyntaxNode, source: string): string {
  let out = "";
  for (let node = parent.firstChild; node; node = node.nextSibling) if (overlaps(node)) out += block(node, source);
  return out;
}

function block(node: SyntaxNode, source: string): string {
  const heading = /^(?:ATXHeading|SetextHeading)(\d)$/.exec(node.name);
  if (heading) return wrap(`h${heading[1]}`, inline(node, source));
  switch (node.name) {
    case "Paragraph":
      return wrap("p", inline(node, source));
    case "BulletList":
      return wrap("ul", items(node, source));
    case "OrderedList": {
      const body = items(node, source);
      if (body === "") return "";
      // 번호는 처음 낸 항목의 것부터.
      let first: SyntaxNode | null = null;
      for (let item = node.firstChild; item && !first; item = item.nextSibling) if (item.name === "ListItem" && overlaps(item)) first = item;
      const mark = first?.getChild("ListMark");
      const start = mark ? Number.parseInt(source.slice(mark.from, mark.to), 10) : 1;
      return `<ol${Number.isFinite(start) && start !== 1 ? ` start="${start}"` : ""}>${body}</ol>`;
    }
    case "Blockquote":
      return quote(node, source);
    case "FencedCode":
    case "CodeBlock":
      return code(node, source);
    case "Table":
      return table(node, source);
    case "HorizontalRule":
      return "<hr>";
    case "HTMLBlock":
    case "ProcessingInstructionBlock":
      return wrap("p", escapeHtml(clipped(source, node.from, node.to)).replace(/\n/g, "<br>"));
    case "LinkReference": {
      // 각주 정의 줄의 글이 한 낱말이면(`[^1]: 하나` · `[^1]: https://…`) 문법이 그 줄을 링크 정의로 읽는다 — 각주면 머리(`[^1]: `)를 떼고
      // 각주 글을 문단으로 낸다(macOS판과 같다). 링크 정의는 전처럼 내지 않는다(렌더러가 삼키는 줄이다).
      const definition = footnoteHeadAt(node.from);
      if (!definition) return "";
      return wrap("p", escapeHtml(clipped(source, definition.contentFrom, node.to)).replace(/\n/g, "<br>"));
    }
    case "CommentBlock":
      return "";
    default:
      return blocks(node, source);
  }
}

/** 빈 것은 내지 않는다 — 고른 자리가 블록의 표식(`# ` · `- `)에서만 겹친 것. */
function wrap(tag: string, body: string): string {
  return body === "" ? "" : `<${tag}>${body}</${tag}>`;
}

/** 목록의 항목들 — 문단 하나뿐인 항목은 `<p>` 없이(촘촘한 목록이 벌어지지 않게). 할 일은 ☐ · ☑(상자를 고른 자리 안에 넣었을 때). */
function items(list: SyntaxNode, source: string): string {
  let out = "";
  for (let item = list.firstChild; item; item = item.nextSibling) {
    if (item.name !== "ListItem" || !overlaps(item)) continue;
    const children: SyntaxNode[] = [];
    for (let child = item.firstChild; child; child = child.nextSibling) if (child.name !== "ListMark") children.push(child);
    const paragraphs = children.filter((child) => child.name === "Paragraph" || child.name === "Task").length;
    let body = "";
    for (const child of children) {
      if (!overlaps(child)) continue;
      if (child.name === "Task") {
        const marker = child.getChild("TaskMarker");
        const done = marker ? /x/i.test(source.slice(marker.from, marker.to)) : false;
        const text = inline(child, source);
        body += marker && overlaps(marker) ? `${done ? "☑" : "☐"} ${text}`.trimEnd() : text;
      } else if (child.name === "Paragraph" && paragraphs === 1) {
        body += inline(child, source);
      } else {
        body += block(child, source);
      }
    }
    if (body !== "") out += `<li>${body}</li>`;
  }
  return out;
}

/** 인용 — 첫 줄이 `[!NOTE]` 같은 알림이면 그 제목을 굵게. */
function quote(node: SyntaxNode, source: string): string {
  let body = blocks(node, source);
  const alert = /^<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<br>)?/i.exec(body);
  if (alert) body = `<p><strong>${alertTitles[alert[1]!.toLowerCase()]}</strong></p><p>${body.slice(alert[0].length)}`.replace(/<p><\/p>/g, "");
  return wrap("blockquote", body);
}

/** 코드 블록 — 글은 `CodeText`들을 그대로 잇는다(문법이 들여쓰기 · 인용 표식 · 목록의 들여쓰기를 이미 뺐고, 조각마다 줄 끝을 가진다). */
function code(node: SyntaxNode, source: string): string {
  const info = node.getChild("CodeInfo");
  const language = info ? source.slice(info.from, info.to).trim().split(/\s/)[0]!.toLowerCase() : "";
  const text = node.getChildren("CodeText").map((part) => clipped(source, part.from, part.to)).join("").replace(/\n$/, "");
  if (text === "") return "";
  const kind = /^[\w+#.-]+$/.test(language) ? ` class="language-${language}"` : "";
  return `<pre style="${monospace}"><code${kind}>${escapeHtml(text)}</code></pre>`;
}

/** 표 — 고른 자리에 걸친 줄만(머리 줄도 걸쳤을 때만). 칸의 수는 머리를 따른다. */
function table(node: SyntaxNode, source: string): string {
  const header = node.getChild("TableHeader");
  // 구분 줄(`| :--- | ---: |`)은 표의 바로 아래 자식이다 — 머리 줄 안의 `|`는 머리 줄의 자식.
  const delimiter = node.getChild("TableDelimiter");
  const align = delimiter ? parseAlign(source.slice(delimiter.from, delimiter.to)) ?? [] : [];
  const cells = (row: SyntaxNode) => row.getChildren("TableCell");
  const width = header ? cells(header).length : 0;
  const line = (row: SyntaxNode, tag: "th" | "td") => {
    const found = cells(row);
    let out = "";
    for (let column = 0; column < Math.max(width, found.length, 1); column++) {
      const cell = found[column];
      const side = align[column];
      const style = `${cellStyle}${side ? `;text-align:${side}` : ""}`;
      out += `<${tag} style="${style}">${cell ? inline(cell, source) : ""}</${tag}>`;
    }
    return `<tr>${out}</tr>`;
  };
  const head = header && overlaps(header) ? `<thead>${line(header, "th")}</thead>` : "";
  let body = "";
  for (const row of node.getChildren("TableRow")) if (overlaps(row)) body += line(row, "td");
  if (head === "" && body === "") return "";
  return `<table style="border-collapse:collapse">${head}${body === "" ? "" : `<tbody>${body}</tbody>`}</table>`;
}

// MARK: 글 안

const skipped = new Set(["HeaderMark", "QuoteMark", "TaskMarker", "EmphasisMark", "StrikethroughMark", "CodeMark", "LinkMark", "TableDelimiter"]);

/**
 * 블록의 글 — 자식 마디 사이의 글은 이스케이프해서. 줄바꿈은 `<br>`, 줄 머리의 들여쓰기 · 인용 표식은 뗀다. 고른 자리(`clip`) 밖은 내지 않는다 —
 * 걸친 마디(굵게 · 링크 …)는 고른 자리 안의 글만 그 서식으로.
 */
function inline(node: SyntaxNode, source: string, from = node.from, to = node.to): string {
  const low = Math.max(from, clip.from);
  const high = Math.min(to, clip.to);
  if (high <= low) return "";
  let out = "";
  let at = low;
  const text = (end: number) => {
    const stop = Math.min(end, high);
    if (stop > at) out += plain(source.slice(at, stop));
    at = Math.max(at, stop);
  };
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.to <= low || child.from >= high) continue;
    text(child.from);
    out += span(child, source);
    at = Math.max(at, Math.min(child.to, high));
    // 이어지는 줄의 인용 표식(`> `) — 뒤의 빈칸 하나도 표식의 것이다.
    if (child.name === "QuoteMark" && source[at] === " " && at < high) at++;
    // 각주 정의 줄의 머리 — `[^1]`은 위에서 내지 않았고(`span`), 남은 `]: `의 콜론과 빈칸도 머리의 것이다. 글만 남는다(macOS판과 같다 —
    // 그쪽은 줄의 내용 범위만 HTML로 낸다).
    if (child.name === "Link" && footnoteHeadAt(child.from) !== null && source[at] === ":") {
      at++;
      while (at < high && (source[at] === " " || source[at] === "\t")) at++;
    }
  }
  text(high);
  return out.replace(/^(?:\s*<br>)+/, "").replace(/(?:<br>\s*)+$/, "").trim();
}

function plain(text: string): string {
  return escapeHtml(text).replace(/ *\n[ \t]*/g, "<br>");
}

function span(node: SyntaxNode, source: string): string {
  // 수식 안의 마디(기울임으로 읽은 `*`, 이스케이프, 코드 조각)는 수식의 글이다 — 쓴 그대로 낸다.
  if (insideMath(math, node.from, node.to)) return escapeHtml(clipped(source, node.from, node.to));
  switch (node.name) {
    case "StrongEmphasis":
      return wrap("strong", inner(node, source));
    case "Emphasis":
      return wrap("em", inner(node, source));
    case "Strikethrough":
      return wrap("del", inner(node, source));
    case "InlineCode": {
      const marks = node.getChildren("CodeMark");
      const body = marks.length >= 2 ? clipped(source, marks[0]!.to, marks.at(-1)!.from) : clipped(source, node.from, node.to);
      if (body === "") return "";
      return `<code style="${monospace}">${escapeHtml(body.replace(/\n/g, " ").replace(/^ (.*\S.*) $/s, "$1"))}</code>`;
    }
    case "Link":
    case "Image": {
      // 각주 — 문법은 `[^1]`을 축약 참조 링크로 읽는다. 참조는 위첨자 번호(macOS판 `MarkdownHTML`과 같다), 정의 줄의 머리는 내지 않는다
      // (라벨과 `: `가 사라지고 각주 글만 남는다). 정의가 없는 `[^없음]`은 아래에서 쓴 그대로 간다.
      if (node.name === "Link" && isFootnoteBracket(source.slice(node.from, node.to))) {
        const reference = footnoteAt(node);
        if (reference) {
          const shown = clipped(source, reference.labelFrom, reference.labelTo);
          return shown === "" ? "" : `<sup>${escapeHtml(shown)}</sup>`;
        }
        if (footnoteHeadAt(node.from) !== null) return "";
      }
      const url = node.getChild("URL");
      const href = url ? safeUrl(source.slice(url.from, url.to)) : null;
      const marks = node.getChildren("LinkMark");
      const labelFrom = marks[0]?.to ?? node.from;
      const labelTo = marks[1]?.from ?? node.to;
      if (node.name === "Image") {
        const alt = source.slice(labelFrom, labelTo);
        return href && /^https?:/i.test(href) ? `<img src="${escapeHtml(href)}" alt="${escapeHtml(alt)}">` : escapeHtml(alt);
      }
      // 주소가 없는 것(`[글]` · `[글][참조]`) — 문법은 링크로 읽지만 고른 글에 정의가 없을 수 있다. 쓴 그대로(괄호까지) 둔다.
      if (!url) return escapeHtml(clipped(source, node.from, node.to));
      const label = inline(node, source, labelFrom, labelTo);
      if (label === "") return "";
      return href ? `<a href="${escapeHtml(href)}">${label}</a>` : label;
    }
    case "Autolink":
    case "URL": {
      const url = node.name === "URL" ? node : node.getChild("URL");
      const address = url ? source.slice(url.from, url.to) : "";
      const shown = url ? clipped(source, url.from, url.to) : "";
      if (shown === "") return "";
      const href = safeUrl(/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(address) ? `mailto:${address}` : /^www\./i.test(address) ? `https://${address}` : address);
      return href ? `<a href="${escapeHtml(href)}">${escapeHtml(shown)}</a>` : escapeHtml(shown);
    }
    case "Escape":
      return escapeHtml(source.slice(node.from + 1, node.to));
    case "Entity":
      // `&amp;` · `&#44032;` — 이미 HTML의 글자 참조다. 모양만 보고 그대로(그 밖의 것은 글로).
      return /^&(?:[a-z][a-z\d]{1,31}|#\d{1,7}|#x[\da-f]{1,6});$/i.test(source.slice(node.from, node.to))
        ? source.slice(node.from, node.to)
        : escapeHtml(source.slice(node.from, node.to));
    case "HardBreak":
      return "<br>";
    case "HTMLTag":
      return /^<br\s*\/?>$/i.test(source.slice(node.from, node.to)) ? "<br>" : escapeHtml(clipped(source, node.from, node.to));
    case "Comment":
    case "ProcessingInstruction":
      return "";
    default:
      return skipped.has(node.name) ? "" : inner(node, source);
  }
}

/** 표식(`**` · `~~` …) 사이의 글. */
function inner(node: SyntaxNode, source: string): string {
  const first = node.firstChild;
  const last = node.lastChild;
  const from = first && skipped.has(first.name) ? first.to : node.from;
  const to = last && last !== first && skipped.has(last.name) ? last.from : node.to;
  return inline(node, source, from, to);
}

function safeUrl(url: string): string | null {
  const trimmed = url.trim().replace(/^<|>$/g, "");
  return /^(https?:|mailto:)/i.test(trimmed) ? trimmed : null;
}
