// 크롬북판을 dist/로 묶는다 — 정적 파일 한 벌이라 아무 정적 호스팅에나 올라간다.
//
// 편집기는 **Windows판의 것을 그대로** 쓴다(`windows/editor`): 그 빌드를 돌려 나온 dist를 복사한 뒤, 여기서는
//   1. 껍데기(host.js) — `window.chrome.webview`를 브라우저로 만들어 주는 고전 스크립트
//   2. index.html 고치기 — CSP에 worker-src 등을 더하고, 매니페스트와 host.js를 편집기보다 **먼저** 싣는다
//   3. 매니페스트 · 아이콘 · 서비스 워커
// 만 더한다. 편집기 쪽 파일은 한 줄도 고치지 않는다.
//
// esbuild · TypeScript는 `windows/editor/node_modules`의 것을 쓴다(여기에 npm 꾸러미를 따로 두지 않는다).

import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(root, "..");
const editor = path.join(repo, "windows", "editor");
const dist = path.join(root, "dist");

const require = createRequire(path.join(editor, "package.json"));
const { build } = await import(require.resolve("esbuild"));

// 1. 편집기 — Windows판의 빌드를 그대로 돌린다.
const editorBuild = spawnSync(process.execPath, ["build.mjs"], { cwd: editor, stdio: "inherit" });
if (editorBuild.status !== 0) throw new Error(`편집기 빌드가 실패했다 — 끝 코드 ${editorBuild.status}`);

await rm(dist, { recursive: true, force: true });
await cp(path.join(editor, "dist"), dist, { recursive: true });

// 2. 껍데기. 고전 스크립트(iife)여야 편집기 모듈보다 먼저 돈다 — 모듈은 미뤄지기 때문이다.
await build({
  absWorkingDir: root,
  entryPoints: ["src/main.ts"],
  outfile: path.join(dist, "host.js"),
  bundle: true,
  format: "iife",
  target: "chrome120",
  minify: true,
  sourcemap: "linked",
  legalComments: "none",
  logLevel: "warning",
});

// 3. index.html — 편집기의 것을 고친다. 자리를 못 찾으면 **조용히 넘어가지 않고 멈춘다**(빈 화면으로 나가는 것보다 낫다).
const htmlPath = path.join(dist, "index.html");
let html = await readFile(htmlPath, "utf8");

const moduleTag = '<script type="module" src="main.js"></script>';
if (html.split(moduleTag).length !== 2) throw new Error("index.html에서 편집기 모듈 태그를 하나만 찾지 못했다");
html = html.replace(
  moduleTag,
  [
    '<link rel="manifest" href="manifest.webmanifest">',
    '<meta name="theme-color" content="#ffffff">',
    '<link rel="icon" href="icons/icon-192.png" sizes="192x192" type="image/png">',
    // 껍데기가 먼저 — 편집기가 `window.chrome.webview`를 볼 수 있어야 한다.
    '<script src="host.js"></script>',
    moduleTag,
  ].join("\n"),
);

// CSP — 편집기의 것은 서비스 워커 · 매니페스트 · fetch를 모른다(WebView2에서는 쓰지 않으므로).
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: https:";
if (!html.includes(csp)) throw new Error("index.html의 CSP가 예상과 다르다 — 고치기 전에 확인이 필요하다");
html = html.replace(csp, `${csp}; worker-src 'self'; connect-src 'self'; manifest-src 'self'`);

// 메뉴 막대의 모양 — 편집기의 style.css 뒤에 싣는다.
const styleTag = '<link rel="stylesheet" href="style.css">';
if (html.split(styleTag).length !== 2) throw new Error("index.html에서 스타일 태그를 하나만 찾지 못했다");
html = html.replace(styleTag, `${styleTag}\n<link rel="stylesheet" href="menu.css">`);

await writeFile(htmlPath, html);
await cp(path.join(root, "menu.css"), path.join(dist, "menu.css"));

// 4. 매니페스트 · 아이콘.
await cp(path.join(root, "manifest.webmanifest"), path.join(dist, "manifest.webmanifest"));
await mkdir(path.join(dist, "icons"), { recursive: true });
for (const icon of ["icon-192.png", "icon-512.png"]) {
  await cp(path.join(root, "icons", icon), path.join(dist, "icons", icon));
}

// 5. 서비스 워커 — 앱 껍데기만 미리 받는다(다이어그램 · 번역 엔진은 처음 쓸 때).
const chunks = (await readdir(path.join(dist, "chunks"))).filter((file) => file.endsWith(".js")).map((file) => `chunks/${file}`);
const fonts = (await readdir(path.join(dist, "fonts"))).filter((file) => file.endsWith(".otf")).map((file) => `fonts/${file}`);
const shell = [
  "./",
  "index.html",
  "style.css",
  "menu.css",
  "main.js",
  "host.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  ...chunks.sort(),
  ...fonts.sort(),
];

const hash = createHash("sha256");
for (const file of shell.filter((name) => name !== "./")) hash.update(await readFile(path.join(dist, file)));
const version = hash.digest("hex").slice(0, 12);

const workerTemplate = await readFile(path.join(root, "sw.js"), "utf8");
for (const placeholder of ["__VERSION__", "__SHELL__"]) {
  if (!workerTemplate.includes(placeholder)) throw new Error(`sw.js에 ${placeholder}가 없다`);
}
await writeFile(
  path.join(dist, "sw.js"),
  workerTemplate.replace("__VERSION__", version).replace("__SHELL__", JSON.stringify(shell, null, 2)),
);

// 6. 고친 것이 실제로 들어갔는가 — 빌드가 스스로 본다.
const built = await readFile(htmlPath, "utf8");
const hostAt = built.indexOf('<script src="host.js">');
const editorAt = built.indexOf(moduleTag);
if (hostAt < 0 || editorAt < 0 || hostAt > editorAt) throw new Error("host.js가 편집기 모듈보다 먼저 실리지 않는다");
if (!built.includes("worker-src 'self'")) throw new Error("CSP에 worker-src가 들어가지 않았다");
if (!built.includes('rel="manifest"')) throw new Error("매니페스트 링크가 들어가지 않았다");

const size = (await readFile(path.join(dist, "host.js"))).length;
console.log(
  `dist/host.js ${(size / 1024).toFixed(1)} KB · 껍데기 파일 ${shell.length}개(미리 받음) · 판 ${version}`,
);

// 7. 확장 프로그램 판 — 서버 없이 크롬북에 **폴더째** 설치한다(압축해제된 확장 프로그램). 웹 앱 전용 파일(서비스 워커 ·
// 웹 매니페스트)과 1단계에서 쓰지 않는 번역 엔진, 소스 맵은 뺀다.
const extension = path.join(root, "dist-extension");
await rm(extension, { recursive: true, force: true });
await cp(dist, extension, {
  recursive: true,
  filter: (source) =>
    !["sw.js", "manifest.webmanifest", "bergamot"].includes(path.basename(source)) && !source.endsWith(".map"),
});

const webOnly = ['<link rel="manifest" href="manifest.webmanifest">\n', "; manifest-src 'self'"];
let page = await readFile(path.join(extension, "index.html"), "utf8");
for (const text of webOnly) {
  if (!page.includes(text)) throw new Error(`index.html에 지울 것이 없다: ${text.trim()}`);
  page = page.replace(text, "");
}
await writeFile(path.join(extension, "index.html"), page);

// 판 번호는 Windows판의 것(편집기가 같다) 뒤에 크롬북판만의 번호를 붙인다 — 껍데기만 고쳐 다시 낼 때 이 번호를 올리고,
// 앱의 판이 오르면 1로 되돌린다.
const chromeosRevision = 1;
const project = await readFile(path.join(repo, "windows", "Madi.Windows", "Madi.Windows.csproj"), "utf8");
const appVersion = project.match(/<Version>(\d+\.\d+\.\d+)<\/Version>/)?.[1];
if (!appVersion) throw new Error("Madi.Windows.csproj에서 판 번호를 읽지 못했다");
const extensionVersion = `${appVersion}.${chromeosRevision}`;
const extensionManifest = JSON.parse(await readFile(path.join(root, "extension", "manifest.json"), "utf8"));
extensionManifest.version = extensionVersion;
await writeFile(path.join(extension, "manifest.json"), `${JSON.stringify(extensionManifest, null, 2)}\n`);
await cp(path.join(root, "extension", "background.js"), path.join(extension, "background.js"));

// `_`로 시작하는 이름이 하나라도 있으면 Chrome이 폴더를 불러오지 않는다.
const reserved = (await readdir(extension, { recursive: true })).filter((name) => path.basename(name).startsWith("_"));
if (reserved.length > 0) throw new Error(`확장에 넣을 수 없는 이름: ${reserved.join(", ")}`);
console.log(`dist-extension/ · 판 ${extensionVersion}`);
