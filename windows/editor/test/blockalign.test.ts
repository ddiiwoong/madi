// 블록 짝짓기와 자리 옮기기 — macOS판 `Tests/MadiTests/BlockAlignmentTests.swift`의 사례를 **같은 입력 · 같은 기대값**으로
// 옮긴 것이다. 그 아래에 Windows판에만 있는 것(글을 블록으로 나누기, 픽셀 ↔ 블록 좌표, 번역본 이름 제안)을 더했다.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alignBlockKeys, blockPositionAt, cellLimit, documentBlocks, yForBlockPosition,
  type BlockAlignment, type BlockExtent, type BlockKey,
} from "../src/core/blockalign.ts";
import { koreanToEnglish, translatedFileName } from "../src/core/translation/direction.ts";
import { isEcho, sourceChangedSince } from "../src/editor/sidebyside.ts";

function pairs(alignment: BlockAlignment): number[][] {
  return alignment.pairs.map((pair) => [pair.source, pair.target]);
}

function assertStrictlyIncreasing(alignment: BlockAlignment): void {
  for (let index = 1; index < alignment.pairs.length; index++) {
    const before = alignment.pairs[index - 1]!;
    const after = alignment.pairs[index]!;
    assert.ok(before.source < after.source, `원문 번호가 늘어나야 한다: ${before.source} → ${after.source}`);
    assert.ok(before.target < after.target, `번역본 번호가 늘어나야 한다: ${before.target} → ${after.target}`);
  }
}

function close(actual: number, expected: number, what: string): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} ≠ ${expected}`);
}

// MARK: 짝짓기

test("같은 배열은 블록마다 하나씩 짝지어진다", () => {
  const keys: BlockKey[] = ["heading:1", "blankLines", "paragraph", "blankLines", "codeBlock"];
  assert.deepEqual(pairs(alignBlockKeys(keys, keys)), [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]]);
});

test("번역본에만 생긴 블록은 짝이 없다", () => {
  const source: BlockKey[] = ["heading:1", "paragraph", "codeBlock"];
  const target: BlockKey[] = ["heading:1", "paragraph", "quote", "codeBlock"];
  assert.deepEqual(pairs(alignBlockKeys(source, target)), [[0, 0], [1, 1], [2, 3]]);
});

test("번역본에서 빠진 블록은 짝이 없다", () => {
  const source: BlockKey[] = ["paragraph", "thematicBreak", "paragraph", "table"];
  const target: BlockKey[] = ["paragraph", "paragraph", "table"];
  assert.deepEqual(pairs(alignBlockKeys(source, target)), [[0, 0], [2, 1], [3, 2]]);
});

test("가운데가 다르면 최장 공통 부분열로 짝짓는다", () => {
  const source: BlockKey[] = ["heading:1", "paragraph", "list:bullet", "quote", "paragraph", "heading:2"];
  const target: BlockKey[] = ["heading:1", "quote", "paragraph", "list:bullet", "paragraph", "heading:2"];
  const alignment = alignBlockKeys(source, target);
  // 가운데 [p ul q p] 대 [q p ul p]의 LCS 길이는 3이다(p ul p).
  assert.equal(alignment.pairs.length, 2 + 3);
  assertStrictlyIncreasing(alignment);
  for (const pair of alignment.pairs) {
    assert.equal(source[pair.source], target[pair.target], "짝은 같은 꼴끼리만");
  }
});

test("제목 수준은 꼴의 일부다 — `## 가`와 `### 나`는 짝이 아니다", () => {
  assert.notEqual("heading:2" as BlockKey, "heading:3" as BlockKey);
  const alignment = alignBlockKeys(["heading:2", "paragraph"], ["heading:3", "paragraph"]);
  assert.deepEqual(pairs(alignment), [[1, 1]]);
});

test("표의 꼴과 코드 블록의 언어는 꼴에 없다 — 행을 더해도 같은 블록이다", () => {
  const small = documentBlocks("| a |\n| --- |\n| b |\n");
  const large = documentBlocks("| a | x |\n| --- | --- |\n| b | y |\n| c | z |\n");
  // 끝의 줄 끝 글자 뒤에는 빈 줄이 하나 더 있다(macOS판 `MarkdownSyntax`와 같은 셈) — 두 문서 모두 그러므로 짝짓기에는 영향이 없다.
  assert.deepEqual(small.map((block) => block.key), ["table", "blankLines"]);
  assert.deepEqual(large.map((block) => block.key), ["table", "blankLines"]);
  const swift = documentBlocks("```swift\nlet x = 1\n```\n");
  const plain = documentBlocks("```\nx\n```\n");
  assert.deepEqual(swift.map((block) => block.key), plain.map((block) => block.key));
});

test("한쪽이 비면 짝이 없다", () => {
  assert.deepEqual(alignBlockKeys([], ["paragraph"]).pairs, []);
  assert.deepEqual(alignBlockKeys(["paragraph"], []).pairs, []);
});

test("같은 글은 자기와 블록마다 짝지어진다", () => {
  const text = "# 제목\n\n첫 문단.\n\n- 하나\n- 둘\n\n```swift\nlet x = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
  const blocks = documentBlocks(text);
  const alignment = alignBlockKeys(blocks.map((block) => block.key), blocks.map((block) => block.key));
  assert.equal(alignment.pairs.length, blocks.length);
  assert.ok(blocks.length > 6, `전제: 블록이 여럿으로 나뉜다 — ${blocks.length}개`);
});

// MARK: 자리 옮기기

test("같은 짝짓기는 그대로 옮긴다", () => {
  const keys: BlockKey[] = ["paragraph", "blankLines", "paragraph"];
  const alignment = alignBlockKeys(keys, keys);
  for (const x of [0, 0.25, 1, 1.5, 2.99, 3]) {
    close(alignment.targetPositionForSource(x), x, `원문 ${x}`);
    close(alignment.sourcePositionForTarget(x), x, `번역본 ${x}`);
  }
});

test("짝지어진 블록 안에서는 비율이 그대로 옮겨진다", () => {
  const alignment = alignBlockKeys(["paragraph", "codeBlock"], ["paragraph", "quote", "codeBlock"]);
  // 원문의 코드 블록(1)의 30% 지점 → 번역본의 코드 블록(2)의 30% 지점.
  close(alignment.targetPositionForSource(1.3), 2.3, "원문 1.3");
  close(alignment.sourcePositionForTarget(2.3), 1.3, "번역본 2.3");
});

test("번역본에만 있는 블록을 지나는 동안 원문은 제자리에 서 있다", () => {
  const alignment = alignBlockKeys(["paragraph", "codeBlock"], ["paragraph", "quote", "codeBlock"]);
  for (const y of [1, 1.2, 1.5, 1.99, 2]) {
    close(alignment.sourcePositionForTarget(y), 1, `번역본 ${y}`);
  }
  // 반대 방향: 원문 코드 블록의 처음은 번역본의 **코드 블록** 처음이다 — 인용 블록 처음(1.0)이 아니다.
  close(alignment.targetPositionForSource(1), 2, "원문 1.0");
});

test("자리는 문서 안으로 잘린다", () => {
  const alignment = alignBlockKeys(["paragraph", "paragraph"], ["paragraph"]);
  close(alignment.targetPositionForSource(-5), 0, "음수");
  close(alignment.targetPositionForSource(99), 1, "문서 밖");
  close(alignment.targetPositionForSource(Number.NaN), 0, "NaN");
});

test("사상은 양쪽 다 단조다 — 아래로 굴리는데 상대가 위로 튀지 않는다", () => {
  const source: BlockKey[] = ["heading:1", "paragraph", "quote", "paragraph", "table", "paragraph"];
  const target: BlockKey[] = ["heading:1", "paragraph", "paragraph", "list:ordered", "table"];
  const alignment = alignBlockKeys(source, target);
  let previous = -1;
  for (let step = 0; step <= 600; step++) {
    const y = alignment.targetPositionForSource(step / 100);
    assert.ok(y >= previous - 1e-12, `원문 ${step / 100} → ${y} (앞은 ${previous})`);
    previous = y;
  }
  previous = -1;
  for (let step = 0; step <= 500; step++) {
    const x = alignment.sourcePositionForTarget(step / 100);
    assert.ok(x >= previous - 1e-12, `번역본 ${step / 100} → ${x} (앞은 ${previous})`);
    previous = x;
  }
});

test("너무 큰 가운데 구간은 짝을 짓지 않고 앞뒤 짝만 남긴다", () => {
  const side = 1500; // (1500+1)^2 > 2,000,000
  assert.ok((side + 1) * (side + 1) > cellLimit, "전제: 칸 수 상한을 넘는다");
  const a: BlockKey[] = ["heading:1", ...Array<BlockKey>(side).fill("paragraph"), "table"];
  const b: BlockKey[] = ["heading:1", ...Array<BlockKey>(side).fill("quote"), "table"];
  const alignment = alignBlockKeys(a, b);
  assert.deepEqual(pairs(alignment), [[0, 0], [side + 1, side + 1]]);
  close(alignment.targetPositionForSource(1 + side / 2), 1 + side / 2, "가운데는 비율로");
});

// MARK: 글을 블록으로 — Windows판에만 있다(macOS판은 `BlockParser`가 한다).

test("글을 블록으로 나눈다 — 제목 · 문단 · 목록 · 코드 · 표 · 빈 줄", () => {
  const text = "# 제목\n\n첫 문단.\n이어 쓴 줄.\n\n- 하나\n- 둘\n\n```swift\nlet x = 1\n```\n\n---\n\n> 인용\n> 이어진 인용\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n";
  assert.deepEqual(documentBlocks(text).map((block) => `${block.key} ${block.firstLine}-${block.lastLine}`), [
    "heading:1 1-1",
    "blankLines 2-2",
    "paragraph 3-4",
    "blankLines 5-5",
    "list:bullet 6-7",
    "blankLines 8-8",
    "codeBlock 9-11",
    "blankLines 12-12",
    "thematicBreak 13-13",
    "blankLines 14-14",
    "quote 15-16",
    "blankLines 17-17",
    "table 18-20",
    "blankLines 21-21",
  ]);
});

test("번호 목록과 글머리 목록은 다른 블록이다", () => {
  assert.deepEqual(documentBlocks("1. 하나\n2. 둘\n").map((block) => block.key), ["list:ordered", "blankLines"]);
  assert.deepEqual(documentBlocks("- 하나\n- 둘\n").map((block) => block.key), ["list:bullet", "blankLines"]);
});

test("setext 제목은 밑줄 글자가 수준을 정한다", () => {
  assert.deepEqual(documentBlocks("제목\n===\n").map((block) => block.key), ["heading:1", "blankLines"]);
  assert.deepEqual(documentBlocks("제목\n---\n").map((block) => block.key), ["heading:2", "blankLines"]);
});

test("닫히지 않은 코드 펜스는 문서 끝까지 한 블록이다", () => {
  assert.deepEqual(documentBlocks("```\nlet x = 1\n\n아직 안 닫았다").map((block) => block.key), ["codeBlock"]);
});

test("번역이 블록 구조를 지키면 두 문서의 블록 꼴이 같다", () => {
  // 같은 마크업, 다른 글 — 번역이 하는 그대로다.
  const korean = "# 마디\n\n**굵게**가 든 문단입니다.\n\n- 하나\n- 둘\n";
  const english = "# Madi\n\nA paragraph with **bold** in it.\n\n- One\n- Two\n";
  const a = documentBlocks(korean).map((block) => block.key);
  const b = documentBlocks(english).map((block) => block.key);
  assert.deepEqual(a, b);
  assert.equal(alignBlockKeys(a, b).pairs.length, a.length);
});

// MARK: 픽셀 ↔ 블록 좌표

const extents: BlockExtent[] = [{ top: 0, bottom: 100 }, { top: 100, bottom: 140 }, { top: 140, bottom: 340 }];

test("잰 높이에서 블록 좌표로 — 블록 번호 + 그 블록 안의 비율", () => {
  close(blockPositionAt(0, extents), 0, "문서 처음");
  close(blockPositionAt(50, extents), 0.5, "첫 블록의 절반");
  close(blockPositionAt(100, extents), 1, "둘째 블록의 처음");
  close(blockPositionAt(130, extents), 1.75, "둘째 블록의 75%");
  close(blockPositionAt(240, extents), 2.5, "셋째 블록의 절반");
});

test("블록 좌표에서 잰 높이로 — 되돌아온다", () => {
  for (const y of [0, 37, 100, 130, 240, 339]) {
    close(yForBlockPosition(blockPositionAt(y, extents), extents), y, `${y}px`);
  }
});

test("블록이 없거나 자리가 문서 밖이면 끝으로 자른다", () => {
  close(blockPositionAt(50, []), 0, "블록 없음");
  close(yForBlockPosition(1.5, []), 0, "블록 없음");
  close(yForBlockPosition(-3, extents), 0, "음수");
  close(yForBlockPosition(99, extents), 340, "문서 밖");
});

test("높이가 0인 블록에서도 나누지 않는다", () => {
  close(blockPositionAt(100, [{ top: 0, bottom: 100 }, { top: 100, bottom: 100 }]), 1, "빈 블록");
});

// MARK: 번역본 이름 제안

test("번역본 이름은 원문 이름에 대상 언어를 끼운다", () => {
  assert.equal(translatedFileName("C:/Users/someone/문서/메모.md", koreanToEnglish), "메모.en.md");
  // 저장한 적 없는 원문은 '다른 이름으로 저장'이 제안하는 이름을 넘긴다 — 그것이 늘 `….md`라서 `….en.md`가 된다.
  assert.equal(translatedFileName("제목 없음.md", koreanToEnglish), "제목 없음.en.md");
  assert.equal(translatedFileName("나란히 보기.md", koreanToEnglish), "나란히 보기.en.md");
  // 확장자가 없으면 붙이지 않는다 — 원본에 없던 것을 더하지 않는다(그래서 위 길로 넘긴다).
  assert.equal(translatedFileName("제목 없음", koreanToEnglish), "제목 없음.en");
});

// MARK: 되먹임 막기와 띠 — 두 창을 잇는 판정(`editor/sidebyside.ts`의 순수한 몫)

test("이쪽이 옮긴 자리에 그대로면 메아리다 — 상대에게 되돌려 보내지 않는다", () => {
  assert.equal(isEcho(1200, 1200), true, "똑같은 자리");
  assert.equal(isEcho(1200, 1200.4), true, "화소 경계에 맞춰 조금 어긋난 것");
  assert.equal(isEcho(1200, 1200.5), true, "자 안쪽 끝");
});

test("옮긴 적이 없거나 다른 자리면 사람이 굴린 것이다", () => {
  assert.equal(isEcho(null, 1200), false, "옮긴 적 없음 — 늘 사람이 굴린 것이다");
  assert.equal(isEcho(1200, 1210), false, "열 픽셀 아래");
  assert.equal(isEcho(1200, 0), false, "맨 위로");
  assert.equal(isEcho(0, 40), false, "맨 위에 놓았는데 아래로");
});

test("원문이 번역한 뒤에 바뀌면 띠를 띄우고, 되돌려 같아지면 거둔다", () => {
  const translated = "# 제목\n\n문단.\n";
  assert.equal(sourceChangedSince(translated, translated), false, "번역한 그대로");
  assert.equal(sourceChangedSince(`${translated}덧붙인 글.\n`, translated), true, "덧붙였다");
  assert.equal(sourceChangedSince("# 제목\n\n문단\n", translated), true, "한 글자 지웠다");
  assert.equal(sourceChangedSince(translated, "# Title\n\nA paragraph.\n"), true, "아예 다른 글");
});
