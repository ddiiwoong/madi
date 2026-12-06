// 사람이 보는 번역 — `번역`(Ctrl+Shift+T), `번역 언어 선택…`(Ctrl+Alt+Shift+T), `원문·번역 나란히 보기`(Ctrl+Alt+T).
// 흐름은 macOS판 `docs/features.md`의 '## Apple 번역 ⌘⇧T' 절과 같다:
//
// 1. 고른 글이 있으면 **그 자리를 바꾼다**(실행 취소 한 번으로 돌아간다). 없으면 번역본을 **원문 창 바로 옆의 새 창 ·
//    새 파일**로 연다 — macOS판은 한 창을 좌우로 나누지만 Windows판은 창 하나가 문서 하나다.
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
import { sourceChangedSince } from "./sidebyside.ts";

export interface TranslationHost {
  /** 모델이 받아져 있는 방향들 — 껍데기가 켤 때와 받은 뒤에 알려 준다. */
  readyDirections: () => readonly TranslationDirection[];
  /** 모델을 받을지 묻고 받는다. 껍데기가 크기를 말하고, 진행 창과 취소도 껍데기의 것이다. */
  requestModels: (direction: TranslationDirection) => Promise<{ ok: boolean; message: string | null }>;
  /**
   * 번역본을 **원문 창 바로 옆의 새 창 · 새 파일로** — 껍데기가 두 창을 모니터의 왼쪽 · 오른쪽 절반에 놓고 짝을 맺는다
   * (`MainWindow.SideBySide.cs`). `sourceBody`는 이 번역이 받은 원문이다 — 원문이 그 뒤에 바뀌면 번역본 창에 띠가 뜬다.
   */
  openSideBySide: (text: string, suggestedName: string | null, direction: TranslationDirection,
    sourceBody: string) => void;
  /** 이 창에 나란히 보기가 이미 열려 있는가(껍데기가 알려 준 역할). */
  sideBySideIsOpen: () => boolean;
  /** 열려 있는 번역본 창을 앞으로 — `번역`을 다시 불렀을 때(다시 번역하지 않는다). */
  bringTranslationForward: () => void;
  /** 나란히 보기를 끝낸다 — 껍데기가 번역본 창을 닫고 원문 창을 원래 자리로 돌린다. */
  closeSideBySide: () => void;
  /** 다시 번역한 글을 번역본 창에 — 한 번의 바꾸기로 넣는다(실행 취소 한 번으로 돌아간다). */
  replaceTranslation: (text: string, direction: TranslationDirection, sourceBody: string) => void;
  /** 원문이 번역한 뒤에 바뀌었는가 — 번역본 창의 띠를 켜고 끈다. */
  reportSourceChanged: (changed: boolean) => void;
  /**
   * 저장할 때 제안하는 이름 — 저장한 적 있으면 그 파일 이름, 없으면 첫 제목에서 지은 `….md`다('다른 이름으로 저장'이 쓰는
   * 그 값 그대로). 저장한 적 없는 원문의 번역본 이름을 여기서 짓는다 — 확장자가 있어야 `…​.en.md`가 된다.
   */
  documentName: () => string;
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

  /**
   * 이 창이 번역본 창의 원문일 때, 마지막 번역이 받은 원문과 그 방향. 원문이 이것과 다르면 번역본이 낡은 것이다
   * (macOS판 `SideBySideTranslation.translatedFromBody`와 같은 자리).
   */
  private sideBySide: { direction: TranslationDirection; sourceBody: string } | null = null;

  /**
   * `원문·번역 나란히 보기`(Ctrl+Alt+T) — 켜고 끄는 하나의 명령이다.
   *
   * 이미 열려 있으면 끝낸다(껍데기가 번역본 창을 닫고 원문 창을 원래 자리로 돌린다). 열려 있지 않으면 **문서 전체**를 옮겨
   * 옆 창으로 연다 — 고른 글이 있어도 문서 전체다(나란히 보기는 문서 둘을 나란히 두는 것이다).
   */
  toggleSideBySide(): void {
    if (this.host.sideBySideIsOpen()) {
      this.host.closeSideBySide();
      return;
    }
    void this.run(undefined, { whole: true });
  }

  /** 원문이 바뀌었다 — 번역본 창의 띠를 맞춘다(되돌려 같아지면 띠도 사라진다). */
  sourceTextDidChange(): void {
    if (this.sideBySide === null) return;
    this.host.reportSourceChanged(sourceChangedSince(this.view.state.doc.toString(), this.sideBySide.sourceBody));
  }

  /** 나란히 보기가 끝났다 — 껍데기가 알려 준다. 기억한 원문을 버린다. */
  sideBySideEnded(): void {
    this.sideBySide = null;
  }

  /**
   * 번역본 창의 띠에서 `다시 번역` — 이 창(원문)이 옮긴다. 바뀐 문단만 번역기에 간다(`core/translation/cache.ts`).
   *
   * 번역본을 사람이 고쳤는지는 **번역본 창의 껍데기가** 묻는다(그 창의 문서이고, 묻는 창도 그 창이어야 한다). 여기 오면
   * 이미 물어 본 뒤다.
   */
  async retranslate(): Promise<void> {
    if (this.sideBySide === null) {
      this.host.say("나란히 보기가 열려 있지 않습니다", true);
      return;
    }
    await this.run(this.sideBySide.direction, { whole: true, retranslate: true });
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

  /**
   * `번역` — 글에서 짐작한 방향으로 바로.
   *
   * `whole`이면 고른 글을 보지 않고 문서 전체다(나란히 보기 · 다시 번역). `retranslate`면 이미 열린 번역본 창의 글을
   * 바꾼다(새 창을 또 띄우지 않는다).
   */
  async run(requested?: TranslationDirection,
    options: { whole?: boolean; retranslate?: boolean } = {}): Promise<void> {
    if (this.guardBusy()) return;
    // 문서 전체를 다시 옮기라는 것이 아니면, 이미 열린 번역본 창을 앞으로 — 같은 문서를 두 번 옮기지 않는다.
    if (options.retranslate !== true && this.host.sideBySideIsOpen()) {
      const range = this.view.state.selection.main;
      if (range.empty) {
        this.host.bringTranslationForward();
        return;
      }
    }
    const scope = options.whole === true
      ? { from: 0, to: this.view.state.doc.length, whole: true, text: this.view.state.sliceDoc() }
      : this.scope();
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
      await this.run(measured.direction, options);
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
      this.apply(scope, result.text, measured.direction, Math.round(performance.now() - started),
        options.retranslate === true);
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

  private apply(scope: { from: number; to: number; whole: boolean; text: string }, text: string,
    direction: TranslationDirection, elapsedMs: number, retranslate: boolean): void {
    const seconds = (elapsedMs / 1000).toFixed(1);
    if (scope.whole) {
      // 문서 전체는 **원문 창 옆의 새 창 · 새 파일**로 — 원본을 덮지 않는다. 이름은 `foo.md` → `foo.en.md`이고, 저장한
      // 적 없는 원문이면 제목 막대의 이름에서 짓는다(`제목 없음` → `제목 없음.en.md`).
      this.sideBySide = { direction, sourceBody: scope.text };
      const name = translatedFileName(this.host.documentPath() ?? this.host.documentName(), direction);
      if (retranslate) this.host.replaceTranslation(text, direction, scope.text);
      else this.host.openSideBySide(text, name, direction, scope.text);
      this.host.reportSourceChanged(false);
      this.host.say(`번역했습니다 — ${directionLabel(direction)} · ${seconds}초. 원문 옆에 열었습니다`);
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
