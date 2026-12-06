// 붙여 넣거나 끌어다 놓은 그림 — 편집기가 **정하는 것**과 **넣는 자리**. macOS판 `ImagePasteboard`(우선순위)와
// `ImageAttachment.insertion`(그림은 제 줄에)을 옮겼다. 파일을 쓰는 일은 껍데기(C#의 `ImageImport`)가 한다 — 여기는 글만 계산한다.
//
// 그림 데이터는 **편집기의 붙여넣기 이벤트에서** 받는다(`clipboardData`). 화면 캡처처럼 파일이 아닌 그림은 Chromium이 Windows
// 클립보드의 CF_DIB · "PNG"를 `image/png` 파일 하나로 실어 준다. 껍데기가 Win32 클립보드를 따로 읽는 길도 있지만, 글이냐 그림이냐를
// 정하는 데 필요한 HTML · 글은 이미 이 이벤트에 함께 와 있어서(서식 붙여넣기도 그것을 쓴다) 한 자리에서 정할 수 있다.
// 끌어다 놓은 파일만은 껍데기가 받는다 — 웹 쪽에서는 파일의 경로를 알 수 없다(`CoreWebView2File.Path`).

import type { FormatEdit } from "./formatting.ts";

/** 그림으로 받는 확장자 — macOS판 `ImageAttachment.imageExtensions`. 껍데기의 `ImageAttachment.ImageExtensions`와 같아야 한다. */
export const imageExtensions = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp", "svg",
]);

export function isImageName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot > 0 && imageExtensions.has(name.slice(dot + 1).toLowerCase());
}

/** HTML에 보이는 글이 있는가 — 태그와 공백을 빼고 남는 것. `<meta …><img src="…">`뿐이면 없다. */
export function htmlHasText(html: string): boolean {
  let text = html.replace(/<[^>]*>/g, "");
  for (const entity of ["&nbsp;", "&#160;", "&#xa0;"]) text = text.split(entity).join(" ");
  return text.trim() !== "";
}

/** 글이 주소 하나뿐인가(비었거나) — 그림을 복사할 때 함께 실리는 그림 주소. */
export function isJustAnAddress(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "") return true;
  if (/\s/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  return ["http://", "https://", "file://", "data:image/"].some((scheme) => lower.startsWith(scheme));
}

/** 붙여넣기 이벤트의 대지 — 시험에서도 만들 수 있게 작게 추렸다. */
export interface PastedBoard {
  html: string;
  text: string;
  /** `clipboardData.files` — 이름과 종류만. */
  files: { name: string; type: string }[];
}

/**
 * 이 붙여넣기를 그림으로 받을 것인가. macOS판과 같은 규칙으로, 쓰지 않는 경우가 둘이다.
 *
 * - **그림이 아닌 파일이 함께 있다**: 탐색기에서 파일을 복사하면 그 파일이 실린다(macOS에서는 파일 아이콘이 그림으로 따라왔다).
 *   그림이 아닌 파일을 붙여 넣었는데 문서에 그림이 들어가면 안 된다.
 * - **글이 그림과 함께 있다**: 웹 페이지나 문서를 복사하면 글과 함께 그림이 실리는데, 글 편집기에 붙여 넣는 사람은 글을 원한다.
 *   다만 **글이 그림 자신뿐**이면 그림이다 — 브라우저의 '이미지 복사'는 `<img>` 하나뿐인 HTML이나 그림 주소 한 줄을 함께 싣는다.
 */
export function wantsImagePaste(board: PastedBoard): boolean {
  if (board.files.length === 0) return false;
  if (!board.files.every((file) => file.type.startsWith("image/") || isImageName(file.name))) return false;
  if (board.html !== "" && htmlHasText(board.html)) return false;
  if (!isJustAnAddress(board.text)) return false;
  return true;
}

/**
 * 그림 줄들을 `from`~`to` 자리에 넣는 편집.
 *
 * **그림은 자기 단락이어야 보인다.** 마디는 한 줄이 그림 하나인 단락을 그림으로 바꿔 그리므로(`core/blocks.ts`), 윗줄이나 아랫줄에
 * 글이 있으면 마크다운이 한 단락으로 읽어 그림이 원문으로 남는다(macOS판은 줄 단위로 그려 줄만 바꿔도 됐다 — 확인 실행에서 봤다).
 * 그래서 이웃한 줄이 글이면 **빈 줄 하나**를 둔다. 서식 있는 글 붙여 넣기의 블록도 같은 규칙이다(`placePasted`).
 *
 * 캐럿은 **그림 다음 줄의 처음으로** — 캐럿이 있는 줄은 원문으로 보이므로, 그림 줄에 두면 넣자마자 링크만 보이고 그림이 안 보였다.
 * 문서 끝이면 빈 줄을 하나 둔다. 그림이 여럿이면 줄마다 빈 줄을 두어 하나씩 그려진다.
 */
export function imageInsertion(lines: readonly string[], text: string, from: number, to: number): FormatEdit {
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const nextBreak = text.indexOf("\n", to);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const beforeOnLine = text.slice(lineStart, from);
  const afterOnLine = text.slice(to, lineEnd);
  const previousLine = lineStart === 0 ? null : text.slice(text.lastIndexOf("\n", lineStart - 2) + 1, lineStart - 1);
  const afterNext = nextBreak < 0 ? -1 : text.indexOf("\n", nextBreak + 1);
  const nextLine = nextBreak < 0 ? null : text.slice(nextBreak + 1, afterNext < 0 ? text.length : afterNext);
  const isBlank = (value: string | null) => value === null || value.trim() === "";

  const lead = beforeOnLine.trim() !== "" ? "\n\n" : isBlank(previousLine) ? "" : "\n";
  const trail = afterOnLine.trim() !== "" ? "\n\n"
    : afterOnLine !== "" || nextBreak < 0 ? "\n"
    : isBlank(nextLine) ? "" : "\n";
  const body = lines.join("\n\n");
  const insert = lead + body + trail;
  // 그림 줄을 맺는 줄바꿈 하나를 건너 다음 줄의 처음으로. 우리가 넣은 줄바꿈이 없으면 이미 있던 것을 건넌다(`\r\n`이면 두 글자).
  const past = trail === "" ? (text[to] === "\r" && text[to + 1] === "\n" ? 2 : 1) : 1;
  const caret = from + lead.length + body.length + past;
  return { from, to, insert, selection: { from: caret, to: caret } };
}

/** 글 속의 그림 링크 하나 — 바꿀 것은 주소뿐이다. */
export interface ImageLink {
  /** `![설명](` 뒤부터 `)` 앞까지 — 적힌 그대로(퍼센트 인코딩을 풀지 않았다). */
  from: number;
  to: number;
  raw: string;
}

const linkPattern = /!\[[^\]]*\]\((<[^>]*>|[^\s)]*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;

/**
 * 글 속의 그림 링크들. `inCode`가 true인 줄은 지나친다 — 코드 블록 안의 `![a](b)`는 글이다(macOS판도 그 줄은 건드리지 않는다).
 * 줄마다 따로 찾으므로 여러 줄에 걸친 링크는 찾지 않는다(마크다운에서도 그렇게 쓰지 않는다).
 */
export function imageLinks(text: string, inCode: (lineStart: number) => boolean = () => false): ImageLink[] {
  const links: ImageLink[] = [];
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    if (!inCode(lineStart)) {
      const line = text.slice(lineStart, lineEnd);
      linkPattern.lastIndex = 0;
      for (let match = linkPattern.exec(line); match; match = linkPattern.exec(line)) {
        const raw = match[1]!;
        const at = lineStart + match.index + match[0].indexOf("(", match[0].indexOf("]")) + 1;
        links.push({ from: at, to: at + raw.length, raw });
      }
    }
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  return links;
}

/**
 * 이 경로가 `root` 폴더 안인가 — 잠시 둔 그림의 링크를 고를 때. Windows의 파일 이름은 대소문자를 가리지 않는다.
 * 껍데기가 같은 것을 다시 본다(`ImageImport.IsStaged`) — 여기 판정은 물어볼 것을 줄이는 것이고, 정하는 쪽은 껍데기다.
 */
export function isUnder(root: string, path: string): boolean {
  const normalize = (value: string) => value.replace(/\//g, "\\").toLowerCase();
  const folder = normalize(root).replace(/\\+$/, "") + "\\";
  return normalize(path).startsWith(folder);
}
