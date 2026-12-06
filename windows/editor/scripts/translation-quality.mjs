// 번역 품질을 잰다 — 저장소의 README.md(ko→en)와 README.en.md(en→ko)를 **실제 엔진으로** 옮겨, 마크업이 얼마나 온전히
// 남는지와 얼마나 걸리는지를 센다. macOS판이 릴리스마다 적어 두는 수치와 같은 자리다.
//
// 재는 것은 둘이다:
// 1. **규칙**(`src/core/translation/`) — 자리표가 돌아오는지, 다시 번역이 몇 번 걸리는지. 가짜 번역기로는 알 수 없다.
// 2. **엔진**(Bergamot) — 링크 · 굵게 · 인라인 코드가 몇 개 중 몇 개 남는지, 초당 몇 자인지.
//
// 엔진은 Node에서도 돈다 — `@browsermt/bergamot-translator`의 일꾼이 `node:worker_threads`를 쓰는 길을 들고 있다. 앱에서는
// WebView2의 일꾼이 같은 파일을 싣고 모델을 `https://app.madi/translation-models/`에서 받는다(그 길은 CI의 확인 실행이 잰다).
//
// 쓰는 법: `node scripts/translation-quality.mjs <모델 폴더>` — 그 폴더에 koen\ 과 enko\ 가 있어야 한다.

import { copyFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makePlan } from "../src/core/translation/plan.ts";
import { preflight, translateWithPlan } from "../src/core/translation/engine.ts";
import { TranslationCache } from "../src/core/translation/cache.ts";
import { modelDirections } from "../src/core/translation/models.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..", "..", "..");
const modelRoot = process.argv[2];
if (!modelRoot) {
  console.error("모델 폴더를 주십시오: node scripts/translation-quality.mjs <폴더>");
  process.exit(2);
}

/**
 * 일꾼 파일을 임시 폴더로 옮겨 띄운다.
 *
 * 왜: 꾸러미의 `package.json`이 `"type": "module"`이라 Node는 `worker/translator-worker.js`를 ES 모듈로 읽는데, 그 파일의
 * Node 호환 길은 `require`를 쓴다(브라우저에서는 `importScripts`가 전역이라 상관없다). `package.json`이 없는 폴더에 두면
 * Node가 CommonJS로 읽어 그 길이 돈다. 앱에서는 이 문제가 없다 — WebView2의 고전 일꾼이 `importScripts`로 싣는다.
 */
async function stageWorker() {
  const from = path.join(here, "..", "node_modules", "@browsermt", "bergamot-translator", "worker");
  const to = await mkdtemp(path.join(tmpdir(), "madi-bergamot-"));
  for (const file of ["translator-worker.js", "bergamot-translator-worker.js", "bergamot-translator-worker.wasm"]) {
    await copyFile(path.join(from, file), path.join(to, file));
  }
  return path.join(to, "translator-worker.js");
}

const worker = new Worker(await stageWorker());
let serial = 0;
const waiting = new Map();
worker.on("message", ({ id, result, error }) => {
  const call = waiting.get(id);
  if (!call) return;
  waiting.delete(id);
  if (error) call.reject(Object.assign(new Error(error.message), { name: error.name ?? "Error" }));
  else call.resolve(result);
});
worker.on("error", (error) => {
  for (const call of waiting.values()) call.reject(error);
  waiting.clear();
});

const call = (name, ...args) => new Promise((resolve, reject) => {
  const id = ++serial;
  waiting.set(id, { resolve, reject });
  worker.postMessage({ id, name, args });
});

async function loadModel(direction) {
  const folder = path.join(modelRoot, direction.folder);
  const file = (role) => path.join(folder, direction.files.find((candidate) => candidate.role === role).name);
  const [model, lex, vocab] = await Promise.all(["model", "lex", "vocab"].map(async (role) => {
    const bytes = await readFile(file(role));
    // Buffer의 바탕 ArrayBuffer를 그대로 넘기지 않는다 — 풀에서 온 것이라 다른 데이터가 섞여 있다.
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }));
  await call("loadTranslationModel", { from: direction.source, to: direction.target },
    { model, shortlist: lex, vocabs: [vocab] });
}

const translatorFor = (direction) => async (text) => {
  const replies = await call("translate", {
    models: [{ from: direction.source, to: direction.target }],
    texts: [{ text, html: false }],
  });
  return replies[0]?.target.text ?? "";
};

/** 온전히 남아야 하는 것 — 링크 · 굵게 · 인라인 코드. 자리표가 깨지면 이 수가 줄어든다. */
function markup(text) {
  return {
    links: [...text.matchAll(/\[[^\]\n]+\]\([^)\s]+[^)]*\)/g)].length,
    bold: [...text.matchAll(/\*\*[^*\n]+\*\*/g)].length,
    code: [...text.matchAll(/`[^`\n]+`/g)].length,
  };
}

async function measure(label, file, direction) {
  const source = await readFile(path.join(repo, file), "utf8");
  const plan = makePlan(source);
  const measured = preflight(source, { direction, available: () => "ready" });
  const started = performance.now();
  const result = await translateWithPlan(measured, {
    translate: translatorFor(direction),
    cache: new TranslationCache(),
  });
  const ms = Math.round(performance.now() - started);
  const before = markup(source);
  const after = markup(result.text);
  const leftovers = [...result.text.matchAll(/\{\{\d+\}\}|⟦\d+⟧|§\d+§/g)].length;
  return {
    label,
    file,
    direction: `${direction.source}→${direction.target}`,
    sourceCharacters: source.length,
    translatedCharacters: result.text.length,
    translatableCharacters: plan.translatableCharacterCount,
    units: plan.units.length,
    seconds: Number((ms / 1000).toFixed(1)),
    charactersPerSecond: Math.round(plan.translatableCharacterCount / (ms / 1000)),
    markup: { before, after },
    reformed: result.repairs.reformed,
    split: result.repairs.split,
    tableRows: result.repairs.tableRows,
    placeholderLeftovers: leftovers,
    // 불변식: 번역을 하나도 하지 않으면 원문이 그대로 돌아온다.
    identityRestoresSource: plan.assembled(plan.translatableTexts) === source,
  };
}

try {
  await call("initialize", { cacheSize: 0 });
  const koen = modelDirections.find((direction) => direction.source === "ko" && direction.target === "en");
  const enko = modelDirections.find((direction) => direction.source === "en" && direction.target === "ko");
  await loadModel(koen);
  await loadModel(enko);
  const rows = [
    await measure("README(한국어)", "README.md", { source: "ko", target: "en" }),
    await measure("README(영어)", "README.en.md", { source: "en", target: "ko" }),
  ];
  console.log(JSON.stringify({ rows }, null, 2));
} finally {
  await worker.terminate();
}
