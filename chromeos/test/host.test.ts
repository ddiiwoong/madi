import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { EditorMessage, HostMessage } from "../../windows/editor/src/bridge.ts";
import { bytesToBase64 } from "../src/bytes.ts";
import { createHost, type HostFile, type Platform } from "../src/host.ts";
import { holdUntilReady } from "../src/ready.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

/** 약속이 풀릴 때까지 — 껍데기는 파일 일을 비동기로 한다. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function harness(overrides: Partial<Platform> = {}) {
  const sent: HostMessage[] = [];
  const calls: string[] = [];
  const written = new Map<string, Uint8Array>();
  const platform: Platform = {
    pickOpen: () => Promise.resolve([]),
    pickSave: () => Promise.resolve(null),
    write: (key, bytes) => {
      written.set(key, bytes);
      return Promise.resolve();
    },
    read: (key) => Promise.resolve({ key, name: "a.md", bytes: new TextEncoder().encode("디스크의 글") }),
    recents: () => Promise.resolve([{ path: "pwa:/1/a.md", name: "a.md", detail: "어제" }]),
    localFonts: () => Promise.resolve(["Pretendard"]),
    copyText: () => Promise.resolve(),
    openUrl: (url) => calls.push(`openUrl:${url}`),
    print: () => {
      calls.push("print");
      return Promise.resolve();
    },
    readSettings: () => ({ theme: "github" }),
    writeSettings: () => calls.push("writeSettings"),
    setTitle: (title) => calls.push(`title:${title}`),
    setDirty: (dirty) => calls.push(`dirty:${String(dirty)}`),
    notify: (message) => calls.push(`notify:${message}`),
    close: () => true,
    updateNotice: () => ({ message: "새 판 안내", recovery: "방법" }),
    openWindow: (query) => {
      calls.push(`window:${query}`);
      return true;
    },
    ...overrides,
  };
  const host = createHost(platform, (message) => sent.push(message));
  const opened: HostFile = { key: "pwa:/1/a.md", name: "a.md", bytes: new TextEncoder().encode("처음") };
  return { host, sent, calls, written, opened };
}

function last(sent: HostMessage[], type: string): HostMessage | undefined {
  return [...sent].reverse().find((message) => message.type === type);
}

test("기준선 — 아는 자리에 저장하면 바이트 그대로 쓰고 saved로 답한다", async () => {
  const { host, sent, written, opened } = harness();
  host.openFile(opened);

  // 한국어 · BOM · CRLF가 든 바이트 — 껍데기가 글로 바꿔 쓰면 여기서 어긋난다.
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0xed, 0x95, 0x9c, 0x0d, 0x0a]);
  host.handle({ type: "save", bytes: bytesToBase64(bytes), autosave: false });
  await settle();

  assert.deepEqual(written.get("pwa:/1/a.md"), bytes);
  assert.deepEqual(last(sent, "saved"), { type: "saved", path: "pwa:/1/a.md", name: "a.md" });
  assert.equal(last(sent, "saveFailed"), undefined);
});

test("답을 기다리는 물음은 하나도 빠뜨리지 않는다 — 빠뜨리면 편집기가 멈춘다", async () => {
  const { host, sent } = harness();
  const requests: (EditorMessage & { id: number })[] = [
    { type: "listFiles", id: 1 },
    { type: "listFonts", id: 2 },
    { type: "loadImage", path: "그림.png", id: 3 },
    { type: "copyText", text: "코드", id: 4 },
    { type: "pasteImage", id: 5 },
    { type: "adoptImages", paths: ["a.png", "b.png"], id: 6 },
    { type: "translationModels", direction: { source: "ko", target: "en" }, id: 7 },
    { type: "dropPaths", paths: ["a.md"], id: 8 },
  ];
  for (const request of requests) host.handle(request);
  await settle();

  for (const request of requests) {
    const reply = sent.find((message) => "id" in message && message.id === request.id);
    assert.ok(reply, `${request.type}에 답이 없다 — 편집기의 ask가 영원히 기다린다`);
  }
  // 들인 그림의 자리는 물어본 개수만큼 돌려준다(하나도 들이지 못했으므로 전부 null).
  const adopted = sent.find((message) => message.type === "adopted");
  assert.deepEqual(adopted, { type: "adopted", id: 6, paths: [null, null] });
});

test("위 목록이 규약의 물음 전부를 덮는가 — 편집기에 물음이 늘면 여기서 빨개진다", async () => {
  const source = await readFile(path.join(here, "..", "..", "windows", "editor", "src", "bridge.ts"), "utf8");
  const start = source.indexOf("export type Request =");
  assert.ok(start > 0, "bridge.ts에서 Request 정의를 찾지 못했다");
  const end = source.indexOf("export type EditorMessage", start);
  assert.ok(end > start, "Request 정의의 끝을 찾지 못했다");
  const declared = new Set([...source.slice(start, end).matchAll(/\{ type: "([a-zA-Z]+)"/g)].map((match) => match[1]));
  assert.ok(declared.size >= 7, `Request를 ${declared.size}개만 읽었다 — 잘라 읽었을 수 있다`);

  const exercised = new Set([
    "listFiles",
    "listFonts",
    "loadImage",
    "copyText",
    "pasteImage",
    "adoptImages",
    "translationModels",
    "dropPaths",
  ]);
  const missing = [...declared].filter((type) => !exercised.has(type as string));
  assert.deepEqual(missing, [], `위 시험이 덮지 않는 물음: ${missing.join(", ")}`);
});

test("다른 이름으로 저장 — 취소와 실패를 가려서 답한다", async () => {
  const cancelled = harness();
  cancelled.host.handle({ type: "saveAs", bytes: "", suggestedName: "a.md" });
  await settle();
  assert.equal(last(cancelled.sent, "saveCancelled")?.type, "saveCancelled");
  assert.equal(last(cancelled.sent, "saveFailed"), undefined);

  const failed = harness({ pickSave: () => Promise.reject(new Error("디스크가 가득 찼습니다")) });
  failed.host.handle({ type: "saveAs", bytes: "", suggestedName: "a.md" });
  await settle();
  assert.deepEqual(last(failed.sent, "saveFailed"), { type: "saveFailed", message: "디스크가 가득 찼습니다" });
});

test("다른 이름으로 저장한 뒤에는 그 자리가 이 문서의 자리가 된다", async () => {
  const picked: HostFile = { key: "pwa:/2/새이름.md", name: "새이름.md", bytes: new Uint8Array() };
  const { host, sent, written } = harness({ pickSave: () => Promise.resolve(picked) });
  host.handle({ type: "saveAs", bytes: "", suggestedName: "a.md" });
  await settle();
  assert.deepEqual(last(sent, "saved"), { type: "saved", path: picked.key, name: "새이름.md" });

  host.handle({ type: "save", bytes: bytesToBase64(new Uint8Array([1])), autosave: false });
  await settle();
  assert.deepEqual(written.get("pwa:/2/새이름.md"), new Uint8Array([1]));
});

test("자동 저장이 실패해도 조용히 넘어가지 않는다 — 권한이 풀린 핸들이 그 경우다", async () => {
  const { host, sent, opened } = harness({ write: () => Promise.reject(new Error("이 파일에 쓸 권한이 없습니다")) });
  host.openFile(opened);
  host.handle({ type: "save", bytes: "", autosave: true });
  await settle();
  const failure = last(sent, "saveFailed");
  assert.equal(failure?.type, "saveFailed");
  assert.match(failure?.type === "saveFailed" ? failure.message : "", /자동 저장.*권한/);
});

test("다시 읽기 — 디스크의 바이트를 reason=reload로 보낸다", async () => {
  const { host, sent, opened } = harness();
  host.openFile(opened);
  host.handle({ type: "reload" });
  await settle();
  const reopened = last(sent, "open");
  assert.equal(reopened?.type === "open" ? reopened.reason : null, "reload");
  assert.equal(
    reopened?.type === "open" ? reopened.bytes : "",
    bytesToBase64(new TextEncoder().encode("디스크의 글")),
  );
});

test("열기 — 첫 문서를 열고 나머지는 열지 않았다고 말한다", async () => {
  const files: HostFile[] = [
    { key: "pwa:/1/하나.md", name: "하나.md", bytes: new Uint8Array() },
    { key: "pwa:/2/둘.md", name: "둘.md", bytes: new Uint8Array() },
  ];
  const { host, sent, calls } = harness({ pickOpen: () => Promise.resolve(files) });
  host.handle({ type: "command", name: "open" });
  await settle();
  const opened = last(sent, "open");
  assert.equal(opened?.type === "open" ? opened.name : null, "하나.md");
  assert.ok(calls.some((call) => call.startsWith("notify:1개는 열지 않았습니다")), calls.join(" · "));
});

test("열기를 취소하면 문서를 건드리지 않는다", async () => {
  const { host, sent, opened } = harness();
  host.openFile(opened);
  const before = sent.length;
  host.handle({ type: "command", name: "open" });
  await settle();
  assert.equal(sent.length, before, "취소했는데 편집기에 무언가를 보냈다");
});

test("PDF 내보내기 — 편집기가 준비됐다고 할 때만 인쇄하고, 끝나면 되돌린다", async () => {
  const { host, sent, calls } = harness();
  host.handle({ type: "command", name: "exportPdf" });
  const begin = last(sent, "output");
  assert.equal(begin?.type === "output" ? begin.action : null, "begin");
  assert.equal(calls.includes("print"), false, "편집기가 답하기 전에 인쇄 창을 열었다");

  // 내보내는 중에 한 번 더 눌러도 두 번 들어가지 않는다.
  const during = sent.length;
  host.handle({ type: "command", name: "exportPdf" });
  assert.equal(sent.length, during);

  host.handle({ type: "outputReady", id: begin?.type === "output" && begin.action === "begin" ? begin.id : 0, lines: 3 });
  await settle();
  assert.ok(calls.includes("print"));
  const end = last(sent, "output");
  assert.equal(end?.type === "output" ? end.action : null, "end");
});

test("상태 — 제목에 고친 표시가 붙고 그 자리가 이 문서의 자리가 된다", async () => {
  const { host, calls, written } = harness();
  host.handle({
    type: "state",
    name: "a.md",
    path: "pwa:/9/a.md",
    kind: "markdown",
    dirty: true,
    conflict: false,
    source: false,
    follow: false,
    outline: false,
    notes: [],
  });
  assert.ok(calls.includes("title:• a.md"), calls.join(" · "));
  assert.ok(calls.includes("dirty:true"));

  host.handle({ type: "save", bytes: bytesToBase64(new Uint8Array([7])), autosave: false });
  await settle();
  assert.deepEqual(written.get("pwa:/9/a.md"), new Uint8Array([7]));
});

test("켤 때 설정을 먼저 보내고 문서를 연다 — 순서가 뒤집히면 기본 테마로 한 번 깜빡인다", async () => {
  const { host, sent } = harness();
  await host.start(null);
  assert.equal(sent[0]?.type, "settings");
  assert.equal(sent[1]?.type, "open");
  const opened = sent[1];
  assert.equal(opened?.type === "open" ? opened.path : "x", null, "빈 문서는 저장할 자리가 없어야 한다");
});

const edited: EditorMessage = {
  type: "state", name: "a.md", path: "pwa:/1/a.md", kind: "markdown", dirty: true, conflict: false,
  source: false, follow: false, outline: false, notes: [],
};

test("고친 것이 있으면 새로 만들기는 새 창으로 — 여기 글을 덮지 않는다", () => {
  const { host, sent, calls } = harness();
  host.handle(edited);
  host.handle({ type: "command", name: "new" });
  assert.equal(last(sent, "open"), undefined, "고친 글을 빈 문서로 덮었다");
  assert.ok(calls.includes("window:"), calls.join(" · "));
});

test("고친 것이 있으면 연 파일은 새 창으로, 창을 못 열면 열지 않고 말한다", async () => {
  const picked: HostFile = { key: "pwa:/2/둘.md", name: "둘.md", bytes: new Uint8Array() };
  const opening = harness({ pickOpen: () => Promise.resolve([picked]) });
  opening.host.handle(edited);
  opening.host.handle({ type: "command", name: "open" });
  await settle();
  assert.equal(last(opening.sent, "open"), undefined, "고친 글을 덮었다");
  assert.ok(opening.calls.includes(`window:?open=${encodeURIComponent(picked.key!)}`), opening.calls.join(" · "));

  const blocked = harness({ pickOpen: () => Promise.resolve([picked]), openWindow: () => false });
  blocked.host.handle(edited);
  blocked.host.handle({ type: "command", name: "open" });
  await settle();
  assert.equal(last(blocked.sent, "open"), undefined);
  assert.ok(blocked.calls.some((call) => call.startsWith("notify:저장하지 않고")), blocked.calls.join(" · "));
});

test("빠른 열기에서 고른 최근 문서를 연다", async () => {
  const { host, sent } = harness();
  host.handle({ type: "openPath", path: "pwa:/1/a.md" });
  await settle();
  const opened = last(sent, "open");
  assert.equal(opened?.type === "open" ? opened.path : null, "pwa:/1/a.md");
});

test("브라우저가 할 수 없는 것은 까닭을 말한다", () => {
  const { host, calls } = harness();
  host.handle({ type: "openPath", path: "C:/a.md" });
  host.handle({ type: "command", name: "checkForUpdates" });
  assert.equal(calls.filter((call) => call.startsWith("notify:")).length, 2);
});

test("편집기가 준비되기 전에 보낸 것은 버리지 않고 차례대로 보낸다", () => {
  const got: string[] = [];
  const outbox = holdUntilReady<string>((message) => got.push(message));
  outbox.send("settings");
  outbox.send("open");
  assert.deepEqual(got, [], "듣는 쪽이 없는데 보냈다 — 사라진다");
  outbox.ready();
  outbox.send("run");
  outbox.ready(); // 두 번 알려도 다시 보내지 않는다.
  assert.deepEqual(got, ["settings", "open", "run"]);
});

test("겹친 저장은 차례대로 쓴다 — 늦게 닫힌 쓰기가 남으므로 겹치면 옛 내용이 이긴다", async () => {
  const log: string[] = [];
  const finish: (() => void)[] = [];
  const { host, opened } = harness({
    write: (_key, bytes) => {
      log.push(`시작 ${bytes[0]}`);
      return new Promise<void>((resolve) => finish.push(() => {
        log.push(`끝 ${bytes[0]}`);
        resolve();
      }));
    },
  });
  host.openFile(opened);
  host.handle({ type: "save", bytes: bytesToBase64(new Uint8Array([1])), autosave: true });
  host.handle({ type: "save", bytes: bytesToBase64(new Uint8Array([2])), autosave: false });
  await settle();
  assert.deepEqual(log, ["시작 1"]);
  finish[0]?.();
  await settle();
  finish[1]?.();
  await settle();
  assert.deepEqual(log, ["시작 1", "끝 1", "시작 2", "끝 2"]);
});

test("앞 쓰기가 실패해도 다음 저장은 쓴다", async () => {
  let calls = 0;
  const { host, sent, opened } = harness({
    write: () => (++calls === 1 ? Promise.reject(new Error("권한 없음")) : Promise.resolve()),
  });
  host.openFile(opened);
  host.handle({ type: "save", bytes: "", autosave: true });
  host.handle({ type: "save", bytes: "", autosave: false });
  await settle();
  await settle();
  assert.equal(calls, 2);
  assert.ok(last(sent, "saveFailed"));
  assert.ok(last(sent, "saved"));
});

test("쓰는 동안 다른 문서를 열었으면 saved로 답하지 않는다 — 새 문서가 앞 파일의 자리를 갖게 된다", async () => {
  let done = (): void => {};
  const { host, sent, opened } = harness({ write: () => new Promise<void>((resolve) => (done = resolve)) });
  host.openFile(opened);
  host.handle({ type: "save", bytes: "", autosave: false });
  await settle();
  host.openFile({ key: "pwa:/2/b.md", name: "b.md", bytes: new Uint8Array() });
  done();
  await settle();
  assert.equal(last(sent, "saved"), undefined);
});

test("상태의 작은 표시(EUC-KR 등)를 제목에 붙인다", () => {
  const { host, calls } = harness();
  host.handle({
    type: "state",
    name: "옛글.txt",
    path: "pwa:/3/옛글.txt",
    kind: "text",
    dirty: false,
    conflict: false,
    source: true,
    follow: false,
    outline: false,
    notes: ["EUC-KR(저장하면 UTF-8)"],
  });
  assert.ok(calls.includes("title:옛글.txt · EUC-KR(저장하면 UTF-8)"), calls.join(" · "));
});

