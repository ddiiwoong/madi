import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defaultSettings } from "../../windows/editor/src/core/settings.ts";
import { menus, type MenuEntry } from "../src/menu-model.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const editor = await readFile(path.join(here, "..", "..", "windows", "editor", "src", "main.ts"), "utf8");

type Item = Extract<MenuEntry, { kind: "item" }>;
const flatten = (entries: MenuEntry[]): Item[] =>
  entries.flatMap((entry) => (entry.kind === "item" ? [entry] : entry.kind === "submenu" ? flatten(entry.items) : []));
const all = menus(defaultSettings, { source: false, outline: false }).flatMap((menu) => flatten(menu.items));

/** 편집기가 아는 명령 — `commands` 객체의 열쇠와, 이름 목록을 돌며 더하는 것. */
function editorCommands(): Set<string> {
  const start = editor.indexOf("const commands: Record<string");
  const end = editor.indexOf("\n};", start);
  assert.ok(start > 0 && end > start, "main.ts에서 commands를 찾지 못했다");
  const names = new Set([...editor.slice(start, end).matchAll(/^ {2}([a-zA-Z0-9]+):/gm)].map((match) => match[1]!));
  for (const loop of editor.matchAll(/for \(const id of \[([^\]]+)\]\) \{\s*commands\[id\]/g)) {
    for (const name of loop[1]!.matchAll(/"([a-zA-Z0-9]+)"/g)) names.add(name[1]!);
  }
  return names;
}

test("메뉴의 모든 항목이 편집기가 아는 명령이다", () => {
  const known = editorCommands();
  assert.ok(known.size > 40, `명령을 ${known.size}개만 읽었다`);
  assert.deepEqual(all.filter((item) => !known.has(item.command)).map((item) => item.command), []);
});

test("메뉴에 적힌 단축키가 편집기의 것과 같다", () => {
  const bound = new Map<string, string>();
  for (const match of editor.matchAll(/\{ key: "(Mod-[^"]+)", run: \(\) => \(commands\.([a-zA-Z0-9]+)!/g)) {
    bound.set(`${match[2]}:${match[1]}`, match[1]!);
  }
  assert.ok(bound.size > 15, `단축키를 ${bound.size}개만 읽었다`);
  // 실행 취소 · 다시 실행 · 모두 선택 · 찾기는 CodeMirror의 기본 키라 main.ts에 없고, 제목 1~6은 반복문으로 만든다.
  const elsewhere = new Set(["undo", "redo", "selectAll", "find", ...[1, 2, 3, 4, 5, 6].map((n) => `heading${n}`)]);
  const wrong = all
    .filter((item) => item.keys && !elsewhere.has(item.command))
    .filter((item) => {
      const parts = item.keys!.split("+");
      const last = parts.pop()!;
      const mod = parts.join("-").replace("Ctrl", "Mod");
      return !bound.has(`${item.command}:${mod}-${last.length === 1 ? last.toLowerCase() : last}`);
    });
  assert.deepEqual(wrong.map((item) => `${item.command} ${item.keys}`), []);
});

test("체크 표시는 지금의 보기와 설정을 따른다", () => {
  const checked = menus({ ...defaultSettings, theme: "github", lineSpacing: "loose" }, { source: true, outline: false })
    .flatMap((menu) => flatten(menu.items))
    .filter((item) => item.checked)
    .map((item) => `${item.command}${item.arg ? `:${item.arg}` : ""}`);
  assert.ok(checked.includes("toggleSource"));
  assert.ok(checked.includes("setTheme:github"));
  assert.ok(checked.includes("setLineSpacing:loose"));
  assert.ok(!checked.includes("toggleOutline"));
  assert.ok(!checked.includes("setTheme:standard"));
});
