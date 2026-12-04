// WebView2 · Edge 안에서 내장 번역(Translator API)이 되는지 잰다 — 한 식(expression)으로 평가해 JSON 하나를 돌려준다.
// 마디 Windows판 번역 엔진을 고르기 위한 확인(가지 probe/webview2-translator, 머지하지 않는다).
(async () => {
  const out = { ua: navigator.userAgent, secure: isSecureContext, at: location.href, names: {}, pairs: {}, steps: [] };
  const wait = (ms, label) => new Promise((_, reject) => setTimeout(() => reject(new Error(`시간 초과 ${label} ${ms}ms`)), ms));
  const timed = async (label, ms, work) => {
    const start = performance.now();
    try {
      const value = await Promise.race([work(), wait(ms, label)]);
      out.steps.push({ label, ok: true, ms: Math.round(performance.now() - start) });
      return value;
    } catch (error) {
      out.steps.push({ label, ok: false, ms: Math.round(performance.now() - start), error: `${error?.name}: ${error?.message}` });
      return undefined;
    }
  };
  for (const name of ["Translator", "LanguageDetector", "Summarizer", "Writer", "Rewriter", "LanguageModel", "ai", "translation"]) {
    out.names[name] = typeof globalThis[name];
  }
  if (out.names.Translator === "undefined") return out;

  const pairs = [["ko", "en"], ["en", "ko"], ["ko", "ja"], ["ja", "ko"], ["ko", "zh"], ["en", "es"]];
  for (const [source, target] of pairs) {
    out.pairs[`${source}→${target}`] = await timed(`availability ${source}→${target}`, 30000,
      () => Translator.availability({ sourceLanguage: source, targetLanguage: target }));
  }

  const progress = [];
  const koEn = await timed("create ko→en(받기 포함)", 240000, () => Translator.create({
    sourceLanguage: "ko",
    targetLanguage: "en",
    monitor(monitor) {
      monitor.addEventListener("downloadprogress", (event) => progress.push(Math.round((event.loaded ?? 0) * 1000) / 10));
    },
  }));
  out.downloadProgress = progress.length > 12 ? [...progress.slice(0, 6), "…", ...progress.slice(-6)] : progress;
  out.pairsAfter = {};
  for (const [source, target] of pairs) {
    out.pairsAfter[`${source}→${target}`] = await timed(`availability(뒤) ${source}→${target}`, 30000,
      () => Translator.availability({ sourceLanguage: source, targetLanguage: target }));
  }
  if (!koEn) return out;

  // 마디가 넘길 꼴 — 자리표(macOS판 `MarkdownTranslationPlan`의 `{{0}}`)가 살아 돌아오는지.
  const samples = {
    plain: "마디는 보고 있는 화면에서 바로 고치는 마크다운 편집기입니다.",
    placeholders: "본문은 {{0}}굵게{{1}}와 {{2}}, {{3}}문서 링크{{4}}를 포함합니다.",
    placeholders2: "본문은 ⟦0⟧굵게⟦1⟧와 ⟦2⟧, ⟦3⟧문서 링크⟦4⟧를 포함합니다.",
    table: "항목 | 단축키 | 상태",
    long: "마크다운 에디터 대부분은 둘 중 하나입니다. 원문을 그대로 보여 주거나, 웹뷰 안에서 렌더된 문서를 편집하거나. "
      + "마디는 텍스트 시스템 하나로 두 번째 느낌을 냅니다. 저장되는 것은 언제나 사용자가 쓴 마크다운 그대로입니다. "
      + "문서 모델을 거쳐 다시 직렬화하지 않으므로 열고 저장만 해도 파일이 달라지는 일이 없습니다. ".repeat(4),
  };
  out.results = {};
  for (const [name, text] of Object.entries(samples)) {
    const start = performance.now();
    const value = await timed(`translate ko→en ${name}`, 120000, () => koEn.translate(text));
    if (value !== undefined) out.results[name] = { chars: text.length, ms: Math.round(performance.now() - start), text: String(value).slice(0, 600) };
  }
  out.streaming = typeof koEn.translateStreaming;
  koEn.destroy?.();

  const enKo = await timed("create en→ko", 240000, () => Translator.create({ sourceLanguage: "en", targetLanguage: "ko" }));
  if (enKo) {
    const value = await timed("translate en→ko", 120000, () => enKo.translate("The text includes {{0}}bold{{1}} and {{2}}, {{3}}document links{{4}}."));
    if (value !== undefined) out.results.enKo = String(value);
    enKo.destroy?.();
  }
  const koJa = await timed("create ko→ja", 240000, () => Translator.create({ sourceLanguage: "ko", targetLanguage: "ja" }));
  if (koJa) {
    const value = await timed("translate ko→ja", 120000, () => koJa.translate(samples.plain));
    if (value !== undefined) out.results.koJa = String(value);
    koJa.destroy?.();
  }

  if (out.names.LanguageDetector !== "undefined") {
    const detector = await timed("LanguageDetector.create", 300000, () => LanguageDetector.create());
    if (detector) {
      const found = await timed("detect", 60000, () => detector.detect(samples.plain));
      out.detected = found?.slice?.(0, 3);
    }
  }
  return out;
})()
