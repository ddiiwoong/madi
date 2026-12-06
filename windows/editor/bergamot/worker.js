// 마디의 번역 일꾼 — Firefox의 번역 엔진(Bergamot)을 WebView2 안에서 돌린다.
//
// @browsermt/bergamot-translator 0.4.9의 `worker/translator-worker.js`를 그대로 싣고(그것이 `{id, name, args}` 메시지로 부르는
// 길과 `translate`를 이미 가지고 있다), **모델 파일을 이 일꾼이 직접 받는 길 하나**를 더한다.
//
// 왜 일꾼 안에서 받는가(2026-12-06에 CI에서 잰 사실): 편집기 페이지의 CSP는 `default-src 'none'`이고 connect-src가 없어
// 페이지에서는 fetch가 막힌다. 일꾼은 **자기 응답의 CSP**를 따르고, 가상 호스트가 주는 응답에는 CSP 헤더가 없으므로 여기서는
// 받을 수 있다. 그래서 페이지 CSP를 넓히지 않는다 — 문서를 다루는 페이지의 그물을 번역 때문에 느슨하게 할 이유가 없다.
//
// 모델 파일은 껍데기가 `%LOCALAPPDATA%\Madi\Translation\<릴리스>\<방향>\`에 받아 두고, 그 폴더**만** `/translation-models/`로
// 이어 준다(`MainWindow.Translation.cs`). 네트워크로 나가는 길은 이 일꾼에 없다 — 받는 일은 껍데기가 하고, 여기서 하는 fetch는
// 모두 `https://app.madi/`(이 PC 안)이다.
//
// wasm과 글루 코드는 `translator-worker.js`가 `self.location`을 기준으로 받는다 — 그래서 이 파일과 같은 폴더에 둔다.

importScripts("translator-worker.js");

/**
 * 받기 실패에 **무엇을 받다 그랬는지**를 붙인다.
 *
 * 왜: 일꾼의 `fetch`가 막히면 Chromium은 `TypeError: Failed to fetch` 한 줄만 준다 — 어떤 주소였는지도, 엔진의 wasm인지
 * 모델인지도 없다. 꾸러미의 `loadModule`도 `self.fetch`로 wasm을 받으므로 여기서 한 번 감싸면 둘 다 잡힌다.
 */
const plainFetch = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : (input?.url ?? String(input));
  let response;
  try {
    response = await plainFetch(input, init);
  } catch (error) {
    throw new Error(`${url} — ${error?.name ?? "Error"}: ${error?.message ?? error}`);
  }
  if (!response.ok) throw new Error(`${url} — HTTP ${response.status}`);
  return response;
};

/**
 * 모델 세 파일을 받아 엔진에 싣는다. 이미 실려 있으면 다시 받지 않는다.
 *
 * @param {{from: string, to: string}} pair
 * @param {{model: string, lex: string, vocab: string}} files 같은 출처(`/translation-models/…`)의 주소.
 */
BergamotTranslatorWorker.prototype.loadFromUrls = async function ({ from, to }, files) {
  if (this.hasTranslationModel({ from, to })) return { cached: true, fetchMs: 0, loadMs: 0, bytes: 0 };
  const get = async (url) => (await self.fetch(new URL(url, self.location))).arrayBuffer();
  const fetchStart = performance.now();
  const [model, lex, vocab] = await Promise.all([get(files.model), get(files.lex), get(files.vocab)]);
  const loadStart = performance.now();
  this.loadTranslationModel({ from, to }, { model, shortlist: lex, vocabs: [vocab] });
  return {
    cached: false,
    fetchMs: Math.round(loadStart - fetchStart),
    loadMs: Math.round(performance.now() - loadStart),
    bytes: model.byteLength + lex.byteLength + vocab.byteLength,
  };
};

/** 확인 실행과 결함 찾기용 — 이 엔진이 무엇으로 돌고 있는가. 번역 자체는 이것을 보지 않는다. */
BergamotTranslatorWorker.prototype.environment = function () {
  // WebAssembly SIMD(v128) 한 줄짜리 모듈 — 이 빌드가 SIMD를 쓰는지가 아니라 이 엔진이 받는지를 본다.
  const simd = WebAssembly.validate(new Uint8Array(
    [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  return { simd, threads: self.navigator?.hardwareConcurrency ?? null, nativeGemm: typeof WebAssembly.mozIntGemm };
};
