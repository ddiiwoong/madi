// GFM 표 — 줄들에서 칸과 열 맞춤을 읽는다. 그리는 일은 `editor/blocks.ts`.

export type Align = "left" | "center" | "right" | null;

export interface Table {
  header: string[];
  align: Align[];
  rows: string[][];
}

/** 한 줄을 칸으로. 앞뒤의 `|`는 떼고, `\|`와 `` `…` `` 안의 `|`는 칸을 나누지 않는다. 칸 안의 `\|`는 그대로 둔다(그릴 때 푼다). */
export function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "\\" && text[i + 1] === "|") {
      current += "\\|";
      i++;
      continue;
    }
    if (char === "`") inCode = !inCode;
    if (char === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

/** 구분 줄(`|:---|---:|`)의 칸마다 맞춤. 구분 줄이 아니면 null. */
export function parseAlign(line: string): Align[] | null {
  const cells = splitRow(line);
  if (cells.length === 0) return null;
  const aligns: Align[] = [];
  for (const cell of cells) {
    if (!/^:?-+:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    aligns.push(left && right ? "center" : right ? "right" : left ? "left" : null);
  }
  return aligns;
}

/** 열이 이보다 좁아지지 않는다 — 칸 글자 크기의 여섯 배(본문 여섯 글자). macOS판 `MarkdownStyler.tableGrid`의 `readable`과 같다. */
export const readableCharacters = 6;
/** 가장 긴 낱말이 열을 이만큼까지만 넓힌다(px) — 주소처럼 아주 긴 낱말은 칸 안에서 꺾인다. macOS판 `TableGrid.longestWordCap`. */
export const longestWordCap = 320;

/**
 * 열마다 좁아질 수 있는 한(칸의 글 폭, 여백은 빼고). macOS판 `TableGrid`와 같은 규칙이다 — 제 폭(칸의 글을 한 줄로 쓴 폭)보다
 * 넓히지 않고, 그 안에서 읽을 만한 폭(글자 여섯)과 가장 긴 낱말(`longestWordCap`까지) 중 넓은 쪽보다 좁히지 않는다. 다 합쳐 글 칸을
 * 넘으면 표는 가로로 굴린다.
 *
 * 왜(사용자 — "윈도우에서 표를 볼때 깨진다"): 열이 많은 표에서 브라우저의 표는 열을 글자 하나 폭까지 좁혀, 한국어는 음절마다 줄이
 * 바뀌었다 — 머리 `열10`이 `열 / 1 / 0`, 칸 `다섯`이 `다 / 섯`으로 세로로 섰다(700px 창의 열 열짜리 표에서 열 폭 47px).
 */
export function columnFloors(natural: readonly number[], longestWord: readonly number[], fontSize: number): number[] {
  return natural.map((width, column) =>
    Math.min(width, Math.max(readableCharacters * fontSize, Math.min(longestWord[column] ?? 0, longestWordCap))));
}

/** 표의 줄들(머리 · 구분 · 행). 열 수는 머리를 따른다 — 모자란 칸은 비우고 넘치는 칸은 버린다(GFM과 같다). */
export function parseTable(lines: readonly string[]): Table | null {
  if (lines.length < 2) return null;
  const header = splitRow(lines[0]!);
  const align = parseAlign(lines[1]!);
  if (!align) return null;
  const width = header.length;
  const fit = (cells: string[]) => Array.from({ length: width }, (_, index) => cells[index] ?? "");
  return {
    header,
    align: Array.from({ length: width }, (_, index) => align[index] ?? null),
    rows: lines.slice(2).map((line) => fit(splitRow(line))),
  };
}
