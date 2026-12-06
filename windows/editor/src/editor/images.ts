// 그림을 문서에 넣는 길 — 붙여 넣기(Ctrl+V), 끌어다 놓기, 그리고 처음 저장할 때 잠시 둔 그림을 문서 옆으로 들이기.
// 규칙은 macOS판(`ImageAttachment` · `ImageImporter`)과 같고, 파일을 쓰는 일은 껍데기(C#의 `ImageImport`)가 한다.
//
// 넣을 자리의 규칙(`core/imagepaste.ts`의 `imageInsertion`)은 **그림을 제 줄에** 두고 캐럿을 그 다음 줄로 보낸다 — 캐럿이 있는 줄은
// 원문으로 보이므로, 그림 줄에 두면 넣자마자 링크만 보인다.

import { EditorSelection } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { imageInsertion, imageLinks, isUnder } from "../core/imagepaste.ts";
import { imageSource } from "../core/image.ts";
import { frontMatterSpan } from "../core/blocks.ts";
import { normalizeLineBreaks } from "../core/lines.ts";
import { ask, askDroppedFiles } from "../bridge.ts";

const codeNodes = new Set(["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "CommentBlock"]);

/** 그 줄이 코드 · 앞머리 안인가 — 코드 안의 `![a](b)`는 글이다. */
export function codeLines(state: EditorState): (lineStart: number) => boolean {
  const front = frontMatterSpan(state.doc);
  const tree = syntaxTree(state);
  return (lineStart) => {
    if (front && lineStart >= front.from && lineStart <= front.to) return true;
    for (let node: SyntaxNode | null = tree.resolveInner(lineStart, 1); node; node = node.parent) {
      if (codeNodes.has(node.name)) return true;
    }
    return false;
  };
}

/** 그림 줄들을 `from`~`to` 자리에. 넣을 것이 없으면 아무것도 하지 않는다. */
export function insertImageLines(view: EditorView, lines: readonly string[], from: number, to = from): void {
  if (lines.length === 0 || view.state.readOnly) return;
  const text = view.state.doc.toString();
  const at = Math.max(0, Math.min(from, text.length));
  const end = Math.max(at, Math.min(to, text.length));
  const edit = imageInsertion(lines, text, at, end);
  // 넣는 글만 문서의 줄 끝으로 — 자리는 줄 끝을 한 칸으로 세므로(`applyFormat`과 같다) 캐럿은 규칙이 낸 그대로다.
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: normalizeLineBreaks(edit.insert, view.state.lineBreak) },
    selection: EditorSelection.cursor(edit.selection.from),
    scrollIntoView: true,
    userEvent: "input.paste",
  });
  view.focus();
}

/** 붙여 넣은 그림 — 껍데기가 클립보드를 읽어 파일을 쓰고 넣을 줄을 돌려준다. */
export async function pasteClipboardImage(view: EditorView, from: number, to: number,
                                          fail: (message: string) => void): Promise<void> {
  try {
    const reply = await ask<"images">({ type: "pasteImage" });
    if (!reply.ok) {
      fail(reply.message);
      return;
    }
    insertImageLines(view, reply.lines, from, to);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

/** 끌어다 놓은 파일 — 그림은 놓은 자리에, 그림이 아닌 파일은 껍데기가 문서로 연다(지금까지와 같다). */
export async function dropFiles(view: EditorView, files: FileList, at: number,
                                fail: (message: string) => void): Promise<void> {
  try {
    const reply = await askDroppedFiles(files);
    if (!reply.ok) {
      fail(reply.message);
      return;
    }
    insertImageLines(view, reply.lines, at);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * 처음 저장한 문서 — 잠시 둔 그림(임시 폴더의 절대 경로를 가리키는 링크)을 문서 옆으로 들이고 링크를 상대 경로로 고친다.
 * 고침은 **한 번의 실행 취소로** 돌아간다(한 트랜잭션). 그림은 옮기지 않고 복사하므로 되돌려도 링크가 깨지지 않는다.
 *
 * @returns 고친 링크의 수.
 */
export async function adoptStagedImages(view: EditorView, stagingRoot: string | undefined): Promise<number> {
  if (!stagingRoot || view.state.readOnly) return 0;
  const text = view.state.doc.toString();
  const staged = imageLinks(text, codeLines(view.state))
    .map((link) => {
      const source = imageSource(link.raw);
      return source?.kind === "local" && isUnder(stagingRoot, source.path) ? { link, path: source.path } : null;
    })
    .filter((item): item is { link: { from: number; to: number; raw: string }; path: string } => item !== null);
  if (staged.length === 0) return 0;

  const reply = await ask<"adopted">({ type: "adoptImages", paths: staged.map((item) => item.path) });
  const changes: { from: number; to: number; insert: string }[] = [];
  staged.forEach((item, index) => {
    const fresh = reply.paths[index];
    // 껍데기가 null을 주면 들이지 않은 것이다(임시 폴더 밖, 없는 파일) — 그 링크는 그대로 둔다.
    if (typeof fresh === "string" && fresh !== "" && fresh !== item.link.raw) {
      changes.push({ from: item.link.from, to: item.link.to, insert: fresh });
    }
  });
  if (changes.length === 0) return 0;
  // 글이 그사이 바뀌었으면(사람이 계속 쓰고 있다) 자리가 어긋난다 — 그때는 고치지 않는다.
  if (view.state.doc.toString() !== text) return 0;
  view.dispatch({ changes, userEvent: "input.adoptImages" });
  return changes.length;
}
