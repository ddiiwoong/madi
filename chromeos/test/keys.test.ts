import { strict as assert } from "node:assert";
import { test } from "node:test";

import { documentKey, idFromKey, isDocumentKey, nameFromKey } from "../src/keys.ts";

test("열쇠에서 이름과 번호를 되찾는다", () => {
  const key = documentKey("abc-123", "읽을거리.md");
  assert.equal(nameFromKey(key), "읽을거리.md");
  assert.equal(idFromKey(key), "abc-123");
  assert.ok(isDocumentKey(key));
});

test("이름에 슬래시 · 물음표가 있어도 번호가 섞이지 않는다", () => {
  const key = documentKey("id", "a/b?c#d.md");
  assert.equal(idFromKey(key), "id");
  assert.equal(nameFromKey(key), "a/b?c#d.md");
});

test("열쇠가 아닌 것", () => {
  for (const value of ["C:/Users/someone/a.md", "/Users/someone/a.md", "", null]) {
    assert.equal(isDocumentKey(value), false, `${String(value)}는 열쇠가 아니다`);
  }
  assert.equal(nameFromKey("/Users/someone/a.md"), null);
  assert.equal(idFromKey("/Users/someone/a.md"), null);
});
