// 번역 한 번의 흐름 — 미리 재기 → 조각으로 나누기 → 번역기 부르기 → 자리표가 깨진 것 다시 번역하기 → 조립.
// macOS판 `Sources/Madi/Services/AppleTranslator.swift`의 **순수한 부분**을 옮긴 것이다.
//
// 번역기는 `Translate` 하나 뒤에 있다. 그래서 시험은 가짜 번역기로 이 흐름 전체를 돌리고(macOS판 시험이 그렇게 한다),
// 앱은 Bergamot 일꾼을 넣는다(`editor/translate.ts`). 이 파일은 일꾼도 모델도 모른다.

import { TranslationCache } from "./cache.ts";
import { characterLimit, splitForTranslation } from "./chunker.ts";
import {
  directionLabel, isTrivial, resolveDirection, sourceLanguageName, targetUsesWordSpaces, type TranslationDirection,
} from "./direction.ts";
import { makePlan, type TranslationPlan, type Unit } from "./plan.ts";

export type Translate = (text: string) => Promise<string>;

export interface TranslationProgress {
  completedSegments: number;
  totalSegments: number;
  completedCharacters: number;
  totalCharacters: number;
}

/** 조각 수가 아니라 **글자 수**로 잰다 — 조각마다 길이가 달라 수로 재면 짧은 조각이 같은 몫을 먹는다. */
export function progressFraction(progress: TranslationProgress): number {
  if (progress.totalCharacters <= 0) return 0;
  return Math.min(1, progress.completedCharacters / progress.totalCharacters);
}

// MARK: 실패

export type FailureReason =
  /** 이 방향의 번역 모델이 이 PC에 없다. 받으면 된다. */
  | "modelMissing"
  /** 마디가 이 방향의 모델을 아예 가지고 있지 않다. */
  | "unsupported"
  /** 번역할 글이 없다. */
  | "nothingToTranslate"
  /** 원문과 대상이 같은 언어다. */
  | "sameLanguage"
  /** 번역기가 실패했다. */
  | "other";

/**
 * 무엇이 잘못됐는가(`message`, 한 문장)와 다음에 무엇을 할지(`recovery`)를 가른다 — 알림창이 둘을 다른 크기로 그린다.
 * macOS판 `AppleTranslator.Failure`와 같은 가름이다.
 */
export class TranslationFailure extends Error {
  readonly reason: FailureReason;
  readonly recovery: string | null;
  readonly direction: TranslationDirection | null;

  constructor(reason: FailureReason, message: string, recovery: string | null = null,
    direction: TranslationDirection | null = null) {
    super(message);
    this.name = "TranslationFailure";
    this.reason = reason;
    this.recovery = recovery;
    this.direction = direction;
  }

  static modelMissing(direction: TranslationDirection): TranslationFailure {
    return new TranslationFailure("modelMissing",
      `${directionLabel(direction)} 번역 모델이 이 PC에 없습니다.`,
      "받을지 묻는 창에서 ‘받기’를 누르면 한 번만 받고, 그 뒤에는 인터넷 없이 이 PC 안에서 번역합니다.",
      direction);
  }

  static unsupported(direction: TranslationDirection): TranslationFailure {
    return new TranslationFailure("unsupported",
      `마디가 ${directionLabel(direction)}을 아직 옮기지 못합니다.`,
      "이번 판의 번역은 한국어 ↔ 영어입니다. 방향은 도구 ▸ 번역 언어 선택…(Ctrl+Alt+Shift+T)에서 고릅니다.",
      direction);
  }

  static nothingToTranslate(): TranslationFailure {
    return new TranslationFailure("nothingToTranslate", "번역할 글이 없습니다.",
      "이 문서에는 번역할 글이 없습니다 — 코드 블록 · 수평선 · 표 구분선 · 수식 · 빈 줄은 일부러 건드리지 않습니다. "
      + "글의 일부만 번역하려면 그 부분을 선택하고 Ctrl+Shift+T를 누릅니다.");
  }

  static sameLanguage(direction: TranslationDirection): TranslationFailure {
    return new TranslationFailure("sameLanguage",
      `원문과 번역할 언어가 모두 ${sourceLanguageName(direction)}입니다.`,
      "도구 ▸ 번역 언어 선택…(Ctrl+Alt+Shift+T)에서 다른 언어를 고릅니다. 같은 언어로는 옮길 것이 없습니다.",
      direction);
  }
}

// MARK: 미리 재기

export type Availability = "ready" | "needsModel" | "unsupported";

export type PreflightState = "ready" | "nothingToTranslate" | "needsModel" | "unsupported" | "sameLanguage";

export interface Preflight {
  readonly plan: TranslationPlan;
  readonly direction: TranslationDirection;
  readonly state: PreflightState;
}

/**
 * 번역을 시작하기 전에 **한 번 재는 것**.
 *
 * 왜 가르는가(macOS판의 까닭 그대로): 전에는 진행 창을 먼저 띄우고 그 안에서 모델을 확인했다. 모델이 없으면 창이 떴다가 곧
 * 사라지고 알림창이 떠서, 사용자가 무엇이 일어났는지 읽기 전에 화면이 두 번 바뀌었다. 재는 일은 싸다.
 *
 * 계획(`plan`)을 함께 돌려주는 이유는 **두 번 만들지 않기 위해서**다 — 계획을 만드는 것은 문서 전체를 훑는 일이다.
 *
 * @param available 방향마다 모델이 있는가. 시험은 이것을 넣어 모델 없이 흐름을 돌린다.
 */
export function preflight(markdown: string, options: {
  direction?: TranslationDirection;
  preferredTarget?: string;
  available: (direction: TranslationDirection) => Availability;
}): Preflight {
  const plan = makePlan(markdown);
  const units = plan.units;
  const preferredTarget = options.preferredTarget ?? "en";
  if (units.length === 0) {
    // 방향을 꾸며 내지 않는다. macOS판은 여기서 기본 방향을 돌려줘 부르는 쪽이 "번역했습니다 (영어 → 한국어)"라고
    // **거짓 보고**한 적이 있다 — 코드만 있는 문서를 번역하면 같은 글이 새 창으로 열리면서 성공 문구가 떴다.
    return { plan, direction: options.direction ?? resolveDirection(markdown, preferredTarget), state: "nothingToTranslate" };
  }

  const direction = options.direction
    ?? resolveDirection(units.map((unit) => unit.text).join(" "), preferredTarget);
  if (isTrivial(direction)) return { plan, direction, state: "sameLanguage" };

  const availability = options.available(direction);
  return { plan, direction, state: availability === "ready" ? "ready" : availability };
}

// MARK: 조각과 진행

export interface Job {
  /** 단위 번호. `extras`는 단위 번호 뒤에 이어 번호를 매긴다. */
  unit: number;
  chunk: string;
}

/** 단위를 조각으로 펼친다. 조각 하나가 번역기 호출 하나이고 진행 보고 한 번이다. */
export function translationJobs(units: readonly Unit[], extras: readonly string[] = []): Job[] {
  const jobs: Job[] = [];
  for (const [index, unit] of units.entries()) {
    for (const chunk of splitForTranslation(unit.text, characterLimit)) jobs.push({ unit: index, chunk });
  }
  for (const [index, extra] of extras.entries()) jobs.push({ unit: units.length + index, chunk: extra });
  return jobs;
}

/** 캐시를 먼저 보고, 없을 때만 번역기를 부르고 그 결과를 넣는 번역기. */
export function cachedTranslator(cache: TranslationCache, direction: TranslationDirection, translate: Translate): Translate {
  return async (text) => {
    const hit = cache.translation(text, direction.source, direction.target);
    if (hit !== null) return hit;
    const translated = await translate(text);
    cache.store(translated, text, direction.source, direction.target);
    return translated;
  };
}

/**
 * 조각을 차례로 번역해 칸(`slots`)마다 이어 붙인다.
 *
 * 차례로 한다 — 일꾼이 하나이고, 단순한 쪽이 취소와 진행 보고가 쉽다(macOS판도 병렬이 일관되게 빠르지 않아 차례로 둔다).
 */
export async function translateJobs(jobs: readonly Job[], slots: number, translate: Translate, options: {
  onProgress?: (progress: TranslationProgress) => void;
  signal?: AbortSignal;
} = {}): Promise<string[]> {
  const totalCharacters = jobs.reduce((sum, job) => sum + job.chunk.length, 0);
  const state: TranslationProgress = {
    completedSegments: 0, totalSegments: jobs.length, completedCharacters: 0, totalCharacters,
  };
  options.onProgress?.({ ...state });

  const perSlot = Array.from({ length: slots }, () => "");
  for (const job of jobs) {
    options.signal?.throwIfAborted();
    perSlot[job.unit] += await translate(job.chunk);
    state.completedSegments += 1;
    state.completedCharacters += job.chunk.length;
    options.onProgress?.({ ...state });
  }
  return perSlot;
}

// MARK: 다시 번역

export interface Repairs {
  /** 단위 번호 → **이미 복원된** 글. */
  replacing: Map<number, string>;
  /** 자리표를 잃어 다른 꼴로 다시 번역한 단위 수. */
  reformed: number;
  /** 다른 꼴로도 안 돼 글 조각마다 따로 번역한 단위 수(문맥을 잃었다). */
  split: number;
  /** 칸마다 다시 번역한 표 행 수. */
  tableRows: number;
}

export function isEmptyRepairs(repairs: Repairs): boolean {
  return repairs.replacing.size === 0;
}

/**
 * 번역문이 온전하지 않은 단위를 다시 번역한다.
 *
 * - 자리표를 잃었거나 여는 것과 닫는 것의 순서가 뒤집힌 단위(`Unit.isIntact`): **다른 꼴의 자리표**로 다시 번역한다 — 잃는
 *   문장이 꼴마다 다르다. 그래도 안 되면 자리표 없이 글 조각마다 따로 번역한다(`Unit.runTexts`). 그대로 두면 링크 글이
 *   사라지고 `[^1][](url)` 같은 조각이 문장 끝에 붙는다.
 * - 칸 구조를 지키지 못한 표 행(`keepsStructure`): 그 행만 칸마다 다시 번역한다. 칸도 같은 검사를 거친다.
 */
export async function repairTranslations(plan: TranslationPlan, translations: readonly string[], options: {
  wordSpacing?: boolean;
  translate: Translate;
  signal?: AbortSignal;
}): Promise<Repairs> {
  const wordSpacing = options.wordSpacing ?? true;
  const result: Repairs = { replacing: new Map(), reformed: 0, split: 0, tableRows: 0 };
  for (const [index, unit] of plan.units.entries()) {
    if (index >= translations.length) continue;
    const translated = translations[index]!;
    if (unit.cellFallback !== null) {
      if (unit.keepsStructure(translated) && unit.isIntact(translated)) continue;
      const cells: string[] = [];
      const cellRepairs = new Map<number, string>();
      for (const [cellIndex, cell] of unit.cellFallback.units.entries()) {
        const cellText = await chunkedTranslate(cell.text, options.translate, options.signal);
        cells.push(cellText);
        if (!cell.isIntact(cellText)) {
          const fixed = await repairUnit(cell, wordSpacing, options.translate, options.signal);
          cellRepairs.set(cellIndex, fixed.text);
          if (fixed.split) result.split += 1;
          else result.reformed += 1;
        }
      }
      result.replacing.set(index, unit.cellFallback.assembled(cells, cellRepairs));
      result.tableRows += 1;
      continue;
    }
    if (unit.isIntact(translated)) continue;
    const fixed = await repairUnit(unit, wordSpacing, options.translate, options.signal);
    result.replacing.set(index, fixed.text);
    if (fixed.split) result.split += 1;
    else result.reformed += 1;
  }
  return result;
}

/** 자리표를 잃은 단위 하나 — 다른 꼴로 다시, 그래도 안 되면 조각마다. */
export async function repairUnit(unit: Unit, wordSpacing: boolean, translate: Translate, signal?: AbortSignal):
  Promise<{ text: string; split: boolean }> {
  for (const form of unit.alternateForms) {
    const translated = await chunkedTranslate(unit.textIn(form), translate, signal);
    if (unit.isIntact(translated, form)) return { text: unit.restored(translated, form), split: false };
  }
  const runs: string[] = [];
  for (const run of unit.runTexts) runs.push(await chunkedTranslate(run, translate, signal));
  return { text: unit.reassembled(runs, wordSpacing), split: true };
}

/** 긴 글은 조각으로 나눠 번역하고 잇는다. */
export async function chunkedTranslate(text: string, translate: Translate, signal?: AbortSignal): Promise<string> {
  let out = "";
  for (const chunk of splitForTranslation(text)) {
    signal?.throwIfAborted();
    out += await translate(chunk);
  }
  return out;
}

// MARK: 한 번의 번역

export interface TranslationResult {
  text: string;
  direction: TranslationDirection;
  /** 본문 밖에서 함께 옮긴 짧은 글 — 물어본 순서 그대로. */
  extras: string[];
  repairs: Repairs;
}

/**
 * 이미 잰 결과로 번역한다. 가용성 판정이 **한 곳**(`preflight`)에만 있어서 미리 재는 쪽과 실제로 번역하는 쪽의 판단이 갈릴
 * 수 없다.
 *
 * `extras`는 본문 밖에서 함께 옮길 짧은 글이다(앞머리의 `title` · `description`). 마크업이 없는 평문이라 계획을 거치지 않고
 * 같은 번역기로 하나씩 옮긴다 — 같은 방향, 같은 진행 막대.
 */
export async function translateWithPlan(measured: Preflight, options: {
  translate: Translate;
  extras?: readonly string[];
  cache?: TranslationCache;
  onProgress?: (progress: TranslationProgress) => void;
  signal?: AbortSignal;
}): Promise<TranslationResult> {
  const { plan, direction } = measured;
  const units = plan.units;
  const extras = options.extras ?? [];

  switch (measured.state) {
    case "ready": break;
    case "nothingToTranslate": throw TranslationFailure.nothingToTranslate();
    case "sameLanguage": throw TranslationFailure.sameLanguage(direction);
    case "needsModel": throw TranslationFailure.modelMissing(direction);
    case "unsupported": throw TranslationFailure.unsupported(direction);
  }

  const cache = options.cache ?? TranslationCache.shared;
  const translate = cachedTranslator(cache, direction, options.translate);
  const jobs = translationJobs(units, extras);
  const perSlot = await translateJobs(jobs, units.length + extras.length, translate, {
    onProgress: options.onProgress, signal: options.signal,
  });
  const translatedExtras = perSlot.slice(units.length);
  const perUnit = perSlot.slice(0, units.length);

  // 자리표를 잃은 단위와 칸 구조를 지키지 못한 표 행을 다시 번역한다.
  const repairs = await repairTranslations(plan, perUnit, {
    wordSpacing: targetUsesWordSpaces(direction), translate, signal: options.signal,
  });

  return {
    text: plan.assembled(perUnit, repairs.replacing),
    direction,
    extras: translatedExtras,
    repairs,
  };
}
