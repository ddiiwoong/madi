// Bergamot(Firefox 번역 엔진) 확인용 일꾼 — @browsermt/bergamot-translator 0.4.9의 translator-worker.js를 그대로 싣고,
// 모델 파일을 이 일꾼이 직접 받는 길 하나를 더한다. 편집기 페이지의 CSP는 connect-src가 없어(default-src 'none') 페이지에서는
// fetch가 막힌다 — 일꾼은 자기 응답의 CSP를 따르므로 여기서 받는다. 가지 probe/bergamot에만 있다(머지하지 않는다).
importScripts("translator-worker.js");

BergamotTranslatorWorker.prototype.loadFromUrls = async function ({ from, to }, files) {
  const get = async (url) => {
    const response = await fetch(new URL(url, self.location));
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.arrayBuffer();
  };
  const fetchStart = performance.now();
  const [model, lex, vocab] = await Promise.all([get(files.model), get(files.lex), get(files.vocab)]);
  const loadStart = performance.now();
  this.loadTranslationModel({ from, to }, { model, shortlist: lex, vocabs: [vocab] });
  return {
    fetchMs: Math.round(loadStart - fetchStart),
    loadMs: Math.round(performance.now() - loadStart),
    bytes: model.byteLength + lex.byteLength + vocab.byteLength,
  };
};

// wasm을 받는 길 — instantiateStreaming은 응답의 Content-Type이 application/wasm이어야 한다. WebView2의 가상 호스트가 무엇을 주는지
// 적어 두고, 다르면 바이트로 다시 싣는다(그 사실도 적는다).
const streaming = WebAssembly.instantiateStreaming;
const wasmLoad = { contentType: null, fallback: null };
WebAssembly.instantiateStreaming = async (source, imports) => {
  const response = await source;
  wasmLoad.contentType = response.headers.get("content-type");
  try {
    return await streaming(response.clone(), imports);
  } catch (error) {
    wasmLoad.fallback = `${error?.name}: ${error?.message}`;
    return WebAssembly.instantiate(await response.arrayBuffer(), imports);
  }
};

BergamotTranslatorWorker.prototype.environment = function () {
  // WebAssembly SIMD(v128) 한 줄짜리 모듈 — 이 빌드가 SIMD를 쓰는지가 아니라 이 엔진이 받는지를 본다.
  const simd = WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  return {
    simd, threads: self.navigator?.hardwareConcurrency ?? null, isolated: self.crossOriginIsolated ?? null,
    nativeGemm: typeof WebAssembly.mozIntGemm, wasmLoad,
  };
};
