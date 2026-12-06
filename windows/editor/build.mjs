// 편집기를 dist/로 묶는다 — WPF 호스트가 그 폴더를 `https://app.madi/`로 연다(`Madi.Windows.csproj`가 옮긴다).
//
// - main.js: src/main.ts와 CodeMirror(esbuild). 코드 블록의 언어 꾸러미는 chunks/에 따로.
// - index.html · style.css, 글꼴(macOS판과 같은 파일 — 한 곳에서만 고친다).
// - diagrams/: Mermaid 12.2.0 · KaTeX 0.19.1(macOS판 `Sources/Madi/Resources/Diagrams`의 같은 파일 — 받은 곳 · 해시는 그 README).
//   편집기가 그런 블록을 처음 볼 때 싣는다(`src/editor/diagrams.ts`). KaTeX의 CSS가 `fonts/`를 상대 경로로 부르므로 폴더째.
// - THIRD-PARTY.txt: 묶음에 든 npm 꾸러미의 라이선스 전문(모두 MIT)과 Mermaid · KaTeX의 것. 묶으면 소스의 라이선스 줄이 남지
//   않아 따로 모은다.

import { build } from "esbuild";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, "dist");
const fonts = path.join(root, "..", "..", "Sources", "Madi", "Resources", "Fonts");
const diagrams = path.join(root, "..", "..", "Sources", "Madi", "Resources", "Diagrams");

await rm(dist, { recursive: true, force: true });
await mkdir(path.join(dist, "fonts"), { recursive: true });
await mkdir(path.join(dist, "diagrams", "fonts"), { recursive: true });

const result = await build({
  absWorkingDir: root,
  entryPoints: ["src/main.ts"],
  // 코드 블록의 언어 꾸러미는 따로(`chunks/`) — 그 언어의 블록이 처음 보일 때 싣는다(`src/editor/codelang.ts`).
  outdir: dist,
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  splitting: true,
  bundle: true,
  format: "esm",
  target: "chrome120",
  minify: true,
  sourcemap: "linked",
  legalComments: "none",
  metafile: true,
  logLevel: "warning",
});

for (const file of ["index.html", "style.css"]) {
  await copyFile(path.join(root, file), path.join(dist, file));
}
const fontFiles = [
  "Pretendard-Regular.otf", "Pretendard-Bold.otf", "OFL-Pretendard.txt",
  "IBMPlexMono-Regular.otf", "IBMPlexMono-Bold.otf", "IBMPlexMono-Italic.otf", "IBMPlexMono-BoldItalic.otf",
  "OFL-IBMPlexMono.txt",
];
for (const file of fontFiles) {
  await copyFile(path.join(fonts, file), path.join(dist, "fonts", file));
}

// 번역 엔진(Bergamot) — 일꾼은 **묶지 않는다**: `translator-worker.js`는 고전 일꾼 스크립트(`importScripts`)이고 wasm과 글루
// 코드를 `self.location` 기준으로 받으므로, 세 파일이 우리 일꾼과 같은 폴더에 그대로 있어야 한다(`bergamot/worker.js`의 머리글).
const bergamotRoot = path.join(root, "node_modules", "@browsermt", "bergamot-translator", "worker");
const bergamotFiles = ["translator-worker.js", "bergamot-translator-worker.js", "bergamot-translator-worker.wasm"];
await mkdir(path.join(dist, "bergamot"), { recursive: true });
for (const file of bergamotFiles) {
  await copyFile(path.join(bergamotRoot, file), path.join(dist, "bergamot", file));
}
for (const file of ["worker.js", "LICENSE-MPL-2.0.txt"]) {
  await copyFile(path.join(root, "bergamot", file), path.join(dist, "bergamot", file));
}

const diagramFiles = ["mermaid.min.js", "katex.min.js", "katex.min.css", "LICENSE-mermaid.txt", "LICENSE-katex.txt"];
for (const file of diagramFiles) {
  await copyFile(path.join(diagrams, file), path.join(dist, "diagrams", file));
}
const katexFonts = (await readdir(path.join(diagrams, "fonts"))).filter((file) => file.endsWith(".woff2"));
for (const file of katexFonts) {
  await copyFile(path.join(diagrams, "fonts", file), path.join(dist, "diagrams", "fonts", file));
}

// 묶음에 들어간 꾸러미 — 메타파일의 입력 경로에서 node_modules/<이름>을 뽑는다.
const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  if (match) packages.add(match[1]);
}
const notices = [];
for (const name of [...packages].sort()) {
  const dir = path.join(root, "node_modules", name);
  const manifest = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
  const licenseFile = (await readdir(dir)).find((file) => /^licen[cs]e/i.test(file));
  if (!licenseFile) throw new Error(`${name}: 라이선스 파일이 없다 — 묶어 낼 수 없다`);
  const text = await readFile(path.join(dir, licenseFile), "utf8");
  notices.push(`${name} ${manifest.version} (${manifest.license})\n\n${text.trim()}\n`);
}
// Mermaid · KaTeX — 받은 파일 그대로(npm 꾸러미가 아니라 macOS판과 같은 파일). Mermaid 번들 안의 elkjs는 EPL-2.0이다: 목적 코드로
// 나눠 줄 때 원본을 얻는 길을 알린다(3.2절 — macOS판 Diagrams/README.md와 같은 고지).
notices.push(`mermaid 12.2.0 (MIT) — diagrams/mermaid.min.js\n\n${(await readFile(path.join(diagrams, "LICENSE-mermaid.txt"), "utf8")).trim()}\n`);
notices.push(`katex 0.19.1 (MIT) — diagrams/katex.min.js · katex.min.css · fonts/\n\n${(await readFile(path.join(diagrams, "LICENSE-katex.txt"), "utf8")).trim()}\n`);
// Bergamot Translator — npm 꾸러미이지만 묶지 않고 파일째 옮기므로 위의 자동 수집에 걸리지 않는다. 꾸러미에 라이선스 전문이
// 들어 있지 않아(package.json의 `license`만 MPL-2.0이라고 적혀 있다) 전문을 저장소에 두고 함께 낸다 — MPL-2.0 3.1절은 목적
// 코드로 나눠 줄 때 라이선스 사본을 함께 주라고 한다. 번역 모델은 앱과 함께 내지 않고 사람이 받겠다고 할 때 받으므로, 같은
// 전문이 그 릴리스(translation-models-1)에도 함께 있다.
{
  const mpl = (await readFile(path.join(root, "bergamot", "LICENSE-MPL-2.0.txt"), "utf8")).trim();
  const bergamot = JSON.parse(
    await readFile(path.join(root, "node_modules", "@browsermt", "bergamot-translator", "package.json"), "utf8"));
  notices.push(
    `@browsermt/bergamot-translator ${bergamot.version} (${bergamot.license}) — bergamot/translator-worker.js · `
    + `bergamot-translator-worker.js · .wasm\n원본: https://github.com/browsermt/bergamot-translator\n\n${mpl}\n`);
  notices.push([
    "Mozilla Firefox Translations 번역 모델 (MPL-2.0) — 앱에 들어 있지 않습니다. 사람이 번역을 처음 쓸 때 받겠다고 하면",
    "https://github.com/ddiiwoong/madi/releases/tag/translation-models-1 에서 받아 %LOCALAPPDATA%\\Madi\\Translation 아래에 둡니다.",
    "모델은 Firefox 데스크톱 2.0판의 것을 바꾸지 않은 것이고, 같은 라이선스 전문이 그 릴리스에도 함께 있습니다.",
    "원본: https://github.com/mozilla/firefox-translations-models",
    "",
  ].join("\n"));
}
notices.push([
  "Mermaid 번들(diagrams/mermaid.min.js)에 든 꾸러미 가운데 MIT가 아닌 것:",
  "- elkjs — EPL-2.0 또는 GPL-3.0-or-later. 원본: https://github.com/kieler/elkjs (Eclipse ELK: https://github.com/eclipse/elk)",
  "- d3 — ISC, d3-sankey — BSD-3-Clause, dompurify — MPL-2.0 또는 Apache-2.0, chevrotain — Apache-2.0",
  "목록 전체와 받은 곳 · 해시는 저장소의 Sources/Madi/Resources/Diagrams/README.md에 있다.",
  "",
].join("\n"));
await writeFile(path.join(dist, "THIRD-PARTY.txt"),
  "마디 Windows판의 편집기에 묶인 꾸러미와 그 라이선스입니다.\n\n" + notices.join("\n" + "-".repeat(72) + "\n\n"));

const size = (await readFile(path.join(dist, "main.js"))).length;
const bergamotBytes = (await Promise.all(bergamotFiles.map(async (file) =>
  (await readFile(path.join(dist, "bergamot", file))).length))).reduce((sum, value) => sum + value, 0);
console.log(`dist/main.js ${(size / 1024).toFixed(0)} KB · 꾸러미 ${packages.size}개 · 글꼴 파일 ${fontFiles.length}개 · `
  + `diagrams ${diagramFiles.length}개 + KaTeX 글꼴 ${katexFonts.length}개 · `
  + `bergamot ${bergamotFiles.length + 2}개 ${(bergamotBytes / 1024 / 1024).toFixed(1)} MB`);
