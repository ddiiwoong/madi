import AppKit
import XCTest

/// 인라인 수식 찾기(`InlineMath` · `MarkdownSyntax.scanInline`). 규칙 표를 그대로 옮긴 것이 아래
/// `testTheRuleTable`이다 — macOS판과 Windows판이 같은 표를 쓴다.
final class InlineMathTests: XCTestCase {

    /// 글에서 찾은 수식의 **원문**들. 줄 갈래는 스타일러가 쓰는 것과 같은 문지기로 가른다
    /// (`canHoldInlineMath`) — 코드 블록 · 표식 줄에서는 수식을 찾지 않는다.
    private func math(_ markdown: String) -> [String] {
        let text = markdown as NSString
        let syntax = MarkdownSyntax()
        let lines = syntax.scanLines(in: text)
        let definitions = LinkDefinitions(scanning: text, lines: lines)
        let blocks = RenderedBlock.blocks(in: text, lines: lines)
        var found: [String] = []
        for line in lines where line.contentRange.length > 0 {
            guard MarkdownStyler.canHoldInlineMath(line.kind) || line.kind == .tableRow else { continue }
            // 블록 수식의 줄은 블록이 맡는다(스타일러의 문지기와 같다).
            guard !blocks.contains(where: { $0.contains(line: line.lineNumber) }) else { continue }
            for token in syntax.scanInline(in: text, range: line.contentRange, definitions: definitions)
            where token.kind == .math {
                found.append(text.substring(with: token.contentRange))
            }
        }
        return found
    }

    /// 규칙 표. 두 판(macOS · Windows)이 **이 표를 그대로** 시험한다.
    func testTheRuleTable() {
        XCTAssertEqual(math("$x^2$"), ["x^2"])
        XCTAssertEqual(math("$x$ 와 $y$"), ["x", "y"])
        XCTAssertEqual(math("가격은 $20이고 $30이다"), [])
        XCTAssertEqual(math("$20 and $30"), [])
        XCTAssertEqual(math("$a$1"), [])
        XCTAssertEqual(math("$a$b"), ["a"])
        XCTAssertEqual(math("$ x $"), [])
        XCTAssertEqual(math("$x"), [])
        XCTAssertEqual(math("\\$x$"), [])
        XCTAssertEqual(math("$a\\$b$"), ["a\\$b"])
        XCTAssertEqual(math("`$x$`"), [], "인라인 코드")
        XCTAssertEqual(math("$`a$b`$"), ["a$b"])
        XCTAssertEqual(math("$$"), [])
        XCTAssertEqual(math("# 식 $E=mc^2$"), ["E=mc^2"], "제목 안")
        XCTAssertEqual(math("| $x$ | y |"), ["x"], "표 칸")
        XCTAssertEqual(math("[$x$](https://a.b/$y$)"), ["x"], "링크 글만")
        XCTAssertEqual(math("$a\nb$"), [], "줄을 넘지 않는다")
    }

    /// 여는 `$` 바로 오른쪽은 공백이 아니어야 한다(규칙 2), 닫는 `$` 바로 왼쪽도 그렇다(규칙 3).
    ///
    /// 표의 `$ x $`는 두 규칙 **어느 쪽으로도** 걸려서, 그것만으로는 규칙 2가 살아 있는지 알 수
    /// 없다(망가뜨려 보기에서 드러났다 — 규칙 2를 빼도 표는 초록이었다). 한쪽만 공백인 꼴로 가른다.
    func testOneSidedSpacesAreNotMath() {
        XCTAssertEqual(math("$ x$"), [], "여는 `$` 뒤 공백")
        XCTAssertEqual(math("$x $"), [], "닫는 `$` 앞 공백")
        XCTAssertEqual(math("$\tx$"), [], "탭도 공백이다")
    }

    /// 목록 · 인용 · 각주 정의 안에서도 찾는다(표의 제목 · 표 칸과 같은 자리).
    func testMathInsideBlockMarkup() {
        XCTAssertEqual(math("- 항목 $a_1$\n"), ["a_1"])
        XCTAssertEqual(math("> 인용 $b^2$\n"), ["b^2"])
        XCTAssertEqual(math("[^1]: 각주 $c$\n"), ["c"])
        XCTAssertEqual(math("## 제목 $d$\n"), ["d"])
    }

    /// 코드 블록 안의 `$x$`는 코드다 — 줄 갈래에서 걸린다.
    func testFencedCodeIsNotMath() {
        XCTAssertEqual(math("```\n$x$\n```\n"), [])
        XCTAssertEqual(math("```python\nprice = \"$x$\"\n```\n"), [])
    }

    /// HTML 태그 안의 `$`는 수식이 아니다.
    func testHTMLTagsBlockMath() {
        XCTAssertEqual(math("<span title=\"$5 and $9\">글</span>"), [])
        // 태그처럼 생기지 않은 `<`는 아무것도 막지 않는다.
        XCTAssertEqual(math("a < b 이고 $x$ 이다"), ["x"])
    }

    /// 블록 수식(`$$` 줄, ```` ```math ````)은 그대로 블록이다 — 인라인이 그 자리를 가져가지 않는다.
    func testBlockMathIsStillABlock() {
        XCTAssertEqual(math("$$\nx + y\n$$\n"), [], "`$$` 블록의 줄")
        XCTAssertEqual(math("$$ E = mc^2 $$\n"), [], "한 줄짜리 `$$` 블록")
        let text = "$$ E = mc^2 $$\n" as NSString
        XCTAssertEqual(RenderedBlock.blocks(in: text, lines: MarkdownSyntax().scanLines(in: text)).count, 1)
    }

    // MARK: 강조와 맞물리기

    /// 수식 안의 `*`·`_`는 강조 표시가 아니다. 이것이 빠지면 `\int_0^1`의 `_`가 기울임 표시로 숨는다.
    func testEmphasisDoesNotReachIntoMath() {
        let markdown = "적분 $\\int_0^1 f(x)\\,dx$ 와 $a*b*c$ 는 글이다"
        XCTAssertEqual(math(markdown), ["\\int_0^1 f(x)\\,dx", "a*b*c"])
        let text = markdown as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        let tokens = MarkdownSyntax().scanInline(in: text, range: lines[0].contentRange)
        XCTAssertTrue(tokens.allSatisfy { $0.kind != .emphasis && $0.kind != .strong },
                      "수식 안의 구분자로 강조가 생겼다")
    }

    /// 수식 **밖**의 강조는 그대로다 — 수식이 강조를 삼키지 않는다.
    func testEmphasisOutsideMathStillWorks() {
        let markdown = "**굵게** 와 $x_1$ 와 *기울임*"
        let text = markdown as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        let kinds = MarkdownSyntax().scanInline(in: text, range: lines[0].contentRange).map(\.kind)
        XCTAssertTrue(kinds.contains(.strong))
        XCTAssertTrue(kinds.contains(.emphasis))
        XCTAssertEqual(kinds.filter { $0 == .math }.count, 1)
    }

    /// 강조 **안의** 수식은 찾는다 — 인라인 코드가 그렇듯이.
    func testMathInsideEmphasis() {
        XCTAssertEqual(math("**굵은 $x^2$ 글**"), ["x^2"])
    }

    // MARK: 번역

    /// 번역기에 수식을 넘기지 않는다 — 인라인 코드와 같다. 넘기면 `\frac`이 낱말로 옮겨진다.
    func testTranslationProtectsMath() {
        let plan = MarkdownTranslationPlan.make("넓이는 $\\frac{1}{2}bh$ 입니다.\n")
        XCTAssertEqual(plan.translatableTexts.count, 1)
        let sent = plan.translatableTexts[0]
        XCTAssertFalse(sent.contains("frac"), "수식이 번역기에 넘어갔다: \(sent)")
        XCTAssertFalse(sent.contains("$"))
        // 자리표를 그대로 돌려주면 원문의 수식이 복원된다.
        let restored = try? plan.assembled(with: [sent])
        XCTAssertEqual(restored, "넓이는 $\\frac{1}{2}bh$ 입니다.\n")
    }

    /// 값을 적은 글은 지키지 않는다 — 수식이 아니니 번역기가 그대로 봐야 한다.
    func testTranslationLeavesPricesAlone() {
        let plan = MarkdownTranslationPlan.make("가격은 $20이고 $30이다.\n")
        XCTAssertEqual(plan.translatableTexts.first, "가격은 $20이고 $30이다.")
    }

    // MARK: 복사 · 내보내기

    /// 보이는 대로 복사는 수식을 **원문 그대로** 낸다(`$x^2$`) — 블록 수식과 같다.
    func testVisibleCopyKeepsTheSource() {
        XCTAssertEqual(MarkdownVisibleText.text(inMarkdown: "식은 $x^2$ 이다"), "식은 $x^2$ 이다")
        XCTAssertEqual(MarkdownVisibleText.text(inMarkdown: "**굵게** 와 $a_1$"), "굵게 와 $a_1$",
                       "다른 표식은 빠지고 수식의 `$`는 남는다")
        XCTAssertEqual(MarkdownVisibleText.text(inMarkdown: "$`a$b`$"), "$`a$b`$")
    }

    /// HTML(서식 복사)도 원문 글이다 — 받는 앱이 TeX를 조판하지 않는다.
    func testHTMLKeepsTheSource() {
        let html = MarkdownHTML.html(ofMarkdown: "식은 $x^2$ 이다\n")
        XCTAssertEqual(html, "<p>식은 $x^2$ 이다</p>")
        // `<code>`로 감싸지 않는다 — 수식은 코드가 아니다.
        XCTAssertFalse(html.contains("<code"))
    }

    // MARK: 줄 바꿈 막기

    /// 수식 가운데서는 줄을 바꾸지 않는다. 여는 `$` 앞은 바꿀 수 있다.
    func testLineBreakGuard() {
        let ranges = [NSRange(location: 10, length: 7), NSRange(location: 40, length: 5)]
        XCTAssertFalse(MarkdownEditorView.isInsideInlineMath(10, ranges: ranges), "여는 `$` 앞")
        XCTAssertTrue(MarkdownEditorView.isInsideInlineMath(11, ranges: ranges))
        XCTAssertTrue(MarkdownEditorView.isInsideInlineMath(16, ranges: ranges))
        XCTAssertFalse(MarkdownEditorView.isInsideInlineMath(17, ranges: ranges), "닫는 `$` 다음")
        XCTAssertFalse(MarkdownEditorView.isInsideInlineMath(30, ranges: ranges))
        XCTAssertTrue(MarkdownEditorView.isInsideInlineMath(41, ranges: ranges))
        XCTAssertFalse(MarkdownEditorView.isInsideInlineMath(5, ranges: []))
    }

    /// 앞머리(`---` … `---`)가 몇 줄인가 — 그 안의 `$`는 수식이 아니다.
    func testFrontMatterLineCount() {
        XCTAssertEqual(MarkdownStyler.frontMatterLineCount(in: "---\ntitle: $5\n---\n본문\n"), 3)
        XCTAssertEqual(MarkdownStyler.frontMatterLineCount(in: "본문 $x$\n"), 0)
        XCTAssertEqual(MarkdownStyler.frontMatterLineCount(in: "---\n닫히지 않음\n"), 0)
    }
}

/// 스타일러가 수식을 글줄 안에 놓는지 — 웹뷰 없이, 대역 렌더러로.
@MainActor
final class InlineMathLayoutTests: XCTestCase {

    private var windows: [NSWindow] = []

    override func tearDown() async throws {
        for window in windows { window.orderOut(nil) }
        windows = []
    }

    /// 화면 밖 창에 띄운다 — 사용자의 화면을 빼앗지 않는다(`orderBack`).
    private func editor(_ markdown: String, renderer: RenderedBlockImages?,
                        caretAt caret: Int? = nil) -> MarkdownEditorView {
        let window = NSWindow(contentRect: NSRect(x: -20000, y: 0, width: 760, height: 600),
                              styleMask: [.titled], backing: .buffered, defer: false)
        let editor = MarkdownEditorView(frame: NSRect(x: 0, y: 0, width: 760, height: 600))
        window.contentView = editor
        window.orderBack(nil)
        windows.append(window)
        editor.useDiagramRenderer(renderer)
        editor.markdown = markdown
        editor.textView.setSelectedRange(NSRange(location: caret ?? 0, length: 0))
        editor.textView.layoutManager!.ensureLayout(for: editor.textView.textContainer!)
        return editor
    }

    private typealias Stub = RenderedBlockLayoutTests.StubRenderer

    private func picture(_ width: CGFloat, _ height: CGFloat) -> NSImage {
        RenderedBlockLayoutTests.picture(width, height)
    }

    private let document = "첫 줄\n\n식 $x^2$ 는 그림이다\n"

    /// 캐럿이 없는 줄의 수식은 그림이 된다 — 글자는 투명해지고 폭이 그림 폭에 맞는다.
    func testMathBecomesAPictureInTheLine() {
        let view = editor(document, renderer: Stub { _ in .ready(self.picture(40, 18)) })
        let placements = view.textView.inlineMathPlacements
        XCTAssertEqual(placements.count, 1)
        XCTAssertEqual(placements.first?.size, CGSize(width: 40, height: 18))

        let storage = view.textView.textStorage!
        let span = (document as NSString).range(of: "$x^2$")
        XCTAssertEqual(placements.first?.range, span)
        // 글자는 투명하고, 접히지는 않았다 — 접으면(폭 0) 그림을 놓을 자리가 없다.
        XCTAssertEqual(storage.attribute(.foregroundColor, at: span.location, effectiveRange: nil) as? NSColor,
                       .clear)
        XCTAssertNil(storage.attribute(.mdHiddenMarker, at: span.location, effectiveRange: nil))
        // 폭을 그림에 맞췄다.
        let width = storage.attributedSubstring(from: span).size().width
        XCTAssertEqual(width, 40, accuracy: 0.6)
        // 원문은 그대로다.
        XCTAssertEqual(view.markdown, document)
    }

    /// 캐럿이 그 줄에 오면 원문이다 — 다른 인라인 표식(`**`, 백틱)과 같은 규칙이다.
    func testCaretOnTheLineShowsTheSource() {
        let view = editor(document, renderer: Stub { _ in .ready(self.picture(40, 18)) })
        XCTAssertEqual(view.textView.inlineMathPlacements.count, 1, "전제: 그림으로 시작한다")

        let inside = (document as NSString).range(of: "x^2").location
        view.textView.setSelectedRange(NSRange(location: inside, length: 0))
        view.textView.layoutManager!.ensureLayout(for: view.textView.textContainer!)
        XCTAssertTrue(view.textView.inlineMathPlacements.isEmpty)

        let storage = view.textView.textStorage!
        let span = (document as NSString).range(of: "$x^2$")
        XCTAssertNotEqual(storage.attribute(.foregroundColor, at: span.location, effectiveRange: nil) as? NSColor,
                          .clear)

        // 나가면 다시 그림이다.
        view.textView.setSelectedRange(NSRange(location: 0, length: 0))
        view.textView.layoutManager!.ensureLayout(for: view.textView.textContainer!)
        XCTAssertEqual(view.textView.inlineMathPlacements.count, 1)
    }

    /// 그리는 중이거나 그리지 못한 수식은 원문으로 둔다 — `$`까지 그대로 읽혀야 고칠 수 있다.
    func testPendingAndFailedKeepTheSource() {
        for outcome in [RenderOutcome.pending, .failed("KaTeX parse error")] {
            let view = editor(document, renderer: Stub { _ in outcome })
            XCTAssertTrue(view.textView.inlineMathPlacements.isEmpty)
            let storage = view.textView.textStorage!
            let span = (document as NSString).range(of: "$x^2$")
            // `$`가 접히지 않았다 — 접히면 원문이 `x^2`로 보인다.
            XCTAssertNil(storage.attribute(.mdHiddenMarker, at: span.location, effectiveRange: nil))
            let font = storage.attribute(.font, at: span.location + 1, effectiveRange: nil) as? NSFont
            XCTAssertTrue(font?.isFixedPitch == true, "원문은 고정폭으로 보인다(`$$` 블록과 같다)")
        }
    }

    /// 요청은 수식 원문과 **인라인**이라는 것, 둘레 글자 크기를 담는다. 같은 수식은 같은 요청이다(캐시).
    func testRequestIsInlineAndCacheable() {
        let stub = Stub { _ in .ready(self.picture(40, 18)) }
        let view = editor("첫 줄\n\n$x^2$ 와 $x^2$ 와 $y$\n\n# 제목 $x^2$\n", renderer: stub, caretAt: 0)
        XCTAssertEqual(view.textView.inlineMathPlacements.count, 4, "네 자리 모두 그렸다")
        let inline = stub.requests.filter(\.isInline)
        XCTAssertFalse(inline.isEmpty)
        XCTAssertTrue(inline.allSatisfy { $0.kind == .math })
        // **다른 요청의 수**를 센다(한 번 칠할 때마다 다시 묻는다 — 렌더러의 캐시가 한 번만 그린다).
        // 같은 수식 · 같은 크기는 같은 요청이고, 제목 안의 수식은 제목 크기라("둘레 본문과 같게")
        // 다른 요청이다. 그래서 `x^2` 둘 + `y` + 제목의 `x^2` = 세 가지다.
        let distinct = Set(inline)
        XCTAssertEqual(distinct.count, 3)
        XCTAssertEqual(Set(distinct.map(\.source)), ["x^2", "y"])
        let sizes = Set(distinct.filter { $0.source == "x^2" }.map(\.fontSize))
        XCTAssertEqual(sizes.count, 2)
        XCTAssertTrue(sizes.contains(15))
        XCTAssertTrue(sizes.contains { $0 > 15 }, "제목 안의 수식이 본문 크기로 그려졌다")
    }

    /// 표의 칸은 격자 안에 **첨부**로 그린다 — 칸 글에 `$`가 남지 않는다.
    func testTableCellDrawsMathAsAnAttachment() {
        let stub = Stub { _ in .ready(self.picture(30, 16)) }
        let markdown = "첫 줄\n\n| 식 | 값 |\n|---|---|\n| $x^2$ | 4 |\n"
        let view = editor(markdown, renderer: stub, caretAt: 0)
        XCTAssertEqual(view.textView.imagePlacements.count, 1, "표는 격자 그림 하나다")
        XCTAssertTrue(view.textView.inlineMathPlacements.isEmpty, "표의 행은 글줄 안에 그리지 않는다")
        XCTAssertTrue(stub.requests.contains { $0.isInline && $0.source == "x^2" })

        // 칸의 글을 들여다본다 — 따로 세운 스타일러로(편집기의 것은 밖에서 볼 수 없다).
        let text = markdown as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        let styler = MarkdownStyler()
        styler.renderedBlockImages = stub
        styler.drawsTables = true
        styler.style(NSTextStorage(string: markdown), caretLine: nil, search: .init())
        let cell = styler.tableGrid(for: MarkdownTable.blocks(in: text, lines: lines)[0], text: text)
            .rows[1].cells[0]
        XCTAssertFalse(cell.string.contains("$"), "칸 글에 `$`가 남았다: \(cell.string)")
        var sawAttachment = false
        cell.enumerateAttribute(.attachment, in: NSRange(location: 0, length: cell.length)) { value, _, _ in
            if value is NSTextAttachment { sawAttachment = true }
        }
        XCTAssertTrue(sawAttachment, "칸에 그림 첨부가 없다")
    }

    /// 칸의 수식이 그려지면 격자를 **다시 짓는다** — 원문은 그대로여서 원문만으로는 가릴 수 없다.
    func testTableGridIsRebuiltWhenMathArrives() {
        var ready = false
        let image = picture(30, 16)
        let stub = Stub { _ in ready ? .ready(image) : .pending }
        let markdown = "첫 줄\n\n| 식 |\n|---|\n| $x^2$ |\n"
        let view = editor(markdown, renderer: stub, caretAt: 0)
        func cellHasAttachment() -> Bool {
            let text = markdown as NSString
            let lines = MarkdownSyntax().scanLines(in: text)
            let styler = MarkdownStyler()
            styler.renderedBlockImages = stub
            styler.drawsTables = true
            styler.style(NSTextStorage(string: markdown), caretLine: nil, search: .init())
            let cell = styler.tableGrid(for: MarkdownTable.blocks(in: text, lines: lines)[0], text: text)
                .rows[1].cells[0]
            return cell.string.contains("$") == false
        }
        XCTAssertFalse(cellHasAttachment(), "전제: 아직 그리는 중이라 원문이다")
        XCTAssertTrue(view.hasDrawnMath, "그림이 도착하면 다시 칠해야 한다고 알려야 한다")
        ready = true
        XCTAssertTrue(cellHasAttachment())
    }

    /// 그림이 도착하면 다시 칠한다 — 블록이 하나도 없는 문서에서도(그때는 `hasInlineMath`가 깨운다).
    func testArrivalNotificationRestylesWithoutBlocks() {
        var ready = false
        let image = picture(40, 18)
        let stub = Stub { _ in ready ? .ready(image) : .pending }
        let view = editor(document, renderer: stub)
        XCTAssertTrue(view.textView.inlineMathPlacements.isEmpty)
        XCTAssertTrue(stub.requests.allSatisfy(\.isInline), "전제: 블록은 없다(인라인만 물었다)")
        XCTAssertTrue(view.hasDrawnMath, "인라인 수식만 있어도 다시 칠할 거리가 있다")
        ready = true
        NotificationCenter.default.post(name: DiagramRenderer.didRender, object: stub)
        XCTAssertEqual(view.textView.inlineMathPlacements.count, 1)
    }

    /// 프린트 · PDF가 기다릴 수 있도록, 그리는 중인 인라인 수식도 센다.
    func testPendingInlineMathIsCounted() {
        let view = editor(document, renderer: Stub { _ in .pending })
        XCTAssertEqual(view.pendingDrawingCount, 1)
        let drawn = editor(document, renderer: Stub { _ in .ready(self.picture(40, 18)) })
        XCTAssertEqual(drawn.pendingDrawingCount, 0)
    }

    /// 그리는 자리 — 그림의 아래 끝이 기준선에서 `baselineDrop`만큼 내려가고, 폭은 그림 폭이다.
    func testFrameSitsOnTheBaseline() {
        let view = editor(document, renderer: Stub { _ in .ready(self.picture(40, 30)) })
        guard var placement = view.textView.inlineMathPlacements.first else { return XCTFail("자리가 없다") }
        guard let flat = view.textView.inlineMathFrame(of: placement) else { return XCTFail("틀이 없다") }
        XCTAssertEqual(flat.width, 40, accuracy: 0.01)
        XCTAssertEqual(flat.height, 30, accuracy: 0.01)

        // 기준선 아래로 6pt 내려가면 틀도 6pt 내려간다.
        placement = MarkdownStyler.InlineMathPlacement(range: placement.range, size: placement.size,
                                                       image: placement.image, baselineDrop: 6)
        guard let dropped = view.textView.inlineMathFrame(of: placement) else { return XCTFail("틀이 없다") }
        XCTAssertEqual(dropped.maxY - flat.maxY, 6, accuracy: 0.01)
    }

    /// 글줄보다 높은 수식은 그 줄을 넓힌다 — 그러지 않으면 수식의 위가 윗줄에 겹친다.
    func testTallMathGrowsItsLine() {
        let short = editor(document, renderer: Stub { _ in .ready(self.picture(40, 16)) })
        let tall = editor(document, renderer: Stub { _ in .ready(self.picture(40, 60)) })
        func height(_ view: MarkdownEditorView) -> CGFloat {
            let layout = view.textView.layoutManager!
            let at = (self.document as NSString).range(of: "$x^2$").location
            return layout.lineFragmentRect(forGlyphAt: layout.glyphIndexForCharacter(at: at),
                                           effectiveRange: nil).height
        }
        XCTAssertGreaterThan(height(tall), height(short) + 20)
        XCTAssertGreaterThan(height(tall), 60)
    }

    /// 한 줄짜리 `$$ … $$`는 **블록**이다 — 그 안쪽이 인라인 수식의 꼴이기도 해서, 막지 않으면
    /// 같은 수식을 블록으로 한 번, 글줄 안에 또 한 번 그린다.
    func testOneLineDollarBlockIsNotDrawnTwice() {
        let stub = Stub { _ in .ready(self.picture(100, 40)) }
        let view = editor("첫 줄\n\n$$ E = mc^2 $$\n", renderer: stub, caretAt: 0)
        XCTAssertEqual(view.textView.imagePlacements.count, 1, "블록으로 한 번")
        XCTAssertTrue(view.textView.inlineMathPlacements.isEmpty, "글줄 안에 또 그렸다")
        XCTAssertEqual(Set(stub.requests.map(\.isInline)), [false])
    }

    /// 코드 보기(⌘E)에서는 그리지 않는다 — 문서 전체가 날 글자다.
    func testCodeViewKeepsTheSource() {
        let view = editor(document, renderer: Stub { _ in .ready(self.picture(40, 18)) })
        view.isCodeView = true
        XCTAssertTrue(view.textView.inlineMathPlacements.isEmpty)
        let storage = view.textView.textStorage!
        let span = (document as NSString).range(of: "$x^2$")
        XCTAssertNotEqual(storage.attribute(.foregroundColor, at: span.location, effectiveRange: nil) as? NSColor,
                          .clear)
    }

    /// 앞머리의 값에 든 `$`는 그리지 않는다 — 거기는 글이 아니라 메타데이터다.
    func testFrontMatterIsNotRendered() {
        let stub = Stub { _ in .ready(self.picture(40, 18)) }
        let view = editor("---\ntitle: $x^2$\n---\n\n본문 $y$\n", renderer: stub, caretAt: 0)
        XCTAssertEqual(view.textView.inlineMathPlacements.count, 1)
        XCTAssertEqual(Set(stub.requests.filter(\.isInline).map(\.source)), ["y"],
                       "앞머리의 `$x^2$`를 그렸다")
    }
}
