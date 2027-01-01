// 크롬북판의 시작점. 편집기(main.js)보다 **먼저** 돈다 — `index.html`이 이것을 고전 스크립트로, 편집기를 모듈로 싣기
// 때문이다(모듈은 미뤄진다). 순서가 뒤집히면 편집기가 `window.chrome.webview`를 못 보고 호스트 없는 개발 화면으로 뜬다.

import { createHost } from "./host.ts";
import { browserPlatform, installBridge } from "./platform.ts";
import { fileFromHandle, supported } from "./files.ts";
import { parseMadiUrl } from "./url.ts";

interface LaunchParams {
  files: FileSystemFileHandle[];
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

const platform = browserPlatform();
const bridge = installBridge(
  (message) => host.handle(message),
  (id, dropped) => void droppedFiles(id, dropped),
);
const host = createHost(platform, (message) => bridge.send(message));

/** 문서로 여는 확장자 — 그림이 아닌 것. 편집기의 `core/kind.ts`와 같은 범위다. */
const documentNames = /\.(md|markdown|mdown|mkd|txt|log)$/i;

async function droppedFiles(id: number, dropped: File[]): Promise<void> {
  const document = dropped.find((file) => documentNames.test(file.name));
  if (document) {
    if (platform.dirty()) {
      platform.notify("저장하지 않고 고친 것이 있어 열지 않았습니다.", "저장한 뒤에 다시 놓으십시오.");
    } else {
      host.openFile({ key: null, name: document.name, bytes: new Uint8Array(await document.arrayBuffer()) });
    }
    // 넣을 줄은 없다 — 문서로 열었다(그림이 아니다).
    bridge.send({ type: "images", id, ok: true, lines: [] });
    return;
  }
  bridge.send({
    type: "images",
    id,
    ok: false,
    message: "크롬북판은 아직 그림을 문서 옆에 두지 못합니다(폴더 권한이 필요합니다).",
  });
}

/** 파일 앱에서 연 파일(파일 연결) — 창이 뜨기 전에 큐에 들어와 있을 수 있어 가장 먼저 건다. */
function launchedFile(): Promise<{ key: string; name: string; bytes: Uint8Array } | null> {
  const queue = (window as unknown as { launchQueue?: LaunchQueue }).launchQueue;
  if (!queue) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    queue.setConsumer((params) => {
      const [handle] = params.files;
      if (!handle || settled) return;
      settled = true;
      void fileFromHandle(handle)
        .then(resolve)
        .catch(() => resolve(null));
    });
    // 큐가 비어 있으면 소비자는 불리지 않는다 — 기다리지 않고 빈 문서로 간다.
    window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, 150);
  });
}

function applyLink(raw: string): void {
  for (const action of parseMadiUrl(raw)) {
    switch (action.kind) {
      case "compose":
        bridge.send({ type: "compose", text: action.text, name: action.title ?? undefined });
        break;
      case "run":
        host.run(action.command, action.arg);
        break;
      case "unsupported":
        platform.notify(action.reason, null);
        break;
    }
  }
}

async function boot(): Promise<void> {
  if (!supported) {
    platform.notify(
      "이 브라우저는 파일 열기 · 저장을 지원하지 않습니다.",
      "Chrome 또는 Edge에서 엽니다(ChromeOS의 Chrome은 됩니다).",
    );
  }
  await host.start(await launchedFile());

  const link = new URLSearchParams(window.location.search).get("madi");
  if (link !== null) applyLink(link);

  // 고친 것이 있으면 창을 닫을 때 브라우저가 묻게 한다 — 껍데기의 '저장하시겠습니까'에 해당한다.
  window.addEventListener("beforeunload", (event) => {
    if (!platform.dirty()) return;
    event.preventDefault();
  });

  // 오프라인으로도 뜨게(설치한 앱은 네트워크 없이 열려야 한다). 실패해도 앱은 그대로 돈다.
  if ("serviceWorker" in navigator) {
    void navigator.serviceWorker.register("sw.js").catch(() => undefined);
  }
}

void boot();
