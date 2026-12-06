// 번역 단위 하나가 너무 길 때 **진행을 보일 수 있을 만큼** 잘게 나눈다 — macOS판 `Sources/Madi/Core/TranslationChunker.swift`를
// 옮긴 것이다.
//
// 왜 필요한가: 마크업 없는 긴 문단은 단위 하나가 수천 자가 되고, 그 문단이 끝날 때까지 진행 창이 멈춘 듯 보인다. Bergamot은
// CI(Windows Server 2025 · GPU 없음 · 4코어)에서 초당 약 1,600자였으므로 800자면 조각 하나가 0.5초쯤이다.
//
// 나누는 규칙은 **문장 → 낱말 → 글자** 순으로 내려가고, 윗단계로 둘 이상이 나오면 각 조각을 다시 같은 규칙으로 나눈다. 문장
// 경계에서 자르는 것이 핵심이다: 문장 중간에서 자르면 번역 품질이 떨어진다(자리표 설계로 막은 바로 그 문제가 다시 생긴다).
//
// 불변식 둘:
// 1. **글자를 잃거나 더하지 않는다** — 모든 조각을 이으면 입력과 같다.
// 2. **자리표를 가르지 않는다** — `plan.ts`의 자리표(`{{12}}`)는 쪼개지면 복원할 수 없으므로, 글자 경계까지 내려가도 자리표
//    안에서는 자르지 않는다.

import { anyTokenPattern } from "./plan.ts";

/** 한 조각의 목표 글자 수. */
export const characterLimit = 800;

/** `text`를 본문이 `limit`자 이하인 조각들로 나눈다. */
export function splitForTranslation(text: string, limit: number = characterLimit): string[] {
  const bound = Math.max(1, limit);
  if (text.length <= bound) return text === "" ? [] : [text];
  return merge(units(text, bound), bound);
}

function units(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];

  const sentences = sentenceUnits(text);
  if (sentences.length > 1) return sentences.flatMap((part) => units(part, limit));
  const words = wordUnits(text);
  if (words.length > 1) return words.flatMap((part) => units(part, limit));
  return characterUnits(text, limit);
}

/**
 * 문장 단위. `Intl.Segmenter`의 문장 경계를 쓰고(macOS판은 Foundation의 `.bySentences`를 썼다 — 둘 다 ICU의 같은 규칙이다),
 * **이어 붙인 결과가 원문과 다르면 쪼개지 않은 것으로 돌아간다**(글자를 잃지 않는 쪽이 중요하다).
 */
export function sentenceUnits(text: string): string[] {
  let segmenter: Intl.Segmenter;
  try {
    segmenter = new Intl.Segmenter("ko", { granularity: "sentence" });
  } catch {
    return [text];
  }
  const result = [...segmenter.segment(text)].map((part) => part.segment);
  return result.join("") === text ? result : [text];
}

/** 낱말 단위. 단위 하나는 공백 아닌 글자 런과 그 뒤에 이어진 공백 런이다. */
export function wordUnits(text: string): string[] {
  if (text === "") return [];
  const out: string[] = [];
  let current = "";
  let inSpaceRun = false;
  for (const character of text) {
    if (/^\s$/u.test(character)) {
      current += character;
      inSpaceRun = true;
    } else {
      if (inSpaceRun) {
        out.push(current);
        current = "";
        inSpaceRun = false;
      }
      current += character;
    }
  }
  if (current !== "") out.push(current);
  return out;
}

/**
 * 낱말 하나가 한계를 넘을 때(URL · base64 · 공백 없는 긴 글)만 쓴다.
 *
 * **자리표 안에서는 자르지 않는다.** 자리표가 쪼개지면 되살릴 수 없다. 글자는 코드 포인트 단위로 센다 — UTF-16 짝(이모지)이
 * 갈리면 글자가 깨진다.
 */
export function characterUnits(text: string, limit: number): string[] {
  // 자리표의 **안쪽** 자리(첫 글자 뒤부터 끝 글자까지) — 여기 앞에서는 자르지 않는다.
  const inside = new Set<number>();
  anyTokenPattern.lastIndex = 0;
  for (const match of text.matchAll(anyTokenPattern)) {
    for (let offset = 1; offset < match[0].length; offset++) inside.add(match.index + offset);
  }

  const pieces: string[] = [];
  let current = "";
  let at = 0;
  for (const character of text) {
    if (current.length >= limit && !inside.has(at)) {
      pieces.push(current);
      current = "";
    }
    current += character;
    at += character.length;
  }
  if (current !== "") pieces.push(current);
  return pieces.length === 0 ? [text] : pieces;
}

/** 단위를 차례로 묶는다. 묶음이 `limit` 이하인 선까지다. */
function merge(parts: readonly string[], limit: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const part of parts) {
    const candidate = current + part;
    if (candidate.length <= limit) {
      current = candidate;
    } else {
      if (current !== "") chunks.push(current);
      current = part;
    }
  }
  if (current !== "") chunks.push(current);
  return chunks;
}
