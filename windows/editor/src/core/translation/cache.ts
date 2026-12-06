// 번역한 조각을 기억한다 — 같은 방향의 같은 글은 번역기에 다시 보내지 않는다. macOS판 `Sources/Madi/Core/TranslationCache.swift`를
// 옮긴 것이다.
//
// 왜: 한 줄을 고치고 다시 번역하면(Ctrl+Shift+T를 또 누르기) 전에는 문서 전체를 다시 보냈다. 번역 단위는 블록 하나(문단 · 제목 ·
// 목록 항목 · 표의 행)이고 자리표 번호도 단위 안에서 매기므로, 고치지 않은 블록은 글이 그대로라 여기서 꺼내 쓴다.
//
// 열쇠는 **방향과 글 그대로**다. 해시만 열쇠로 쓰면 드물게 부딪힌 두 글이 서로의 번역을 받는다 — 문서가 틀리게 번역되는 것은
// 느린 것보다 나쁘다.
//
// **메모리에만 둔다.** 디스크에 쓰면 사용자의 문서와 번역이 앱 밖에 남는다. 크기는 글자 수로 묶고, 넘으면 **먼저 넣은 것부터**
// 버린다.

export class TranslationCache {
  /** 창(편집기) 하나가 함께 쓴다. */
  static readonly shared = new TranslationCache();

  private readonly entries = new Map<string, string>();
  /** 넣은 순서. 버릴 때 앞에서부터 본다. `head` 앞은 이미 버린 자리다. */
  private order: string[] = [];
  private head = 0;
  private characters = 0;

  /** 원문과 번역문을 합친 글자 수의 한도. 기본 200만 자(약 4MB). */
  readonly characterBudget: number;

  constructor(characterBudget = 2_000_000) {
    this.characterBudget = characterBudget;
  }

  translation(text: string, source: string, target: string): string | null {
    return this.entries.get(key(source, target, text)) ?? null;
  }

  /**
   * 번역문을 넣는다. 비어 있지 않은 글의 번역이 비었으면 넣지 않는다 — 번역기의 실패를 기억해 두면 다음 번역도 같은 빈 자리를
   * 받는다.
   */
  store(translation: string, text: string, source: string, target: string): void {
    const blankSource = text.trim() === "";
    const blankResult = translation.trim() === "";
    if (!blankSource && blankResult) return;
    const size = text.length + translation.length;
    if (size > this.characterBudget) return;

    const id = key(source, target, text);
    const old = this.entries.get(id);
    if (old !== undefined) this.characters -= text.length + old.length;
    else this.order.push(id);
    this.entries.set(id, translation);
    this.characters += size;
    this.evictIfNeeded();
  }

  removeAll(): void {
    this.entries.clear();
    this.order = [];
    this.head = 0;
    this.characters = 0;
  }

  get count(): number {
    return this.entries.size;
  }

  /** 한도를 넘으면 오래된 것부터 버린다. */
  private evictIfNeeded(): void {
    while (this.characters > this.characterBudget && this.head < this.order.length) {
      const id = this.order[this.head]!;
      this.head += 1;
      const value = this.entries.get(id);
      if (value !== undefined) {
        this.entries.delete(id);
        this.characters -= textOf(id).length + value.length;
      }
    }
    // 버린 자리가 쌓이면 한 번에 걷어 낸다 — 앞에서 하나씩 지우면 매번 배열 전체가 밀린다.
    if (this.head > 1024 && this.head * 2 > this.order.length) {
      this.order = this.order.slice(this.head);
      this.head = 0;
    }
  }
}

/**
 * 열쇠 — 방향과 글. 언어 코드에는 `\u0000`이 올 수 없으므로 그것으로 가른다(`ko` · `en`처럼 BCP-47 코드만 들어온다).
 */
function key(source: string, target: string, text: string): string {
  return `${source}\u0000${target}\u0000${text}`;
}

function textOf(id: string): string {
  const first = id.indexOf("\u0000");
  const second = id.indexOf("\u0000", first + 1);
  return id.slice(second + 1);
}
