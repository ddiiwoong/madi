// 문서 열쇠 — 브라우저에는 파일 경로가 없다.
//
// 편집기는 `info.path`가 null이 아닐 때만 '저장할 자리를 아는 문서'로 다룬다(Ctrl+S가 바로 쓰고, 자동 저장이 돌고,
// '다시 읽기'가 뜬다 — `windows/editor/src/main.ts`의 `save()`). File System Access API는 경로를 주지 않고
// 핸들(`FileSystemFileHandle`)만 주므로, 핸들마다 이 열쇠를 만들어 `path` 자리에 넣고 껍데기가 열쇠 → 핸들로 되짚는다.
//
// **디스크 경로가 아니다.** 그래서 이 열쇠로 폴더를 거슬러 올라가는 일(상대 경로 그림 풀기)은 할 수 없다 — 1단계가
// 로컬 그림을 그리지 못하는 까닭이고, 2단계에서 폴더 핸들을 따로 받아야 하는 까닭이다.

const prefix = "pwa:/";

export function documentKey(id: string, name: string): string {
  return `${prefix}${id}/${encodeURIComponent(name)}`;
}

export function isDocumentKey(value: string | null): value is string {
  return typeof value === "string" && value.startsWith(prefix);
}

/** 열쇠에서 파일 이름. 열쇠가 아니면 null. */
export function nameFromKey(value: string): string | null {
  if (!isDocumentKey(value)) return null;
  const rest = value.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash < 0) return null;
  return decodeURIComponent(rest.slice(slash + 1));
}

/** 열쇠에서 핸들 번호. 열쇠가 아니면 null. */
export function idFromKey(value: string): string | null {
  if (!isDocumentKey(value)) return null;
  const rest = value.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  return rest.slice(0, slash);
}
