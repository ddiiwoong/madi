// 크롬북(ChromeOS) 껍데기 — Windows의 WPF 껍데기(`windows/Madi.Windows`)가 하던 일을 브라우저 API로 한다.
//
// 편집기는 한 줄도 고치지 않는다. 편집기가 보는 호스트는 `window.chrome.webview`뿐이고(`windows/editor/src/bridge.ts`),
// `src/platform.ts`가 그것을 브라우저에 만들어 준다. 그래서 규약이 어긋나면 **형 검사에서** 잡힌다 — 아래 import가
// 편집기의 실제 타입을 그대로 쓴다.
//
// 여기에는 브라우저 API가 직접 나오지 않는다(주입받는 `Platform`뿐) — 그래야 Node에서 시험할 수 있다.

import type { EditorMessage, HostMessage } from "../../windows/editor/src/bridge.ts";
import { base64ToBytes, bytesToBase64 } from "./bytes.ts";
import { isDocumentKey } from "./keys.ts";

export interface HostFile {
  /** 저장할 자리를 아는 문서의 열쇠(`keys.ts`). 저장한 적 없는 문서는 null. */
  key: string | null;
  name: string;
  bytes: Uint8Array;
}

/** 껍데기가 바깥 세상에 닿는 모든 길. 시험은 이 자리에 가짜를 넣는다. */
export interface Platform {
  /** 열기 창. 사람이 취소하면 빈 배열. */
  pickOpen(): Promise<HostFile[]>;
  /** 다른 이름으로 저장. 취소하면 null. */
  pickSave(suggestedName: string, bytes: Uint8Array): Promise<HostFile | null>;
  /** 아는 자리에 쓴다. */
  write(key: string, bytes: Uint8Array): Promise<void>;
  /** 그 자리에서 다시 읽는다. */
  read(key: string): Promise<HostFile>;
  /** 빠른 열기의 후보 — 최근에 연 파일. */
  recents(): Promise<{ path: string; name: string; detail: string }[]>;
  /** 이 기기의 글꼴 이름. 권한이 없거나 API가 없으면 빈 배열. */
  localFonts(): Promise<string[]>;
  copyText(text: string): Promise<void>;
  openUrl(url: string): void;
  /** 인쇄 창(ChromeOS에서는 여기서 'PDF로 저장'을 고른다). */
  print(): Promise<void>;
  readSettings(): unknown;
  writeSettings(settings: unknown): void;
  setTitle(title: string): void;
  /** 고친 것이 있는가 — 창을 닫을 때 묻게. */
  setDirty(dirty: boolean): void;
  /** 한 문장 + 다음에 할 일. */
  notify(message: string, recovery: string | null): void;
  /** 창 닫기. 브라우저가 거절할 수 있다(스크립트가 연 창이 아니면) — 그러면 false. */
  close(): boolean;
  /** 새 창 — `query`는 `""`(빈 문서)나 `?open=<열쇠>`. 못 열었으면 false. */
  openWindow(query: string): boolean;
  /** '업데이트 확인'에 할 말 — 새 판이 오는 길이 설치 방식마다 다르다. */
  updateNotice(): { message: string; recovery: string };
}

export interface Host {
  /** 편집기가 보낸 것. */
  handle(message: EditorMessage): void;
  /** 켤 때 — 설정을 먼저, 그다음 문서(없으면 빈 문서). */
  start(file: HostFile | null): Promise<void>;
  /** 이 문서를 편집기에 연다(파일 연결 · 끌어다 놓기 · 열기 창). */
  openFile(file: HostFile, reason?: "open" | "reload"): void;
  /** 메뉴 · 단축키에서 편집기의 명령을 부른다(`run`). */
  run(command: string, arg?: string): void;
}

const emptyDocument: HostFile = { key: null, name: "제목 없음.md", bytes: new Uint8Array() };

export function createHost(platform: Platform, send: (message: HostMessage) => void): Host {
  let current: { key: string | null; name: string } = { key: null, name: emptyDocument.name };
  /** PDF 내보내기 — 편집기가 `outputReady`로 답하면 인쇄하고 `output end`로 되돌린다. */
  let printing = false;
  let outputId = 0;

  /** 저장하지 않고 고친 것이 있는가 — 편집기의 `state`가 알려 준다. */
  let dirty = false;

  /** 다른 문서를 보인다. 편집기는 `open`을 받으면 묻지 않고 갈아 끼우므로, 고친 것이 있으면 여기서 새 창으로 보낸다. */
  function present(file: HostFile): void {
    if (!dirty) {
      openFile(file);
      return;
    }
    if (file.key !== null && platform.openWindow(`?open=${encodeURIComponent(file.key)}`)) return;
    platform.notify("저장하지 않고 고친 것이 있어 열지 않았습니다.", "저장한 뒤에 다시 여십시오.");
  }

  function openFile(file: HostFile, reason: "open" | "reload" = "open"): void {
    dirty = false;
    current = { key: file.key, name: file.name };
    platform.setTitle(file.name);
    send({ type: "open", path: file.key, name: file.name, bytes: bytesToBase64(file.bytes), reason });
  }

  function fail(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  /** 앞선 쓰기 — 브라우저는 늦게 닫힌 쓰기가 남으므로, 겹쳐 쓰면 옛 내용이 새 내용을 덮는다. */
  let writing: Promise<unknown> = Promise.resolve();

  async function doSave(bytes: Uint8Array, autosave: boolean): Promise<void> {
    const target = current;
    const { key } = target;
    if (key === null) return; // 편집기가 경로 없는 문서에서는 `saveAs`를 보낸다 — 여기 오면 안 된다.
    const turn = writing.then(() => platform.write(key, bytes));
    writing = turn.catch(() => undefined);
    try {
      await turn;
      // 쓰는 동안 다른 문서를 열었으면 답하지 않는다 — 편집기가 앞 문서의 저장을 새 문서의 것으로 읽는다.
      if (current.key === key) send({ type: "saved", path: key, name: target.name });
    } catch (error) {
      // 자동 저장의 실패도 알린다 — 조용히 삼키면 '저장됐다'고 읽히고, 권한이 풀린 핸들이 바로 그 경우다.
      send({ type: "saveFailed", message: autosave ? `자동 저장: ${fail(error)}` : fail(error) });
    }
  }

  async function doSaveAs(bytes: Uint8Array, suggestedName: string): Promise<void> {
    try {
      const picked = await platform.pickSave(suggestedName, bytes);
      if (picked === null || picked.key === null) {
        send({ type: "saveCancelled" });
        return;
      }
      current = { key: picked.key, name: picked.name };
      platform.setTitle(picked.name);
      send({ type: "saved", path: picked.key, name: picked.name });
    } catch (error) {
      send({ type: "saveFailed", message: fail(error) });
    }
  }

  async function doOpen(): Promise<void> {
    try {
      const files = await platform.pickOpen();
      const [first, ...rest] = files;
      if (!first) return; // 취소
      present(first);
      if (rest.length > 0) {
        platform.notify(
          `${rest.length}개는 열지 않았습니다. 한 창에 한 문서만 엽니다.`,
          "나머지는 다시 열기로 하나씩 엽니다.",
        );
      }
    } catch (error) {
      platform.notify(`열지 못했습니다: ${fail(error)}`, null);
    }
  }

  async function doReload(): Promise<void> {
    if (current.key === null) return;
    try {
      openFile(await platform.read(current.key), "reload");
    } catch (error) {
      platform.notify(`다시 읽지 못했습니다: ${fail(error)}`, "저장한 뒤에 다시 해 보십시오.");
    }
  }

  function handle(message: EditorMessage): void {
    switch (message.type) {
      case "save":
        void doSave(base64ToBytes(message.bytes), message.autosave);
        break;
      case "saveAs":
        void doSaveAs(base64ToBytes(message.bytes), message.suggestedName);
        break;
      case "reload":
        void doReload();
        break;
      case "command":
        switch (message.name) {
          case "new":
            if (!dirty) openFile(emptyDocument);
            else if (!platform.openWindow("")) {
              platform.notify("새 창을 열지 못했습니다.", "저장한 뒤에 다시 하십시오.");
            }
            break;
          case "open":
            void doOpen();
            break;
          case "close":
            if (!platform.close()) {
              platform.notify("이 창은 브라우저가 닫게 해 주지 않습니다.", "창 닫기 단추나 Ctrl+W로 닫습니다.");
            }
            break;
          case "exportPdf":
            if (printing) break;
            printing = true;
            outputId += 1;
            send({ type: "output", action: "begin", id: outputId });
            break;
          case "checkForUpdates": {
            const notice = platform.updateNotice();
            platform.notify(notice.message, notice.recovery);
            break;
          }
          case "menu":
            break; // 메뉴 막대는 껍데기(WPF)의 것이다 — 브라우저 창에는 없다.
        }
        break;
      case "outputReady":
        void platform
          .print()
          .catch((error: unknown) => platform.notify(`인쇄 창을 열지 못했습니다: ${fail(error)}`, null))
          .finally(() => {
            printing = false;
            send({ type: "output", action: "end" });
          });
        break;
      case "state":
        dirty = message.dirty;
        // 이름 옆의 작은 표시(Windows판의 제목 막대) — EUC-KR은 저장하면 UTF-8이 되므로 알려야 한다.
        platform.setTitle(`${message.dirty ? "• " : ""}${[message.name, ...message.notes].join(" · ")}`);
        platform.setDirty(message.dirty);
        current = { key: message.path, name: message.name };
        break;
      case "settings":
        platform.writeSettings(message.settings);
        break;
      case "notice":
        platform.notify(message.message, message.recovery);
        break;
      case "openUrl":
        platform.openUrl(message.url);
        break;
      case "openPath":
        // 빠른 열기에서 고른 최근 문서는 우리 열쇠로 온다. 그 밖의 경로는 브라우저가 열 수 없다.
        if (isDocumentKey(message.path)) {
          void platform
            .read(message.path)
            .then(present)
            .catch((error: unknown) => platform.notify(`열지 못했습니다: ${fail(error)}`, null));
        } else {
          platform.notify("브라우저에서는 경로로 파일을 열 수 없습니다.", "파일 앱에서 직접 엽니다.");
        }
        break;
      case "error":
        platform.notify(message.message, null);
        break;

      // 답을 기다리는 것 — 하나도 빠뜨리면 안 된다. 편집기는 답이 올 때까지 기다리고(`ask`), 고르는 칸이 빈 채로 멈춘다.
      case "listFiles":
        void platform
          .recents()
          .then((items) => send({ type: "files", id: message.id, items }))
          .catch(() => send({ type: "files", id: message.id, items: [] }));
        break;
      case "listFonts":
        void platform
          .localFonts()
          .then((families) => send({ type: "fonts", id: message.id, families }))
          .catch(() => send({ type: "fonts", id: message.id, families: [] }));
        break;
      case "copyText":
        void platform
          .copyText(message.text)
          .then(() => send({ type: "copied", id: message.id, ok: true }))
          .catch((error: unknown) => send({ type: "copied", id: message.id, ok: false, message: fail(error) }));
        break;
      case "loadImage":
        send({
          type: "image",
          id: message.id,
          ok: false,
          message: "크롬북판은 아직 문서 옆의 그림을 읽지 못합니다(폴더 권한이 필요합니다).",
        });
        break;
      case "pasteImage":
      case "dropPaths":
        send({
          type: "images",
          id: message.id,
          ok: false,
          message: "크롬북판은 아직 그림을 문서 옆에 두지 못합니다(폴더 권한이 필요합니다).",
        });
        break;
      case "adoptImages":
        send({ type: "adopted", id: message.id, paths: message.paths.map(() => null) });
        break;
      case "translationModels":
        send({
          type: "translationModels",
          id: message.id,
          ok: false,
          message: "크롬북판은 아직 번역 모델을 받지 않습니다.",
        });
        break;

      default:
        // 나머지(`ready` · `opened` · `digest` · 나란히 보기 · 확인 실행의 답)는 껍데기가 할 일이 없다.
        break;
    }
  }

  return {
    handle,
    openFile,
    run: (command, arg) => send({ type: "run", command, arg }),
    async start(file) {
      send({ type: "settings", settings: platform.readSettings() });
      openFile(file ?? emptyDocument);
    },
  };
}
