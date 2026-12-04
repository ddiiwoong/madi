// 대조 — 같은 스크립트를 이 러너의 Edge 브라우저(같은 엔진, WebView2가 아님)에서. 창을 띄워(headless 아님) 127.0.0.1의 빈 쪽(안전한
// 맥락)에서 DevTools 프로토콜로 사람의 누름(userGesture)과 함께 평가한다. 쓰기: node edge-probe.mjs <폴더>
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";

const dir = path.resolve(process.argv[2] ?? "probe-edge");
fs.mkdirSync(dir, { recursive: true });
const script = fs.readFileSync(new URL("./translator-probe.js", import.meta.url), "utf8");
const candidates = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];
const edge = candidates.find((file) => fs.existsSync(file));
const write = (value) => {
  const text = JSON.stringify(value, null, 2);
  fs.writeFileSync(path.join(dir, "translator.json"), text);
  console.log(text);
};
if (!edge) {
  write({ probeError: "msedge.exe가 없다" });
  process.exit(0);
}

const server = http.createServer((_, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end("<!doctype html><title>probe</title><p>probe</p>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const page = `http://127.0.0.1:${server.address().port}/`;
const profile = path.join(dir, "profile");
const browser = spawn(edge, [
  `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--remote-allow-origins=*",
  "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let port;
for (let i = 0; i < 300 && !port; i++) {
  await sleep(100);
  try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch {}
}
if (!port) {
  write({ probeError: "Edge가 DevTools 포트를 열지 않았다" });
  browser.kill();
  process.exit(0);
}
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${page}`, { method: "PUT" })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => socket.addEventListener("open", resolve));
let next = 1;
const waiting = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.id && waiting.has(message.id)) {
    waiting.get(message.id)(message);
    waiting.delete(message.id);
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const id = next++;
  waiting.set(id, resolve);
  socket.send(JSON.stringify({ id, method, params }));
});
await sleep(2000);
const reply = await send("Runtime.evaluate", { expression: script, awaitPromise: true, returnByValue: true, userGesture: true });
write({ edge: version.Browser, userAgent: version["User-Agent"], reply });
socket.close();
browser.kill();
server.close();
process.exit(0);
