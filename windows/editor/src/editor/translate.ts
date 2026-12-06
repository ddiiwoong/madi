// 번역 엔진 — Bergamot 일꾼을 띄우고 `Translate` 하나로 감싼다. 규칙(무엇을 넘길지 · 자리표 · 다시 번역)은 전부
// `core/translation/`에 있고, 이 파일은 **일꾼과 모델 주소만** 안다.
//
// 일꾼은 처음 번역할 때 띄우고 그대로 둔다(wasm 싣기가 CI에서 28ms, 모델 싣기가 방향마다 0.1초였다 — 다시 띄울 이유가 없다).
// 모델 파일은 껍데기가 받아 둔 폴더에서 일꾼이 직접 읽는다(`bergamot/worker.js`의 머리글에 그 까닭이 있다).

import type { Translate } from "../core/translation/engine.ts";
import { modelDirection, modelUrls } from "../core/translation/models.ts";
import { directionLabel, type TranslationDirection } from "../core/translation/direction.ts";

/** 일꾼이 한 번에 쓸 번역 캐시 크기(조각 수) — 0이면 엔진의 캐시를 쓰지 않는다. 우리는 `TranslationCache`로 캐시한다. */
const workerCacheSize = 0;

/** 일꾼 한 호출의 시간 상한. 긴 조각도 800자이고 CI에서 초당 1,600자였다 — 2분이면 멈춘 것이다. */
const callTimeoutMs = 120_000;

interface WorkerCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 일꾼 하나. 창마다 하나다.
 *
 * 일꾼이 터지면(wasm을 싣지 못함 · 모델 파일이 깨짐) 기다리던 호출을 모두 깨우고 일꾼을 버린다 — 다음 번역이 새로 띄운다.
 * 반쯤 죽은 일꾼을 들고 있으면 그 뒤의 모든 번역이 조용히 멈춘다.
 */
export class BergamotEngine {
  private worker: Worker | null = null;
  private starting: Promise<void> | null = null;
  private readonly calls = new Map<number, WorkerCall>();
  private readonly loaded = new Set<string>();
  private serial = 0;

  /** 이 방향으로 옮기는 번역기. 모델이 그 폴더에 있어야 한다(없으면 일꾼의 fetch가 404로 실패한다). */
  async translator(direction: TranslationDirection): Promise<Translate> {
    const model = modelDirection(direction);
    if (model === null) throw new Error(`${directionLabel(direction)} 모델이 마디에 없습니다`);
    // 어느 단계에서 틀어졌는지 말한다 — 엔진 싣기(wasm)와 모델 싣기는 고치는 길이 다르다.
    await label("번역 엔진을 싣지 못했습니다", () => this.start());
    const key = `${direction.source}-${direction.target}`;
    if (!this.loaded.has(key)) {
      await label("번역 모델을 싣지 못했습니다", () =>
        this.call("loadFromUrls", { from: direction.source, to: direction.target }, modelUrls(model)));
      this.loaded.add(key);
    }
    return async (text) => {
      // 엔진은 글 묶음을 받지만 한 번에 하나만 넘긴다 — 진행과 취소가 조각 하나 단위로 움직여야 한다.
      const replies = await this.call("translate", {
        models: [{ from: direction.source, to: direction.target }],
        texts: [{ text, html: false }],
      }) as { target: { text: string } }[];
      return replies[0]?.target.text ?? "";
    };
  }

  /** 창을 닫을 때. 일꾼은 제 프로세스의 메모리(모델 70MB)를 들고 있다. */
  dispose(): void {
    this.failAll(new Error("번역을 멈췄습니다"));
    this.worker?.terminate();
    this.worker = null;
    this.starting = null;
    this.loaded.clear();
  }

  private start(): Promise<void> {
    if (this.worker !== null) return Promise.resolve();
    this.starting ??= new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker("/bergamot/worker.js");
      } catch (error) {
        this.starting = null;
        reject(asError(error));
        return;
      }
      worker.addEventListener("message", (event: MessageEvent) => this.receive(event.data));
      worker.addEventListener("error", (event: ErrorEvent) => {
        const error = new Error(`번역 엔진을 싣지 못했습니다: ${event.message}`);
        this.failAll(error);
        this.worker = null;
        this.starting = null;
        this.loaded.clear();
        reject(error);
      });
      this.worker = worker;
      this.call("initialize", { cacheSize: workerCacheSize })
        .then(() => resolve())
        .catch((error: unknown) => {
          this.starting = null;
          reject(asError(error));
        });
    });
    return this.starting;
  }

  private call(name: string, ...args: unknown[]): Promise<unknown> {
    const worker = this.worker;
    if (worker === null) return Promise.reject(new Error("번역 엔진이 떠 있지 않습니다"));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(new Error(`번역 엔진이 ${Math.round(callTimeoutMs / 1000)}초 안에 답하지 않았습니다 (${name})`));
      }, callTimeoutMs);
      this.calls.set(id, { resolve, reject, timer });
      worker.postMessage({ id, name, args });
    });
  }

  private receive(data: { id?: number; result?: unknown; error?: { name?: string; message?: string } }): void {
    if (typeof data?.id !== "number") return;
    const call = this.calls.get(data.id);
    if (!call) return;
    this.calls.delete(data.id);
    clearTimeout(call.timer);
    if (data.error) {
      const error = new Error(data.error.message ?? "번역 엔진이 실패했습니다");
      error.name = data.error.name ?? "Error";
      call.reject(error);
      return;
    }
    call.resolve(data.result);
  }

  private failAll(error: Error): void {
    for (const call of this.calls.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    this.calls.clear();
  }
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

/** 어느 단계에서 틀어졌는지를 오류 앞에 붙인다. */
async function label<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new Error(`${what}: ${asError(error).message}`);
  }
}
