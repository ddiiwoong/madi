// 크롬북판의 시작점. 편집기(main.js)보다 **먼저** 돈다 — `index.html`이 이것을 고전 스크립트로, 편집기를 모듈로 싣기
// 때문이다(모듈은 미뤄진다). 순서가 뒤집히면 편집기가 `window.chrome.webview`를 못 보고 호스트 없는 개발 화면으로 뜬다.

import { createHost } from "./host.ts";
import { browserPlatform, installBridge } from "./platform.ts";
import { fileFromHandle, supported } from "./files.ts";
import { isDocumentKey } from "./keys.ts";
import { watchLaunches, type LaunchQueue } from "./launch.ts";
import { installMenuBar } from "./menu.ts";
import { parseMadiUrl } from "./url.ts";

const platform = browserPlatform();
const menuBar = installMenuBar(platform.readSettings(), (command, arg) => host.run(command, arg));
/**
 * '따라 보기'(`.log`)는 읽기 전용이라 글이 초점을 받지 못하고, 그러면 편집기의 단축키가 하나도 듣지 않는다(`Ctrl+O`도,
 * 끄는 `Ctrl+Alt+L`도). 초점을 받을 수 있게만 해 둔다 — 여전히 고칠 수는 없다.
 */
function keepShortcuts(follow: boolean): void {
  const content = document.querySelector<HTMLElement>(".cm-content");
  if (!content) return;
  if (!follow) {
    content.removeAttribute("tabindex");
    return;
  }
  content.tabIndex = 0;
  if (document.activeElement === document.body) content.focus({ preventScroll: true });
}

const bridge = installBridge(
  (message) => {
    if (message.type === "state") keepShortcuts(message.follow);
    menuBar.observe(message);
    host.handle(message);
  },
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
  return watchLaunches(
    (window as unknown as { launchQueue?: LaunchQueue }).launchQueue,
    fileFromHandle,
    (file) => {
      if (platform.dirty()) {
        platform.notify("저장하지 않고 고친 것이 있어 열지 않았습니다.", "저장한 뒤에 다시 여십시오.");
      } else {
        host.openFile(file);
      }
    },
    (error) => platform.notify(`열지 못했습니다: ${error instanceof Error ? error.message : String(error)}`, null),
  );
}

/** 다른 창이 '이 문서를 새 창에서 열어라'고 한 것(`?open=<열쇠>`). */
async function requestedFile(): Promise<{ key: string; name: string; bytes: Uint8Array } | null> {
  const key = new URLSearchParams(window.location.search).get("open");
  if (!isDocumentKey(key)) return null;
  try {
    return await platform.read(key) as { key: string; name: string; bytes: Uint8Array };
  } catch (error) {
    platform.notify(`열지 못했습니다: ${error instanceof Error ? error.message : String(error)}`, null);
    return null;
  }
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
  await host.start((await launchedFile()) ?? (await requestedFile()));

  const link = new URLSearchParams(window.location.search).get("madi");
  if (link !== null) applyLink(link);

  // 고친 것이 있으면 창을 닫을 때 브라우저가 묻게 한다 — 껍데기의 '저장하시겠습니까'에 해당한다.
  window.addEventListener("beforeunload", (event) => {
    if (!platform.dirty()) return;
    event.preventDefault();
  });

  // 오프라인으로도 뜨게(설치한 앱은 네트워크 없이 열려야 한다). 실패해도 앱은 그대로 돈다.
  // 확장 프로그램으로 설치한 판은 파일이 이미 기기에 있다 — 등록할 것이 없다.
  if (window.location.protocol !== "chrome-extension:" && "serviceWorker" in navigator) {
    void navigator.serviceWorker.register("sw.js").catch(() => undefined);
  }
}

void boot();
