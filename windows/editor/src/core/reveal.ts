// 원문으로 펼칠 자리를 정하는 선택 — 보통은 지금 선택이다. 마우스를 누르고 있는 동안에는 누르기 전의 선택으로 둔다.
//
// 캐럿이 닿은 줄은 숨긴 표식(`**` · `[…](주소)` …)을 드러낸다(`caretLines`). 그런데 누르자마자 드러내면 글이 옆으로 밀리고, CodeMirror는 마우스가
// 1px이라도 움직이면 같은 자리를 **밀린 글**에서 다시 읽어 누른 자리와 다른 자리 사이를 고른다 — 글자를 누르면 캐럿이 아니라 `* 그` 같은 몇
// 글자가 골라졌다(사용자 — "글자 클릭을 하면 커서가 이동되는게 아니라 글자가 선택이 되는데"). 두 번 누르기도 밀린 글에서 낱말을 찾아 `**`를
// 골랐다. 그래서 누르는 동안은 펼치지 않고(보던 모습 그대로 고르고), 떼고 나서 펼친다.

import { EditorSelection, type EditorState, StateEffect, StateField } from "@codemirror/state";

/** 누르는 동안 펼칠 자리를 이 선택으로 묶는다. `null`이면 풀어 지금 선택을 따른다. */
export const holdReveal = StateEffect.define<EditorSelection | null>({
  map: (value, mapping) => value?.map(mapping) ?? null,
});

export const heldSelection = StateField.define<EditorSelection | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(holdReveal)) return effect.value;
    return value && tr.docChanged ? value.map(tr.changes) : value;
  },
});

/** 원문으로 펼칠 자리를 정하는 선택 — 묶여 있으면 그것, 아니면 지금 선택. `heldSelection`이 없는 상태(시험)에서는 늘 지금 선택. */
export function revealedSelection(state: EditorState): EditorSelection {
  return state.field(heldSelection, false) ?? state.selection;
}

/** 이 바꿈이 묶기를 바꿨는가 — 장식을 다시 계산할 때. */
export function holdChanged(effects: readonly StateEffect<unknown>[]): boolean {
  return effects.some((effect) => effect.is(holdReveal));
}
