import { strict as assert } from "node:assert";
import { test } from "node:test";

import { base64ToBytes, bytesToBase64 } from "../src/bytes.ts";

test("바이트를 글로 바꾸지 않고 그대로 왕복한다", () => {
  // 한국어(UTF-8) · BOM · 0바이트 · 0xFF — 글로 읽었다가 쓰면 망가지는 것들.
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0xed, 0x95, 0x9c, 0x00, 0xff, 0x0d, 0x0a]);
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});

test("빈 파일", () => {
  assert.equal(bytesToBase64(new Uint8Array()), "");
  assert.deepEqual(base64ToBytes(""), new Uint8Array());
});

test("큰 문서도 한 덩어리로 넘기지 않아 스택이 넘치지 않는다", () => {
  // 0x8000씩 나눠 넘기는 것을 실제로 넘는 크기로 — 한 번에 넘기면 여기서 RangeError가 난다.
  const bytes = new Uint8Array(0x8000 * 3 + 7);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 256;
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes);
});
