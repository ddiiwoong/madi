import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { linkTarget, previewMarks } from "../src/core/marks.ts";
import { linkAtState, linkTitle } from "../src/editor/preview.ts";
import { fullyParsed } from "./parsed.ts";

const stateOf = (doc: string) => fullyParsed(EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) }));

/** 문서 안의 링크 표시(글자 · 주소) — 라이브 프리뷰가 밑줄을 긋고 마우스를 올리면 주소를 보이는 자리. */
function links(doc: string) {
  const state = stateOf(doc);
  return previewMarks(state, [{ from: 0, to: doc.length }], new Set())
    .flatMap((mark) => (mark.type === "inline" && mark.style === "link" ? [{ text: doc.slice(mark.from, mark.to), url: mark.url }] : []));
}

test("링크 알아보기 — [글](주소) · <주소> · 글 속의 맨 주소(https · www · 메일) 모두 링크, 주소는 여는 곳으로", () => {
  assert.deepEqual(links("앞 [마디](https://a.kr \"t\") <https://b.kr> https://c.kr/x?y=1 www.d.kr e@f.kr 끝"), [
    { text: "마디", url: "https://a.kr" },
    { text: "https://b.kr", url: "https://b.kr" },
    { text: "https://c.kr/x?y=1", url: "https://c.kr/x?y=1" },
    { text: "www.d.kr", url: "https://www.d.kr" },
    { text: "e@f.kr", url: "mailto:e@f.kr" },
  ]);
  // 그림 · 링크 정의 안의 주소는 링크로 따로 세지 않는다.
  assert.deepEqual(links("![그림](https://x.kr/a.png)\n\n[r]: https://y.kr"), []);
  assert.equal(linkTarget("https://a.kr"), "https://a.kr");
  assert.equal(linkTitle("https://a.kr"), "https://a.kr\nCtrl+클릭하여 링크 열기");
});

test("링크 알아보기 — Ctrl+클릭이 여는 주소(그 자리의 링크), 링크가 아닌 자리 · 정의 없는 참조는 없다", () => {
  const doc = "앞 [마디](https://a.kr) 가운데 https://c.kr 와 www.d.kr 그리고 [참조][r] 끝";
  const state = stateOf(doc);
  const at = (text: string, offset = 1) => linkAtState(state, doc.indexOf(text) + offset);
  assert.equal(at("마디"), "https://a.kr");
  assert.equal(at("https://c.kr", 5), "https://c.kr");
  assert.equal(at("www.d.kr"), "https://www.d.kr");
  assert.equal(at("가운데"), null);
  assert.equal(at("참조"), null);
});
