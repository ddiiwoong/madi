import { strict as assert } from "node:assert";
import { test } from "node:test";

import { parseMadiUrl } from "../src/url.ts";

test("new — 이 글로 새 문서", () => {
  assert.deepEqual(parseMadiUrl("web+madi://new?text=%23%20%EC%A0%9C%EB%AA%A9&title=a.md"), [
    { kind: "compose", text: "# 제목", title: "a.md" },
  ]);
});

test("open — 줄과 찾기는 각각의 명령이 된다", () => {
  assert.deepEqual(parseMadiUrl("web+madi://open?line=12&search=%EB%82%B1%EB%A7%90"), [
    { kind: "run", command: "goToLine", arg: "12" },
    { kind: "run", command: "search", arg: "낱말" },
  ]);
});

test("append — 글이 없으면 할 일이 없다", () => {
  assert.deepEqual(parseMadiUrl("web+madi://append?text=%EB%8D%94"), [
    { kind: "run", command: "appendText", arg: "더" },
  ]);
  assert.equal(parseMadiUrl("web+madi://append")[0]?.kind, "unsupported");
});

test("경로가 있는 링크는 받지 못한다고 말한다", () => {
  // Windows판은 `path=`로 파일을 열지만 브라우저에는 그 길이 없다 — 조용히 무시하지 않고 까닭을 말한다.
  const [action] = parseMadiUrl("web+madi://open?path=C%3A%5Ca.md&line=3");
  assert.equal(action?.kind, "unsupported");
  assert.match(action?.kind === "unsupported" ? action.reason : "", /경로/);
});

test("madi: 스킴도 같은 길로 읽는다(붙여 넣은 옛 링크)", () => {
  assert.deepEqual(parseMadiUrl("madi://open?line=3"), [{ kind: "run", command: "goToLine", arg: "3" }]);
});

test("모르는 링크 · 망가진 링크", () => {
  assert.equal(parseMadiUrl("web+madi://nope")[0]?.kind, "unsupported");
  assert.equal(parseMadiUrl("https://example.com")[0]?.kind, "unsupported");
  assert.equal(parseMadiUrl("그냥 글")[0]?.kind, "unsupported");
});

test("줄 번호가 수가 아니거나 0이면 건너뛴다", () => {
  assert.equal(parseMadiUrl("web+madi://open?line=abc")[0]?.kind, "unsupported");
  assert.equal(parseMadiUrl("web+madi://open?line=0")[0]?.kind, "unsupported");
});
