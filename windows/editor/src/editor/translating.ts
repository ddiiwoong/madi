// 사람이 보는 번역 — `번역`(Ctrl+Shift+T)과 `번역 언어 선택…`(Ctrl+Alt+Shift+T). 흐름은 macOS판 `docs/features.md`의
// '## Apple 번역 ⌘⇧T' 절과 같다:
//
// 1. 고른 글이 있으면 **그 자리를 바꾼다**(실행 취소 한 번으로 돌아간다). 없으면 번역본을 **새 문서**로 연다.
// 2. 방향은 글에 쓰인 문자로 짐작하고, `번역 언어 선택…`에서 고칠 수 있다.
// 3. 번역 전에 먼저 재서(번역할 글이 없음 · 모델이 아직 없음) 알맞게 알린다 — 진행 창을 띄웠다 곧 지우지 않는다.
// 4. 진행 창과 취소. 번역 중에는 편집을 막는다 — 제자리 번역은 시작할 때 잡은 범위에 쓴다.
//
// 규칙은 `core/translation/`에, 엔진은 `editor/translate.ts`에 있다. 이 파일은 그 둘을 화면에 잇는다.

import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { reconfigureBusy } from "./setup.ts";
import { BergamotEngine } from "./translate.ts";
import { directionLabel, translatedFileName, type TranslationDirection } from "../core/translation/direction.ts";
import {
  preflight, progressFraction, translateWithPlan, TranslationFailure, type TranslationProgress,
} from "../core/translation/engine.ts";
import { availabilityOf, modelDirections } from "../core/translation/models.ts";

export interface TranslationHost {
  /** 모델이 받아져 있는 방향들 — 껍데기가 켤 때와 받은 뒤에 알려 준다. */
  readyDirections: () => readonly TranslationDirection[];
  /** 모델을 받을지 묻고 받는다. 껍데기가 크기를 말하고, 진행 창과 취소도 껍데기의 것이다. */
  requestModels: (direction: TranslationDirection) => Promise<{ ok: boolean; message: string | null }>;
  /** 번역본을 새 문서로 — 껍데기가 새 창을 띄운다. */
  openAsNewDocument: (text: string, suggestedName: string | null) => void;
  /** 한 문장 + 다음에 할 일. 껍데기가 알림창으로 띄운다. */
  alert: (message: string, recovery: string | null) => void;
  /** 잠깐 뜨는 알림. */
  say: (text: string, isError?: boolean) => void;
  /** 지금 문서의 경로 — 번역본의 이름을 제안하는 데 쓴다. */
  documentPath: () => string | null;
  /** 두 방향 가운데 고르기(명령 팔레트와 같은 고르는 칸). */
  pickDirection: (choices: { label: string; direction: TranslationDirection }[],
    onPick: (direction: TranslationDirection) => void) => void;
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id}이 index.html에 없다`);
  return found as T;
}

/** 번역 중에 뜨는 작은 창 — 무엇을 어느 방향으로 옮기는지, 어디까지 왔는지, 취소. */
class ProgressPanel {
  private readonly root = element<HTMLDivElement>("translating");
  private readonly label = this.root.querySelector<HTMLElement>(".translating-text")!;
  private readonly bar = this.root.querySelector<HTMLProgressElement>("progress")!;
  private readonly stop = this.root.querySelector<HTMLButtonElement>("button")!;
  private onCancel: (() => void) | null = null;

  constructor() {
    this.stop.addEventListener("click", () => this.onCancel?.());
  }

  show(direction: TranslationDirection, onCancel: () => void): void {
    this.onCancel = onCancel;
    this.label.textContent = `번역 중… (${directionLabel(direction)})`;
    this.bar.value = 0;
    this.root.hidden = false;
  }

  advance(progress: TranslationProgress): void {
    this.bar.value = progressFraction(progress);
  }

  hide(): void {
    this.onCancel = null;
    this.root.hidden = true;
  }

  /** 확인 실행이 본다. */
  get report(): { shown: boolean; text: string; fraction: number } {
    return { shown: !this.root.hidden, text: this.label.textContent ?? "", fraction: this.bar.value };
  }
}

export class TranslationFlow {
  private readonly engine = new BergamotEngine();
  private readonly panel = new ProgressPanel();
  private readonly view: EditorView;
  private readonly host: TranslationHost;
  private running = false;

  constructor(view: EditorView, host: TranslationHost) {
    this.view = view;
    this.host = host;
  }

  get busy(): boolean {
    return this.running;
  }

  get report(): { shown: boolean; text: string; fraction: number } {
    return this.panel.report;
  }

  dispose(): void {
    this.engine.dispose();
  }

  /** `번역 언어 선택…` — 두 방향 가운데 고르고 바로 번역한다. */
  chooseAndRun(): void {
    if (this.guardBusy()) return;
    const choices = modelDirections.map((model) => {
      const direction: TranslationDirection = { source: model.source, target: model.target };
      return { label: directionLabel(direction), direction };
    });
    this.host.pickDirection(choices, (direction) => void this.run(direction));
  }

  /** `번역` — 글에서 짐작한 방향으로 바로. */
  async run(requested?: TranslationDirection): Promise<void> {
    if (this.guardBusy()) return;
    const scope = this.scope();
    const measured = preflight(scope.text, {
      ...(requested ? { direction: requested } : {}),
      available: (direction) => availabilityOf(direction, this.host.readyDirections()),
    });

    if (measured.state === "needsModel") {
      // 받기는 껍데기가 묻는다(크기를 말하고, 진행 창과 취소도 그쪽이다). 받고 나면 그 방향으로 이어 간다.
      const asked = await this.host.requestModels(measured.direction);
      if (!asked.ok) {
        if (asked.message !== null) this.host.alert(asked.message, null);
        return;
      }
      await this.run(measured.direction);
      return;
    }
    if (measured.state !== "ready") {
      const failure = failureFor(measured.state, measured.direction);
      this.host.alert(failure.message, failure.recovery);
      return;
    }

    const controller = new AbortController();
    this.running = true;
    this.view.dispatch({ effects: reconfigureBusy(true) });
    this.panel.show(measured.direction, () => controller.abort());
    const started = performance.now();
    try {
      const translator = await this.engine.translator(measured.direction);
      const result = await translateWithPlan(measured, {
        translate: translator,
        onProgress: (progress) => this.panel.advance(progress),
        signal: controller.signal,
      });
      this.finish();
      this.apply(scope, result.text, measured.direction, Math.round(performance.now() - started));
    } catch (error) {
      this.finish();
      if (controller.signal.aborted) {
        this.host.say("번역을 멈췄습니다");
        return;
      }
      if (error instanceof TranslationFailure) {
        this.host.alert(error.message, error.recovery);
        return;
      }
      this.host.alert("번역하지 못했습니다.", error instanceof Error ? error.message : String(error));
    }
  }

  private finish(): void {
    this.panel.hide();
    this.running = false;
    this.view.dispatch({ effects: reconfigureBusy(false) });
  }

  private guardBusy(): boolean {
    if (!this.running) return false;
    this.host.say("번역 중입니다");
    return true;
  }

  /**
   * 무엇을 옮기는가 — 고른 글이 있으면 그 범위, 없으면 문서 전체. 범위는 **지금** 잡는다(번역이 끝난 뒤의 선택이 아니라).
   */
  private scope(): { from: number; to: number; whole: boolean; text: string } {
    const range = this.view.state.selection.main;
    if (!range.empty) {
      return { from: range.from, to: range.to, whole: false, text: this.view.state.sliceDoc(range.from, range.to) };
    }
    return { from: 0, to: this.view.state.doc.length, whole: true, text: this.view.state.sliceDoc() };
  }

  private apply(scope: { from: number; to: number; whole: boolean }, text: string,
    direction: TranslationDirection, elapsedMs: number): void {
    const seconds = (elapsedMs / 1000).toFixed(1);
    if (scope.whole) {
      // 문서 전체는 **새 문서**로 — 원본을 덮지 않는다. 이름은 `foo.md` → `foo.en.md`.
      this.host.openAsNewDocument(text, translatedFileName(this.host.documentPath(), direction));
      this.host.say(`번역했습니다 — ${directionLabel(direction)} · ${seconds}초. 새 창에 열었습니다`);
      return;
    }
    // 고른 글은 그 자리에 — 실행 취소 한 번으로 돌아간다(바꾸기 하나로 넣는다).
    this.view.dispatch({
      changes: { from: scope.from, to: scope.to, insert: text },
      selection: EditorSelection.range(scope.from, scope.from + text.length),
      scrollIntoView: true,
      userEvent: "input.translate",
    });
    this.view.focus();
    this.host.say(`번역했습니다 — ${directionLabel(direction)} · ${seconds}초`);
  }
}

/** 미리 잰 결과를 사람이 읽는 말로. `needsModel`은 여기 오지 않는다(받기를 먼저 묻는다). */
function failureFor(state: "nothingToTranslate" | "sameLanguage" | "needsModel" | "unsupported",
  direction: TranslationDirection): TranslationFailure {
  switch (state) {
    case "nothingToTranslate": return TranslationFailure.nothingToTranslate();
    case "sameLanguage": return TranslationFailure.sameLanguage(direction);
    case "unsupported": return TranslationFailure.unsupported(direction);
    case "needsModel": return TranslationFailure.modelMissing(direction);
  }
}
