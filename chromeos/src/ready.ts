// 껍데기(고전 스크립트)가 편집기(모듈)보다 먼저 돈다. 편집기가 `ready`를 알리기 전에 보낸 것은 들어 줄 리스너가 없어
// 사라진다 — 파일 앱에서 연 문서가 빈 화면이 됐다. 그래서 그때까지 들고 있다가 차례대로 보낸다(Windows 껍데기도
// `ready`를 받고 연다).

export function holdUntilReady<T>(deliver: (message: T) => void): { send(message: T): void; ready(): void } {
  let waiting: T[] | null = [];
  return {
    send(message) {
      if (waiting !== null) waiting.push(message);
      else deliver(message);
    },
    ready() {
      const held = waiting;
      waiting = null; // 보내는 중에 새로 온 것은 바로 간다.
      held?.forEach(deliver);
    },
  };
}
