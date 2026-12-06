import Foundation
import XCTest

/// 대지의 HTML을 읽는 관대한 파서(`HTMLParsing`) — 서식 있는 글 붙여 넣기가 쓴다.
///
/// 저장소는 Swift 의존성이 없다고 약속하므로 패키지를 쓸 수 없고, Foundation에 있는
/// `XMLDocument(.documentTidyHTML)`도 쓰지 않았다. **그 이유를 이 파일이 붙잡아 둔다** — 쓸 수 있는데
/// 안 쓴 것처럼 보이지 않게.
final class HTMLParsingTests: XCTestCase {

    private func element(_ html: String, _ path: [Int]) -> HTMLElement? {
        var node = HTMLNode.element(HTMLParser.parse(html))
        for index in path {
            guard case let .element(current) = node, index < current.children.count else { return nil }
            node = current.children[index]
        }
        guard case let .element(found) = node else { return nil }
        return found
    }

    func testTagsAttributesAndText() throws {
        let root = HTMLParser.parse(#"<p class="a b" data-x=7 hidden>글 <b>굵게</b></p>"#)
        let paragraph = try XCTUnwrap(element(#"<p class="a b" data-x=7 hidden>글 <b>굵게</b></p>"#, [0]))
        XCTAssertEqual(paragraph.tag, "p")
        XCTAssertEqual(paragraph.attribute("class"), "a b")
        XCTAssertEqual(paragraph.attribute("data-x"), "7", "따옴표 없는 값")
        XCTAssertEqual(paragraph.attribute("hidden"), "", "값 없는 속성")
        XCTAssertEqual(paragraph.plainText, "글 굵게")
        XCTAssertEqual(root.children.count, 1)
    }

    func testEntitiesAndComments() {
        let root = HTMLParser.parse("<p>&lt;a&gt; &amp;amp; &#44032; &#x41; &nbsp;끝<!-- 주석 --><!--[if gte mso 9]>워드<![endif]--></p>")
        XCTAssertEqual(root.plainText, "<a> &amp; 가 A \u{00a0}끝", "조건부 주석도 주석이다")
        XCTAssertEqual(HTMLParser.parse("<p>a &notanentity; b</p>").plainText, "a &notanentity; b",
                       "모르는 이름은 글자 그대로")
    }

    /// 빈 요소는 닫는 태그가 없고, 날글 요소(`script` · `style`)의 내용은 태그로 읽지 않는다.
    func testVoidAndRawTextElements() throws {
        let root = HTMLParser.parse(#"<img src="a.png"><br><p>글</p>"#)
        XCTAssertEqual(root.children.count, 3)
        XCTAssertEqual(try XCTUnwrap(element(#"<img src="a.png"><br><p>글</p>"#, [0])).tag, "img")
        let scripted = HTMLParser.parse("<script>if (a < b) { x = \"</p>\" }</script><p>글</p>")
        XCTAssertEqual(scripted.children.count, 1, "날글 요소는 나무에 두지 않는다 — 붙여 넣을 글이 아니다")
        XCTAssertEqual(scripted.plainText, "글", "스크립트 안의 `</p>`가 나무를 끊지 않는다")
    }

    /// Word · Excel은 `</p>` · `</td>`를 빼먹는다 — 여는 태그가 먼저 닫는다.
    func testImplicitClosing() throws {
        let html = "<table><tr><td>a<td>b<tr><td>c</table><p>하나<p>둘"
        let table = try XCTUnwrap(element(html, [0]))
        XCTAssertEqual(RichPaste.tableRows(table).count, 2)
        XCTAssertEqual(RichPaste.rowCells(RichPaste.tableRows(table)[0]).count, 2)
        let root = HTMLParser.parse(html)
        let paragraphs = root.children.compactMap { node -> HTMLElement? in
            guard case let .element(element) = node, element.tag == "p" else { return nil }
            return element
        }
        XCTAssertEqual(paragraphs.map(\.plainText), ["하나", "둘"])
    }

    /// 하위 목록은 `<ul>` 안의 `<ul>`이다 — `<li>`의 암묵적 닫힘이 바깥 목록을 넘지 않아야 한다.
    func testNestedListsSurviveImplicitClosing() {
        let markdown = RichPaste.markdown(fromHTML: "<ul><li>하나<ul><li>안쪽</ul><li>둘</ul>")
        XCTAssertEqual(markdown, "- 하나\n  - 안쪽\n- 둘")
    }

    /// 짝이 안 맞는 닫는 태그가 나무를 통째로 닫지 않는다.
    func testStrayClosingTagsAreIgnored() {
        XCTAssertEqual(RichPaste.markdown(fromHTML: "<p><b>굵게</i></b></div></p><h1>제목</h1>"), "**굵게**\n\n# 제목")
    }

    /// 인라인 스타일 읽기 — 이름은 소문자, `!important`와 따옴표는 뗀다(한글 워드는 `font-weight:"bold"`로 쓴다).
    func testCSSParsing() throws {
        let html = #"<span style="FONT-WEIGHT : &quot;bold&quot; !important; mso-list:Ignore; broken">글</span>"#
        let span = try XCTUnwrap(element(html, [0]))
        XCTAssertEqual(span.css["font-weight"], "bold")
        XCTAssertEqual(span.css["mso-list"], "ignore")
        XCTAssertNil(span.css["broken"], "`:`가 없는 선언은 버린다")
    }

    /// **`XMLDocument`를 쓰지 않은 이유** — 실측이다. Word · Google 문서 · Chrome · Excel 표본은
    /// `XMLDocument(.documentTidyHTML)`도 읽고 속도도 비슷하다(538KB에서 30ms 대 19ms). 갈라지는 곳은
    /// **평범한 대지**다: 빈 글과 태그 없는 글에서 던진다. 붙여 넣기는 어떤 대지에서도 실패하면 안 되는 길이다.
    ///
    /// 이 시험이 빨개지면(두 길이 같아지면) 이 파서의 근거가 사라진 것이다 — 그때는 갈아도 된다.
    func testXMLDocumentThrowsOnOrdinaryClipboards() {
        for plain in ["", "그냥 글"] {
            XCTAssertThrowsError(try XMLDocument(xmlString: plain, options: [.documentTidyHTML]),
                                 "`\(plain)`에서 XMLDocument가 던지지 않는다")
            XCTAssertNoThrow(HTMLParser.parse(plain), "우리 파서는 어떤 글에도 나무를 낸다")
        }
        XCTAssertEqual(HTMLParser.parse("그냥 글").plainText, "그냥 글")
        // 서식 있는 표본은 둘 다 읽는다 — 그래서 '읽지 못한다'가 이유가 아니다.
        let word = "<html xmlns:o=\"urn:schemas-microsoft-com:office:office\"><body>"
            + "<p class=MsoNormal><b>굵게<o:p></o:p></p><p class=MsoNormal>둘째</body></html>"
        XCTAssertEqual(HTMLParser.parse(word).plainText, "굵게둘째")
        let tidied = try? XMLDocument(xmlString: word, options: [.documentTidyHTML])
        XCTAssertNotNil(tidied?.rootElement()?.stringValue)
    }
}
