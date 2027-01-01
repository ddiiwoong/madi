// `web+madi://…` 링크 — Windows판의 `madi://`(`windows/Madi.Windows/MadiUrl.cs`)와 같은 길, 다만 **경로가 있는 것은
// 받지 못한다**. 웹 앱은 자기 스킴(`madi:`)을 맡을 수 없어 `web+` 접두사가 붙고(브라우저 규칙), 디스크 경로로 파일을
// 여는 길도 없다 — 파일은 사람이 고르거나(열기 창) 파일 앱이 건네준 것(파일 연결)뿐이다.
//
// 그래서 이 판이 받는 것은 '지금 문서에 하는 일'과 '이 글로 새 문서'다:
//   web+madi://new?text=…&title=…      이 글로 새 문서
//   web+madi://open?line=12&search=낱말 지금 문서의 그 줄로 · 그 낱말 찾기
//   web+madi://append?text=…           지금 문서 끝에 더하기

export type UrlAction =
  | { kind: "compose"; text: string; title: string | null }
  | { kind: "run"; command: string; arg: string }
  | { kind: "unsupported"; reason: string };

export function parseMadiUrl(raw: string): UrlAction[] {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return [{ kind: "unsupported", reason: "링크를 읽지 못했습니다" }];
  }
  if (url.protocol !== "web+madi:" && url.protocol !== "madi:") {
    return [{ kind: "unsupported", reason: `${url.protocol} 링크는 마디가 받지 않습니다` }];
  }

  // `madi://open?…`의 호스트는 `open`, 슬래시가 없는 `madi:open?…`이면 경로에 들어온다.
  const route = (url.hostname || url.pathname.replace(/^\/+/, "")).toLowerCase();
  const values = url.searchParams;
  if (values.has("path")) {
    return [{ kind: "unsupported", reason: "브라우저에서는 경로로 파일을 열 수 없습니다. 열기 창이나 파일 앱에서 엽니다." }];
  }

  switch (route) {
    case "new":
      return [{ kind: "compose", text: values.get("text") ?? "", title: values.get("title") }];
    case "append": {
      const text = values.get("text") ?? "";
      if (text.length === 0) return [{ kind: "unsupported", reason: "'text' 값이 없습니다" }];
      return [{ kind: "run", command: "appendText", arg: text }];
    }
    case "open": {
      const actions: UrlAction[] = [];
      const line = Number(values.get("line"));
      if (values.has("line") && Number.isInteger(line) && line > 0) {
        actions.push({ kind: "run", command: "goToLine", arg: String(line) });
      }
      const search = values.get("search");
      if (search !== null && search.length > 0) actions.push({ kind: "run", command: "search", arg: search });
      if (actions.length === 0) {
        return [{ kind: "unsupported", reason: "이 링크에는 할 일이 없습니다('line' · 'search'가 없습니다)" }];
      }
      return actions;
    }
    default:
      return [{ kind: "unsupported", reason: `'${route}'는 모르는 링크입니다` }];
  }
}
