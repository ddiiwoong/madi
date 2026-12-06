// Bergamot(Firefox 번역 엔진)이 마디의 편집기 페이지에서 도는지, 얼마나 빠른지, 번역이 쓸 만한지 잰다 — 한 식으로 평가해 JSON 하나.
// 파일은 편집기 폴더의 bergamot\ 아래에 둔다(일꾼 · wasm · models\koen · models\enko). 가지 probe/bergamot에만 있다(머지하지 않는다).
(async () => {
  const out = { ua: navigator.userAgent, at: location.href, steps: [], results: [] };
  const started = performance.now();
  const step = async (label, work) => {
    const start = performance.now();
    try {
      const value = await work();
      out.steps.push({ label, ok: true, ms: Math.round(performance.now() - start), value });
      return value;
    } catch (error) {
      out.steps.push({ label, ok: false, ms: Math.round(performance.now() - start), error: `${error?.name}: ${error?.message}` });
      throw error;
    }
  };

  const worker = new Worker("/bergamot/probe-worker.js");
  let serial = 0;
  const call = (name, ...args) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => reject(new Error(`시간 초과 ${name}`)), 600000);
    const listen = ({ data }) => {
      if (data.id !== id) return;
      clearTimeout(timer);
      worker.removeEventListener("message", listen);
      if (data.error) reject(Object.assign(new Error(data.error.message), { name: data.error.name || "Error" }));
      else resolve(data.result);
    };
    worker.addEventListener("message", listen);
    worker.addEventListener("error", (event) => reject(new Error(`일꾼 오류: ${event.message}`)), { once: true });
    worker.postMessage({ id, name, args });
  });

  const korean = [
    "macOS 네이티브 마크다운 에디터입니다. 보고 있는 화면에서 바로 고칩니다. 소스 창과 미리보기 창이 따로 있지 않고, 렌더된 문서 자체가 편집 대상입니다.",
    "캐럿이 있는 줄만 마커가 흐리게 보이고, 나머지 줄은 문서처럼 그려집니다.",
    "저장되는 것은 그 원문이고 한 바이트도 바뀌지 않습니다.",
    "순우리말 마디는 토막이나 이음매라는 뜻이고, \"한 마디 하다\"의 그 마디입니다.",
    "마크다운 문서는 제목, 문단, 표, 코드 블록이라는 마디의 줄이고, 이 앱은 그 마디를 다룹니다.",
    "편집은 웹뷰가 아니라 텍스트 시스템 하나에서 합니다.",
    "붙여 넣은 그림은 문서와 같은 폴더의 '문서이름.assets' 폴더에 저장됩니다.",
    "번역은 이 Mac 안에서 하므로 문서가 밖으로 나가지 않습니다.",
    "표는 칸 안에서 줄을 바꾸는 격자로 그리고, 넓은 표는 그 표만 가로로 굴립니다.",
    "설치 파일에 아직 서명이 없어 처음 실행하면 SmartScreen 경고가 뜹니다.",
  ];
  const english = [
    "Madi is a native Markdown editor for macOS. You edit the rendered document itself: there is no separate source pane and preview pane.",
    "Only the line with the caret shows markers such as asterisks and backticks; every other line is drawn as a document.",
    "What gets saved is that source, and not a single byte changes.",
    "Translation happens on this Mac, so your document never leaves it.",
    "Tables become grids that wrap inside their cells, and only a table too wide for the page scrolls sideways.",
    "Pasted images are saved in a folder next to the document.",
  ];
  const html = [
    "<code>make build</code>로 빌드하고 <a href=\"https://github.com/ddiiwoong/madi\">저장소</a>에서 받을 수 있습니다.",
    "캐럿을 그 줄에 두면 <b>원문</b>이 보이고, <code>$x^2$</code> 같은 수식은 글줄 안에 그려집니다.",
  ];

  try {
    await step("wasm 싣기", () => call("initialize", { cacheSize: 0 }));
    out.environment = await step("일꾼 환경", () => call("environment"));
    const model = (pair) => ({
      model: `/bergamot/models/${pair}/model.${pair}.intgemm.alphas.bin`,
      lex: `/bergamot/models/${pair}/lex.50.50.${pair}.s2t.bin`,
      vocab: `/bergamot/models/${pair}/vocab.${pair}.spm`,
    });
    out.load = {
      koen: await step("모델 싣기 ko→en", () => call("loadFromUrls", { from: "ko", to: "en" }, model("koen"))),
      enko: await step("모델 싣기 en→ko", () => call("loadFromUrls", { from: "en", to: "ko" }, model("enko"))),
    };
    const run = async (label, from, to, texts, asHtml) => {
      const chars = texts.reduce((sum, text) => sum + text.length, 0);
      const start = performance.now();
      const replies = await step(label, () => call("translate", { models: [{ from, to }], texts: texts.map((text) => ({ text, html: asHtml })) }));
      const ms = Math.round(performance.now() - start);
      out.results.push({ label, chars, ms, charsPerSecond: Math.round(chars / (ms / 1000)), pairs: texts.map((text, i) => [text, replies[i].target.text]) });
    };
    await run("ko→en 문단 10개(첫 번째)", "ko", "en", korean, false);
    await run("ko→en 문단 10개(두 번째 — 같은 글, 데운 뒤)", "ko", "en", korean, false);
    await run("en→ko 문단 6개", "en", "ko", english, false);
    await run("ko→en HTML(code · a · b)", "ko", "en", html, true);
    const long = Array.from({ length: 8 }, () => korean).flat();
    await run(`ko→en 긴 글(문단 ${long.length}개)`, "ko", "en", long, false);
    out.results.at(-1).pairs = out.results.at(-1).pairs.slice(0, 2);
  } catch (error) {
    out.error = `${error?.name}: ${error?.message}`;
  } finally {
    worker.terminate();
  }
  out.totalMs = Math.round(performance.now() - started);
  return out;
})()
