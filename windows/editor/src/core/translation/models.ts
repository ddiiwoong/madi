// 번역 모델 목록 — 방향마다 어떤 파일을 쓰는가. 목록 자체는 `windows/translation-models.json` 하나뿐이고 껍데기(C#)와 이
// 편집기가 **같은 파일**을 읽는다. 언어를 늘릴 때는 그 JSON에 줄만 더한다.
//
// 편집기는 크기와 해시를 쓰지 않는다(받는 일은 껍데기가 한다 — `Madi.Windows/TranslationModels.cs`). 여기서 필요한 것은
// 방향마다의 **파일 이름과 폴더**다: 일꾼이 `https://app.madi/translation-models/<폴더>/<이름>`으로 읽는다.

import catalog from "../../../../translation-models.json" with { type: "json" };
import { sameDirection, type TranslationDirection } from "./direction.ts";
import type { Availability } from "./engine.ts";

export interface ModelFile {
  role: string;
  name: string;
  bytes: number;
  sha256: string;
}

export interface ModelDirection {
  source: string;
  target: string;
  /** `%LOCALAPPDATA%\Madi\Translation\<release>\<folder>\` 와 가상 호스트 주소의 마지막 칸. */
  folder: string;
  files: ModelFile[];
}

export const modelRelease: string = catalog.release;

/** 마디가 모델을 가지고 있는 방향들. */
export const modelDirections: readonly ModelDirection[] = catalog.directions;

/**
 * 일꾼이 모델을 받는 주소의 머리 — 껍데기(`MainWindow.ModelHost`)와 **같은 글이어야 한다**.
 *
 * 왜 편집기와 다른 호스트인가(2026-12-06에 CI에서 재서 알았다): 편집기 호스트(`app.madi`)는 폴더에 매핑돼 있고, 매핑이
 * 걸린 호스트의 요청은 그 매핑이 아래 단계에서 풀어 버려 껍데기의 가로채기가 아예 오지 않는다. 그래서 매핑이 없는 호스트를
 * 쓰고, 껍데기가 목록에 있는 파일만 돌려준다(CORS도 편집기 출처 하나만 적는다). 자세한 까닭은 `MainWindow.Translation.cs`.
 */
export const modelUrlPrefix = "https://models.madi/";

export function modelDirection(direction: TranslationDirection): ModelDirection | null {
  return modelDirections.find((candidate) => sameDirection(candidate, direction)) ?? null;
}

/** 이 방향을 마디가 아예 다루지 못하는가. */
export function isSupportedDirection(direction: TranslationDirection): boolean {
  return modelDirection(direction) !== null;
}

/** 방향마다의 파일 주소 — 일꾼이 fetch 한다. 역할 이름(`model` · `lex` · `vocab`)으로 찾는다. */
export function modelUrls(direction: ModelDirection): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of direction.files) out[file.role] = `${modelUrlPrefix}${direction.folder}/${file.name}`;
  return out;
}

/**
 * 어느 방향이 지금 번역할 수 있는가 — 껍데기가 받아 둔 방향 목록(`ready`)으로 정한다.
 *
 * 세 답을 가른다(macOS판이 언어 팩에서 가른 것과 같다): `ready`는 바로 되고, `needsModel`은 받으면 되고, `unsupported`는
 * 마디에 그 방향의 모델이 없다. 가름이 한 곳에만 있어야 미리 재는 쪽과 실제로 번역하는 쪽의 판단이 갈리지 않는다.
 */
export function availabilityOf(direction: TranslationDirection, ready: readonly TranslationDirection[]): Availability {
  if (!isSupportedDirection(direction)) return "unsupported";
  return ready.some((candidate) => sameDirection(candidate, direction)) ? "ready" : "needsModel";
}
