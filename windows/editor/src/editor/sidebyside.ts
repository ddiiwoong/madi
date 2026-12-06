// 원문 창과 번역본 창의 스크롤을 블록 단위로 잇는다 — macOS판 `Sources/Madi/Editor/SideBySideScrollLink.swift`의 Windows판이다.
//
// **두 창은 서로 다른 WebView2다.** macOS판은 한 프로세스에서 두 편집기를 함께 쥐지만 여기서는 창 하나가 문서 하나이므로,
// 굴린 쪽이 **자기 블록 종류 배열과 자기 자리를** 함께 보내고 받은 쪽이 그 자리를 자기 문서로 옮긴다(`core/blockalign.ts`).
// 받은 쪽이 짝을 짓는 까닭은 간단하다 — 짝짓기에는 두 문서가 다 필요하고, 받은 쪽만이 두 가지를 동시에 쥔다. 종류 배열은
// 블록마다 짧은 글자 하나라 문단 수천 개여도 몇 KB다.
//
// **되먹임을 플래그로 막지 않는다.** 이쪽이 옮긴 창도 scroll 사건을 내는데, 그 사건이 언제 오는지에 기대면 깨진다(macOS판의
// 교훈). 대신 **옮겨 놓은 자리를 기억한다.** 사건을 받았을 때 기억한 자리에 그대로 있으면 이쪽이 만든 메아리이고, 다른 자리에
// 있으면 사람이 굴린 것이다. 사건이 바로 오든 나중에 오든 판정이 같다.

import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  alignBlockKeys, blockPositionAt, documentBlocks, yForBlockPosition,
  type BlockExtent, type BlockKey,
} from "../core/blockalign.ts";

/** 이 창이 나란히 보기에서 맡은 자리. 껍데기가 알려 준다. */
export type SideBySideRole = "none" | "source" | "translation";

/** 메아리로 볼 거리(CSS px). 굴림 칸이 자리를 픽셀 경계에 맞추므로 정확히 같지 않을 수 있다. */
export const echoTolerance = 0.5;

/**
 * 이 굴림 사건이 **이쪽이 옮긴 것의 메아리**인가 — `placed`는 이쪽이 상대의 자리로 옮겨 놓은 굴림 자리이고(아직 옮긴
 * 적이 없으면 null), `top`은 지금 자리다. 메아리면 상대에게 되돌려 보내지 않는다.
 *
 * 플래그로 막지 않는 까닭: 사건이 `scrollTop`을 쓰는 중에 바로 올 수도, 다음 틀에 올 수도 있다 — 언제 오는지에 기대면
 * 깨진다(macOS판에서 그렇게 깨졌다). 자리로 가리면 사건이 언제 오든 판정이 같다.
 */
export function isEcho(placed: number | null, top: number): boolean {
  return placed !== null && Math.abs(top - placed) <= echoTolerance;
}

/**
 * 번역본 창의 띠를 띄울까 — 지금 원문이 **마지막 번역이 받은 원문**과 다른가. 되돌려 같아지면 띠도 사라진다.
 * (macOS판 `SideBySideTranslation.sourceTextDidChange`와 같은 판정이다.)
 */
export function sourceChangedSince(body: string, translatedFrom: string): boolean {
  return body !== translatedFrom;
}

export interface SideBySideHost {
  /** 상대 창에 내 자리를 보낸다 — 껍데기가 짝지은 창에 넘긴다. */
  sendScroll: (position: number, keys: readonly BlockKey[]) => void;
}

export class SideBySideLink {
  private readonly view: EditorView;
  private readonly host: SideBySideHost;
  private current: SideBySideRole = "none";
  /** 이쪽이 옮겨 놓은 굴림 자리. null이면 다음 scroll 사건은 사람이 굴린 것이다. */
  private placed: number | null = null;
  /**
   * 블록으로 나눈 결과. 굴릴 때마다 문서 전체를 다시 나누지 않으려고 둔다 — `Text`는 고치면 새 객체가 되므로 **객체가
   * 같으면 글도 같다**(길이로 견주면 같은 길이의 다른 글을 놓친다).
   */
  private parsed: { doc: Text; blocks: readonly { key: BlockKey; firstLine: number; lastLine: number }[] } | null = null;

  constructor(view: EditorView, host: SideBySideHost) {
    this.view = view;
    this.host = host;
  }

  get role(): SideBySideRole {
    return this.current;
  }

  get active(): boolean {
    return this.current !== "none";
  }

  /** 껍데기가 짝을 맺었다 · 끊었다. */
  setRole(role: SideBySideRole): void {
    this.current = role;
    this.placed = null;
  }

  /** 이 창의 블록 종류 배열 — 상대가 짝짓기에 쓴다. */
  keys(): BlockKey[] {
    return this.blocks().map((block) => block.key);
  }

  private blocks(): readonly { key: BlockKey; firstLine: number; lastLine: number }[] {
    const doc = this.view.state.doc;
    if (this.parsed?.doc !== doc) this.parsed = { doc, blocks: documentBlocks(doc.toString()) };
    return this.parsed.blocks;
  }

  /** 지금 보이는 맨 위의 블록 좌표. 확인 실행이 본다. */
  position(): number {
    return blockPositionAt(this.scrollY(), this.extents());
  }

  /** 굴림 사건 — 메아리면 아무것도 하지 않고, 사람이 굴린 것이면 상대에게 자리를 보낸다. */
  didScroll(): void {
    if (!this.active) return;
    if (isEcho(this.placed, this.view.scrollDOM.scrollTop)) return;
    this.placed = null;
    this.push();
  }

  /** 내 자리를 상대에게 — 짝을 맺을 때 원문 창이 한 번 보낸다(상대가 `sideBySideSync`로 묻는다). */
  push(): void {
    if (!this.active) return;
    this.host.sendScroll(this.position(), this.keys());
  }

  /**
   * 상대가 보낸 자리로 옮긴다. 상대의 블록 종류 배열로 짝을 지어 내 블록 좌표를 낸다.
   *
   * 먼저 기억하고 옮긴다 — scroll 사건이 `scrollTop`을 쓰는 중에 바로 올 수도, 다음 틀에 올 수도 있다. 옮긴 뒤에는 실제로
   * 놓인 자리로 다시 적는다(굴림 칸이 픽셀에 맞출 수 있다).
   */
  follow(position: number, theirKeys: readonly BlockKey[]): void {
    if (!this.active) return;
    const extents = this.extents();
    if (extents.length === 0) return;
    const mine = this.keys();
    const mapped = alignBlockKeys(theirKeys, mine).targetPositionForSource(position);
    const y = yForBlockPosition(mapped, extents);
    const target = y + this.documentOffset();
    this.placed = target;
    this.view.scrollDOM.scrollTop = target;
    this.placed = this.view.scrollDOM.scrollTop;
  }

  /** 확인 실행이 본다 — 어느 자리인가, 보이는 맨 위가 몇 번째 블록인가, 블록이 몇 개인가. */
  get report(): { role: SideBySideRole; position: number; blocks: number } {
    const extents = this.extents();
    return {
      role: this.current,
      position: this.active ? Math.round(blockPositionAt(this.scrollY(), extents) * 100) / 100 : 0,
      blocks: extents.length,
    };
  }

  // MARK: 픽셀 ↔ 블록 좌표 — 이 창의 레이아웃을 아는 쪽이 한다.

  private extents(): BlockExtent[] {
    const doc = this.view.state.doc;
    const lastLine = doc.lines;
    return this.blocks().map((block) => {
      const first = this.view.lineBlockAt(doc.line(Math.min(Math.max(block.firstLine, 1), lastLine)).from);
      const last = this.view.lineBlockAt(doc.line(Math.min(Math.max(block.lastLine, 1), lastLine)).from);
      return { top: first.top, bottom: Math.max(last.bottom, first.top) };
    });
  }

  /** 보이는 맨 위가 문서 좌표의 어디인가. */
  private scrollY(): number {
    return this.view.scrollDOM.scrollTop - this.documentOffset();
  }

  /**
   * 문서의 위가 굴림 칸의 내용 안에서 어디에 있는가(위 여백 · 띠). `scrollTop`이 더해지고 빠져 상쇄되므로 굴린 자리와
   * 무관한 값이다.
   */
  private documentOffset(): number {
    const scroller = this.view.scrollDOM.getBoundingClientRect();
    return this.view.documentTop - scroller.top + this.view.scrollDOM.scrollTop;
  }
}

/**
 * 번역본 창 위쪽의 띠: 원문이 번역한 뒤에 바뀌었다는 것과 다시 번역하는 단추.
 *
 * 자동으로 다시 번역하지 않는다(macOS판과 같다). 긴 문서는 수십 초가 걸리고, 사람이 번역본을 고쳤으면 다시 번역이 그것을
 * 덮는다 — 그래서 덮기 전에 묻는다.
 */
export class SourceChangedBand {
  private readonly root: HTMLElement;

  constructor(onRetranslate: () => void) {
    const found = document.getElementById("source-changed");
    if (!found) throw new Error("#source-changed이 index.html에 없다");
    this.root = found;
    this.root.querySelector("button")!.addEventListener("click", onRetranslate);
  }

  set shown(shown: boolean) {
    this.root.hidden = !shown;
  }

  get shown(): boolean {
    return !this.root.hidden;
  }
}
