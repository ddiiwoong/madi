// 파일 앱에서 연 파일(파일 연결). 켤 때 온 것은 첫 문서가 되고, **창이 뜬 뒤에 온 것도 버리지 않는다** —
// 이미 떠 있는 창에 두 번째 파일이 건네지는 설정(`focus-existing`)이 있어서, 첫 번째만 받으면 두 번째 파일이
// 아무 말 없이 사라진다.
//
// 브라우저 API를 직접 쓰지 않는다(큐와 읽는 함수를 받는다) — Node에서 시험한다.

export interface LaunchQueue {
  setConsumer(consumer: (params: { files: FileSystemFileHandle[] }) => void): void;
}

export function watchLaunches<T>(
  queue: LaunchQueue | undefined,
  read: (handle: FileSystemFileHandle) => Promise<T>,
  late: (file: T) => void,
  failed: (error: unknown) => void,
  waitMs = 150,
): Promise<T | null> {
  if (!queue) return Promise.resolve(null);
  return new Promise((resolve) => {
    /** 켤 때의 문서를 이미 정했는가. */
    let booted = false;
    const boot = (file: T | null): void => {
      booted = true;
      resolve(file);
    };
    // 큐가 비어 있으면 소비자는 불리지 않는다 — 기다리지 않고 빈 문서로 간다.
    const timer = setTimeout(() => boot(null), waitMs);
    let claimed = false;

    queue.setConsumer((params) => {
      const [handle] = params.files;
      if (!handle) return;
      // 첫 파일을 잡았으면 타이머를 끈다 — 읽는 데 오래 걸려도 빈 문서로 넘어가지 않게.
      const first = !booted && !claimed;
      if (first) {
        claimed = true;
        clearTimeout(timer);
      }
      void read(handle).then(
        (file) => (first ? boot(file) : late(file)),
        (error: unknown) => {
          failed(error);
          if (first) boot(null);
        },
      );
    });
  });
}
