// 글자를 누르면 캐럿이 그 자리(글자 사이)에 놓이게 — 사용자, "글자 클릭을 하면 커서가 이동되는게 아니라 글자가 선택이 되는데.. 자간 커서로
// 이동되었으면 좋겠어". 둘을 한다.
//
// 1. 누르는 동안은 원문으로 펼치지 않는다 — 까닭은 `core/reveal.ts`. 누르면 누르기 전의 선택으로 묶고, 떼면 푼다. 차례가 중요하다: 묶기는
//    CodeMirror가 누른 자리를 읽기 **전에**(이 확장의 mousedown은 CodeMirror의 것보다 먼저 돈다), 풀기는 CodeMirror가 뗀 자리를 다 읽은
//    **뒤에**(CodeMirror는 문서에서 mouseup을 받는다 — 여기는 창에서 받아 그보다 늦다). 두 번 · 세 번 누르기: 첫 번째를 떼면 풀려 글이
//    밀린다 — 두 번째를 누를 때 첫 번째 전의 선택으로 다시 묶어 보던 모습에서 낱말을 찾게 한다.
// 2. 누른 자리에서 조금(`dragDistance`) 움직인 것은 끌기로 보지 않는다 — CodeMirror는 1px만 움직여도 그 사이를 고른다. 글자 가운데를 누르고
//    손이 1px 떨리면 그 글자가 골라졌다(가상 머신의 포인터는 더 떤다). Windows도 끌기는 몇 화소 움직인 뒤에야 시작한다(`SM_CXDRAG`).
//    그만큼 움직이기 전의 mousemove는 CodeMirror(문서에서 받는다)에 닿기 전에, 창의 캡처 단계에서 멈춘다.

import type { EditorSelection, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { heldSelection, holdReveal } from "../core/reveal.ts";

/** 두 번 누르기로 볼 사이(ms) — Windows의 기본 두 번 누르기 시간(500ms)보다 조금 넉넉히. */
const repeatWindow = 700;
/** 이만큼(CSS px) 움직이기 전에는 끌기가 아니다. */
export const dragDistance = 4;

class PressHold {
  private readonly view: EditorView;
  private before: EditorSelection | null = null;
  private releasedAt = 0;
  /** 이번 누르기의 자리 — 끌기가 시작되면 null. */
  private start: { x: number; y: number } | null = null;

  constructor(view: EditorView) {
    this.view = view;
    window.addEventListener("mousemove", this.move, true);
    window.addEventListener("mouseup", this.release);
    window.addEventListener("blur", this.release);
    window.addEventListener("dragend", this.release);
    window.addEventListener("drop", this.release);
  }

  press(event: MouseEvent): void {
    // 왼쪽 단추만, 위젯(표 · 그림 · 카드 …)이 스스로 받은 누르기는 빼고 — 그것은 누르자마자 원문이 되는 것이 맞다.
    if (event.button !== 0 || event.defaultPrevented) return;
    this.start = { x: event.clientX, y: event.clientY };
    const repeat = event.detail >= 2 && this.before !== null && performance.now() - this.releasedAt < repeatWindow;
    const state = this.view.state;
    this.before = repeat ? this.before : state.field(heldSelection, false) ?? state.selection;
    this.view.dispatch({ effects: holdReveal.of(this.before) });
  }

  private readonly move = (event: MouseEvent): void => {
    if (!this.start) return;
    if ((event.buttons & 1) === 0) {
      this.start = null;
      return;
    }
    if (Math.hypot(event.clientX - this.start.x, event.clientY - this.start.y) < dragDistance) {
      event.stopPropagation();
      return;
    }
    this.start = null; // 끌기가 시작됐다 — 이 뒤로는 다 CodeMirror의 것
  };

  readonly release = (): void => {
    this.start = null;
    if (!isHeld(this.view)) return;
    this.releasedAt = performance.now();
    this.view.dispatch({ effects: holdReveal.of(null) });
  };

  destroy(): void {
    window.removeEventListener("mousemove", this.move, true);
    window.removeEventListener("mouseup", this.release);
    window.removeEventListener("blur", this.release);
    window.removeEventListener("dragend", this.release);
    window.removeEventListener("drop", this.release);
  }
}

/** 누르는 동안 원문으로 펼치지 않고, 조금 움직인 것은 끌기로 보지 않는다 — 라이브 프리뷰와 함께 단다. */
export function holdRevealWhilePressing(): Extension {
  return [
    heldSelection,
    ViewPlugin.fromClass(PressHold, {
      eventHandlers: {
        mousedown(event) {
          this.press(event);
          return false;
        },
      },
    }),
  ];
}

/** 누른 채인가(묶여 있는가) — 확인 실행이 본다. */
export function isHeld(view: EditorView): boolean {
  return (view.state.field(heldSelection, false) ?? null) !== null;
}
