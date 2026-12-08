// 편집기 ↔ Windows 호스트(WPF, `windows/Madi.Windows`). WebView2의 웹 메시지로 주고받는다 — 호스트 객체는 열지 않는다
// (`AreHostObjectsAllowed = false`). 브라우저에서 띄우면(개발) 호스트가 없고, 받는 것도 보내는 것도 없다.
//
// 파일을 읽고 쓰는 것 · 대화상자 · 창은 호스트가, 글로 읽는 일(인코딩 · 줄 끝) · 편집 · 고친 상태 · 자동 저장은 편집기가 한다.

/** 호스트 → 편집기. 바이트는 base64. */
export type HostMessage =
  | { type: "open"; path: string | null; name: string; bytes: string; reason?: "open" | "reload" }
  /** 지켜보는 파일의 끝에 붙은 바이트(호스트가 앞부분이 그대로인지 끝 4KB로 봤다). */
  | { type: "appended"; bytes: string }
  /** 지켜보는 파일이 다르게 바뀌었다 — 파일 전체. */
  | { type: "replaced"; bytes: string }
  | { type: "saved"; path: string; name: string }
  | { type: "saveFailed"; message: string }
  | { type: "saveCancelled" }
  /** 메뉴에서 고른 명령(`commands` in main.ts) — 설정 명령은 값을 `arg`로(`setTheme` · `github`). */
  | { type: "run"; command: string; arg?: string }
  /** 설정(모든 창이 함께) — 띄울 때, 그리고 어느 창에서든 바뀌면. 껍데기는 내용을 고치지 않고 저장 · 전달만 한다. */
  | { type: "settings"; settings: unknown }
  /** PDF 내보내기 — `begin`이면 흰 종이 · 문서 전체로 그리고 `outputReady`로 답한다. 껍데기가 PDF를 쓴 뒤 `end`. */
  | { type: "output"; action: "begin"; id: number }
  | { type: "output"; action: "end" }
  /**
   * `madi://new`(경로 없이) — 이 글로 새 문서(고친 상태). `name`이 있으면 제목 막대와 '다른 이름으로 저장'의 제안값이
   * 그것이다(번역본의 `foo.en.md`) — 저장한 적 없는 문서이므로 경로는 여전히 없다.
   */
  | { type: "compose"; text: string; name?: string; atTop?: boolean }
  /**
   * 번역 모델이 받아져 있는 방향들 — 켤 때 한 번, 받은 뒤에 다시. 비어 있으면 아직 받은 것이 없다(그래도 명령은 있다 —
   * 누르면 받을지 묻는다).
   */
  | { type: "translationReady"; directions: { source: string; target: string }[] }
  /**
   * 나란히 보기 — 이 창이 맡은 자리. 껍데기가 짝을 맺을 때 · 끊을 때 두 창에 모두 보낸다(`none`이면 끊겼다). 원문 창을
   * 먼저 닫으면 번역본 창은 `none`을 받고 자기 문서로 남는다.
   */
  /** `language`는 번역본 창에만 — 대상 언어(`en` · `ko`). 영어 번역본은 본문 글꼴이 Segoe UI다(`core/settings.ts`). */
  | { type: "sideBySideRole"; role: "none" | "source" | "translation"; language?: string }
  /** 짝지은 창이 굴렸다 — 그 창의 블록 자리와 블록 종류 배열(`core/blockalign.ts`). 받은 창이 자기 문서로 옮긴다. */
  | { type: "sideBySideScroll"; position: number; keys: string[] }
  /**
   * 짝지은 창이 "지금 어디를 보고 있는지 알려 달라"고 했다 — 받은 창이 자기 자리를 보낸다. 짝을 맺을 때 **원문 창이
   * 이긴다**(macOS판도 칸을 채운 뒤 원문 쪽 자리로 맞춘다): 번역본 창이 뜨면서 원문 창을 끌고 가지 않게 한다.
   */
  | { type: "sideBySideSync" }
  /** 번역본 창에 — 원문이 번역한 뒤에 바뀌었는가(띠). */
  | { type: "sideBySideBand"; shown: boolean }
  /** 원문 창에 — 번역본 창의 띠에서 `다시 번역`을 눌렀다(번역본을 고쳤는지는 그 창의 껍데기가 이미 물었다). */
  | { type: "sideBySideRetranslate" }
  /** 번역본 창에 — 다시 번역한 글. 한 번의 바꾸기로 넣는다(실행 취소 한 번으로 돌아간다). */
  | { type: "sideBySideReplace"; text: string }
  | Reply
  /** 확인 실행만(`?smoke=1`). */
  | { type: "smoke"; action: "type"; at: number; text: string }
  | { type: "smoke"; action: "digest" }
  | { type: "smoke"; action: "caret"; at: number }
  /** 첫 할 일 상자를 사람이 누른 것처럼(mousedown). */
  | { type: "smoke"; action: "toggleTask" }
  /** 열린 고르는 칸에 친다. */
  | { type: "smoke"; action: "pickerType"; query: string }
  | { type: "smoke"; action: "pickerClose" }
  /** 끝까지 굴린다(화면을 찍으려고 — 캐럿만 옮기면 굴리지 않는다). */
  | { type: "smoke"; action: "scrollEnd" }
  /** 그만큼 굴린다(CSS px) — 나란히 보기에서 상대 창이 따라오는지 본다. */
  | { type: "smoke"; action: "scrollTo"; top: number }
  /** 나란히 보기의 '원문이 바뀌었습니다' 띠에서 `다시 번역`을 사람이 누른 것처럼(click). */
  | { type: "smoke"; action: "sideBySideRetranslate" }
  /** 글을 고른다(서식 막대가 뜨게). */
  | { type: "smoke"; action: "select"; from: number; to: number }
  /** 서식 막대의 단추를 사람이 누른 것처럼. */
  | { type: "smoke"; action: "formatPress"; command: string }
  /** 첫(`last`면 마지막) 코드 블록을 보이게 굴리고 그 둘째 줄에 마우스를 올린 것처럼(mousemove). */
  | { type: "smoke"; action: "hoverCode"; last?: boolean }
  /** 코드 복사 단추를 사람이 누른 것처럼(mousedown). */
  | { type: "smoke"; action: "codeCopyPress" }
  /** 키를 사람이 친 것처럼 — 왼쪽 Alt를 혼자(`code` 없이), 또는 Alt+그 글자(`KeyV` 같은 `code`). 메뉴 막대의 키를 본다. */
  | { type: "smoke"; action: "altKey"; code?: string }
  /** 클립보드의 HTML · 글을 붙여 넣은 것처럼(`plain`이면 Ctrl+Shift+V). */
  | { type: "smoke"; action: "pasteHtml"; html: string; text: string; plain?: boolean }
  /** 편집기에 초점 — 개발자 도구 프로토콜로 보낸 키가 편집기에 가게. */
  | { type: "smoke"; action: "focus" }
  /** 파일을 끌어다 놓은 것처럼 — 그 경로의 파일을 `at` 자리에. */
  | { type: "smoke"; action: "dropPaths"; at: number; paths: string[] }
  /** 글(`text`)의 `index`번째 글자 가운데 — 화면의 자리(CSS px). 개발자 도구 프로토콜로 진짜 마우스를 그 자리에 보낸다. */
  | { type: "smoke"; action: "charBox"; text: string; index: number }
  /** 그 자리(CSS px)의 요소 — 링크인가, 마우스를 올렸을 때의 말(title), 마우스 모양. */
  | { type: "smoke"; action: "pointAt"; x: number; y: number };

/** 편집기가 물은 것의 답 — `id`로 짝을 짓는다. */
export type Reply =
  | { type: "files"; id: number; items: { path: string; name: string; detail: string }[] }
  | { type: "fonts"; id: number; families: string[] }
  | { type: "image"; id: number; ok: true; dataUrl: string }
  | { type: "image"; id: number; ok: false; message: string }
  | { type: "copied"; id: number; ok: true }
  | { type: "copied"; id: number; ok: false; message: string }
  /** 들여 놓은 그림의 마크다운 줄들 — 넣을 것이 없으면 빈 배열(그림이 아닌 파일은 껍데기가 문서로 열었다). */
  | { type: "images"; id: number; ok: true; lines: string[] }
  | { type: "images"; id: number; ok: false; message: string }
  /** 문서 옆으로 들인 그림의 새 경로 — 물어본 순서대로, 들이지 않은 것은 null. */
  | { type: "adopted"; id: number; paths: (string | null)[] }
  /**
   * 번역 모델 받기의 결과. `ok`면 그 방향의 모델이 이제 그 폴더에 있다. 사람이 '받지 않기'를 눌렀으면 `ok: false`이고
   * `message`는 null이다 — 사람이 고른 것을 알림창으로 되풀이하지 않는다.
   */
  | { type: "translationModels"; id: number; ok: boolean; message: string | null };

/** 편집기 → 껍데기, 답을 기다리는 것. */
export type Request =
  /** 빠른 열기의 후보 — 열린 창, 최근 파일, 지금 문서의 폴더(macOS판과 같은 상한 · 건너뛰는 폴더). */
  | { type: "listFiles" }
  /** 이 PC의 글꼴 이름(WPF `Fonts.SystemFontFamilies`). */
  | { type: "listFonts" }
  /** 로컬 그림 — 문서 폴더를 기준으로 풀고, 그림 확장자만 읽어 `data:` 주소로. */
  | { type: "loadImage"; path: string }
  /** 클립보드에 글로(코드 복사 단추, 껍데기가 Win32로 바로). 줄 끝은 `\n` — 껍데기가 Windows의 CRLF로 바꾼다. */
  | { type: "copyText"; text: string }
  /**
   * 클립보드의 그림을 문서 옆(저장하지 않은 문서는 잠시 두는 폴더)에 두고 넣을 줄을 달라. 껍데기가 Windows 클립보드를 읽는다
   * (`ImageClipboard.cs` — 그림 **파일**이면 그 경로를 알 수 있어서; 웹 쪽에는 경로가 없다).
   */
  | { type: "pasteImage" }
  /** 잠시 둔 그림을 처음 저장한 문서 옆으로 들이고 새 경로를 달라(`ImageImport.Adopt`). */
  | { type: "adoptImages"; paths: string[] }
  /**
   * 이 방향의 번역 모델을 받아 달라. 껍데기가 받을 크기를 말하고 묻는다 — 네트워크로 나가는 길은 껍데기에만 있다
   * (`TranslationModels.cs`).
   */
  | { type: "translationModels"; direction: { source: string; target: string } }
  /** 확인 실행만 — 끌어다 놓은 것과 같은 길. 껍데기는 `?smoke=1`일 때만 받는다. */
  | { type: "dropPaths"; paths: string[] };

/** 편집기 → 호스트. */
export type EditorMessage =
  | {
      type: "ready";
      userAgent: string;
      fonts: { pretendard: boolean; plexMono: boolean };
      /** 편집기 글이 실제로 쓰는 글꼴과 왼쪽 여백(계산된 CSS) — 실렸어도 다른 규칙에 밀리면 쓰이지 않는다. */
      editorFont: string;
      editorPaddingLeft: string;
    }
  | {
      type: "opened";
      path: string | null;
      encoding: string;
      bom: boolean;
      lineSeparator: "LF" | "CRLF" | "CR";
      lines: number;
      chars: number;
      /** 편집기의 글을 연 꼴로 다시 쓰면 파일과 같은가. 그 꼴로 쓸 수 없으면(EUC-KR) `converted`. */
      roundTrip: "exact" | "different" | "converted";
      /** 다시 쓴 바이트의 SHA-256 — 호스트가 파일의 것과 따로 견준다. */
      sha256: string | null;
    }
  | {
      type: "state";
      name: string;
      path: string | null;
      kind: string;
      dirty: boolean;
      conflict: boolean;
      source: boolean;
      follow: boolean;
      outline: boolean;
      /** 제목 막대에 작게 — 따라 보기, UTF-8이 아닌 인코딩, CR 줄 끝. */
      notes: string[];
    }
  /** 지금 자리에 쓴다(호스트가 아는 파일). `autosave`면 실패해도 대화상자를 띄우지 않는다. */
  | { type: "save"; bytes: string; autosave: boolean }
  /** 저장하지 않은 문서 · 다른 이름으로 — 호스트가 저장 창을 띄운다. */
  | { type: "saveAs"; bytes: string; suggestedName: string }
  | { type: "command"; name: "new" | "open" | "close" | "exportPdf" | "checkForUpdates" }
  /**
   * 번역본을 **원문 창 바로 옆의 새 창**으로 — 껍데기가 두 창을 모니터의 왼쪽 · 오른쪽 절반에 놓고 짝을 맺은 뒤
   * `compose`로 이 글을 넣는다. 이름은 '다른 이름으로 저장'의 제안값이다(`foo.en.md`).
   */
  | { type: "sideBySideOpen"; text: string; suggestedName: string | null; direction: { source: string; target: string } }
  /** 나란히 보기를 끝낸다 — 번역본 창을 닫고(고쳤으면 그 창이 묻는다) 원문 창을 원래 자리로. */
  | { type: "sideBySideClose" }
  /** 열려 있는 번역본 창을 앞으로 — `번역`을 고른 글 없이 다시 불렀을 때. */
  | { type: "sideBySideBring" }
  /** 내가 굴렸다 — 짝지은 창에 넘겨 달라. */
  | { type: "sideBySideScroll"; position: number; keys: string[] }
  /** 짝지은 창에 "지금 어디를 보고 있는지 알려 달라" — 번역본 창이 글을 받은 뒤 한 번. */
  | { type: "sideBySideSync" }
  /** 원문이 번역한 뒤에 바뀌었는가 — 번역본 창의 띠로 넘겨 달라. */
  | { type: "sideBySideSourceChanged"; changed: boolean }
  /** 번역본 창의 띠에서 `다시 번역`을 눌렀다. `edited`면 껍데기가 덮기 전에 묻는다. */
  | { type: "sideBySideRetranslate"; edited: boolean }
  /** 다시 번역한 글 — 번역본 창으로 넘겨 달라. */
  | { type: "sideBySideReplace"; text: string }
  /** 한 문장 + 다음에 할 일 — 껍데기가 알림창으로. 번역이 쓴다(토스트로는 두 문장이 길다). */
  | { type: "notice"; message: string; recovery: string | null }
  /** 메뉴를 연다 — F10(`menu` 없음), 메뉴 막대가 보일 때 왼쪽 Alt(`file`) · Alt+글자(`core/menukeys.ts`). */
  | { type: "command"; name: "menu"; menu?: string }
  /** 제목 막대(껍데기)의 색 — 편집기와 한 판이게. 모두 `#RRGGBB`. */
  | { type: "chrome"; dark: boolean; background: string; text: string; dim: string; rule: string; accent: string }
  | { type: "outputReady"; id: number; lines: number }
  /** 확인 실행만 — `charBox`의 답. 못 찾으면 `found: false`. */
  | { type: "box"; found: boolean; x: number; y: number; pos: number }
  /** 확인 실행만 — `pointAt`의 답. */
  | { type: "point"; link: boolean; title: string | null; cursor: string; ctrl: boolean }
  | { type: "openUrl"; url: string }
  /** 파일을 디스크에서 다시 읽어 `open`으로 보내 달라(띠의 '다시 읽기'). */
  | { type: "reload" }
  /** 바깥 변경을 어떻게 했는지 — 확인 실행이 본다. */
  | { type: "applied"; change: "append" | "replace" | "conflict" | "none"; lines: number; chars: number; atEnd: boolean }
  | {
      type: "digest";
      sha256: string | null;
      lines: number;
      atEnd: boolean;
      previewDecorations: number;
      text: string;
      blocks: { kinds: Record<string, number>; states: Record<string, number>; errors: string[] };
      /** 그려진 표 — `editor/blocks.ts` `tableReport`. */
      tables: {
        tables: { columns: number; scrolls: boolean; headerLines: number; breaks: number; floors: number }[];
        editorFits: boolean;
      };
      /** 그려진 글 안의 수식 — `editor/inlinemath.ts` `inlineMathReport`. */
      inlineMath: {
        spans: {
          state: string; katex: boolean; display: number; fontSize: number; aroundFontSize: number;
          sameSize: boolean; onLine: boolean; around: string;
        }[];
      };
      /** 굴린 자리(CSS px) — 다른 문서를 열면 0이어야 한다(전 문서의 자리가 남지 않게). */
      scrollTop: number;
      tasks: number;
      /** 그려진 각주 라벨 — 글자 · 참조인가 정의인가 · 위첨자의 크기와 올린 높이 · 색. */
      footnotes: { text: string; role: string; fontSize: string; verticalAlign: string; color: string }[];
      picker: { open: boolean; placeholder: string; query: string; items: number; shown: string[] };
      /** 편집기 바탕 · 글자의 계산된 색 — 테마가 실제로 쓰였는가. */
      colors: { background: string; text: string; scheme: string };
      fontSize: string;
      caretLine: number;
      /** 주 선택(문서의 자리) · 누른 채인가(`editor/press.ts`). */
      selection: { from: number; to: number; held: boolean };
      /** 그려진 첫 줄의 글 — 고른 줄이 표식을 드러냈는가. */
      firstLine: string;
      /** 그 줄의 계산된 글꼴 · 높이(CSS px) — 원본 보기와 라이브 프리뷰가 같은가. */
      firstLineStyle: { font: string; height: number } | null;
      /** 번역본 창의 대상 언어(다른 창은 null) — 영어면 본문 글꼴이 Segoe UI다. */
      documentLanguage: string | null;
      /** Segoe UI가 이 PC에 정말 있는가(그 글꼴로 잰 폭이 고정폭과 다른가). canvas가 없으면 null. */
      englishFontPresent: boolean | null;
      output: boolean;
      /** 지금 DOM에 그려진 줄 — 내보내는 동안은 문서 전체여야 한다. */
      renderedLines: number;
      codeKeyword: string | null;
      formatBar: { shown: boolean; buttons: string[] };
      codeCopy: { shown: boolean; label: string; language: string | null; via: string | null; inside: boolean | null };
      toast: { text: string; shown: boolean };
      /** 번역 — 진행 창이 떠 있는가 · 그 글 · 어디까지 왔는가, 그리고 모델이 받아져 있는 방향들. */
      translation: { shown: boolean; text: string; fraction: number; ready: string[] };
      /**
       * 나란히 보기 — 이 창의 자리, 보이는 맨 위가 몇 번째 블록인가(블록 좌표), 블록이 몇 개인가, 띠가 떠 있는가.
       * 두 창을 굴려 맞추는 것이 실제로 되는지는 이 `position`을 두 창에서 읽어 견준다.
       */
      sideBySide: { role: string; position: number; blocks: number; band: boolean };
    }
  | { type: "settings"; settings: unknown }
  | { type: "openPath"; path: string }
  | (Request & { id: number })
  | { type: "error"; message: string; path?: string | null };

interface WebViewBridge {
  postMessage(message: unknown): void;
  postMessageWithAdditionalObjects?(message: unknown, additionalObjects: ArrayLike<unknown>): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

declare global {
  interface Window {
    chrome?: { webview?: WebViewBridge };
  }
}

const webview = window.chrome?.webview ?? null;

export const hasHost = webview !== null;

export function post(message: EditorMessage): void {
  webview?.postMessage(message);
}

let nextId = 1;
const waiting = new Map<number, (reply: Reply) => void>();

/**
 * 끌어다 놓은 파일 — 호스트가 그 경로를 받는다(`CoreWebView2File.Path`). 웹 쪽에서는 경로를 알 수 없다.
 * 그림은 넣을 줄로 답하고(놓은 자리는 편집기가 안다), 그림이 아닌 파일은 껍데기가 문서로 연다.
 */
export function askDroppedFiles(files: FileList): Promise<Extract<Reply, { type: "images" }>> {
  if (!webview?.postMessageWithAdditionalObjects) return Promise.reject(new Error("껍데기가 없습니다"));
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve as (reply: Reply) => void);
    webview.postMessageWithAdditionalObjects?.({ type: "drop", id }, files);
  });
}

/** 묻고 답을 기다린다. 껍데기가 없으면(브라우저로 띄운 개발 화면) 실패. */
export function ask<T extends Reply["type"]>(request: Request): Promise<Extract<Reply, { type: T }>> {
  if (!webview) return Promise.reject(new Error("껍데기가 없습니다"));
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve as (reply: Reply) => void);
    post({ ...request, id });
  });
}

const replyTypes = new Set<string>(["files", "fonts", "image", "copied", "images", "adopted", "translationModels"]);

export function onHostMessage(handler: (message: HostMessage) => void): void {
  webview?.addEventListener("message", (event) => {
    const message = event.data as HostMessage;
    if (replyTypes.has(message.type)) {
      const reply = message as Reply;
      const resolve = waiting.get(reply.id);
      waiting.delete(reply.id);
      resolve?.(reply);
      return;
    }
    handler(message);
  });
}
