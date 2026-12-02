import AppKit
import XCTest

/// 대지와 편집기의 배선 — 실제 `⌘V` · `⌘C` · `⌘X`가 지나는 길(`paste(_:)` · `copy(_:)` · `cut(_:)`)을
/// **따로 된 대지**로 지나간다. 사용자의 대지를 덮지 않는다(`pastePasteboard` · `copyPasteboard`).
///
/// 규칙 자체는 `RichPasteTests` · `VisibleCopyTests`가 본다. 여기서는 배선이 끊기지 않았는지,
/// 어느 자리에서 글만 붙는지, 그리고 고른 글이 표식을 드러내지 않는지를 본다.
@MainActor
final class ClipboardWiringTests: XCTestCase {

    private var windows: [NSWindow] = []

    override func tearDown() async throws {
        for window in windows { window.orderOut(nil) }
        windows = []
    }

    private func editor(_ markdown: String) -> MarkdownEditorView {
        let window = NSWindow(contentRect: NSRect(x: -20000, y: 0, width: 640, height: 480),
                              styleMask: [.titled], backing: .buffered, defer: false)
        let editor = MarkdownEditorView(frame: NSRect(x: 0, y: 0, width: 640, height: 480))
        editor.textView.pastePasteboard = scratch()
        editor.textView.copyPasteboard = scratch()
        editor.undoManagerOverride = UndoManager()
        window.contentView = editor
        window.orderBack(nil)
        windows.append(window)
        editor.markdown = markdown
        editor.layoutSubtreeIfNeeded()
        return editor
    }

    private func scratch() -> NSPasteboard {
        NSPasteboard(name: NSPasteboard.Name("madi-test-\(UUID().uuidString)"))
    }

    private func put(html: String, text: String, on pasteboard: NSPasteboard) {
        pasteboard.clearContents()
        pasteboard.declareTypes([.html, .string], owner: nil)
        pasteboard.setString(html, forType: .html)
        pasteboard.setString(text, forType: .string)
    }

    // MARK: 붙여 넣기

    /// ⌘V — 대지에 서식 있는 글이 있으면 마크다운으로 옮겨 넣는다. 블록은 제 줄에 놓인다.
    func testPasteConvertsFormattedHTML() {
        let editor = editor("앞 글\n")
        editor.textView.setSelectedRange(NSRange(location: 4, length: 0))
        put(html: "<h2>제목</h2><p><b>굵게</b></p>", text: "제목\n굵게", on: editor.textView.pastePasteboard)
        editor.textView.paste(nil)
        XCTAssertEqual(editor.markdown, "앞 글\n## 제목\n\n**굵게**",
                       "캐럿 앞의 줄이 비어 있으면 빈 줄을 더 두지 않는다")

        let middle = self.editor("앞 글 뒤 글\n")
        middle.textView.setSelectedRange(NSRange(location: 4, length: 0))
        put(html: "<h2>제목</h2>", text: "제목", on: middle.textView.pastePasteboard)
        middle.textView.paste(nil)
        XCTAssertEqual(middle.markdown, "앞 글 \n\n## 제목\n\n뒤 글\n", "앞뒤에 글이 있으면 빈 줄 하나씩")
    }

    /// 옮기지 않는 자리 — 그때는 텍스트 뷰에 맡긴다(`super.paste`가 쓰던 대로 글만 붙인다).
    /// 그 길은 시스템 대지를 읽으므로 여기서는 **옮기지 않았다는 것**만 본다. 사용자의 대지는 건드리지 않는다.
    func testConversionIsSkippedWhereItWouldBreakThings() {
        // 서식이 없는 글 — 옮기면 `*` 같은 글자에 `\` 만 붙는다.
        let plain = editor("")
        put(html: "<p>문단 하나</p><p>문단 둘</p>", text: "문단 하나\n문단 둘", on: plain.textView.pastePasteboard)
        XCTAssertFalse(plain.pasteRichText(from: plain.textView.pastePasteboard))
        XCTAssertEqual(plain.markdown, "")

        // 코드 블록 안.
        let code = editor("```swift\nlet a = 1\n```\n")
        let body = (code.markdown as NSString).range(of: "let a = 1")
        code.textView.setSelectedRange(NSRange(location: NSMaxRange(body), length: 0))
        XCTAssertEqual(code.pastePlace(), .code)
        put(html: "<p><b>굵게</b></p>", text: "굵게", on: code.textView.pastePasteboard)
        XCTAssertFalse(code.pasteRichText(from: code.textView.pastePasteboard))
        XCTAssertEqual(code.markdown, "```swift\nlet a = 1\n```\n")

        // 인라인 코드 안.
        let inline = editor("앞 `코드` 뒤\n")
        let inside = (inline.markdown as NSString).range(of: "코드")
        inline.textView.setSelectedRange(NSRange(location: inside.location + 1, length: 0))
        XCTAssertEqual(inline.pastePlace(), .code)
        put(html: "<p><b>굵게</b></p>", text: "굵게", on: inline.textView.pastePasteboard)
        XCTAssertFalse(inline.pasteRichText(from: inline.textView.pastePasteboard))

        // 여러 줄을 표의 줄에 — 표가 깨진다.
        let table = editor("| a | b |\n| --- | --- |\n| 1 | 2 |\n")
        let row = (table.markdown as NSString).range(of: "| 1 | 2 |")
        table.textView.setSelectedRange(NSRange(location: row.location + 2, length: 1))
        put(html: "<h2>제목</h2><p>글</p>", text: "제목\n글", on: table.textView.pastePasteboard)
        XCTAssertFalse(table.pasteRichText(from: table.textView.pastePasteboard))
    }

    /// ⌥⇧⌘V — 서식 옮기기를 **묻지 않는다**. ⌘V는 묻는다.
    func testPasteAsPlainTextSkipsConversion() {
        let editor = editor("")
        var asked = 0
        editor.textView.richPasteHandler = { _ in
            asked += 1
            return true
        }
        put(html: "<h2>제목</h2>", text: "제목", on: editor.textView.pastePasteboard)
        editor.textView.pasteAsPlainText(nil)
        XCTAssertEqual(asked, 0, "서식 옮기기를 건너뛴다 — `## `가 붙을 길이 없다")
        editor.textView.paste(nil)
        XCTAssertEqual(asked, 1)
    }

    /// 표의 줄 안에는 한 줄 글만, `|`는 이스케이프한다. 여러 줄이면 글만 붙는다(표가 깨지지 않게).
    func testPasteInsideTableRow() {
        let editor = editor("| a | b |\n| --- | --- |\n| 1 | 2 |\n")
        let cell = (editor.markdown as NSString).range(of: "| 1 | 2 |")
        editor.textView.setSelectedRange(NSRange(location: cell.location + 2, length: 1))
        XCTAssertEqual(editor.pastePlace(), .table)
        put(html: "<p><b>굵|게</b></p>", text: "굵|게", on: editor.textView.pastePasteboard)
        editor.textView.paste(nil)
        XCTAssertEqual(editor.markdown, "| a | b |\n| --- | --- |\n| **굵\\|게** | 2 |\n")
    }

    /// 글 파일(`.txt` · `.log`)에는 마크다운 표식을 넣지 않는다.
    func testPlainTextFilesNeverGetMarkers() {
        let editor = editor("로그\n")
        editor.isPlainText = true
        editor.textView.setSelectedRange(NSRange(location: 3, length: 0))
        put(html: "<h2>제목</h2>", text: "제목", on: editor.textView.pastePasteboard)
        XCTAssertFalse(editor.pasteRichText(from: editor.textView.pastePasteboard))
        XCTAssertEqual(editor.markdown, "로그\n")
    }

    /// RTF만 있는 대지(TextEdit · Pages · 메모)도 같은 변환을 지난다.
    func testRichTextFormatPasteboardIsConverted() throws {
        let rich = NSMutableAttributedString(string: "굵게 그리고 보통",
                                             attributes: [.font: NSFont.systemFont(ofSize: 13)])
        rich.addAttribute(.font, value: NSFont.boldSystemFont(ofSize: 13), range: NSRange(location: 0, length: 2))
        let data = try XCTUnwrap(rich.rtf(from: NSRange(location: 0, length: rich.length),
                                          documentAttributes: [.documentType: NSAttributedString.DocumentType.rtf]))
        let editor = editor("")
        let pasteboard = editor.textView.pastePasteboard
        pasteboard.clearContents()
        pasteboard.declareTypes([.rtf, .string], owner: nil)
        pasteboard.setData(data, forType: .rtf)
        pasteboard.setString(rich.string, forType: .string)
        let html = try XCTUnwrap(RichPasteboard.html(in: pasteboard))
        XCTAssertTrue(html.contains("<b>"), "span · style을 빼면 서식이 태그로 나온다: \(html)")
        editor.textView.paste(nil)
        XCTAssertEqual(editor.markdown, "**굵게** 그리고 보통")
    }

    // MARK: 복사

    /// ⌘C — 보이는 글과 HTML을 함께 둔다. 마디에 다시 붙이면 `**`가 돌아온다.
    func testCopyWritesVisibleTextAndHTML() {
        let editor = editor("# 제목\n\n앞 **굵게** 뒤\n")
        let bold = (editor.markdown as NSString).range(of: "**굵게**")
        editor.textView.setSelectedRange(bold)
        editor.textView.copy(nil)
        let pasteboard = editor.textView.copyPasteboard
        XCTAssertEqual(pasteboard.string(forType: .string), "굵게")
        XCTAssertEqual(pasteboard.string(forType: .html), "<p><strong>굵게</strong></p>")
        XCTAssertEqual(RichPaste.markdown(fromHTML: pasteboard.string(forType: .html) ?? ""), "**굵게**")
    }

    /// 코드 블록 안에서 고른 것은 고정폭 한 덩이로 — 마크다운으로 읽지 않는다.
    func testCopyInsideCodeBlock() {
        let editor = editor("```py\nprint(\"**굵게 아님**\")\n```\n")
        let code = (editor.markdown as NSString).range(of: "print(\"**굵게 아님**\")")
        editor.textView.setSelectedRange(code)
        editor.textView.copy(nil)
        XCTAssertEqual(editor.textView.copyPasteboard.string(forType: .string), "print(\"**굵게 아님**\")")
        XCTAssertEqual(editor.textView.copyPasteboard.string(forType: .html),
                       MarkdownHTML.html(ofCode: "print(\"**굵게 아님**\")"))
    }

    /// 원본 보기(⌘E)에서는 쓴 그대로 — HTML을 두지 않는다.
    func testSourceViewCopiesRawMarkdown() {
        let editor = editor("앞 **굵게** 뒤\n")
        editor.isCodeView = true
        editor.textView.setSelectedRange((editor.markdown as NSString).range(of: "**굵게**"))
        XCTAssertNil(editor.visibleClipboardContent())
        editor.textView.copy(nil)
        XCTAssertNil(editor.textView.copyPasteboard.string(forType: .html))
    }

    /// 고른 것이 없으면 텍스트 뷰에 맡긴다 — 캐럿 줄 통째 복사는 AppKit의 몫이다.
    func testEmptySelectionLeavesCopyToTheTextView() {
        let editor = editor("앞 **굵게** 뒤\n")
        editor.textView.setSelectedRange(NSRange(location: 2, length: 0))
        XCTAssertNil(editor.visibleClipboardContent())
    }

    /// ⌘X — 같은 것을 두고 고른 것을 지운다. 되돌릴 수 있다.
    func testCutWritesAndDeletes() {
        let editor = editor("앞 **굵게** 뒤\n")
        let bold = (editor.markdown as NSString).range(of: "**굵게**")
        editor.textView.setSelectedRange(bold)
        editor.textView.cut(nil)
        XCTAssertEqual(editor.textView.copyPasteboard.string(forType: .string), "굵게")
        XCTAssertEqual(editor.markdown, "앞  뒤\n")
        editor.undoManagerOverride?.undo()
        XCTAssertEqual(editor.markdown, "앞 **굵게** 뒤\n")
    }

    /// 여러 곳을 골랐으면 줄바꿈으로 잇는다.
    func testMultipleSelections() {
        let editor = editor("가\n**나**\n다\n")
        let text = editor.markdown as NSString
        editor.textView.selectedRanges = [
            NSValue(range: NSRange(location: 0, length: 1)),
            NSValue(range: text.range(of: "**나**")),
        ]
        let content = editor.visibleClipboardContent()
        XCTAssertEqual(content?.text, "가\n나")
        XCTAssertEqual(content?.html, "<p>가</p><p><strong>나</strong></p>")
    }

    // MARK: 고른 줄은 펼치지 않는다

    /// 캐럿 하나는 그 줄의 표식을 드러내지만, **글을 고르면 드러내지 않는다** — 고르는 것은 보는 것이다.
    /// 전에는 고른 자리의 시작 줄이 펼쳐져, 끌어 고르는 동안 그 줄의 글자가 옆으로 밀렸다.
    func testSelectingTextDoesNotRevealMarkers() {
        let editor = editor("앞 **굵게** 뒤\n둘째 줄\n")
        let bold = (editor.markdown as NSString).range(of: "**굵게**")
        editor.textView.setSelectedRange(NSRange(location: bold.location, length: 0))
        XCTAssertEqual(editor.caretLine(), 1)
        XCTAssertNil(editor.textView.textStorage?.attribute(.mdHiddenMarker, at: bold.location,
                                                            effectiveRange: nil),
                     "캐럿이 있는 줄은 원문")
        editor.textView.setSelectedRange(NSRange(location: bold.location + 2, length: 2))
        XCTAssertNil(editor.caretLine(), "고른 자리가 있으면 펼칠 줄이 없다")
        XCTAssertNotNil(editor.textView.textStorage?.attribute(.mdHiddenMarker, at: bold.location,
                                                               effectiveRange: nil),
                        "`**`가 다시 접혀 글자가 밀리지 않는다")
    }

    /// 그림으로 그린 블록은 다르다 — 고른 것의 **움직이는 끝**이 블록 안이면 원문을 보인다. 함께 접으면
    /// 표 안의 글을 고르는 순간 그 표가 격자로 바뀌어 고르던 글이 사라진다.
    func testBlocksFollowTheMovingEndOfTheSelection() {
        let editor = editor("앞 글\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n뒤 글\n")
        let text = editor.markdown as NSString
        let inside = text.range(of: "| 1 | 2 |")
        // 표 안에 캐럿을 두고 그 자리에서 글을 고른다 — 블록의 기준은 표 안에 남는다.
        editor.textView.setSelectedRange(NSRange(location: inside.location + 2, length: 0))
        let tableLine = editor.blockLine()
        XCTAssertEqual(editor.caretLine(), tableLine)
        editor.textView.setSelectedRange(NSRange(location: inside.location + 2, length: 1))
        XCTAssertNil(editor.caretLine(), "표식은 접힌다")
        XCTAssertEqual(editor.blockLine(), tableLine, "블록은 열려 있다")
        // 표 밖으로 끌어 나가면 머리가 밖이므로 블록이 닫힌다.
        editor.textView.setSelectedRange(NSRange(location: inside.location + 2,
                                                 length: text.length - inside.location - 2))
        XCTAssertNotEqual(editor.blockLine(), tableLine)
    }
}
