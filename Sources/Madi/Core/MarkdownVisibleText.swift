import Foundation

/// 라이브 프리뷰에서 **보이는 글** — 복사할 때 글(`.string`)로 둔다(사용자 — "뷰 상태에서는 복사하면
/// ` 이나 # 같은 문자열도 모두 복사되는데 이것들을 없애 달라는거임"). 원본 보기(⌘E)에서는 쓴 그대로
/// 마크다운을 복사한다.
///
/// 화면이 숨기는 것을 **화면과 같은 규칙으로** 뺀다 — 스타일러(`MarkdownStyler`)가 `.mdHiddenMarker`로
/// 접는 것과 같은 자리다: 줄 표식 가운데 제목 · 인용 · 울타리 · 링크 정의 · 각주 정의의 것, 그리고 인라인
/// 마디(굵게 · 기울임 · 취소선 · 코드 · 링크 · 그림)의 표식. 그려서 글자를 대신한 것은 그 글자로 —
/// 할 일 `[ ]` · `[x]` → ☐ · ☑, 알림 `[!NOTE]` → Note, 구분선은 빈 줄, 표는 칸을 탭 · 줄을 줄바꿈으로
/// (Excel · Word의 표에 그대로 붙는다), 수식 · 다이어그램은 원문. 그림 줄은 설명 글이 남는다.
/// 두 규칙이 갈리지 않도록 `MarkdownStylerHiddenMarkerParityTests`가 스타일러가 실제로 접은 자리와
/// 여기서 빼는 자리를 견준다.
///
/// 화면과 **일부러 다른** 두 곳:
/// - 울타리 줄은 통째로 뺀다(여는 줄의 언어 이름까지). 화면에는 언어 이름이 흐린 라벨로 남지만, 그것은
///   코드가 아니라 블록의 종류이고 글로 붙으면 코드의 첫 줄처럼 보인다.
/// - 글머리 `-`는 그대로 둔다. 화면에는 점으로 그려지지만, `-`로 두면 붙여 넣는 쪽에서 목록으로 읽힌다.
public enum MarkdownVisibleText {

    /// 글 전체의 보이는 글 — 시험과 한 줄 복사에서 쓴다.
    public static func text(inMarkdown markdown: String) -> String {
        let text = markdown as NSString
        let lines = MarkdownSyntax().scanLines(in: text)
        return self.text(in: text, lines: lines,
                         definitions: LinkDefinitions(scanning: text, lines: lines),
                         range: NSRange(location: 0, length: text.length))
    }

    /// `range` 안의 보이는 글. 줄 끝은 `\n`이다 — 부르는 쪽이 문서의 줄 끝으로 바꾼다.
    public static func text(in text: NSString, lines: [LineToken],
                            definitions: LinkDefinitions, range: NSRange) -> String {
        guard range.length > 0, NSMaxRange(range) <= text.length else { return "" }
        var cutter = Cutter(text: text, range: range)
        let syntax = MarkdownSyntax()
        let alerts = GithubAlert.map(lines: lines, in: text)

        var inFence = false
        for (index, line) in lines.enumerated() {
            if line.kind == .codeFence {
                // 울타리 줄은 통째로 — 여는 줄은 뒤의 줄 끝과 함께, 닫는 줄은 앞의 줄 끝과 함께.
                if inFence {
                    cutter.cut(line.range.location - 1, NSMaxRange(line.range))
                } else {
                    cutter.cut(line.range.location, min(NSMaxRange(line.range) + 1, text.length))
                }
                inFence.toggle()
                continue
            }
            if inFence { continue }
            guard NSMaxRange(line.range) >= range.location, line.range.location <= NSMaxRange(range) else {
                continue
            }
            if line.kind == .thematicBreak {
                // 선으로 그린다 — 글자는 투명하다.
                cutter.cut(line.range.location, NSMaxRange(line.range))
                continue
            }
            if shouldHideMarkers(of: line.kind) {
                for marker in line.markerRanges { cutter.cut(marker.location, NSMaxRange(marker)) }
            }
            // 할 일 상자 — 상자 그림으로 그린다.
            if case let .listItem(_, checked) = line.kind, let checked, line.markerRanges.count >= 2 {
                let box = line.markerRanges[1]
                cutter.cut(box.location, NSMaxRange(box), checked ? "☑" : "☐")
            }
            // 알림 상자의 머리 — `[!NOTE]` 자리에 `Note`를 그린다.
            if case .quote = line.kind, let alert = alerts[index], line.contentRange.length > 0,
               GithubAlert.marker(inQuoteContent: text.substring(with: line.contentRange)) != nil {
                let trimmed = Cutter.trimmed(line.contentRange, in: text)
                cutter.cut(trimmed.location, NSMaxRange(trimmed), alert.title)
            }
            guard line.contentRange.length > 0 else { continue }
            for token in syntax.scanInline(in: text, range: line.contentRange, definitions: definitions) {
                // 인라인 수식은 **원문 그대로** 남긴다(`$x^2$`). 블록 수식·다이어그램을 원문으로 내는
                // 것과 같다 — 조판된 수식은 글로 붙을 수 없고, `$`를 떼면 붙여 넣는 쪽에서 수식인 줄
                // 모른다.
                if token.kind == .math { continue }
                for marker in token.markerRanges { cutter.cut(marker.location, NSMaxRange(marker)) }
            }
        }

        // 표는 격자로 그린다 — 칸의 보이는 글을 탭으로, 줄을 줄바꿈으로.
        for table in MarkdownTable.blocks(in: text, lines: lines) {
            let span = MarkdownBlock.union(table.rows.map(\.range))
            guard NSMaxRange(span) > range.location, span.location < NSMaxRange(range) else { continue }
            var rows: [String] = []
            for row in table.rows where row.kind != .delimiter {
                guard NSMaxRange(row.range) > range.location, row.range.location < NSMaxRange(range) else {
                    continue
                }
                // 칸 안의 `<br>`은 격자에서 줄바꿈 — 글로는 빈칸 하나(줄바꿈이면 탭으로 나눈 행이 끊긴다). 자르개로 자르지 않고
                // 조각을 잇는다 — 자르개에 넣은 글은 아래에서 표 전체를 바꿔도 남아 표 뒤에 붙었다.
                func cellText(_ cell: NSRange) -> String {
                    var pieces: [String] = []
                    var at = cell.location
                    for tag in MarkdownTable.lineBreaks(in: text, range: cell) {
                        pieces.append(cutter.text(in: NSRange(location: at, length: tag.location - at)))
                        at = NSMaxRange(tag)
                    }
                    pieces.append(cutter.text(in: NSRange(location: at, length: NSMaxRange(cell) - at)))
                    return pieces.joined(separator: " ")
                        .replacingOccurrences(of: " {2,}", with: " ", options: .regularExpression)
                        .trimmingCharacters(in: .whitespaces)
                }
                rows.append(row.cells.map(cellText).joined(separator: "\t"))
            }
            cutter.cut(span.location, NSMaxRange(span), rows.isEmpty ? nil : rows.joined(separator: "\n"))
        }

        // 다이어그램 · 수식은 그림으로 그린다 — 그 원문을 낸다.
        for block in RenderedBlock.blocks(in: text, lines: lines) {
            guard NSMaxRange(block.range) > range.location, block.range.location < NSMaxRange(range) else {
                continue
            }
            cutter.cut(block.range.location, NSMaxRange(block.range), block.source)
        }

        return cutter.text(in: range)
    }

    /// 스타일러의 `shouldHideMarker(for:)`와 **같은 표** — 목록의 글머리와 구분선 · 표의 표식은
    /// 그려진 모양의 일부라 접히지 않는다.
    public static func shouldHideMarkers(of kind: BlockKind) -> Bool {
        switch kind {
        case .heading, .codeFence, .setextUnderline, .quote, .linkDefinition, .footnoteDefinition:
            return true
        case .listItem, .thematicBreak, .tableRow, .tableDelimiter, .codeBody, .paragraph, .blank:
            return false
        }
    }

    /// 뺄 자리와 그 자리에 넣을 글을 모아 두고 한 번에 글을 만든다 — Windows판의 `copytext.ts`와 같은 꼴.
    struct Cutter {
        let text: NSString
        let range: NSRange
        private var dropped: [Bool]
        private var inserted: [Int: String] = [:]

        init(text: NSString, range: NSRange) {
            self.text = text
            self.range = range
            dropped = [Bool](repeating: false, count: max(0, range.length))
        }

        /// `a`~`b`를 빼고, `replacement`가 있으면 그 자리(고른 자리 안의 첫 글자)에 넣는다.
        mutating func cut(_ a: Int, _ b: Int, _ replacement: String? = nil) {
            let low = max(a, range.location)
            let high = min(b, NSMaxRange(range))
            guard high > low else { return }
            for at in low ..< high { dropped[at - range.location] = true }
            if let replacement {
                inserted[low - range.location] = (inserted[low - range.location] ?? "") + replacement
            }
        }

        func text(in span: NSRange) -> String {
            var out = ""
            let low = max(span.location, range.location)
            let high = min(NSMaxRange(span), NSMaxRange(range))
            guard high > low else { return "" }
            var buffer: [unichar] = []
            for at in low ..< high {
                let offset = at - range.location
                if let insert = inserted[offset] {
                    out += String(utf16CodeUnits: buffer, count: buffer.count)
                    buffer = []
                    out += insert
                }
                if !dropped[offset] { buffer.append(text.character(at: at)) }
            }
            out += String(utf16CodeUnits: buffer, count: buffer.count)
            return out
        }

        /// 앞뒤 공백을 뺀 자리.
        static func trimmed(_ span: NSRange, in text: NSString) -> NSRange {
            var start = span.location
            var end = NSMaxRange(span)
            while start < end, isSpace(text.character(at: start)) { start += 1 }
            while end > start, isSpace(text.character(at: end - 1)) { end -= 1 }
            return NSRange(location: start, length: end - start)
        }

        static func isSpace(_ unit: unichar) -> Bool {
            unit == 0x20 || unit == 0x09
        }
    }
}
