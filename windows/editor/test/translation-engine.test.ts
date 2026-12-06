// 번역 방향 · 조각기 · 캐시 · 다시 번역 — macOS판 `TranslationDirectionPairTests` · `TranslationChunkerTests` ·
// `TranslationCacheTests` · `TranslationTokenRepairTests`의 사례를 **같은 입력 · 같은 기대값으로** 옮겼다.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  directionLabel, dominantLanguage, englishToKorean, isTrivial, koreanToEnglish, languageName, resolveDirection,
  reversed, sameDirection, targetUsesWordSpaces, translatedFileName, type TranslationDirection,
} from "../src/core/translation/direction.ts";
import { characterLimit, splitForTranslation } from "../src/core/translation/chunker.ts";
import { TranslationCache } from "../src/core/translation/cache.ts";
import { makePlan, type Unit } from "../src/core/translation/plan.ts";
import {
  cachedTranslator, preflight, repairTranslations, translateJobs, translateWithPlan, translationJobs,
  TranslationFailure, type Translate,
} from "../src/core/translation/engine.ts";

// MARK: 방향 — 짐작

test("한국어는 영어로, 영어는 한국어로", () => {
  assert.ok(sameDirection(resolveDirection("한국어 문장입니다"), koreanToEnglish));
  assert.ok(sameDirection(resolveDirection("This is an English sentence"), englishToKorean));
});

test("한글이 섞이면 같은 수여도 한국어로 본다", () => {
  assert.ok(sameDirection(resolveDirection("한글 English"), koreanToEnglish));
  assert.ok(sameDirection(resolveDirection("한 Internationalization"), koreanToEnglish));
});

test("자모만 있어도 한국어", () => {
  assert.ok(sameDirection(resolveDirection("ㅋㅋㅋ"), koreanToEnglish));
});

test("글자가 없으면 영어 → 한국어", () => {
  assert.ok(sameDirection(resolveDirection("1234 !!! ---"), englishToKorean));
});

test("한국어가 아닌 원문은 모두 한국어로 들어온다", () => {
  for (const [text, expected] of [
    ["これは日本語の文です", "ja"], ["Это русское предложение", "ru"], ["هذه جملة عربية", "ar"],
    ["นี่คือประโยคภาษาไทย", "th"], ["यह हिंदी वाक्य है", "hi"],
  ] as [string, string][]) {
    const direction = resolveDirection(text);
    assert.equal(direction.source, expected, `원문 판정: ${text}`);
    assert.equal(direction.target, "ko", `대상은 한국어여야 한다: ${text}`);
  }
});

test("가나가 한자를 이긴다 — 일본어", () => {
  assert.equal(resolveDirection("日本語の文書です").source, "ja");
});

test("한자만 있으면 중국어로 본다", () => {
  assert.equal(resolveDirection("这是中文句子").source, "zh");
});

test("한국어 원문의 대상은 기억해 둔 언어를 따르고, 한국어로 꼬이면 영어로 둔다", () => {
  assert.ok(sameDirection(resolveDirection("한국어 문서입니다", "ja"), { source: "ko", target: "ja" }));
  const direction = resolveDirection("한국어 문서입니다", "ko");
  assert.ok(sameDirection(direction, koreanToEnglish));
  assert.equal(isTrivial(direction), false);
});

test("조사가 붙은 라틴 낱말은 한국어 낱말이다", () => {
  assert.equal(resolveDirection("Swift를 씁니다").source, "ko");
  assert.equal(dominantLanguage("Swift를 씁니다"), "ko");
});

// MARK: 방향 — 값

test("뒤집으면 양쪽이 바뀐다", () => {
  assert.ok(sameDirection(reversed({ source: "ko", target: "ja" }), { source: "ja", target: "ko" }));
});

test("같은 언어 쌍은 번역이 아니다", () => {
  assert.equal(isTrivial({ source: "ko", target: "ko" }), true);
  assert.equal(isTrivial(koreanToEnglish), false);
});

test("언어 이름은 화면 언어(한국어)로 고정한다", () => {
  assert.equal(languageName("ja"), "일본어");
  assert.equal(languageName("ru"), "러시아어");
  assert.equal(languageName("ko"), "한국어");
  assert.equal(languageName("en"), "영어");
});

test("모르는 코드는 코드를 그대로 보인다", () => {
  assert.equal(languageName("zzz"), "zzz");
});

test("이름표는 방향으로 읽힌다", () => {
  assert.equal(directionLabel({ source: "ko", target: "ja" }), "한국어 → 일본어");
});

test("대상 언어의 낱말 띄우기", () => {
  assert.equal(targetUsesWordSpaces({ source: "ko", target: "en" }), true);
  assert.equal(targetUsesWordSpaces({ source: "en", target: "ko" }), true);
  assert.equal(targetUsesWordSpaces({ source: "ko", target: "ja" }), false);
  assert.equal(targetUsesWordSpaces({ source: "ko", target: "zh-Hant" }), false);
});

// MARK: 번역본의 파일 이름

const nameFor = (path: string | null, target: string) => translatedFileName(path, { source: "ko", target });

test("번역본의 이름은 확장자 앞에 대상 언어를 붙인다", () => {
  assert.equal(nameFor("C:/Users/someone/foo.md", "en"), "foo.en.md");
  assert.equal(nameFor("C:/Users/someone/글.md", "ja"), "글.ja.md");
});

test("저장하지 않은 문서는 제안할 이름이 없다", () => {
  assert.equal(nameFor(null, "en"), null);
});

test("확장자가 없으면 붙이지 않는다", () => {
  assert.equal(nameFor("C:/Users/someone/README", "en"), "README.en");
});

test("번역본을 또 번역하면 이름이 쌓인다", () => {
  assert.equal(translatedFileName("C:/Users/someone/foo.en.md", { source: "en", target: "ko" }), "foo.en.ko.md");
});

test("점으로 시작하는 파일도 이름이 남는다", () => {
  assert.equal(nameFor("C:/Users/someone/.hidden.md", "en"), ".hidden.en.md");
});

test("Windows 경로와 Unix 경로를 모두 받는다", () => {
  assert.equal(nameFor("C:\\Users\\someone\\문서\\foo.md", "en"), "foo.en.md");
});

// MARK: 조각기 — 불변식 1(글자를 잃거나 더하지 않는다)

const occurrences = (marker: string, text: string) => text.split(marker).length - 1;

test("짧은 글은 한 조각, 빈 글은 없음", () => {
  assert.deepEqual(splitForTranslation("짧은 글입니다."), ["짧은 글입니다."]);
  assert.deepEqual(splitForTranslation(""), []);
});

test("이은 조각은 입력과 같다", () => {
  const long = "이것은 문장 하나입니다. ".repeat(200);   // 약 4,000자
  const chunks = splitForTranslation(long, 800);
  assert.ok(chunks.length > 1, "쪼개지지 않았다");
  assert.equal(chunks.join(""), long);
});

test("경계가 허락하는 한 조각은 한계 안에 머문다", () => {
  for (const chunk of splitForTranslation("문장. ".repeat(500), 200)) {
    assert.ok(chunk.length <= 200, `조각이 한계를 넘었다: ${chunk.length}자`);
  }
});

test("한계보다 긴 낱말은 글자로 나눈다", () => {
  const url = "a".repeat(300);
  const chunks = splitForTranslation(url, 100);
  assert.equal(chunks.length, 3);
  assert.equal(chunks.join(""), url);
});

test("UTF-16 짝(이모지)은 갈리지 않는다", () => {
  const text = "🙂".repeat(100);
  const chunks = splitForTranslation(text, 10);
  assert.equal(chunks.join(""), text);
  for (const chunk of chunks) assert.ok(!/[\uD800-\uDBFF]$/.test(chunk), `대리 쌍이 갈렸다: ${chunk}`);
});

// MARK: 조각기 — 불변식 2(자리표를 가르지 않는다)

test("자리표는 어떤 꼴이든 갈리지 않는다", () => {
  for (const token of ["{{12}}", "⟦12⟧", "§12§"]) {
    const text = "x".repeat(97) + token + "y".repeat(97);
    const chunks = splitForTranslation(text, 100);
    assert.equal(chunks.join(""), text);
    assert.ok(chunks.some((chunk) => chunk.includes(token)), `${token}이 갈렸다: ${JSON.stringify(chunks)}`);
  }
});

test("자리표가 빽빽해도 조각 안에서 짝이 맞는다", () => {
  let text = "";
  for (let index = 0; index < 40; index++) text += `본문 조각 ${index} {{${index}}} 이어지는 글. `;
  const chunks = splitForTranslation(text, 150);
  assert.equal(chunks.join(""), text);
  for (const chunk of chunks) assert.equal(occurrences("{{", chunk), occurrences("}}", chunk));
});

test("문장 경계를 낱말 경계보다 먼저 쓴다", () => {
  const text = "첫 번째 문장입니다. 두 번째 문장입니다. 세 번째 문장입니다.";
  const chunks = splitForTranslation(text, 20);
  assert.equal(chunks.join(""), text);
  const endingWithPeriod = chunks.filter((chunk) => chunk.trim().endsWith("."));
  assert.ok(endingWithPeriod.length >= 2, `문장 경계를 쓰지 않았다: ${JSON.stringify(chunks)}`);
});

test("0 이하의 한계에서도 돌거나 글을 잃지 않는다", () => {
  assert.equal(splitForTranslation("짧은 글", 0).join(""), "짧은 글");
  assert.equal(splitForTranslation("짧은 글", -5).join(""), "짧은 글");
});

test("설계한 한계 값을 못박는다", () => {
  assert.equal(characterLimit, 800);
});

// MARK: 캐시

test("캐시는 방향과 글 그대로를 열쇠로 쓴다", () => {
  const cache = new TranslationCache();
  cache.store("Hello", "안녕", "ko", "en");
  assert.equal(cache.translation("안녕", "ko", "en"), "Hello");
  assert.equal(cache.translation("안녕", "ko", "ja"), null, "방향이 다르면 다른 열쇠다");
  assert.equal(cache.translation("안녕 ", "ko", "en"), null, "글이 한 글자라도 다르면 없다");
});

test("비어 돌아온 번역은 기억하지 않는다", () => {
  const cache = new TranslationCache();
  cache.store("   ", "안녕", "ko", "en");
  assert.equal(cache.translation("안녕", "ko", "en"), null);
  cache.store(" ", " ", "ko", "en");
  assert.equal(cache.translation(" ", "ko", "en"), " ", "빈 글의 빈 번역은 맞는 답이다");
});

test("한도를 넘으면 먼저 넣은 것부터 버린다", () => {
  const cache = new TranslationCache(20);
  cache.store("aaaaa", "11111", "ko", "en");   // 10
  cache.store("bbbbb", "22222", "ko", "en");   // 20
  assert.equal(cache.count, 2);
  cache.store("ccccc", "33333", "ko", "en");   // 30 → 첫 것을 버린다
  assert.equal(cache.translation("11111", "ko", "en"), null);
  assert.equal(cache.translation("22222", "ko", "en"), "bbbbb");
  assert.equal(cache.translation("33333", "ko", "en"), "ccccc");
});

test("같은 열쇠를 다시 넣어도 크기를 두 번 세지 않는다", () => {
  const cache = new TranslationCache(20);
  cache.store("aaaaa", "11111", "ko", "en");
  for (let index = 0; index < 5; index++) cache.store("aaaaa", "11111", "ko", "en");
  cache.store("bbbbb", "22222", "ko", "en");
  assert.equal(cache.count, 2, "다시 넣은 것을 새로 센 탓에 버렸다");
});

test("한도보다 큰 항목은 넣지 않는다", () => {
  const cache = new TranslationCache(4);
  cache.store("abc", "def", "ko", "en");
  assert.equal(cache.count, 0);
});

test("많이 버려도 남은 것이 맞다", () => {
  const cache = new TranslationCache(100);
  for (let index = 0; index < 5000; index++) cache.store(`t${index}`, `s${index}`, "ko", "en");
  assert.equal(cache.translation("s4999", "ko", "en"), "t4999");
  assert.equal(cache.translation("s0", "ko", "en"), null);
  assert.ok(cache.count <= 50);
});

test("모두 비우기", () => {
  const cache = new TranslationCache();
  cache.store("Hello", "안녕", "ko", "en");
  cache.removeAll();
  assert.equal(cache.count, 0);
  assert.equal(cache.translation("안녕", "ko", "en"), null);
});

// MARK: 캐시가 흐름에 걸려 있는가

const document = "# 제목\n\n첫 문단입니다.\n\n둘째 문단입니다.\n\n- 목록 하나\n- 목록 둘";

async function run(markdown: string, cache: TranslationCache, calls: string[],
  direction: TranslationDirection = koreanToEnglish): Promise<string> {
  const plan = makePlan(markdown);
  const jobs = translationJobs(plan.units);
  const translate = cachedTranslator(cache, direction, async (text) => {
    calls.push(text);
    return `[${text}]`;
  });
  return plan.assembled(await translateJobs(jobs, plan.units.length, translate));
}

test("전제: 이 문서는 단위가 다섯이다", () => {
  assert.equal(makePlan(document).units.length, 5);
});

test("고치지 않은 문서를 다시 번역하면 아무것도 보내지 않는다", async () => {
  const cache = new TranslationCache();
  const calls: string[] = [];
  const first = await run(document, cache, calls);
  assert.equal(calls.length, 5);
  calls.length = 0;
  const second = await run(document, cache, calls);
  assert.deepEqual(calls, [], "고치지 않은 문서를 다시 보냈다");
  assert.equal(second, first, "캐시에서 꺼낸 결과가 처음 번역과 같아야 한다");
});

test("한 문단을 고치면 그 문단만 보낸다", async () => {
  const cache = new TranslationCache();
  const calls: string[] = [];
  await run(document, cache, calls);
  calls.length = 0;
  const edited = document.replace("둘째 문단입니다.", "고친 둘째 문단입니다.");
  const result = await run(edited, cache, calls);
  assert.deepEqual(calls, ["고친 둘째 문단입니다."]);
  assert.ok(result.includes("[고친 둘째 문단입니다.]"));
  assert.ok(result.includes("[첫 문단입니다.]"), "고치지 않은 문단도 번역본에 있어야 한다");
});

test("다른 방향은 다시 번역한다", async () => {
  const cache = new TranslationCache();
  const calls: string[] = [];
  await run(document, cache, calls);
  calls.length = 0;
  await run(document, cache, calls, { source: "ko", target: "ja" });
  assert.equal(calls.length, 5, "다른 방향의 번역을 꺼내 썼다");
});

test("번역기의 실패는 기억하지 않는다", async () => {
  const cache = new TranslationCache();
  const failing = cachedTranslator(cache, koreanToEnglish, async () => {
    throw new Error("터짐");
  });
  await assert.rejects(() => failing("첫 문단입니다."));
  assert.equal(cache.count, 0);
});

// MARK: 다시 번역 — 자리표를 잃었을 때

const source = "본문에 각주[^1]가 있고 [링크](https://example.com)도 있다.\n\n[^1]: 각주의 글이다.\n";

/** 낱말 사전으로 옮기는 번역기 흉내 — macOS판 `TranslationTokenRepairTests`의 사전 그대로. */
const dictionary: Record<string, string> = {
  "본문에 각주": "There are footnotes", "가 있고 ": " in the text and ", "링크": "links",
  "도 있다.": ".", "각주의 글이다.": "It is a footnote.", "본문은": "The text has",
  "굵게": "bold", "와": "and", "를 포함합니다.": ".", "이름": "name", "값": "value",
};

function translateWords(text: string): string {
  const exact = dictionary[text];
  if (exact !== undefined) return exact;
  let out = text;
  for (const [korean, english] of Object.entries(dictionary).sort((a, b) => b[0].length - a[0].length)) {
    out = out.split(korean).join(english);
  }
  return out;
}

/** 실제로 본 실패: 자리표 `{{n}}`의 감싼 표시를 버리고 숫자만 남긴다. 다른 꼴은 지킨다. */
const stripsBraces: Translate = async (text) => translateWords(text.replace(/\{\{(\d+)\}\}/g, "$1"));

/** 어느 꼴이든 자리표를 지우는 번역기. */
const dropsAll: Translate = async (text) => translateWords(text.replace(/\{\{\d+\}\}|⟦\d+⟧|§\d+§/g, ""));

const firstUnit = (text: string): Unit => makePlan(text).units[0]!;

test("온전하려면 자리표마다 정확히 한 번, 여는 것이 앞이어야 한다", () => {
  const unit = firstUnit(source);
  assert.equal(unit.form, "braces");
  assert.equal(unit.text, "본문에 각주{{0}}가 있고 {{1}}링크{{2}}도 있다.");
  assert.equal(unit.isIntact("Footnotes{{0}} and {{1}}links{{2}}."), true);
  assert.equal(unit.isIntact("There are footnotes 0 and 1 in the text and a link 2."), false, "잃었다");
  assert.equal(unit.isIntact("Footnotes{{0}} and {{2}}links{{1}}."), false, "링크의 닫는 쪽이 여는 쪽보다 앞");
  assert.equal(unit.isIntact("Footnotes{{0}}{{0}} and {{1}}links{{2}}."), false, "복제");
  assert.equal(unit.isIntact("Footnotes{{ 0 }} and {{1 }}links{{2}}."), true, "자리표 안의 공백은 걷어 낸다");
  assert.equal(unit.restored("Footnotes{{ 0 }} and {{1 }}links{{2}}."),
    "Footnotes[^1] and [links](https://example.com).");
});

test("보호 구간이 없는 단위는 늘 온전하다", () => {
  const unit = firstUnit("그냥 문장이다.\n");
  assert.equal(unit.protectedSpans.length, 0);
  assert.equal(unit.isIntact("Just a sentence."), true);
});

test("글에 표시가 있는 꼴은 자리표로 쓰지 않는다", () => {
  const made = makePlan("템플릿 {{name}}과 **굵게**가 있다.\n");
  const unit = made.units[0]!;
  assert.equal(unit.form, "brackets", "글에 `{{`가 있으면 그 꼴은 쓸 수 없다");
  assert.equal(unit.text, "템플릿 {{name}}과 ⟦0⟧굵게⟦1⟧가 있다.");
  assert.equal(unit.alternateForms.includes("braces"), false);
  assert.equal(made.assembled(made.translatableTexts), made.source, "항등 번역은 원문");
});

test("어느 꼴로도 왕복한다", () => {
  const unit = firstUnit(source);
  for (const form of ["braces", "brackets", "section"] as const) {
    assert.equal(unit.restored(unit.textIn(form), form),
      "본문에 각주[^1]가 있고 [링크](https://example.com)도 있다.", form);
  }
});

test("잃은 자리표는 다른 꼴로 다시 번역한다", async () => {
  const made = makePlan(source);
  const first = await Promise.all(made.translatableTexts.map(stripsBraces));
  assert.equal(first[0], "There are footnotes0 in the text and 1links2.", "전제: 실제로 본 실패");

  const repairs = await repairTranslations(made, first, { translate: stripsBraces });
  assert.equal(repairs.reformed, 1);
  assert.equal(repairs.split, 0);
  assert.equal(made.assembled(first, repairs.replacing),
    "There are footnotes[^1] in the text and [links](https://example.com).\n\n[^1]: It is a footnote.\n");
});

test("모든 꼴을 잃으면 문장을 조각마다 번역한다", async () => {
  const made = makePlan("본문은 **굵게**와 [링크](https://example.com)를 포함합니다.\n");
  const first = await Promise.all(made.translatableTexts.map(dropsAll));
  const repairs = await repairTranslations(made, first, { translate: dropsAll });
  assert.equal(repairs.split, 1);
  assert.equal(made.assembled(first, repairs.replacing),
    "The text has **bold** and [links](https://example.com).\n",
    "구간은 번역기를 거치지 않아 깨지지 않는다. 조사가 붙던 자리는 띄운다");
});

test("조각마다 번역할 때 일본어는 띄우지 않는다", () => {
  const unit = firstUnit("본문은 **굵게**와 있다.\n");
  assert.deepEqual(unit.runTexts, ["본문은", "굵게", "와 있다."]);
  assert.equal(unit.reassembled(["本文は", "太字", "とある。"], false), "本文は **太字**とある。",
    "원문의 공백만 남는다 — 일본어는 띄우지 않는다");
  assert.equal(unit.reassembled(["The text has", "bold", "and."], true), "The text has **bold** and.");
});

test("조각은 문장부호와 숫자를 건너뛴다", () => {
  const unit = firstUnit("값은 `x`, 그리고 2026년 **굵게**.\n");
  assert.deepEqual(unit.runTexts, ["값은", ", 그리고 2026년", "굵게"], "끝의 `.`는 번역기에 넘기지 않는다");
});

test("온전한 번역은 건드리지 않는다", async () => {
  const made = makePlan(source);
  const first = made.translatableTexts.map(translateWords);
  let calls = 0;
  const repairs = await repairTranslations(made, first, {
    translate: async (text) => {
      calls += 1;
      return text;
    },
  });
  assert.equal(repairs.replacing.size, 0);
  assert.equal(calls, 0, "온전하면 다시 부르지 않는다");
});

test("표의 칸도 검사한다", async () => {
  const table = "| 이름 | 값 |\n|---|---|\n| **굵게** | [링크](https://example.com) |\n";
  const made = makePlan(table);
  const row = made.units.findIndex((unit) => unit.protectedSpans.some((span) => span.text === "**"));
  assert.ok(row >= 0, "전제: `**`가 든 행이 있다");
  const first = made.translatableTexts.map(translateWords);
  first[row] = "broken";
  const repairs = await repairTranslations(made, first, { translate: stripsBraces });
  assert.equal(repairs.tableRows, 1);
  assert.ok(repairs.reformed > 0, "칸 안의 자리표도 다시 번역한다");
  const text = made.assembled(first, repairs.replacing);
  assert.ok(text.includes("| **bold** | [links](https://example.com) |"), text);
});

test("깨진 행만 칸마다 다시 번역한다", async () => {
  const table = "| 가 | **나** |\n|---|---|\n| 다 | 라 |\n";
  const made = makePlan(table);
  assert.equal(made.units.length, 2, "전제: 행 둘");
  const rows = made.translatableTexts;
  rows[0] = `{{0}} A {{1}} {{2}}B {{4}} {{3}}`;
  rows[1] = rows[1]!.replace("다", "C").replace("라", "D");

  const calls: string[] = [];
  const repairs = await repairTranslations(made, rows, {
    translate: async (text) => {
      calls.push(text);
      return text.split("가").join("A").split("나").join("B");
    },
  });
  assert.deepEqual([...repairs.replacing.keys()], [0], "깨진 행만 다시 번역한다");
  assert.equal(calls.length, 2, "칸마다 한 번");
  assert.equal(made.assembled(rows, repairs.replacing), "| A | **B** |\n|---|---|\n| C | D |\n");
});

test("온전한 행은 다시 번역하지 않는다", async () => {
  const made = makePlan("| 가 | 나 |\n| 다 | 라 |\n");
  let called = false;
  const repairs = await repairTranslations(made, made.translatableTexts, {
    translate: async (text) => {
      called = true;
      return text;
    },
  });
  assert.equal(repairs.replacing.size, 0);
  assert.equal(called, false);
});

// MARK: 미리 재기

const ready = () => "ready" as const;

test("미리 재기 — 번역할 글이 없으면 방향을 꾸며 내지 않는다", () => {
  const measured = preflight("```swift\nlet a = 1\n```\n", { available: ready });
  assert.equal(measured.state, "nothingToTranslate");
});

test("미리 재기 — 같은 언어는 번역이 아니다", () => {
  const measured = preflight("한국어 문단입니다.\n", { direction: { source: "ko", target: "ko" }, available: ready });
  assert.equal(measured.state, "sameLanguage");
});

test("미리 재기 — 모델이 없으면 받을 수 있다고 말한다", () => {
  const measured = preflight("한국어 문단입니다.\n", { available: () => "needsModel" });
  assert.equal(measured.state, "needsModel");
  assert.ok(sameDirection(measured.direction, koreanToEnglish));
});

test("미리 재기 — 방향은 마커를 뺀 글로 정한다", () => {
  // 영어 코드가 많은 한국어 문서에서도 방향이 뒤집히지 않는다.
  const measured = preflight("한국어 설명입니다. `someVeryLongIdentifierName` 그리고 `anotherOne` 입니다.\n",
    { available: ready });
  assert.equal(measured.direction.source, "ko");
});

test("번역 흐름은 실패를 사람이 읽는 말로 바꾼다", async () => {
  for (const [markdown, reason] of [
    ["```swift\nlet a = 1\n```\n", "nothingToTranslate"],
    ["한국어 문단입니다.\n", "modelMissing"],
  ] as [string, string][]) {
    const available = reason === "modelMissing" ? () => "needsModel" as const : ready;
    const measured = preflight(markdown, { available });
    await assert.rejects(() => translateWithPlan(measured, { translate: async (text) => text }),
      (error: unknown) => {
        assert.ok(error instanceof TranslationFailure);
        assert.equal(error.reason, reason);
        assert.ok(error.message.length > 0);
        return true;
      });
  }
});

test("번역 흐름은 진행을 글자 수로 알린다", async () => {
  const measured = preflight("첫 문단입니다.\n\n둘째 문단입니다.\n", {
    available: ready, direction: koreanToEnglish,
  });
  const seen: number[] = [];
  const result = await translateWithPlan(measured, {
    translate: async (text) => `[${text}]`,
    cache: new TranslationCache(),
    onProgress: (progress) => seen.push(progress.completedCharacters),
  });
  assert.equal(result.text, "[첫 문단입니다.]\n\n[둘째 문단입니다.]\n");
  assert.deepEqual(seen, [0, 8, 17], "조각마다 글자 수가 쌓인다");
});

test("번역 흐름은 취소를 받는다", async () => {
  const measured = preflight("첫 문단입니다.\n\n둘째 문단입니다.\n", { available: ready, direction: koreanToEnglish });
  const controller = new AbortController();
  await assert.rejects(() => translateWithPlan(measured, {
    translate: async (text) => {
      controller.abort();
      return text;
    },
    cache: new TranslationCache(),
    signal: controller.signal,
  }));
});

test("앞머리의 짧은 글은 같은 번역기로 함께 옮긴다", async () => {
  const measured = preflight("본문 문단입니다.\n", { available: ready, direction: koreanToEnglish });
  const result = await translateWithPlan(measured, {
    translate: async (text) => `[${text}]`,
    extras: ["제목입니다", "설명입니다"],
    cache: new TranslationCache(),
  });
  assert.deepEqual(result.extras, ["[제목입니다]", "[설명입니다]"]);
  assert.equal(result.text, "[본문 문단입니다.]\n");
});
