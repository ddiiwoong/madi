import AppKit
import XCTest

/// 보이는 대로 복사 — 라이브 프리뷰에서 ⌘C를 누르면 **보이는 글**(`MarkdownVisibleText`)과 그 서식의
/// HTML(`MarkdownHTML`)을 대지에 둔다. 사례는 Windows판의 시험(`windows/editor/test/copy.test.ts`)에서
/// 옮겼고, 마디 macOS판의 화면이 Windows판과 다른 곳은 그 자리에 적었다.
final class VisibleCopyTests: XCTestCase {

    private let mono = "font-family:Menlo,'SF Mono','D2Coding',monospace"
    private let cell = "border:1px solid #c8c8c8;padding:4px 8px"

    private func html(_ markdown: String) -> String {
        MarkdownHTML.html(ofMarkdown: markdown)
    }

    private func visible(_ markdown: String) -> String {
        MarkdownVisibleText.text(inMarkdown: markdown)
    }

    // MARK: HTML

    func testInlineHTML() {
        XCTAssertEqual(html("앞 **굵게** *기울* ~~취소~~ `a<b` [링크](https://a.kr \"제목\") <https://b.kr> 끝  \n둘째\n셋째"),
                       "<p>앞 <strong>굵게</strong> <em>기울</em> <del>취소</del> <code style=\"\(mono)\">a&lt;b</code> "
                       + "<a href=\"https://a.kr\">링크</a> <a href=\"https://b.kr\">https://b.kr</a> 끝<br>둘째<br>셋째</p>")
        XCTAssertEqual(html("***둘 다*** 와 **[굵은 링크](https://a.kr)**"),
                       "<p><em><strong>둘 다</strong></em> 와 <strong><a href=\"https://a.kr\">굵은 링크</a></strong></p>")
        XCTAssertEqual(html("별 \\* 하나 &amp; 끝"), "<p>별 \\* 하나 &amp;amp; 끝</p>",
                       "마디는 `\\`와 글자 참조를 화면에서도 감추지 않는다 — 보이는 대로가 규칙이다(Windows판은 푼다)")
        XCTAssertEqual(visible("별 \\* 하나 &amp; 끝"), "별 \\* 하나 &amp; 끝")
    }

    func testBlockHTML() {
        XCTAssertEqual(html("# 하나\n\n제목 둘\n---\n\n### 셋"), "<h1>하나</h1><h2>제목 둘</h2><h3>셋</h3>")
        XCTAssertEqual(html("- 하나\n  - 둘\n- [x] 됨\n- [ ] 안 됨\n\n3. 셋\n4. 넷"),
                       "<ul><li>하나<ul><li>둘</li></ul></li><li>☑ 됨</li><li>☐ 안 됨</li></ul>"
                       + "<ol start=\"3\"><li>셋</li><li>넷</li></ol>")
        XCTAssertEqual(html("- 첫 문단\n\n  둘째 문단"), "<ul><li><p>첫 문단</p><p>둘째 문단</p></li></ul>")
        XCTAssertEqual(html("> 인용 **굵게**\n> 둘째\n\n---\n\n> [!WARNING]\n> 조심"),
                       "<blockquote><p>인용 <strong>굵게</strong><br>둘째</p></blockquote><hr>"
                       + "<blockquote><p><strong>Warning</strong></p><p>조심</p></blockquote>")
    }

    func testCodeHTML() {
        XCTAssertEqual(html("```js\nif (a < b) {\n  go()\n}\n```"),
                       "<pre style=\"\(mono)\"><code class=\"language-js\">if (a &lt; b) {\n  go()\n}</code></pre>")
        XCTAssertEqual(html("- 목록\n  ```sh\n  ls\n    -la\n  ```"),
                       "<ul><li>목록<pre style=\"\(mono)\"><code class=\"language-sh\">ls\n  -la</code></pre></li></ul>",
                       "울타리의 들여쓰기만 뗀다 — 코드 안에서 더 들여 쓴 줄은 그대로")
        XCTAssertEqual(MarkdownHTML.html(ofCode: "a < b\r\nc"),
                       "<pre style=\"\(mono)\"><code>a &lt; b\nc</code></pre>")
    }

    func testTableHTML() {
        XCTAssertEqual(html("| 이름 | 수 | 비고 |\n| :--- | ---: | :---: |\n| **a** | 1 | x \\| y |\n| b |"),
                       "<table style=\"border-collapse:collapse\"><thead><tr>"
                       + "<th style=\"\(cell);text-align:left\">이름</th><th style=\"\(cell);text-align:right\">수</th>"
                       + "<th style=\"\(cell);text-align:center\">비고</th></tr></thead><tbody><tr>"
                       + "<td style=\"\(cell);text-align:left\"><strong>a</strong></td>"
                       + "<td style=\"\(cell);text-align:right\">1</td>"
                       + "<td style=\"\(cell);text-align:center\">x \\| y</td></tr><tr>"
                       + "<td style=\"\(cell);text-align:left\">b</td>"
                       + "<td style=\"\(cell);text-align:right\"></td>"
                       + "<td style=\"\(cell);text-align:center\"></td></tr></tbody></table>",
                       "`\\|`의 `\\`는 남는다 — 마디의 격자도 그 글자를 그린다(Windows판은 뗀다)")
        // 칸 안의 `<br>`은 줄바꿈(격자와 같다), 코드 안의 것 · `\<br>`(이스케이프)은 글. 칸 밖의 `<br>`은 전처럼 글.
        XCTAssertEqual(html("| a |\n|---|\n| 한 줄<br>두 줄 `<br>` \\<br> |"),
                       "<table style=\"border-collapse:collapse\"><thead><tr><th style=\"\(cell)\">a</th></tr></thead>"
                       + "<tbody><tr><td style=\"\(cell)\">한 줄<br>두 줄 <code style=\"\(mono)\">&lt;br&gt;</code> \\&lt;br&gt;</td>"
                       + "</tr></tbody></table>")
        XCTAssertEqual(html("문단의 <br> 글"), "<p>문단의 &lt;br&gt; 글</p>")
    }

    /// 안전 — 문서 안의 HTML은 글로만, 스크립트 · `data:` 주소는 링크가 아니고, 그림은 웹 주소만.
    /// 주소 안의 따옴표도 속성을 끝내지 못한다.
    func testHTMLIsSafe() {
        let out = html("<script>alert(1)</script>\n\n본문 <b onclick=x>굵게</b> [데이터](data:text/html,x) "
            + "![웹](https://x.kr/a.png \"t\") ![로컬](그림/a.png) ![\"따옴표\"](https://x.kr/\"><b>)")
        XCTAssertFalse(out.contains("<script"), out)
        XCTAssertFalse(out.contains("<b onclick"), out)
        XCTAssertNil(out.range(of: "href=\"javascript:"))
        XCTAssertNil(out.range(of: "href=\"data:"))
        XCTAssertTrue(out.contains("<img src=\"https://x.kr/&quot;&gt;&lt;b\" alt=\"&quot;따옴표&quot;\">"), out)
        XCTAssertTrue(out.contains("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>"), out)
        XCTAssertTrue(out.contains("<img src=\"https://x.kr/a.png\" alt=\"웹\">"), out)
        XCTAssertFalse(out.contains("<img src=\"그림/a.png\""), "상대 경로 그림은 설명 글만")
        XCTAssertEqual(html("1 < 2 & 3 > 0 \"따옴표\" <x"), "<p>1 &lt; 2 &amp; 3 &gt; 0 &quot;따옴표&quot; &lt;x</p>")
        XCTAssertEqual(html("[그냥] 과 [참조][r]"), "<p>[그냥] 과 [참조][r]</p>", "주소가 없으면 쓴 그대로")
        XCTAssertEqual(MarkdownHTML.html(ofMarkdown: "  \n\n"), "")
    }

    /// 왕복 — 마디가 둔 HTML을 다시 마크다운으로 옮기면 쓴 그대로다(다른 앱을 거쳐 돌아와도).
    func testRoundTripThroughHTML() {
        let source = [
            "# 제목", "",
            "앞 **굵게** *기울임* ~~취소~~ `코드` [링크](https://a.kr/) 끝", "",
            "- 하나", "  - 둘", "- [x] 됨", "- [ ] 안 됨", "",
            "3. 셋", "4. 넷", "",
            "> 인용 **굵게**", "",
            "```js", "let a = 1 < 2", "```", "",
            "| 이름 | 수 |", "| :--- | ---: |", "| a | 1 |", "| 한 줄<br>두 줄 | **굵게<br>이어서** |", "",
            "---", "", "마지막",
        ].joined(separator: "\n")
        XCTAssertEqual(RichPaste.markdown(fromHTML: MarkdownHTML.html(ofMarkdown: source)), source)
    }

    // MARK: 보이는 글

    func testVisibleTextDropsMarkers() {
        XCTAssertEqual(visible("# 제목 하나\n\n앞 **굵게** *기울* ~~취소~~ `코드` [링크](https://a.kr \"t\") <https://b.kr> 끝"
            + "\n\n> 인용 **굵게**\n> 둘째"),
                       "제목 하나\n\n앞 굵게 기울 취소 코드 링크 https://b.kr 끝\n\n인용 굵게\n둘째")
        XCTAssertEqual(visible("## 둘 ##"), "둘 ##",
                       "닫는 `##`는 마디가 화면에서도 보인다 — 보이는 대로가 규칙이다")
    }

    func testVisibleTextDrawnShapes() {
        XCTAssertEqual(visible("- 하나\n  - 둘\n- [x] 됨\n- [ ] 안 됨\n\n3. 셋\n4. 넷"),
                       "- 하나\n  - 둘\n- ☑ 됨\n- ☐ 안 됨\n\n3. 셋\n4. 넷",
                       "글머리는 `-`로 둔다 — 붙여 넣는 쪽에서 목록으로 읽힌다")
        XCTAssertEqual(visible("> [!WARNING]\n> 조심\n\n---\n\n끝"), "Warning\n조심\n\n\n\n끝")
        XCTAssertEqual(visible("앞\n\n```js\nlet a = `b` ** 2\n```\n\n뒤"), "앞\n\nlet a = `b` ** 2\n\n뒤",
                       "울타리 줄은 언어 이름까지 통째로 빠진다")
        XCTAssertEqual(visible("| 이름 | **수** |\n| :--- | ---: |\n| a | 1 |\n\n끝"), "이름\t수\na\t1\n\n끝")
        XCTAssertEqual(visible("| 항목 | 내용 |\n|---|---|\n| 첫째 | 한 줄<br>두 줄 |\n| 둘 | **하나<br/>둘** `<br>` |"),
                       "항목\t내용\n첫째\t한 줄 두 줄\n둘\t하나 둘 <br>",
                       "칸 안의 `<br>`은 격자에서 줄바꿈 — 글로는 빈칸 하나(줄바꿈이면 탭으로 나눈 행이 끊긴다)")
        XCTAssertEqual(visible("![고양이](a.png)\n\n글 안 ![작은](b.png) 그림"), "고양이\n\n글 안 작은 그림")
        XCTAssertEqual(visible("$$\nx^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```"), "x^2\n\ngraph TD; A-->B")
    }

    /// 고른 자리가 서식 · 표 · 목록의 한가운데서 시작하고 끝나도 — 마디는 문서 전체에서 읽고 고른 자리만 낸다.
    func testPartialSelections() {
        let doc = "# 큰 제목\n\n앞 글자 **굵은 글자** 그리고 *기울임* 끝\n\n| a | b |\n| --- | --- |\n| 1 | 2 |"
            + "\n| 3 | 4 |\n\n- 하나\n- [x] 둘"
        let text = doc as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        let definitions = LinkDefinitions(scanning: text, lines: lines)
        func part(_ from: Int, _ to: Int) -> (text: String, html: String) {
            let range = NSRange(location: from, length: to - from)
            return (MarkdownVisibleText.text(in: text, lines: lines, definitions: definitions, range: range),
                    MarkdownHTML.html(of: text, lines: lines, definitions: definitions, ranges: [range]))
        }
        // 굵게의 가운데에서 기울임의 가운데까지 — 짝 잃은 `**`가 글로 남지 않고 그 서식이 된다.
        let middle = part(text.range(of: "글자**").location, text.range(of: "임*").location)
        XCTAssertEqual(middle.text, "글자 그리고 기울")
        XCTAssertEqual(middle.html, "<p><strong>글자</strong> 그리고 <em>기울</em></p>")
        XCTAssertEqual(part(0, 2).text, "", "제목의 표식만 건드린 자리")
        XCTAssertEqual(part(0, 2).html, "")
        XCTAssertEqual(part(2, 4).text, "큰 ")
        XCTAssertEqual(part(2, 4).html, "<h1>큰</h1>")
        // 표의 둘째 행 가운데부터 — 걸친 줄만, 머리는 없이. 고르지 않은 칸은 빈 칸(열이 어긋나지 않게).
        let rows = part(text.range(of: "| 2 |").location, text.range(of: "| 4 |").location + 3)
        XCTAssertEqual(rows.text, "\t2\n3\t4")
        XCTAssertEqual(rows.html, "<table style=\"border-collapse:collapse\"><tbody>"
                       + "<tr><td style=\"\(cell)\"></td><td style=\"\(cell)\">2</td></tr>"
                       + "<tr><td style=\"\(cell)\">3</td><td style=\"\(cell)\">4</td></tr></tbody></table>")
        let task = text.range(of: "둘").location
        XCTAssertEqual(part(task, text.length).text, "둘", "상자는 고르지 않았다")
        XCTAssertEqual(part(task, text.length).html, "<ul><li>둘</li></ul>")
        XCTAssertEqual(part(task - 4, text.length).text, "☑ 둘")
        XCTAssertEqual(part(task - 4, text.length).html, "<ul><li>☑ 둘</li></ul>")
    }

    // MARK: 스타일러와 같은 자리를 접는가

    /// **두 규칙이 갈리지 않게 못박는다.** 보이는 글은 Core가 다시 계산하고(`MarkdownVisibleText`), 화면은
    /// 스타일러가 `.mdHiddenMarker`로 접는다. 같은 글에서 두 집합이 같아야 한다 — 갈리면 복사한 글에 `**`가
    /// 섞이거나, 화면에 있는 글자가 빠진다.
    ///
    /// 일부러 다른 두 곳은 빼고 견준다(둘 다 `MarkdownVisibleText`의 머리말에 적었다): 울타리 줄은 보이는
    /// 글에서 통째로 빠지고, 구분선과 할 일 상자는 글자가 남아 있고 투명하게만 칠한다.
    @MainActor
    func testHiddenMarkersMatchTheStyler() {
        let doc = [
            "# 제목", "", "앞 **굵게** *기울* ~~취소~~ `코드` [링크](https://a.kr) <https://b.kr> 끝", "",
            "> 인용 **굵게**", "> 둘째", "", "- 하나", "- [x] 됨", "",
            "1. 번호", "", "[참조]: https://a.kr \"제목\"", "", "각주[^1]", "", "[^1]: 각주 글", "",
            "setext 제목", "---", "", "![그림](https://x.kr/a.png)", "", "끝",
        ].joined(separator: "\n")
        let text = doc as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        let storage = NSTextStorage(string: doc)
        let styler = MarkdownStyler()
        styler.drawsTaskBoxes = true
        styler.drawsListMarks = true
        styler.drawsAlertTitles = true
        styler.style(storage, caretLine: nil, search: MarkdownStyler.SearchState(), lines: lines)

        var fromStyler = IndexSet()
        storage.enumerateAttribute(.mdHiddenMarker, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if value != nil { fromStyler.insert(integersIn: range.location ..< NSMaxRange(range)) }
        }
        var fromCore = IndexSet()
        for line in lines {
            if MarkdownVisibleText.shouldHideMarkers(of: line.kind) {
                for marker in line.markerRanges where marker.length > 0 {
                    fromCore.insert(integersIn: marker.location ..< NSMaxRange(marker))
                }
            }
            guard line.contentRange.length > 0 else { continue }
            for token in MarkdownSyntax().scanInline(in: text, range: line.contentRange,
                                                     definitions: LinkDefinitions(scanning: text, lines: lines)) {
                for marker in token.markerRanges where marker.length > 0 {
                    fromCore.insert(integersIn: marker.location ..< NSMaxRange(marker))
                }
            }
        }
        // 일부러 다른 곳 — 울타리 줄(이 글에는 없다)과 그림 줄. 그림 줄은 스타일러가 글자를 모두 숨기고
        // (그림이 그 자리를 차지한다) 보이는 글은 설명 글을 남긴다.
        let imageLine = text.range(of: "![그림](https://x.kr/a.png)")
        fromStyler.remove(integersIn: imageLine.location ..< NSMaxRange(imageLine))
        fromCore.remove(integersIn: imageLine.location ..< NSMaxRange(imageLine))

        XCTAssertFalse(fromStyler.isEmpty, "스타일러가 아무것도 접지 않았다 — 견줄 것이 없다")
        XCTAssertEqual(Array(fromCore.rangeView).map { NSRange(location: $0.lowerBound, length: $0.count) },
                       Array(fromStyler.rangeView).map { NSRange(location: $0.lowerBound, length: $0.count) },
                       "접는 자리가 갈렸다 — 복사한 글에 표식이 섞이거나 화면의 글자가 빠진다")
    }

    // MARK: 망가뜨려 보기

    /// 기준선 — 아무것도 망가뜨리지 않은 길은 통과한다.
    func testBaselineHoldsWithNothingMutated() {
        XCTAssertEqual(visible("**굵게**"), "굵게")
        XCTAssertEqual(html("**굵게**"), "<p><strong>굵게</strong></p>")
    }

    /// 변형 1 — 문서 전체에서 읽지 않고 고른 글만 읽으면, 표식 안쪽을 고른 자리가 서식을 잃는다.
    func testMutationWholeDocumentParseIsWhatKeepsPartialSelectionsBold() {
        let doc = "앞 **굵게** 뒤"
        let text = doc as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        let inner = text.range(of: "굵게")
        XCTAssertEqual(MarkdownHTML.html(of: text, lines: lines, definitions: .empty, ranges: [inner]),
                       "<p><strong>굵게</strong></p>")
        // 고른 글만 따로 읽은 것 — 짝 잃은 `**`가 없으니 굵게가 아니다.
        XCTAssertEqual(MarkdownHTML.html(ofMarkdown: text.substring(with: inner)), "<p>굵게</p>")
    }

    /// 변형 2 — 인라인 마디를 품은 것끼리 묶지 않으면(`tree`) 겹친 서식이 평평해진다.
    func testMutationInlineTreeIsWhatNestsEmphasis() {
        XCTAssertEqual(html("**굵고 `코드`**"),
                       "<p><strong>굵고 <code style=\"\(mono)\">코드</code></strong></p>")
        let text = "**굵고 `코드`**" as NSString
        let tokens = MarkdownSyntax().scanInline(in: text, range: NSRange(location: 0, length: text.length))
        let root = MarkdownHTML.tree(of: tokens, over: NSRange(location: 0, length: text.length))
        XCTAssertEqual(root.children.count, 1, "`**`가 뿌리의 하나뿐인 자식이어야 한다")
        XCTAssertEqual(root.children.first?.children.count, 1, "코드는 그 안에 들어간다")
    }

    /// 변형 3 — 할 일 상자를 글자로 두면 복사한 글에 `[x]`가 그대로 간다.
    func testMutationTaskBoxBecomesAGlyph() {
        XCTAssertEqual(visible("- [x] 됨"), "- ☑ 됨")
        XCTAssertTrue(MarkdownVisibleText.shouldHideMarkers(of: .listItem(ordered: false, checked: true)) == false,
                      "목록의 표식은 접지 않는다 — 상자만 글자로 바꾼다")
    }

    /// 변형 4 — 표를 격자의 글로 바꾸지 않으면 `|`와 구분 행이 그대로 복사된다.
    func testMutationTablesBecomeTabbedText() {
        XCTAssertEqual(visible("| a | b |\n| --- | --- |\n| 1 | 2 |"), "a\tb\n1\t2")
        XCTAssertFalse(visible("| a | b |\n| --- | --- |\n| 1 | 2 |").contains("|"))
    }
}
