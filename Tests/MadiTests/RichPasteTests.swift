import Foundation
import XCTest

/// 서식 있는 글 붙여 넣기 — Word · 한글 · Google 문서 · Pages · 웹 페이지 · Excel에서 복사한 것을 마크다운으로.
///
/// 사례는 Windows판의 시험(`windows/editor/test/richpaste.test.ts`)에서 그대로 옮겼다. 두 판의 규칙이 갈리면
/// 같은 글을 붙여 넣어도 다른 마크다운이 나오므로, **같은 글로 같은 결과**를 요구한다.
final class RichPasteTests: XCTestCase {

    private func paste(_ html: String) -> String? {
        RichPaste.markdown(fromHTML: html)
    }

    /// Google 문서는 전체를 `<b style="font-weight:normal">`로 감싼다 — 태그만 보면 문서가 통째로 굵어진다.
    /// 굵게 · 기울임은 인라인 스타일로 적고, 주소의 공백은 `%20`이 된다.
    func testGoogleDocsWrapperIsNotBold() {
        let html = #"<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1">"#
            + #"<h1 dir="ltr"><span style="font-size:20pt;font-family:Arial;font-weight:400;">회의록</span></h1>"#
            + #"<p dir="ltr"><span style="font-family:Arial;font-weight:400;">오늘은 </span>"#
            + #"<span style="font-family:Arial;font-weight:700;">새 기능</span>"#
            + #"<span style="font-family:Arial;font-weight:400;">과 </span>"#
            + #"<span style="font-family:Arial;font-style:italic;">기울임</span>"#
            + #"<span style="font-family:Arial;"> · </span><a href="https://example.com/a b" style="text-decoration:none;">"#
            + #"<span style="font-family:Arial;color:#1155cc;text-decoration:underline;">링크</span></a></p><br>"#
            + #"<ul><li aria-level="1"><p role="presentation"><span style="font-family:Arial;">하나</span></p></li>"#
            + #"<ul><li aria-level="2"><p role="presentation"><span style="font-family:Arial;">하나-1</span></p></li></ul>"#
            + #"<li aria-level="1"><p role="presentation"><span style="font-family:Arial;">둘</span></p></li></ul>"#
            + #"<ul><li role="checkbox" aria-checked="true"><p><span>한 일</span></p></li></ul></b>"#
        XCTAssertEqual(paste(html), [
            "# 회의록",
            "",
            "오늘은 **새 기능**과 *기울임* · [링크](https://example.com/a%20b)",
            "",
            "- 하나",
            "  - 하나-1",
            "- 둘",
            "",
            "- [x] 한 일",
        ].joined(separator: "\n"))
    }

    /// Word의 목록은 `<ul>`이 아니라 `mso-list` 스타일의 문단이다. 표식 글자(`·` · `1.`)는 조건부 주석 안의
    /// `mso-list:Ignore` 칸에 있어 글에서 빼고, 단계와 번호 꼴만 읽는다.
    func testWordListParagraphsBecomeLists() {
        func marker(_ sign: String) -> String {
            #"<!--[if !supportLists]--><span style='font-family:Symbol'><span style='mso-list:Ignore'>"# + sign
                + #"<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><!--[endif]-->"#
        }
        func item(_ list: String, _ level: Int, _ sign: String, _ text: String) -> String {
            "<p class=MsoListParagraph style='margin-left:20.0pt;mso-list:\(list) level\(level) lfo1'>"
                + "\(marker(sign))\(text)<o:p></o:p></p>"
        }
        let html = #"<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body lang=KO>"#
            + "<!--StartFragment--><p class=MsoTitle>보고서</p><h1><span lang=EN-US>1. 개요</span></h1>"
            + "<p class=MsoNormal><b>굵게</b> 그리고 <i>기울임</i>, <s>지움</s>, <u>밑줄</u><o:p></o:p></p>"
            + item("l0", 1, "·", "첫째") + item("l0", 2, "o", "<b>아래</b>")
            + item("l0", 3, "§", "더 아래") + item("l0", 1, "·", "둘째")
            + "<p class=MsoNormal><o:p>&nbsp;</o:p></p>"
            + item("l1", 1, "1.", "번호") + item("l1", 2, "가.", "하위") + item("l1", 1, "2.", "번호 둘")
            + #"<p class=MsoNormal><span style='font-family:"Courier New"'>let x = 1</span>을 쓴다<o:p></o:p></p>"#
            + "<!--EndFragment--></body></html>"
        XCTAssertEqual(paste(html), [
            "# 보고서", "", "# 1. 개요", "",
            "**굵게** 그리고 *기울임*, ~~지움~~, 밑줄", "",
            "- 첫째", "  - **아래**", "    - 더 아래", "- 둘째", "",
            "1. 번호", "   1. 하위", "2. 번호 둘", "",
            "`let x = 1`을 쓴다",
        ].joined(separator: "\n"), "밑줄은 마크다운에 없어 글만 남는다")
    }

    /// Word의 번호 붙은 제목은 번호가 표식 칸에 있어 글에서 빠진다 — 되살린다.
    func testWordNumberedHeadingKeepsItsNumber() {
        let html = "<h2 style='mso-list:l2 level2 lfo3'><!--[if !supportLists]--><span><span style='mso-list:Ignore'>"
            + "1.2.<span>&nbsp;</span></span></span><!--[endif]-->범위</h2>"
        XCTAssertEqual(paste(html), "## 1.2. 범위")
    }

    /// 표 — 첫 줄이 머리(머리 칸의 굵게는 뺀다), 맞춤, 합친 칸은 빈 칸, `|`는 이스케이프(코드 조각 안은 그대로).
    func testTablesBecomeGFMTables() {
        let word = "<table class=MsoTableGrid border=1><tr><td><p class=MsoNormal><b>이름<o:p></o:p></b></p></td>"
            + "<td><p class=MsoNormal><b>값</b></p></td></tr><tr><td><p class=MsoNormal>a|b</p><p>둘째 문단</p></td>"
            + "<td><p class=MsoNormal><code>x|y</code></p></td></tr></table>"
        XCTAssertEqual(paste(word), "| 이름 | 값 |\n| --- | --- |\n| a\\|b 둘째 문단 | `x|y` |")

        let excel = "<html><body><table border=0><!--StartFragment-->"
            + "<tr><td align=center>이름</td><td align=right>수</td><td>비고</td></tr>"
            + #"<tr><td rowspan=2>사과</td><td align=right>3</td><td style="font-weight:700">좋음</td></tr>"#
            + "<tr><td align=right>4</td><td></td></tr>"
            + "<tr><td colspan=2>합계</td><td>7</td></tr><!--EndFragment--></table></body></html>"
        XCTAssertEqual(paste(excel), [
            "| 이름 | 수 | 비고 |",
            "| :---: | ---: | --- |",
            "| 사과 | 3 | **좋음** |",
            "|  | 4 |  |",
            "| 합계 |  | 7 |",
        ].joined(separator: "\n"))
    }

    /// 표 칸의 `<br>`은 `<br>` — 마디의 격자가 그 자리에서 줄을 바꾼다(마디에서 복사한 표가 그대로 돌아온다). 칸 앞뒤의 것은
    /// 떼고, 글로 쓴 `<br>`(`&lt;br&gt;`)은 이스케이프한 글자, 칸 안의 문단은 전처럼 띄어쓰기. Windows판 시험과 같은 사례.
    func testTableCellBreaksStayBreaks() {
        let head = "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr>"
        func row(_ cells: String) -> String? {
            paste("\(head)\(cells)</tr></tbody></table>")?.components(separatedBy: "\n").dropFirst(2).first
        }
        XCTAssertEqual(row("<td>한 줄<br>두 줄</td><td>x</td>"), "| 한 줄<br>두 줄 | x |")
        XCTAssertEqual(row("<td><br>글 <br/> 둘<br></td><td><b>굵게<br>이어서</b></td>"), "| 글<br>둘 | **굵게<br>이어서** |")
        XCTAssertEqual(row("<td>&lt;br&gt; 글자</td><td><p>첫 문단</p><p>둘째</p></td>"), "| \\<br> 글자 | 첫 문단 둘째 |")
        XCTAssertEqual(paste("<p><b>한 줄</b><br>두 줄</p>"), "**한 줄**\n두 줄", "칸 밖(문단)의 `<br>`은 전처럼 줄바꿈")
    }

    /// 웹 페이지 — 제목 · 인라인 코드 · 코드 블록(언어는 GitHub의 클래스에서) · 인용 · 할 일 · 구분선 · 그림.
    /// 뜻이 생기는 글자만 이스케이프한다: `*.md`의 `*`는 붙이고 `5 * 3` · `snake_case` · `C:\Users` · `3~5개`는 그대로.
    func testWebPageConstructs() {
        let html = #"<h2 style="color: rgb(31, 35, 40);">설치</h2><p><span style="font-weight: 400;">명령은 <code>npm i</code>, "#
            + #"파일은 *.md와 snake_case, 5 * 3, C:\Users, 3~5개</span></p>"#
            + #"<div class="highlight highlight-source-shell"><pre>npm install"# + "\n" + "npm test\n</pre></div>"
            + "<blockquote><p>인용 <strong>굵게</strong></p><p>둘째 줄</p></blockquote>"
            + #"<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" disabled checked> 끝낸 일</li>"#
            + #"<li class="task-list-item"><input type="checkbox" disabled> 남은 일</li></ul><hr>"#
            + #"<p><img src="https://example.com/a.png" alt="그림 [1]"> <img src="data:image/png;base64,AAAA" alt="x">"#
            + #"<img src="file:///C:/Users/someone/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png"></p>"#
        XCTAssertEqual(paste(html), [
            "## 설치", "",
            #"명령은 `npm i`, 파일은 \*.md와 snake_case, 5 * 3, C:\Users, 3~5개"#, "",
            "```shell", "npm install", "npm test", "```", "",
            "> 인용 **굵게**", ">", "> 둘째 줄", "",
            "- [x] 끝낸 일", "- [ ] 남은 일", "", "---", "",
            #"![그림 \[1\]](https://example.com/a.png)"#,
        ].joined(separator: "\n"), "그림은 웹 주소만 — `data:`와 Word의 임시 파일은 버린다")
    }

    /// 목록 — 시작 번호, 항목 안의 문단과 하위 목록, 할 일이 아닌 `[ ]`는 상자가 되지 않게 이스케이프.
    func testListStructure() {
        XCTAssertEqual(paste(#"<ol start="3"><li><p>셋</p><p>셋의 둘째 문단</p><ul><li>아래</li></ul></li><li>[ ] 상자 아님</li></ol>"#),
                       "3. 셋\n\n   셋의 둘째 문단\n   - 아래\n4. \\[ ] 상자 아님")
    }

    /// 표식은 스타일이 바뀌는 자리에만, 오래 가는 것이 바깥에, 공백은 표식 바깥에.
    func testInlineMarkersCollapseAndNest() {
        XCTAssertEqual(paste("<p><b>굵게 <i>둘 다</i></b><i> 기울임만</i> 그리고 <b>a</b><b>b</b></p>"),
                       "**굵게 *둘 다*** *기울임만* 그리고 **ab**")
        XCTAssertEqual(paste("<p><b>앞 </b>뒤 <i> 기울임 </i>끝</p>"), "**앞** 뒤 *기울임* 끝")
        XCTAssertEqual(paste("<p><span>5 </span><span>* 3</span> <b>b</b></p>"), "5 * 3 **b**",
                       "낱말마다 <span>을 다는 앱(Chromium · Word)에서도 이은 글로 이스케이프를 본다")
        XCTAssertEqual(paste("<p><i><b>둘</b>하나</i></p>"), "***둘**하나*")
        XCTAssertEqual(paste(#"<p><a href="https://a.kr"><b>굵은 링크</b></a>를</p>"#), "[**굵은 링크**](https://a.kr)를")
    }

    /// 한글 조사 — CommonMark는 문장 부호 바로 뒤의 닫는 `**`를 뒤에 글자가 붙으면 표식으로 읽지 않는다.
    /// 그 문장 부호를 표식 바깥으로 옮긴다(괄호 하나가 덜 굵다).
    func testPunctuationMovesOutsideMarkersForKoreanParticles() {
        XCTAssertEqual(paste(#"<p><b>마디(Madi)</b>는 <b>"따옴표"</b>를</p>"#), #"**마디(Madi**)는 **"따옴표**"를"#)
        XCTAssertEqual(paste("<p>이것은<b>(중요)</b>.</p>"), "이것은(**중요)**.")
        XCTAssertEqual(paste("<p><b>마디(Madi)</b> 는</p>"), "**마디(Madi)** 는", "옮길 필요가 없으면 그대로")
    }

    /// 줄 머리에서 블록이 되는 글과 코드 조각 안의 `` ` ``.
    func testEscapes() {
        XCTAssertEqual(paste("<p>1. 번호처럼 <b>굵게<br>다음 줄</b><br># 샵<br>- 대시<br>&gt; 꺾쇠<br>===<br>$$x$$</p>"),
                       "1\\. 번호처럼 **굵게**\n**다음 줄**\n\\# 샵\n\\- 대시\n\\> 꺾쇠\n\\===\n\\$$x$$")
        XCTAssertEqual(paste("<p>코드 <code>a`b</code> 와 <code>`x</code></p>"), "코드 ``a`b`` 와 `` `x ``")
        XCTAssertEqual(paste("<p><b>a</b> &lt;div&gt; &amp;amp; [x](y) ~~z~~</p>"),
                       #"**a** \<div> \&amp; [x\](y) \~\~z\~\~"#)
    }

    /// `<pre>` 안에 단추 · 언어 라벨이 있으면(ChatGPT) `<code>`만, 울타리는 코드 속의 `` ` ``보다 길게.
    func testCodeBlocks() {
        let chatgpt = #"<pre><div><div>python</div><div>Copy code</div></div><div><code class="!whitespace-pre hljs language-python">"#
            + "print(\"hi\")\nx = ```a```</code></div></pre><p>본문</p>"
        XCTAssertEqual(paste(chatgpt), "````python\nprint(\"hi\")\nx = ```a```\n````\n\n본문")
        XCTAssertEqual(paste(#"<h3>예</h3><pre class="lang-js"><div>let a</div><div>let b</div></pre>"#),
                       "### 예\n\n```js\nlet a\nlet b\n```")
    }

    /// 옮기지 않는 때 — 그러면 늘 하던 대로 글만 붙는다.
    func testNotConverted() {
        let vscode = #"<meta charset='utf-8'><div style="color: #cccccc;background-color: #1f1f1f;"#
            + #"font-family: Consolas, 'Courier New', monospace;font-weight: normal;font-size: 14px;"#
            + #"line-height: 19px;white-space: pre;"><div><span style="color: #569cd6;">const</span> a = 1;</div></div>"#
        XCTAssertNil(paste(vscode), "코드 편집기에서 복사한 것 — 색만 입힌 고정폭 덩이 하나")
        XCTAssertNil(paste(#"<pre style="font-family:'JetBrains Mono',monospace;"><span>fun main()</span></pre>"#))
        XCTAssertNil(paste(#"<span style="font-family: Arial; color: red; text-decoration: underline">그냥 글 *별표* 와 snake_case</span>"#),
                     "밑줄 · 색 · 글꼴은 마크다운에 없다 — 옮기면 `*`에 `\\`만 붙는다")
        XCTAssertNil(paste("<p>문단 하나</p><p>문단 둘</p>"))
        XCTAssertNil(paste("<table><tr><td>하나</td></tr></table>"), "Excel의 한 칸")
        XCTAssertNil(paste("<table><tr><td>한 줄</td><td>두 칸</td></tr></table>"), "머리뿐인 표가 된다")
        XCTAssertNil(paste(""))
        XCTAssertNil(paste("<p><b> </b></p>"))
    }

    /// 안전 — 스크립트 주소는 링크가 아니고, 숨긴 글 · 스타일 · 스크립트는 버린다.
    func testUnsafeAndHiddenContentIsDropped() {
        XCTAssertEqual(paste(#"<p><a href="javascript:alert(1)">누름</a> <a href=" data:text/html,x">데이터</a> <b>굵게</b></p>"#),
                       "누름 데이터 **굵게**")
        XCTAssertEqual(paste("<style>p{color:red}</style><script>alert(1)</script>"
            + #"<p><b>보임</b><span style="display:none">숨김</span><span hidden>숨김</span>"#
            + #"<span style="mso-hide:all">숨김</span></p>"#), "**보임**")
    }

    /// 메일의 레이아웃 표(`role="presentation"`, 칸 안에 또 표)는 표가 아니라 글이다.
    func testLayoutTablesAreUnwrapped() {
        XCTAssertEqual(paste(#"<table role="presentation"><tr><td><h2>안내</h2></td></tr>"#
            + "<tr><td><p><b>날짜</b>: 내일</p></td></tr></table>"), "## 안내\n\n**날짜**: 내일")
        XCTAssertEqual(paste("<table><tr><td><table><tr><td><b>안</b></td><td>표</td></tr></table></td></tr></table>"),
                       "**안**\n\n표")
    }

    /// 놓는 자리 — 블록은 제 줄에(앞뒤에 글이 있으면 빈 줄 하나), 한 줄 글은 그 자리에.
    func testPlacement() {
        XCTAssertEqual(RichPaste.placed("**굵게**", before: "앞 ", after: " 뒤"), "**굵게**")
        XCTAssertEqual(RichPaste.placed("# 제목", before: "앞 글", after: ""), "\n\n# 제목")
        XCTAssertEqual(RichPaste.placed("- a\n- b", before: "", after: "뒤 글"), "- a\n- b\n\n")
        XCTAssertEqual(RichPaste.placed("| a |\n| --- |", before: "  ", after: "  "), "| a |\n| --- |")
    }

    // MARK: 망가뜨려 보기 — 규칙을 하나씩 되돌리면 어떤 시험이 빨개지는가

    /// 기준선: 아무것도 망가뜨리지 않은 길은 통과한다. 이 시험이 없으면 아래 변형 시험들이
    /// **환경 때문에** 모두 실패해도 "변형이 잡혔다"로 읽힌다.
    func testBaselineHoldsWithNothingMutated() {
        XCTAssertEqual(paste("<p><b>굵게</b></p>"), "**굵게**")
        XCTAssertEqual(paste("<h1>제목</h1>"), "# 제목")
        XCTAssertNil(paste("<p>그냥 글</p>"))
    }

    /// 변형 1 — 인라인 스타일을 태그보다 먼저 보면(스타일이 지지 않으면) Google 문서의 바깥 `<b>`가 이긴다.
    func testMutationInlineStyleMustBeatTheTag() {
        let html = #"<b style="font-weight:normal"><span style="font-weight:700">굵게</span> 그냥</b>"#
        XCTAssertEqual(paste(html), "**굵게** 그냥")
        // 스타일을 무시하고 태그만 읽는 규칙을 손으로 되돌려 본 것 — 그러면 "**굵게 그냥**"이 나온다.
        guard case let .element(bold)? = HTMLParser.parse(html).children.first else {
            return XCTFail("태그를 읽지 못했다")
        }
        let styled = RichPaste.styled(bold, bold.tag, RichPaste.Context.base)
        XCTAssertFalse(styled.bold, "인라인 스타일 `font-weight:normal`이 태그를 이겨야 한다")
    }

    /// 변형 2 — `mso-list:Ignore` 칸을 숨기지 않으면 Word 목록의 글에 표식 글자(`·`)가 섞인다.
    func testMutationWordMarkerMustStayHidden() {
        let marker = HTMLParser.parse("<span style='mso-list:Ignore'>·</span>")
        guard case let .element(span)? = marker.children.first else { return XCTFail("태그를 읽지 못했다") }
        XCTAssertTrue(RichPaste.isWordMarker(span))
        XCTAssertTrue(RichPaste.hidden(span), "숨기지 않으면 글이 `· 첫째`가 된다")
    }

    /// 변형 3 — 코드 편집기 판정을 끄면 VS Code에서 복사한 코드가 마크다운으로 옮겨진다.
    func testMutationCodeCopyDetectionGuardsPlainPaste() {
        let html = #"<div style="white-space: pre;font-family: Menlo, monospace"><span>let a = **1**</span></div>"#
        XCTAssertTrue(RichPaste.isCodeCopy(HTMLParser.parse(html)))
        XCTAssertNil(paste(html), "판정을 끄면 `**1**`이 굵게로 읽혀 코드가 바뀐다")
    }

    /// 변형 4 — 문장 부호 옮기기를 끄면 `**마디(Madi)**는`이 그대로 나와 굵게로 읽히지 않는다.
    func testMutationFlankingFixIsWhatMakesKoreanParticlesBold() {
        var tokens: [RichPaste.Token] = [
            .text("마디(Madi)", plain: true),
            .mark(open: false, key: "bold", mark: "**"),
            .text("는", plain: true),
        ]
        let before = tokens.map(\.rendered).joined()
        RichPaste.fixFlanking(&tokens)
        XCTAssertEqual(before, "마디(Madi)**는")
        XCTAssertEqual(tokens.map(\.rendered).joined(), "마디(Madi**)는", "고치지 않으면 굵게가 아니다")
    }
}
