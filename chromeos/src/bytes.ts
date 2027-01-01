// 바이트 ↔ base64. 편집기와 껍데기는 파일 바이트를 base64로 주고받는다(`windows/editor/src/bridge.ts`의 머리글).
// 글로 읽는 일(인코딩 · 줄 끝 · BOM)은 편집기가 하므로 껍데기는 바이트를 그대로 옮기기만 한다 — 여기서 글로 바꾸면
// EUC-KR 문서가 조용히 깨진다.

/** 한 번에 `String.fromCharCode`에 넘길 글자 수. 큰 문서에서 인수 스택이 넘치지 않게 나눠 넘긴다. */
const chunk = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
