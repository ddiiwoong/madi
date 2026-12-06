// 짧은 마크다운(표 칸 · 앞머리 값)을 HTML로 — 굵게 · 기울임 · 취소선 · 코드 · 링크만. 글은 모두 이스케이프하고, 문서의 HTML은
// 그대로 내지 않는다(문서는 남이 쓴 것일 수 있다). 링크는 `data-url`에만 두고 누르면 껍데기가 웹 주소만 연다.

import { codeSkips, inlineMathSpans } from "./inlinemath.ts";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** 줄바꿈 태그 `<br>` · `<br/>` · `<br />`(이스케이프한 뒤의 꼴). 앞의 `\`가 홀수 개면(`\<br>`) 이스케이프한 글자다 — 줄바꿈이 아니다. */
const escapedBreak = /(?<=(?:^|[^\\])(?:\\\\)*)&lt;br\s*\/?&gt;/gi;

/**
 * `lineBreaks`면 `<br>`(`<br/>` · `<br />`)만 줄바꿈으로 — 표 칸(`TableWidget`). GFM은 칸 안에서 줄을 바꿀 길이 이것뿐이라 문서들이 흔히
 * 쓰고 GitHub도 줄을 바꿔 보인다. 다른 태그는 그대로 글이다. 코드 조각 안의 `<br>`은 글이다.
 */
export function inlineHtml(source: string, options: { lineBreaks?: boolean; math?: boolean } = {}): string {
  // 수식(`$…$`)을 가장 먼저 떼어 둔다 — 그 안의 `*` · `\`는 수식의 글이고, 백틱 수식(`` $`…`$ ``)은 코드가 아니라 수식이다.
  const maths: string[] = [];
  let text = options.math ? spliceMath(source, maths) : source;
  // 코드 조각을 먼저 떼어 두어 그 안의 `*`가 꾸밈으로 읽히지 않게 한다.
  const codes: string[] = [];
  text = text.replace(/`([^`]+)`/g, (_, code: string) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  text = escapeHtml(text);
  if (options.lineBreaks) text = text.replace(escapedBreak, "<br>");
  text = text
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, label: string, url: string) =>
      `<a class="cm-md-link" data-url="${url}">${label}</a>`)
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a?: string, b?: string) => `<strong>${a ?? b}</strong>`)
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, (_, before: string, inner: string) => `${before}<em>${inner}</em>`)
    .replace(/~~(.+?)~~/g, (_, inner: string) => `<del>${inner}</del>`)
    .replace(/\\([\\`*_{}[\]()#+\-.!|~]|&lt;|&gt;)/g, "$1");
  return text
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => `<code>${escapeHtml(codes[Number(index)]!)}</code>`)
    .replace(/\u0001(\d+)\u0001/g, (_, index: string) => maths[Number(index)]!);
}

/** 수식을 자리표(`\u0001n\u0001`)로 바꾸고, 그 자리에 들어갈 HTML을 `maths`에 쌓는다. */
function spliceMath(source: string, maths: string[]): string {
  const spans = inlineMathSpans(source, codeSkips(source));
  if (spans.length === 0) return source;
  let out = "";
  let at = 0;
  for (const span of spans) {
    out += source.slice(at, span.from) + `\u0001${maths.length}\u0001`;
    maths.push(mathSpanHtml(source.slice(span.from, span.to), span.source));
    at = span.to;
  }
  return out + source.slice(at);
}

/**
 * 표 칸의 수식 — 원문을 담은 자리만 둔다. `editor/inlinemath.ts`가 KaTeX를 실어 채우고, 못 그리면 이 원문이 그대로 남는다
 * (글 안의 수식과 같은 결).
 */
export function mathSpanHtml(raw: string, source: string): string {
  return `<span class="md-inline-math" data-state="pending" data-math="${escapeHtml(source)}">${escapeHtml(raw)}</span>`;
}
