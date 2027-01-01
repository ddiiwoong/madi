// 서비스 워커 — 설치한 앱이 네트워크 없이도 열리게 한다. `build.mjs`가 아래 두 자리를 채운다.
//
// 미리 받아 두는 것은 앱 껍데기(HTML · CSS · 편집기 묶음 · 글꼴)뿐이다. 다이어그램(Mermaid · KaTeX)과 번역 엔진은
// 합쳐서 수 MB라 처음 쓸 때 받아 그때 캐시에 넣는다 — 설치만 하고 안 쓰는 사람에게 그 몇 MB를 받게 하지 않는다.

const version = "__VERSION__";
const shell = __SHELL__;
const cacheName = `madi-${version}`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll(shell))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== cacheName).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 문서 열기(파일 연결 · 링크)는 언제나 같은 화면이다 — 질의 문자열이 달라도 캐시에 둔 껍데기로 연다.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("./", { cacheName, ignoreSearch: true }).then((hit) => hit ?? Response.error())),
    );
    return;
  }

  event.respondWith(
    caches.match(request, { cacheName }).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        // 받은 것을 캐시에 넣는다(다이어그램 · 번역 엔진 · KaTeX 글꼴이 여기로 들어온다).
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          void caches.open(cacheName).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});
