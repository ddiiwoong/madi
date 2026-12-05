"use strict";
// DiagramRenderer.swift가 부른다. 원문은 인자로 받는다 — 코드에 끼워 넣지 않는다.
//
// 돌려주는 것은 그린 상자의 자리와 크기다. 앱이 그 자리를 PDF로 받는다.
// 원문이 틀리면 Mermaid·KaTeX의 오류를 그대로 던진다 — 앱이 기록 창에 그 문장을 남긴다.

let counter = 0;

// 인라인 수식이 **글자로 차지하는 상자.** 가로는 KaTeX가 조각마다 놓는 `.base`의 합이고, 세로는
// 그 안의 `.strut`이다 — KaTeX가 조각의 높이와 깊이를 그 한 줄(`height`, `vertical-align`)에 적어
// 두므로 수식에 바싹 붙는다.
//
// 고르개가 두 벌인 까닭: KaTeX 0.17에서 `.base`·`.strut`이 `.katex-base`·`.katex-strut`으로 바뀌었다
// (이 번들이 쓰는 이름이다). 옛 이름도 함께 두어 번들을 올려도 조용히 빗나가지 않게 한다.
//
// 바깥 상자를 재면 안 된다: `.katex`도 `.base`도 inline-block이라 높이가 **줄 상자**이고, 거기에는
// KaTeX의 `line-height: 1.2`가 바닥으로 깔린다 — 15px의 `x` 하나가 25px로 나왔다(실측). 그 높이가
// 줄 높이로 가면 수식이 든 줄만 눈에 띄게 벌어진다.
function formulaBox(element) {
  const bases = element.querySelectorAll(".katex-html > .katex-base, .katex-html > .base");
  const struts = element.querySelectorAll(".katex-html .katex-strut, .katex-html .strut");
  if (!bases.length) return element.getBoundingClientRect();
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const base of bases) {
    const r = base.getBoundingClientRect();
    left = Math.min(left, r.left); right = Math.max(right, r.right);
  }
  for (const strut of struts) {
    const r = strut.getBoundingClientRect();
    top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom);
  }
  if (!struts.length || !(bottom > top)) {
    for (const base of bases) {
      const r = base.getBoundingClientRect();
      top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom);
    }
  }
  return { left: left, right: right, top: top, bottom: bottom,
           width: right - left, height: bottom - top };
}

async function renderBlock(kind, source, dark, fontSize, color, fontFamily, inline) {
  const out = document.getElementById("out");
  out.innerHTML = "";
  out.style.fontSize = fontSize + "px";
  out.style.color = color;
  out.style.fontFamily = fontFamily;

  // 글줄 안에 놓을 수식의 기준선을 잡는 자리. 높이 0인 inline-block은 아래 끝이 글줄의
  // 기준선에 놓이므로(CSS 인라인 레이아웃), 그 상자의 bottom이 곧 기준선이다.
  let baselineMark = null;
  // 잴 상자. 인라인 수식은 **수식 자신의 상자**를 잰다 — #out의 줄 상자를 재면 KaTeX의
  // line-height(1.2)와 바깥 글꼴의 strut까지 들어가, 15px 수식 하나가 27px 높이로 찍힌다
  // (실측). 그만큼이 줄 높이로 가면 수식이 든 줄만 눈에 띄게 벌어진다.
  let measured = out;

  if (kind === "math") {
    if (inline) {
      baselineMark = document.createElement("span");
      baselineMark.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      out.appendChild(baselineMark);
      measured = out.appendChild(document.createElement("span"));
      measured.style.cssText = "display:inline-block";
    }
    // trust: false — \href·\includegraphics 같은 바깥을 부르는 명령을 받지 않는다.
    katex.render(source, measured, { displayMode: !inline, throwOnError: true, output: "html", trust: false });
  } else {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",        // 라벨의 HTML·스크립트·click 동작을 걷어 낸다
      theme: dark ? "dark" : "default",
      fontFamily: fontFamily,
      themeVariables: { fontFamily: fontFamily },
      // 간트는 그릴 자리의 폭을 그대로 쓴다. 숨은 페이지의 폭(1200)을 따라가면 글 넓이로
      // 줄일 때 글자가 작아진다 — 본문 글 넓이쯤으로 정해 둔다.
      gantt: { useWidth: 800 },
    });
    counter += 1;
    const result = await mermaid.render("madi-diagram-" + counter, source);
    out.innerHTML = result.svg;
    // Mermaid는 그림을 width="100%"로 준다. 그대로 두면 상자가 페이지 폭을 따라가므로
    // 그림 자신의 크기(viewBox)로 고정한다.
    const svg = out.querySelector("svg");
    const box = svg && svg.viewBox && svg.viewBox.baseVal;
    if (box && box.width > 0) {
      svg.removeAttribute("width");
      svg.style.maxWidth = "none";
      svg.style.width = box.width + "px";
      svg.style.height = box.height + "px";
    }
  }

  // 글꼴 받기는 레이아웃이 시작한다. 먼저 재게 하고 기다려야 한다 — 그러지 않으면
  // fonts.ready가 받기 전에 끝나 수식이 글꼴 없이 찍힌다(실측: ∫·e·π가 빠졌다).
  out.getBoundingClientRect();
  await document.fonts.ready;
  const box = baselineMark ? formulaBox(measured) : measured.getBoundingClientRect();
  // 인라인 수식은 글자에 바싹 붙은 상자라 가장자리의 안티에일리어싱이 잘릴 수 있다 — 1px씩 넓힌다
  // (블록은 #out의 padding 2px가 그 몫을 한다).
  const pad = baselineMark ? 1 : 0;
  const rect = { left: box.left - pad, top: box.top - pad,
                 bottom: box.bottom + pad, width: box.width + pad * 2, height: box.height + pad * 2 };
  // 기준선 아래로 내려간 양. 넓힌 1px도 그림에 함께 찍히므로 그려 놓으면 들어맞는다.
  const depth = baselineMark ? rect.bottom - baselineMark.getBoundingClientRect().bottom : 0;
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height, depth: depth };
}
