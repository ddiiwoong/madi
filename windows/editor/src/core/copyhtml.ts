// 고른 마크다운을 HTML로 — 복사할 때 글(`text/plain`, 마크다운 그대로)과 함께 클립보드에 둔다(사용자 — "마크다운 상태에서 복사하면 서식이
// 그대로 복사되었으면 좋겠는데.. 예를 들면 메모장이나 다른 앱으로 복사할때"). HTML을 받는 앱(Word · Outlook · 서식을 켠 메모장 · Google 문서 ·
// 메일)은 굵게 · 제목 · 목록 · 표를 서식으로 받고, 글만 받는 앱은 전처럼 마크다운 글을 받는다.
//
// 마디의 편집기가 읽는 그대로 읽는다 — 같은 GFM 문법(`@codemirror/lang-markdown`)의 나무에서 짓는다. 글은 모두 이스케이프하고, 문서 안의
// HTML은 그대로 내지 않는다(글로 보인다 — `<br>`만 줄바꿈). 링크 · 그림의 주소는 `http` · `https` · `mailto`만.
// 맨 위의 앞머리(`---` … `---`)는 내지 않는다(PDF처럼). 한 줄 바꿈은 `<br>` — 마디에서 보던 대로 줄이 나뉜다(GFM은 띄어쓰기로 본다).

import { markdownLanguage } from "@codemirror/lang-markdown";
import type { SyntaxNode } from "@lezer/common";
import { parseFrontMatter } from "./frontmatter.ts";
import { escapeHtml } from "./inline.ts";
import { parseAlign } from "./table.ts";

/** 이 HTML이 마디가 둔 것이라는 표시 — 마디에 다시 붙일 때는 HTML이 아니라 마크다운 글을 쓴다(`editor/paste.ts`). */
export const madiCopyMarker = "data-madi-copy";

const alertTitles: Record<string, string> = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" };
const cellStyle = "border:1px solid #c8c8c8;padding:4px 8px";
const monospace = "font-family:Consolas,'Cascadia Mono','D2Coding',monospace";

/** 클립보드에 둘 HTML. 아무것도 없으면(빈 글 · 앞머리뿐) 빈 문자열. */
export function markdownToHtml(markdown: string): string {
  const source = withoutFrontMatter(markdown.replace(/\r\n?/g, "\n"));
  if (source.trim() === "") return "";
  const tree = markdownLanguage.parser.parse(source);
  const body = blocks(tree.topNode, source);
  return body === "" ? "" : `<div ${madiCopyMarker}="1">${body}</div>`;
}

/** 코드 블록 안에서 고른 글 — 고정폭 한 덩이로. */
export function codeToHtml(code: string): string {
  const text = code.replace(/\r\n?/g, "\n");
  return text === "" ? "" : `<div ${madiCopyMarker}="1"><pre style="${monospace}"><code>${escapeHtml(text)}</code></pre></div>`;
}

function withoutFrontMatter(text: string): string {
  if (!text.startsWith("---\n")) return text;
  const lines = text.split("\n");
  const front = parseFrontMatter(lines);
  return front ? lines.slice(front.closingLine + 1).join("\n") : text;
}

// MARK: 블록

function blocks(parent: SyntaxNode, source: string): string {
  let out = "";
  for (let node = parent.firstChild; node; node = node.nextSibling) out += block(node, source);
  return out;
}

function block(node: SyntaxNode, source: string): string {
  const heading = /^(?:ATXHeading|SetextHeading)(\d)$/.exec(node.name);
  if (heading) return `<h${heading[1]}>${inline(node, source)}</h${heading[1]}>`;
  switch (node.name) {
    case "Paragraph":
      return `<p>${inline(node, source)}</p>`;
    case "BulletList":
      return `<ul>${items(node, source)}</ul>`;
    case "OrderedList": {
      const first = node.getChild("ListItem")?.getChild("ListMark");
      const start = first ? Number.parseInt(source.slice(first.from, first.to), 10) : 1;
      return `<ol${Number.isFinite(start) && start !== 1 ? ` start="${start}"` : ""}>${items(node, source)}</ol>`;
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
      return `<p>${escapeHtml(source.slice(node.from, node.to)).replace(/\n/g, "<br>")}</p>`;
    case "CommentBlock":
    case "LinkReference":
      return "";
    default:
      return blocks(node, source);
  }
}

/** 목록의 항목들 — 문단 하나뿐인 항목은 `<p>` 없이(촘촘한 목록이 벌어지지 않게). 할 일은 ☐ · ☑. */
function items(list: SyntaxNode, source: string): string {
  let out = "";
  for (let item = list.firstChild; item; item = item.nextSibling) {
    if (item.name !== "ListItem") continue;
    const children: SyntaxNode[] = [];
    for (let child = item.firstChild; child; child = child.nextSibling) if (child.name !== "ListMark") children.push(child);
    const paragraphs = children.filter((child) => child.name === "Paragraph" || child.name === "Task").length;
    let body = "";
    for (const child of children) {
      if (child.name === "Task") {
        const marker = child.getChild("TaskMarker");
        const done = marker ? /x/i.test(source.slice(marker.from, marker.to)) : false;
        body += `${done ? "☑" : "☐"} ${inline(child, source)}`;
      } else if (child.name === "Paragraph" && paragraphs === 1) {
        body += inline(child, source);
      } else {
        body += block(child, source);
      }
    }
    out += `<li>${body}</li>`;
  }
  return out;
}

/** 인용 — 첫 줄이 `[!NOTE]` 같은 알림이면 그 제목을 굵게. */
function quote(node: SyntaxNode, source: string): string {
  let body = blocks(node, source);
  const alert = /^<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<br>)?/i.exec(body);
  if (alert) body = `<p><strong>${alertTitles[alert[1]!.toLowerCase()]}</strong></p><p>${body.slice(alert[0].length)}`.replace(/<p><\/p>/g, "");
  return `<blockquote>${body}</blockquote>`;
}

/** 코드 블록 — 글은 `CodeText`들을 그대로 잇는다(문법이 들여쓰기 · 인용 표식 · 목록의 들여쓰기를 이미 뺐고, 조각마다 줄 끝을 가진다). */
function code(node: SyntaxNode, source: string): string {
  const info = node.getChild("CodeInfo");
  const language = info ? source.slice(info.from, info.to).trim().split(/\s/)[0]!.toLowerCase() : "";
  const text = node.getChildren("CodeText").map((part) => source.slice(part.from, part.to)).join("").replace(/\n$/, "");
  const kind = /^[\w+#.-]+$/.test(language) ? ` class="language-${language}"` : "";
  return `<pre style="${monospace}"><code${kind}>${escapeHtml(text)}</code></pre>`;
}

function table(node: SyntaxNode, source: string): string {
  const header = node.getChild("TableHeader");
  // 구분 줄(`| :--- | ---: |`)은 표의 바로 아래 자식이다 — 머리 줄 안의 `|`는 머리 줄의 자식.
  const delimiter = node.getChild("TableDelimiter");
  const align = delimiter ? parseAlign(source.slice(delimiter.from, delimiter.to)) ?? [] : [];
  const cells = (row: SyntaxNode) => row.getChildren("TableCell");
  const width = header ? cells(header).length : 0;
  const line = (row: SyntaxNode | null, tag: "th" | "td") => {
    const found = row ? cells(row) : [];
    let out = "";
    for (let column = 0; column < Math.max(width, 1); column++) {
      const cell = found[column];
      const side = align[column];
      const style = `${cellStyle}${side ? `;text-align:${side}` : ""}`;
      out += `<${tag} style="${style}">${cell ? inline(cell, source) : ""}</${tag}>`;
    }
    return `<tr>${out}</tr>`;
  };
  let body = "";
  for (const row of node.getChildren("TableRow")) body += line(row, "td");
  return `<table style="border-collapse:collapse"><thead>${line(header, "th")}</thead><tbody>${body}</tbody></table>`;
}

// MARK: 글 안

const skipped = new Set(["HeaderMark", "QuoteMark", "TaskMarker", "EmphasisMark", "StrikethroughMark", "CodeMark", "LinkMark", "TableDelimiter"]);

/** 블록의 글 — 자식 마디 사이의 글은 이스케이프해서. 줄바꿈은 `<br>`, 줄 머리의 들여쓰기 · 인용 표식은 뗀다. */
function inline(node: SyntaxNode, source: string, from = node.from, to = node.to): string {
  let out = "";
  let at = from;
  const text = (end: number) => {
    if (end > at) out += plain(source.slice(at, end));
    at = Math.max(at, end);
  };
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.to <= from || child.from >= to) continue;
    text(child.from);
    out += span(child, source);
    at = Math.max(at, child.to);
    // 이어지는 줄의 인용 표식(`> `) — 뒤의 빈칸 하나도 표식의 것이다.
    if (child.name === "QuoteMark" && source[at] === " ") at++;
  }
  text(to);
  return out.replace(/(?:<br>\s*)+$/, "").trim();
}

function plain(text: string): string {
  return escapeHtml(text).replace(/ *\n[ \t]*/g, "<br>");
}

function span(node: SyntaxNode, source: string): string {
  switch (node.name) {
    case "StrongEmphasis":
      return `<strong>${inner(node, source)}</strong>`;
    case "Emphasis":
      return `<em>${inner(node, source)}</em>`;
    case "Strikethrough":
      return `<del>${inner(node, source)}</del>`;
    case "InlineCode": {
      const marks = node.getChildren("CodeMark");
      const body = marks.length >= 2 ? source.slice(marks[0]!.to, marks.at(-1)!.from) : source.slice(node.from, node.to);
      return `<code style="${monospace}">${escapeHtml(body.replace(/\n/g, " ").replace(/^ (.*\S.*) $/s, "$1"))}</code>`;
    }
    case "Link":
    case "Image": {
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
      if (!url) return escapeHtml(source.slice(node.from, node.to));
      const label = inline(node, source, labelFrom, labelTo);
      return href ? `<a href="${escapeHtml(href)}">${label}</a>` : label;
    }
    case "Autolink":
    case "URL": {
      const url = node.name === "URL" ? node : node.getChild("URL");
      const address = url ? source.slice(url.from, url.to) : "";
      const href = safeUrl(/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(address) ? `mailto:${address}` : /^www\./i.test(address) ? `https://${address}` : address);
      return href ? `<a href="${escapeHtml(href)}">${escapeHtml(address)}</a>` : escapeHtml(address);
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
      return /^<br\s*\/?>$/i.test(source.slice(node.from, node.to)) ? "<br>" : escapeHtml(source.slice(node.from, node.to));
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
