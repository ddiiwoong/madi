// 브라우저 쪽 붙이기 — `Platform`의 실제 구현과 편집기가 보는 `window.chrome.webview`.
//
// 편집기는 WebView2 안에 있다고 믿고 산다(`windows/editor/src/bridge.ts`). 여기서 같은 모양의 다리를 놓아 주면 편집기는
// 고칠 것이 없다: `postMessage`로 온 것을 껍데기에 넘기고, 껍데기가 보내는 것을 `message` 이벤트로 돌려준다.

import type { EditorMessage, HostMessage } from "../../windows/editor/src/bridge.ts";
import type { Platform } from "./host.ts";
import * as files from "./files.ts";
import { holdUntilReady } from "./ready.ts";

export interface Bridge {
  /** 껍데기 → 편집기. */
  send(message: HostMessage): void;
}

export function installBridge(
  receive: (message: EditorMessage) => void,
  dropped: (id: number, files: File[]) => void,
): Bridge {
  const listeners = new Set<(event: MessageEvent) => void>();
  const outbox = holdUntilReady<HostMessage>((message) => {
    // 편집기의 리스너가 하나이지만, 부르는 중에 늘어나도 안전하게 복사본으로 돈다.
    for (const listener of [...listeners]) listener(new MessageEvent("message", { data: message }));
  });
  window.chrome = {
    webview: {
      postMessage(message: unknown) {
        const received = message as EditorMessage;
        if (received.type === "ready") outbox.ready();
        receive(received);
      },
      // 끌어다 놓은 파일 — WebView2는 경로를 주지만 브라우저는 `File`을 준다. 바이트는 여기서 읽는다.
      postMessageWithAdditionalObjects(message: unknown, objects: ArrayLike<unknown>) {
        const { id } = message as { id: number };
        dropped(id, Array.from(objects as ArrayLike<File>));
      },
      addEventListener(_type: "message", listener: (event: MessageEvent) => void) {
        listeners.add(listener);
      },
    },
  };
  return {
    send: (message) => outbox.send(message),
  };
}

const settingsKey = "madi.settings";

export interface BrowserPlatform extends Platform {
  /** 고친 것이 있는가 — 창을 닫을 때 묻는 쪽에서 읽는다. */
  dirty(): boolean;
}

export function browserPlatform(): BrowserPlatform {
  let dirty = false;
  return {
    pickOpen: () => files.pickOpen(),
    pickSave: (suggestedName, bytes) => files.pickSave(suggestedName, bytes),
    write: (key, bytes) => files.write(key, bytes),
    read: (key) => files.read(key),
    recents: () => files.recents(),
    localFonts: () => files.localFonts(),
    copyText: (text) => navigator.clipboard.writeText(text),
    openUrl(url) {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    print() {
      // 인쇄 창은 동기로 열리고 닫힐 때까지 돌아오지 않는다 — 편집기는 그동안 '내보내는 중' 화면이다.
      window.print();
      return Promise.resolve();
    },
    readSettings() {
      let stored: unknown = {};
      try {
        stored = JSON.parse(localStorage.getItem(settingsKey) ?? "{}");
      } catch {
        // 망가진 값 — 기본값으로 간다(편집기가 `normalizeSettings`로 채운다).
      }
      // 크롬북판은 메뉴 막대를 늘 보인다 — 편집기는 이 값이 켜져 있어야 Alt · Alt+글자를 껍데기에 알린다.
      return { ...(typeof stored === "object" && stored !== null ? stored : {}), showsMenuBar: true };
    },
    writeSettings(settings) {
      try {
        localStorage.setItem(settingsKey, JSON.stringify(settings));
      } catch {
        // 저장 공간이 막혔다 — 이 창에서는 설정이 그대로 돌고, 다음에 켜면 기본값이다.
      }
    },
    setTitle(title) {
      document.title = `${title} — 마디`;
    },
    setDirty(value) {
      dirty = value;
    },
    dirty: () => dirty,
    openWindow(query) {
      // 같은 출처의 창이라 `noopener`를 쓰지 않는다 — 쓰면 열렸는지 알 수 없다.
      const url = new URL(window.location.pathname + query, window.location.href);
      return window.open(url.href, "_blank", "popup,width=1100,height=800") !== null;
    },
    updateNotice() {
      return window.location.protocol === "chrome-extension:"
        ? {
            message: "직접 설치한 판은 스스로 새 판을 받지 않습니다.",
            recovery: "폴더를 새 묶음으로 바꾼 뒤 확장 프로그램 화면에서 새로고침합니다.",
          }
        : { message: "설치한 웹 앱은 스스로 새 판을 받습니다.", recovery: "창을 닫았다 열면 새 판으로 뜹니다." };
    },
    notify(message, recovery) {
      // 껍데기의 알림창 자리 — 브라우저에는 그 창이 없으므로 편집기의 토스트로 되돌려 보낸다.
      const text = recovery === null ? message : `${message} ${recovery}`;
      notice(text);
    },
    close() {
      // 스크립트가 연 창이 아니면 브라우저가 거절한다 — 거절은 조용하므로 잠시 뒤에 확인해서 알린다.
      window.close();
      window.setTimeout(() => {
        if (!window.closed) notice("이 창은 브라우저가 닫게 해 주지 않습니다. Ctrl+W로 닫습니다.");
      }, 300);
      return true;
    },
  };
}

/** 알림 — 편집기의 토스트를 쓴다(`#toast`). 껍데기가 만든 DOM이 아니라 편집기의 것이라 모양이 한 판이다. */
function notice(text: string): void {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = text;
  toast.hidden = false;
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 6000);
}

let noticeTimer: number | undefined;
