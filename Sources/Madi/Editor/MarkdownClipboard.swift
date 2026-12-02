import AppKit

/// 대지와 편집기 사이 — 서식 있는 글 붙여 넣기(⌘V)와 보이는 대로 복사(⌘C · ⌘X).
///
/// 규칙은 모두 Core에 있다(`RichPaste` · `MarkdownVisibleText` · `MarkdownHTML`). 여기서는 대지에서 글을
/// 꺼내고, 어느 자리에 붙이는지 가리고, 편집기의 한 길(`perform`)로 넣는다.
enum RichPasteboard {

    /// 대지의 서식 있는 글 — HTML이 먼저다. HTML이 없고 RTF만 있으면(TextEdit · Pages · 메모) HTML로 바꾼다.
    ///
    /// RTF → HTML은 AppKit이 한다. `excludedElements`로 `span`과 `style`을 빼는 것이 **요점**이다: 기본
    /// 출력은 취소선 · 고정폭을 `<style>`의 클래스(`span.s1 {text-decoration: line-through}`)로 적고, 그러면
    /// 인라인 스타일만 읽는 변환기가 그 서식을 놓친다. 빼면 같은 서식이 `<b>` · `<i>` · `<s>` · `<font face>`로
    /// 나와 Word · 웹 페이지와 같은 길로 간다(실측 — `RichPasteboardTests`).
    static func html(in pasteboard: NSPasteboard) -> String? {
        if let html = pasteboard.string(forType: .html), !html.isEmpty { return html }
        for type in [NSPasteboard.PasteboardType.rtf, .rtfd] {
            guard let data = pasteboard.data(forType: type) else { continue }
            let documentType: NSAttributedString.DocumentType = type == .rtf ? .rtf : .rtfd
            guard let rich = try? NSAttributedString(data: data,
                                                     options: [.documentType: documentType],
                                                     documentAttributes: nil), rich.length > 0 else { continue }
            guard let html = htmlData(of: rich), let text = String(data: html, encoding: .utf8) else { continue }
            return text
        }
        return nil
    }

    static func htmlData(of rich: NSAttributedString) -> Data? {
        try? rich.data(from: NSRange(location: 0, length: rich.length), documentAttributes: [
            .documentType: NSAttributedString.DocumentType.html,
            .excludedElements: ["doctype", "html", "head", "meta", "title", "style", "span"],
        ])
    }
}

extension MarkdownEditorView {

    /// 붙여 넣을 자리의 종류.
    enum PastePlace {
        /// 코드 블록 · 인라인 코드 — 글만 붙인다(코드에 `**`가 끼면 안 된다).
        case code
        /// 표의 줄 — 한 줄 글만(여러 줄이면 표가 깨진다).
        case table
        case text
    }

    /// 지금 선택이 걸친 자리. 여러 줄을 골랐으면 그 가운데 가장 엄한 것을 따른다.
    func pastePlace() -> PastePlace {
        let text = sourceText
        let lines = currentLines()
        var place = PastePlace.text
        for value in textView.selectedRanges {
            let selection = value.rangeValue
            let first = MarkdownSyntax.lineNumber(at: selection.location, in: lines)
            let last = MarkdownSyntax.lineNumber(at: min(NSMaxRange(selection), text.length), in: lines)
            for number in first ... max(first, last) {
                guard number - 1 >= 0, number - 1 < lines.count else { continue }
                let line = lines[number - 1]
                switch line.kind {
                case .codeFence, .codeBody:
                    return .code
                case .tableRow, .tableDelimiter:
                    place = .table
                default:
                    break
                }
            }
            // 인라인 코드 안인가 — 캐럿이 `` ` `` 사이에 있으면 글만.
            guard first - 1 >= 0, first - 1 < lines.count else { continue }
            let line = lines[first - 1]
            guard line.contentRange.length > 0 else { continue }
            for token in MarkdownSyntax().scanInline(in: text, range: line.contentRange,
                                                     definitions: linkDefinitions()) {
                guard case .code = token.kind else { continue }
                if selection.location > token.range.location, selection.location < NSMaxRange(token.range) {
                    return .code
                }
            }
        }
        return place
    }

    /// 대지의 서식 있는 글을 마크다운으로 옮겨 넣는다. 옮기지 않았으면 false — 부르는 쪽이 평소대로 글만 붙인다.
    ///
    /// 글 파일(`.txt` · `.log`)에는 마크다운 표식을 넣지 않는다. 원본 보기(⌘E)에서는 **옮긴다** — 보기만 다른
    /// 같은 문서이고, 마크다운 원문을 보면서 다른 앱의 표를 받는 일은 자연스럽다.
    @discardableResult
    func pasteRichText(from pasteboard: NSPasteboard) -> Bool {
        guard textView.isEditable, !isPlainText, !isFollowing else { return false }
        guard let html = RichPasteboard.html(in: pasteboard) else { return false }
        let place = pastePlace()
        guard place != .code else { return false }
        guard var markdown = RichPaste.markdown(fromHTML: html) else { return false }
        if place == .table {
            guard !markdown.contains("\n") else { return false }
            markdown = MarkdownClipboard.escapingPipes(markdown)
        }
        let text = sourceText
        let selection = textView.selectedRange()
        guard NSMaxRange(selection) <= text.length else { return false }
        let line = text.rangeOfLine(excludingTerminatorIn: text.lineRange(for: selection))
        let before = text.substring(with: NSRange(location: line.location,
                                                  length: max(0, selection.location - line.location)))
        let afterStart = min(NSMaxRange(selection), NSMaxRange(line))
        let after = text.substring(with: NSRange(location: afterStart,
                                                 length: max(0, NSMaxRange(line) - afterStart)))
        let placed = RichPaste.placed(markdown, before: before, after: after)
        let caret = selection.location + (placed as NSString).length
        return perform(TextEdit(range: selection, replacement: placed,
                                selection: NSRange(location: caret, length: 0)),
                       actionName: String(localized: "붙여넣기"))
    }

    /// 복사 · 잘라내기가 대지에 둘 것 — 보이는 글과 그 서식의 HTML. 고른 것이 없거나 원본 보기면 nil
    /// (그때는 텍스트 뷰가 쓴 그대로 복사한다).
    func visibleClipboardContent() -> (text: String, html: String)? {
        guard !isCodeView, !isPlainText else { return nil }
        let ranges = textView.selectedRanges.map(\.rangeValue).filter { $0.length > 0 }
        guard !ranges.isEmpty else { return nil }
        let text = sourceText
        let lines = currentLines()
        let definitions = linkDefinitions()
        let visible = ranges
            .map { MarkdownVisibleText.text(in: text, lines: lines, definitions: definitions, range: $0) }
            .joined(separator: "\n")
        let html = MarkdownClipboard.isInsideCode(ranges, lines: lines, in: text)
            ? MarkdownHTML.html(ofCode: visible)
            : MarkdownHTML.html(of: text, lines: lines, definitions: definitions, ranges: ranges)
        return (visible, html)
    }

    /// 복사 · 잘라내기 — 보이는 글과 HTML을 대지에 둔다. 둘 것이 없으면 false.
    @discardableResult
    func writeVisibleSelection(to pasteboard: NSPasteboard) -> Bool {
        guard let content = visibleClipboardContent(), !content.text.isEmpty || !content.html.isEmpty else {
            return false
        }
        pasteboard.clearContents()
        pasteboard.declareTypes(content.html.isEmpty ? [.string] : [.html, .string], owner: nil)
        pasteboard.setString(content.text, forType: .string)
        if !content.html.isEmpty { pasteboard.setString(content.html, forType: .html) }
        return true
    }
}

/// 대지 규칙 가운데 AppKit이 필요 없는 것 — 시험이 뷰 없이 지나간다.
enum MarkdownClipboard {

    /// 고른 것이 **모두 한 코드 블록의 글 안**인가 — 그러면 마크다운으로 읽지 않고 고정폭 한 덩이로 낸다.
    /// 울타리 줄을 함께 골랐으면 코드 블록 째다(그쪽은 마크다운으로 읽는다).
    static func isInsideCode(_ ranges: [NSRange], lines: [LineToken], in text: NSString) -> Bool {
        guard !ranges.isEmpty else { return false }
        return ranges.allSatisfy { range in
            let first = MarkdownSyntax.lineNumber(at: range.location, in: lines)
            let last = MarkdownSyntax.lineNumber(at: min(NSMaxRange(range), text.length), in: lines)
            for number in first ... max(first, last) {
                guard number - 1 >= 0, number - 1 < lines.count, lines[number - 1].kind == .codeBody else {
                    return false
                }
            }
            return true
        }
    }

    /// 표의 줄에 붙일 글 — 아직 이스케이프되지 않은 `|`에 `\`를 붙인다.
    static func escapingPipes(_ markdown: String) -> String {
        var out = ""
        var escaped = false
        for char in markdown {
            if char == "|", !escaped { out.append("\\") }
            escaped = char == "\\" && !escaped
            out.append(char)
        }
        return out
    }
}
