// 메뉴 막대의 내용 — Windows판(`windows/Madi.Windows/MainWindow.cs`의 `MenuGroups`)과 같은 차례다. 크롬북에서 못 하는 것
// (번역 · 따라 보기 · 기본 앱 설정 · 업데이트 설정)은 뺐다. 항목은 모두 **편집기의 명령 이름**이라, 고르면 껍데기가 `run`으로
// 넘긴다.
//
// DOM이 없다 — Node에서 시험한다(`test/menu.test.ts`가 명령 이름과 단축키를 편집기의 것과 견준다).

import { themeIds, themeLabels } from "../../windows/editor/src/core/palette.ts";
import type { Settings } from "../../windows/editor/src/core/settings.ts";

export type MenuEntry =
  | { kind: "item"; label: string; command: string; arg?: string; keys?: string; checked?: boolean }
  | { kind: "submenu"; label: string; items: MenuEntry[] }
  | { kind: "separator" };

export interface Menu {
  id: "file" | "edit" | "format" | "view";
  label: string;
  items: MenuEntry[];
}

const item = (label: string, command: string, keys?: string): MenuEntry => ({ kind: "item", label, command, keys });
const submenu = (label: string, items: MenuEntry[]): MenuEntry => ({ kind: "submenu", label, items });
const separator: MenuEntry = { kind: "separator" };

export function menus(settings: Settings, view: { source: boolean; outline: boolean }): Menu[] {
  const choices = (command: string, current: string, values: readonly (readonly [string, string])[]): MenuEntry[] =>
    values.map(([arg, label]) => ({ kind: "item", label, command, arg, checked: current === arg }));
  const flag = (label: string, command: string, checked: boolean, keys?: string): MenuEntry => ({
    kind: "item",
    label,
    command,
    checked,
    keys,
  });

  return [
    {
      id: "file",
      label: "파일",
      items: [
        item("새로 만들기", "new", "Ctrl+N"),
        item("열기…", "open", "Ctrl+O"),
        item("빠른 열기 · 최근 문서…", "quickOpen", "Ctrl+Alt+O"),
        separator,
        item("저장", "save", "Ctrl+S"),
        item("다른 이름으로 저장…", "saveAs", "Ctrl+Shift+S"),
        separator,
        item("프린트 · PDF로 저장…", "print", "Ctrl+P"),
        separator,
        item("닫기", "close", "Ctrl+W"),
      ],
    },
    {
      id: "edit",
      label: "편집",
      items: [
        item("실행 취소", "undo", "Ctrl+Z"),
        item("다시 실행", "redo", "Ctrl+Y"),
        separator,
        item("모두 선택", "selectAll", "Ctrl+A"),
        item("찾기…", "find", "Ctrl+F"),
      ],
    },
    {
      id: "format",
      label: "서식",
      items: [
        submenu("제목", [
          item("본문", "heading0", "Ctrl+Alt+0"),
          ...[1, 2, 3, 4, 5, 6].map((level) => item(`제목 ${level}`, `heading${level}`, `Ctrl+${level}`)),
        ]),
        separator,
        item("굵게", "bold", "Ctrl+B"),
        item("기울임", "italic", "Ctrl+I"),
        item("취소선", "strikethrough", "Ctrl+Shift+X"),
        item("인라인 코드", "code", "Ctrl+Shift+C"),
        item("링크", "link", "Ctrl+K"),
        separator,
        item("글머리 목록", "bullet", "Ctrl+Shift+8"),
        item("번호 목록", "numbered", "Ctrl+Shift+7"),
        item("할 일 목록", "task", "Ctrl+Shift+9"),
        item("인용", "quote", "Ctrl+Alt+Q"),
        separator,
        item("코드 블록", "codeBlock", "Ctrl+Alt+C"),
        item("표", "table"),
        item("구분선", "rule"),
      ],
    },
    {
      id: "view",
      label: "보기",
      items: [
        item("명령 팔레트…", "commandPalette", "Ctrl+Shift+P"),
        separator,
        flag("목차", "toggleOutline", view.outline, "Ctrl+Shift+O"),
        flag("원본 보기", "toggleSource", view.source, "Ctrl+E"),
        item("문서 정보", "docInfo"),
        separator,
        submenu("테마", themeIds.map((id): MenuEntry => (
          { kind: "item", label: themeLabels[id], command: "setTheme", arg: id, checked: settings.theme === id }
        ))),
        submenu("모양", choices("setAppearance", settings.appearance, [
          ["system", "시스템 따라"], ["light", "밝게"], ["dark", "어둡게"],
        ])),
        submenu("글꼴", [item("본문 글꼴…", "pickBodyFont"), item("코드 글꼴…", "pickCodeFont")]),
        item("글자 크게", "textBigger", "Ctrl+="),
        item("글자 작게", "textSmaller", "Ctrl+-"),
        item("글자 기본 크기", "textStandard", "Ctrl+0"),
        submenu("줄 사이", choices("setLineSpacing", settings.lineSpacing, [
          ["tight", "좁게"], ["normal", "보통"], ["loose", "넓게"],
        ])),
        submenu("글 폭", choices("setDocumentWidth", settings.documentWidth, [
          ["narrow", "좁게"], ["normal", "보통"], ["wide", "넓게"], ["full", "창 폭 전체"],
        ])),
        separator,
        flag("원격 그림 받기", "toggleRemoteImages", settings.loadsRemoteImages),
        flag("문서 메타데이터 접어 두기", "toggleFrontMatter", settings.collapsesFrontMatter),
      ],
    },
  ];
}
