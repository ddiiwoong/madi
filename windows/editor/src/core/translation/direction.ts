// 번역 방향 — 원문 언어와 대상 언어의 쌍. macOS판 `Sources/Madi/Core/TranslationDirection.swift`를 그대로 옮긴 것이다.
//
// 언어를 알아내는 정석은 OS의 언어 인식기지만 편집기에는 그것이 없고, 있어도 쓰지 않는다 — macOS판이 Core에 NaturalLanguage를
// 들이지 않은 것과 같은 까닭이다. 판정은 **쓰인 문자**로 한다. 문자는 언어가 아니지만(한자는 중국어와 일본어 둘 다다) 기본값을
// 고르는 데는 충분하고, 사용자가 `번역 언어 선택…`에서 바꿀 수 있으므로 틀려도 막히지 않는다.
//
// 이번 판의 Windows는 모델이 한↔영 둘뿐이다(`models.ts`). 그래도 이 조각은 macOS판처럼 **쌍으로** 일반화해 둔다 — 모델 목록에
// 줄을 더하면 그대로 늘어난다.

export interface TranslationDirection {
  /** BCP-47의 기본 언어 코드(`ko` · `en` · `zh`…). 지역 변종(`en-GB`)은 쓰지 않는다. */
  readonly source: string;
  readonly target: string;
}

export const koreanToEnglish: TranslationDirection = { source: "ko", target: "en" };
export const englishToKorean: TranslationDirection = { source: "en", target: "ko" };

export function sameDirection(a: TranslationDirection, b: TranslationDirection): boolean {
  return a.source === b.source && a.target === b.target;
}

/** 원문과 대상이 같으면 번역할 것이 없다. */
export function isTrivial(direction: TranslationDirection): boolean {
  return direction.source === direction.target;
}

export function reversed(direction: TranslationDirection): TranslationDirection {
  return { source: direction.target, target: direction.source };
}

/**
 * 대상 언어가 낱말 사이를 띄어 쓰는가. 일본어 · 중국어 · 타이어 · 라오어 · 크메르어 · 버마어는 띄우지 않는다. 자리표를 잃은 문장을
 * 조각마다 따로 번역해 다시 이을 때 쓴다(`plan.ts`의 `reassembled`).
 */
export function targetUsesWordSpaces(direction: TranslationDirection): boolean {
  const base = direction.target.split("-")[0] ?? direction.target;
  return !["ja", "zh", "th", "lo", "km", "my"].includes(base);
}

/**
 * 사람이 읽는 언어 이름 — **화면 글자와 같은 언어로** 쓴다. Windows판의 화면은 한국어뿐이라 `ko`로 고정한다(macOS판은 화면 글자를
 * 꺼내는 같은 표에서 언어 코드를 읽는다 — 시스템 언어를 보지 않는 것이 핵심이고, 그 점은 같다). 모르는 코드는 코드를 그대로
 * 보인다 — 빈 칸보다 낫다.
 */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(["ko"], { type: "language", fallback: "code" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function sourceLanguageName(direction: TranslationDirection): string {
  return languageName(direction.source);
}

export function targetLanguageName(direction: TranslationDirection): string {
  return languageName(direction.target);
}

export function directionLabel(direction: TranslationDirection): string {
  return `${sourceLanguageName(direction)} → ${targetLanguageName(direction)}`;
}

/**
 * 원본 이름에서 번역본의 이름을 만든다 — `foo.md` → `foo.en.md`.
 *
 * 저장되지 않은 원본은 제안할 이름이 없으므로 `null`이고, 그때는 '무제'로 둔다. 확장자가 없으면 붙이지 않는다 — 원본에 없던 것을
 * 더하지 않는다. 이미 번역본인 파일을 또 번역하면 겹쳐 쌓인다(`foo.en.md` → `foo.en.ko.md`) — 어디서 왔는지 이름이 말한다.
 */
export function translatedFileName(path: string | null, direction: TranslationDirection): string | null {
  if (path === null) return null;
  const name = path.split(/[\\/]/).pop() ?? path;
  if (name === "") return null;
  // 점으로 시작하는 파일(`.hidden.md`)에서 이름이 사라지지 않게 — 첫 글자의 점은 확장자의 점이 아니다.
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0;
  const base = hasExtension ? name.slice(0, dot) : name;
  const extension = hasExtension ? name.slice(dot + 1) : "";
  if (base === "") return null;
  const tagged = `${base}.${direction.target}`;
  return hasExtension ? `${tagged}.${extension}` : tagged;
}

/**
 * 글에서 쓰인 문자로 원문 언어를 짐작한다.
 *
 * 대상은 **원문이 한국어면 `preferredTarget`, 아니면 한국어**다. 한국어 사용자의 문서이므로 "한국어로 가져오기"가 기본이고,
 * 원문이 이미 한국어일 때만 내보낸다.
 */
export function resolveDirection(text: string, preferredTarget = "en"): TranslationDirection {
  const source = dominantLanguage(text);
  if (source === "ko") {
    // 대상이 한국어로 들어오면(설정이 꼬였거나 기본값이 이상하면) 영어로 둔다 — 한국어→한국어는 번역이 아니다.
    return { source: "ko", target: preferredTarget === "ko" ? "en" : preferredTarget };
  }
  return { source, target: "ko" };
}

/**
 * 가장 많이 쓰인 문자의 언어. 어느 것도 뚜렷하지 않으면 영어로 본다.
 *
 * **낱말 단위로 센다**(글자가 아니다). 글자로 세면 한글이 늘 진다 — 한글은 한 음절이 한 글자인데 영어 낱말은 여러 글자라
 * `한글 English`에서 2 대 7이 된다. 한글이 섞여 있으면 **라틴과 같은 수여도 한국어로 본다** — 한국어 문장에 영어 낱말이 섞이는
 * 쪽이 그 반대보다 훨씬 흔하다.
 */
export function dominantLanguage(text: string): string {
  const counts = new Map<string, number>();
  for (const word of text.split(/\s+/)) {
    if (word === "") continue;
    // 낱말의 언어는 **있으면 이기는 문자**로 먼저 정한다. 한글이 있으면 한국어다(조사가 붙은 `Swift를`은 한국어 낱말이다).
    // 가나가 있으면 일본어다 — 가나는 일본어에만 나오고, 한자 수로 겨루면 `日本語の文書です`처럼 한자가 많은 일본어 문장이
    // 중국어로 판정된다(macOS판 실측).
    const inWord = new Map<string, number>();
    for (const character of word) {
      const code = languageOfScalar(character.codePointAt(0)!);
      if (code === null) continue;
      inWord.set(code, (inWord.get(code) ?? 0) + 1);
    }
    if (inWord.size === 0) continue;
    let code: string;
    if (inWord.has("ko")) code = "ko";
    else if (inWord.has("ja")) code = "ja";
    else code = pickMostUsed(inWord) ?? "en";
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  if (counts.size === 0) return "en";
  const korean = counts.get("ko") ?? 0;
  const latin = counts.get("en") ?? 0;
  if (korean > 0 && korean >= latin) return "ko";
  // 나머지는 많이 쓰인 쪽. 같으면 코드 순으로 정해 결과가 흔들리지 않게 한다.
  return pickMostUsed(counts) ?? "en";
}

/** 많이 쓰인 쪽. 같으면 코드가 작은 쪽(Swift의 `max`가 `$0.key > $1.key`로 거르는 것과 같은 답이다). */
function pickMostUsed(counts: ReadonlyMap<string, number>): string | null {
  let best: string | null = null;
  let bestCount = -1;
  for (const [code, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && code < best)) {
      best = code;
      bestCount = count;
    }
  }
  return best;
}

/**
 * 문자 하나가 가리키는 언어. 모르는 문자는 null(공백 · 숫자 · 기호).
 *
 * 한자(`Han`)는 **중국어로 본다.** 일본어와 가를 수 없는데, 일본어 문장에는 보통 가나가 섞이므로 가나를 먼저 센다.
 */
function languageOfScalar(value: number): string | null {
  if ((value >= 0xac00 && value <= 0xd7a3) || (value >= 0x1100 && value <= 0x11ff)
    || (value >= 0x3131 && value <= 0x318e)) return "ko";                      // 한글 음절 · 자모
  if ((value >= 0x3040 && value <= 0x309f) || (value >= 0x30a0 && value <= 0x30ff)) return "ja"; // 히라가나 · 가타카나
  if ((value >= 0x4e00 && value <= 0x9fff) || (value >= 0x3400 && value <= 0x4dbf)) return "zh"; // 한자
  if (value >= 0x0400 && value <= 0x04ff) return "ru";                         // 키릴
  if ((value >= 0x0600 && value <= 0x06ff) || (value >= 0x0750 && value <= 0x077f)) return "ar"; // 아랍
  if (value >= 0x0e00 && value <= 0x0e7f) return "th";                         // 타이
  if (value >= 0x0900 && value <= 0x097f) return "hi";                         // 데바나가리
  if (value >= 0x05d0 && value <= 0x05ea) return "he";                         // 히브리
  if ((value >= 0x0041 && value <= 0x005a) || (value >= 0x0061 && value <= 0x007a)
    || (value >= 0x00c0 && value <= 0x024f)) return "en";                      // 라틴(확장 포함)
  return null;
}
