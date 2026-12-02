// 붙여 넣은 그림을 그림으로 받을지(우선순위)와 넣는 자리 — macOS판 `ImageAttachmentTests`·`ImageInsertTests`의 사례를 옮겼다.
// 파일 이름 · 경로 · 중복 규칙은 껍데기(C#)의 시험(`Madi.Windows.Tests/ImageImportTests.cs`)에 있다.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  htmlHasText, imageInsertion, imageLinks, isImageName, isJustAnAddress, isUnder, wantsImagePaste,
  type PastedBoard,
} from "../src/core/imagepaste.ts";
import { applyEdit } from "../src/core/formatting.ts";

function board(parts: Partial<PastedBoard>): PastedBoard {
  return { html: "", text: "", files: [], ...parts };
}

const screenshot = { name: "image.png", type: "image/png" };

test("화면 캡처(그림만)는 그림이다", () => {
  assert.equal(wantsImagePaste(board({ files: [screenshot] })), true);
});

test("글이 함께 오면 글이다 — Word · 웹 페이지 복사", () => {
  assert.equal(wantsImagePaste(board({ files: [screenshot], text: "워드에서 복사" })), false);
  assert.equal(wantsImagePaste(board({ files: [screenshot], html: "<p>설명 <img src=\"a.png\"></p>", text: "설명" })), false);
  assert.equal(wantsImagePaste(board({ files: [screenshot], text: "그림 설명 https://example.com/a.png" })), false);
});

test("글이 HTML에만 있어도 글이다 — 글만 두지 않는 앱", () => {
  // 글 판정이 HTML에만 걸리는 사례. 다른 사례는 `text/plain`도 함께 있어서 글 판정이 그쪽에서 먼저 걸린다.
  assert.equal(wantsImagePaste(board({ files: [screenshot], html: "<p>설명 글</p>" })), false);
});

test("브라우저의 '이미지 복사' — 글이 그림 자신뿐이면 그림이다", () => {
  const html = "<meta charset='utf-8'><img src=\"https://example.com/a.png\" alt=\"\"/>";
  assert.equal(wantsImagePaste(board({ files: [screenshot], html })), true);
  assert.equal(wantsImagePaste(board({ files: [screenshot], text: "https://example.com/images/a.png" })), true);
  assert.equal(wantsImagePaste(board({ files: [screenshot], html, text: "https://example.com/a.png" })), true);
});

test("그림이 아닌 파일을 복사한 것은 그림이 아니다", () => {
  assert.equal(wantsImagePaste(board({ files: [{ name: "문서.pdf", type: "application/pdf" }] })), false);
  assert.equal(wantsImagePaste(board({ files: [screenshot, { name: "표.csv", type: "text/csv" }] })), false,
               "그림이 아닌 파일이 하나라도 섞이면 그림이 아니다");
});

test("종류를 모르는 그림 파일은 이름으로 — 탐색기에서 복사한 .heic 등", () => {
  assert.equal(wantsImagePaste(board({ files: [{ name: "사진.HEIC", type: "" }] })), true);
  assert.equal(isImageName("a.png"), true);
  assert.equal(isImageName("a.PNG"), true);
  assert.equal(isImageName("png"), false, "확장자가 없는 이름");
  assert.equal(isImageName("문서.pdf"), false);
});

test("클립보드에 파일이 없으면 그림이 아니다 — 글만 붙여 넣는다", () => {
  assert.equal(wantsImagePaste(board({ text: "글", html: "<b>글</b>" })), false);
});

test("HTML에 보이는 글이 있는가", () => {
  assert.equal(htmlHasText("<meta charset='utf-8'><img src=\"x\">&nbsp;"), false);
  assert.equal(htmlHasText("<p>설명</p>"), true);
});

test("글이 주소 하나뿐인가", () => {
  assert.equal(isJustAnAddress(""), true);
  assert.equal(isJustAnAddress("https://example.com/a.png"), true);
  assert.equal(isJustAnAddress("a.png"), false, "주소가 아닌 글은 글");
  assert.equal(isJustAnAddress("https://a/ b"), false, "공백이 있으면 글");
});

test("그림은 자기 단락에 들어가고 캐럿은 다음 줄의 처음", () => {
  const text = "앞글뒤글";
  const edit = imageInsertion(["![a](a.png)", "![b](b.png)"], text, 2, 2);
  assert.equal(applyEdit(text, edit), "앞글\n\n![a](a.png)\n\n![b](b.png)\n\n뒤글",
               "이웃한 줄이 글이면 빈 줄을 둔다 — 한 단락 안의 그림은 원문으로 남는다");
  assert.equal(edit.selection.from, "앞글\n\n![a](a.png)\n\n![b](b.png)\n".length,
               "캐럿은 그림 다음 줄의 처음 — 그림 줄에 두면 원문으로 보여 그림이 안 보인다");
});

test("빈 줄에 넣으면 위아래의 빈 줄만큼만 더한다", () => {
  const text = "위\n\n아래";
  const edit = imageInsertion(["![a](a.png)"], text, 2, 2);
  assert.equal(applyEdit(text, edit), "위\n\n![a](a.png)\n\n아래");
  assert.equal(edit.selection.from, "위\n\n![a](a.png)\n".length);
});

test("빈 줄 둘 사이면 줄을 더하지 않는다", () => {
  const text = "위\n\n\n\n아래";
  const edit = imageInsertion(["![a](a.png)"], text, 3, 3);
  assert.equal(applyEdit(text, edit), "위\n\n![a](a.png)\n\n아래");
});

test("문서 끝이면 빈 줄을 하나 둔다", () => {
  const text = "위\n";
  const edit = imageInsertion(["![a](a.png)"], text, 2, 2);
  assert.equal(applyEdit(text, edit), "위\n\n![a](a.png)\n");
  assert.equal(edit.selection.from, "위\n\n![a](a.png)\n".length);
});

test("빈 문서에는 줄을 앞에 더하지 않는다", () => {
  const edit = imageInsertion(["![a](a.png)"], "", 0, 0);
  assert.equal(applyEdit("", edit), "![a](a.png)\n");
});

test("고른 글을 그림으로 바꾼다", () => {
  const text = "앞 지울 글 뒤";
  const edit = imageInsertion(["![a](a.png)"], text, 2, 6);
  assert.equal(applyEdit(text, edit), "앞 \n\n![a](a.png)\n\n 뒤");
});

test("글 속의 그림 링크 — 코드 줄은 지나친다", () => {
  const text = "![a](a.png) 글 ![b](<b 2.png> \"제목\")\n![c](c.png)";
  const links = imageLinks(text, (lineStart) => lineStart > 0);
  assert.deepEqual(links.map((link) => link.raw), ["a.png", "<b 2.png>"]);
  const first = links[0]!;
  assert.equal(text.slice(first.from, first.to), "a.png");
  assert.deepEqual(imageLinks(text).map((link) => link.raw), ["a.png", "<b 2.png>", "c.png"]);
});

test("잠시 둔 그림의 폴더 안인가 — 대소문자를 가리지 않는다", () => {
  const root = "C:\\Users\\u\\AppData\\Local\\Madi\\Pasted Images";
  assert.equal(isUnder(root, root + "\\image-1.png"), true);
  assert.equal(isUnder(root, "c:/users/u/appdata/local/madi/pasted images/image-1.png"), true);
  assert.equal(isUnder(root, "C:\\Users\\u\\AppData\\Local\\Madi\\image-1.png"), false);
  assert.equal(isUnder(root, root), false, "폴더 자신은 안이 아니다");
});
