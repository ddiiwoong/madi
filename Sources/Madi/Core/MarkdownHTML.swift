import Foundation

/// 고른 자리를 HTML로 — 라이브 프리뷰에서 복사할 때 보이는 글(`MarkdownVisibleText`)과 함께 대지에 둔다
/// (사용자 — "마크다운 상태에서 복사하면 서식이 그대로 복사되었으면 좋겠는데"). HTML을 받는 앱
/// (Word · Pages · 메일 · Keynote · Google 문서)은 굵게 · 제목 · 목록 · 표를 서식으로 받는다. 원본 보기(⌘E)에서는
/// HTML을 두지 않는다 — 마크다운 글 그대로.
///
/// 마디의 편집기가 읽는 그대로 읽는다 — 같은 줄 스캐너(`MarkdownSyntax`)와 같은 블록 묶기
/// (`MarkdownBlockTree`)로 **문서 전체를** 읽고 고른 자리만 낸다. 고른 자리가 `**굵은 글자**`의 한가운데서
/// 시작해도 그 글은 굵게다(고른 글만 따로 읽으면 짝 잃은 `**`가 글로 남았다). 글은 모두 이스케이프하고,
/// 문서 안의 HTML은 그대로 내지 않는다(글로 보인다). 링크 · 그림의 주소는 `http` · `https` · `mailto`만.
/// 한 줄 바꿈은 `<br>` — 마디에서 보던 대로 줄이 나뉜다(GFM은 띄어쓰기로 본다).
public enum MarkdownHTML {

    /// 코드의 글꼴 — macOS에 있는 고정폭을 앞에 둔다(받는 앱이 자기 글꼴로 바꾸지 않게).
    static let monospace = "font-family:Menlo,'SF Mono','D2Coding',monospace"
    static let cellStyle = "border:1px solid #c8c8c8;padding:4px 8px"

    /// 마크다운 글 하나를 통째로 HTML로. 아무것도 없으면 빈 문자열.
    public static func html(ofMarkdown markdown: String) -> String {
        let text = markdown.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n") as NSString
        return html(of: text, ranges: [NSRange(location: 0, length: text.length)])
    }

    /// 문서(`text`)의 몇 자리를 HTML로. 자리마다의 HTML을 차례로 잇는다. 아무것도 없으면 빈 문자열.
    public static func html(of text: NSString, ranges: [NSRange]) -> String {
        let lines = MarkdownSyntax().scanLines(in: text)
        return html(of: text, lines: lines,
                    definitions: LinkDefinitions(scanning: text, lines: lines), ranges: ranges)
    }

    public static func html(of text: NSString, lines: [LineToken],
                            definitions: LinkDefinitions, ranges: [NSRange]) -> String {
        let blocks = MarkdownBlockTree.blocks(in: text, lines: lines)
        var out = ""
        for range in ranges where range.length > 0 {
            var renderer = Renderer(text: text, definitions: definitions, clip: range)
            out += renderer.blocks(blocks)
        }
        return out
    }

    /// 코드 블록 안에서 고른 글 — 고정폭 한 덩이로.
    public static func html(ofCode code: String) -> String {
        let text = code.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        return text.isEmpty ? "" : "<pre style=\"\(monospace)\"><code>\(escape(text))</code></pre>"
    }

    public static func escape(_ text: String) -> String {
        var out = ""
        out.reserveCapacity(text.count)
        for char in text {
            switch char {
            case "&": out += "&amp;"
            case "<": out += "&lt;"
            case ">": out += "&gt;"
            case "\"": out += "&quot;"
            case "'": out += "&#39;"
            default: out.append(char)
            }
        }
        return out
    }

    /// 주소는 `http` · `https` · `mailto`만 — 그 밖의 것(`javascript:` · `data:` · 상대 경로)은 링크가 아니다.
    static func safeURL(_ url: String) -> String? {
        var trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("<") { trimmed.removeFirst() }
        if trimmed.hasSuffix(">") { trimmed.removeLast() }
        let lower = trimmed.lowercased()
        for scheme in ["http:", "https:", "mailto:"] where lower.hasPrefix(scheme) { return trimmed }
        return nil
    }

    // MARK: 내기

    struct Renderer {
        let text: NSString
        let definitions: LinkDefinitions
        /// 지금 내는 자리 — 이 밖의 글은 내지 않는다.
        let clip: NSRange
        let syntax = MarkdownSyntax()
        /// 지금 내는 표 칸의 `<br>` 자리(`MarkdownTable.lineBreaks`) — 글로 내지 않고 `<br>`로. 칸 밖에서는 비어 있다.
        var lineBreaks: [NSRange] = []

        func overlaps(_ range: NSRange) -> Bool {
            range.location != NSNotFound
                && NSMaxRange(range) > clip.location && range.location < NSMaxRange(clip)
        }

        /// 빈 줄도 고른 자리 안에 있을 수 있다 — 길이가 0이면 겹침으로는 잴 수 없다(코드 블록의 빈 줄).
        func includesLine(_ range: NSRange) -> Bool {
            range.length == 0
                ? (range.location > clip.location && range.location < NSMaxRange(clip))
                : overlaps(range)
        }

        /// 고른 자리로 자른 글. 범위가 자리 밖이면 빈 문자열.
        func clipped(_ range: NSRange) -> String {
            let low = max(range.location, clip.location)
            let high = min(NSMaxRange(range), NSMaxRange(clip))
            guard range.location != NSNotFound, high > low, high <= text.length else { return "" }
            return text.substring(with: NSRange(location: low, length: high - low))
        }

        mutating func blocks(_ blocks: [MarkdownBlock]) -> String {
            var out = ""
            for block in blocks where overlaps(block.span) { out += self.block(block) }
            return out
        }

        mutating func block(_ block: MarkdownBlock) -> String {
            switch block {
            case let .heading(level, content):
                return wrap("h\(level)", inline(content))
            case let .paragraph(contents):
                return wrap("p", joinLines(contents))
            case let .list(ordered, start, items):
                return list(ordered: ordered, start: start, items: items)
            case let .quote(paragraphs, alert):
                return quote(paragraphs, alert)
            case let .code(language, body, _):
                return code(language: language, body: body)
            case let .table(table):
                return self.table(table)
            case let .thematicBreak(line):
                return overlaps(line) ? "<hr>" : ""
            }
        }

        /// 빈 것은 내지 않는다 — 고른 자리가 블록의 표식(`# ` · `- `)에서만 겹친 것.
        func wrap(_ tag: String, _ body: String) -> String {
            body.isEmpty ? "" : "<\(tag)>\(body)</\(tag)>"
        }

        /// 한 블록의 여러 줄 — 마디에서 보던 대로 `<br>`로 나뉜다(GFM은 띄어쓰기로 본다).
        mutating func joinLines(_ contents: [NSRange]) -> String {
            var pieces: [String] = []
            for content in contents where overlaps(content) {
                let piece = inline(content)
                if !piece.isEmpty { pieces.append(piece) }
            }
            return pieces.joined(separator: "<br>")
        }

        mutating func list(ordered: Bool, start: Int, items: [MarkdownListItem]) -> String {
            var body = ""
            var firstNumber: Int?
            for (offset, item) in items.enumerated() {
                guard overlaps(item.span) else { continue }
                let rendered = listItem(item)
                guard !rendered.isEmpty else { continue }
                if firstNumber == nil { firstNumber = start + offset }
                body += "<li>\(rendered)</li>"
            }
            guard !body.isEmpty else { return "" }
            guard ordered else { return "<ul>\(body)</ul>" }
            let number = firstNumber ?? start
            return "<ol\(number == 1 ? "" : " start=\"\(number)\"")>\(body)</ol>"
        }

        /// 문단 하나뿐인 항목은 `<p>` 없이(촘촘한 목록이 벌어지지 않게). 할 일은 ☐ · ☑
        /// (상자를 고른 자리 안에 넣었을 때).
        mutating func listItem(_ item: MarkdownListItem) -> String {
            let paragraphs = item.blocks.filter { if case .paragraph = $0 { return true }; return false }
            var lead = inline(item.lead)
            if let box = item.taskBox, let checked = item.checked, overlaps(box) {
                lead = ((checked ? "☑ " : "☐ ") + lead).trimmedEnd()
            }
            var body = paragraphs.isEmpty ? lead : wrap("p", lead)
            for block in item.blocks where overlaps(block.span) {
                body += self.block(block)
            }
            return body
        }

        /// 인용 — 첫 줄이 `[!NOTE]` 같은 알림이면 그 제목을 굵게.
        mutating func quote(_ paragraphs: [[NSRange]], _ alert: GithubAlert?) -> String {
            var body = ""
            for (offset, paragraph) in paragraphs.enumerated() {
                var lines = paragraph
                if offset == 0, let alert, let first = lines.first,
                   GithubAlert.marker(inQuoteContent: text.substring(with: first)) != nil {
                    lines.removeFirst()
                    if overlaps(first) {
                        body += "<p><strong>\(escape(alert.title))</strong></p>"
                    }
                }
                body += wrap("p", joinLines(lines))
            }
            return wrap("blockquote", body)
        }

        /// 코드 블록 — 글은 쓴 그대로(이스케이프만). 울타리 줄은 내지 않는다.
        mutating func code(language: String, body: [NSRange]) -> String {
            var lines: [String] = []
            var sawAny = false
            for line in body {
                guard includesLine(line) else { continue }
                sawAny = true
                lines.append(clipped(line))
            }
            guard sawAny else { return "" }
            let text = lines.joined(separator: "\n")
            guard !text.isEmpty else { return "" }
            let kind = !language.isEmpty
                && language.allSatisfy({ $0.isLetter || $0.isNumber || "+#.-_".contains($0) })
                ? " class=\"language-\(language)\"" : ""
            return "<pre style=\"\(MarkdownHTML.monospace)\"><code\(kind)>\(escape(text))</code></pre>"
        }

        /// 표 — 고른 자리에 걸친 줄만(머리 줄도 걸쳤을 때만). 칸의 수는 머리를 따른다.
        mutating func table(_ table: MarkdownTable) -> String {
            let header = table.rows.first { $0.kind == .header }
            let width = header?.cells.count ?? 0
            func line(_ row: MarkdownTable.Row, _ tag: String) -> String {
                var out = ""
                for column in 0 ..< max(width, max(row.cells.count, 1)) {
                    let side = alignment(table.alignment(forColumn: column))
                    let style = MarkdownHTML.cellStyle + (side.isEmpty ? "" : ";text-align:\(side)")
                    var body = ""
                    if column < row.cells.count {
                        lineBreaks = MarkdownTable.lineBreaks(in: text, range: row.cells[column])
                        body = inline(row.cells[column])
                        lineBreaks = []
                    }
                    out += "<\(tag) style=\"\(style)\">\(body)</\(tag)>"
                }
                return "<tr>\(out)</tr>"
            }
            let head = header.map { overlaps($0.range) ? "<thead>\(line($0, "th"))</thead>" : "" } ?? ""
            var body = ""
            for row in table.rows where row.kind == .body && overlaps(row.range) {
                body += line(row, "td")
            }
            if head.isEmpty, body.isEmpty { return "" }
            return "<table style=\"border-collapse:collapse\">\(head)"
                + (body.isEmpty ? "" : "<tbody>\(body)</tbody>") + "</table>"
        }

        func alignment(_ value: MarkdownTable.Alignment) -> String {
            switch value {
            case .none: return ""
            case .left: return "left"
            case .center: return "center"
            case .right: return "right"
            }
        }

        func escape(_ text: String) -> String { MarkdownHTML.escape(text) }

        // MARK: 글 안

        /// 한 줄의 글 — 인라인 마디(굵게 · 링크 · 코드 …)는 그 서식으로, 나머지는 이스케이프한 글로.
        /// 마디는 **문서의 그 줄 전체에서** 찾고 고른 자리만 낸다.
        mutating func inline(_ content: NSRange) -> String {
            guard overlaps(content), content.length > 0, NSMaxRange(content) <= text.length else { return "" }
            let tokens = syntax.scanInline(in: text, range: content, definitions: definitions)
            let root = MarkdownHTML.tree(of: tokens, over: content)
            return span(root).trimmedEnds()
        }

        mutating func span(_ node: InlineNode) -> String {
            guard let token = node.token else { return children(node) }
            switch token.kind {
            case .strong:
                return wrap("strong", children(node))
            case .emphasis:
                return wrap("em", children(node))
            case .strikethrough:
                return wrap("del", children(node))
            case .code:
                let body = clipped(token.contentRange)
                guard !body.isEmpty else { return "" }
                let flat = body.replacingOccurrences(of: "\n", with: " ")
                let tight = flat.hasPrefix(" ") && flat.hasSuffix(" ") && flat.count > 2
                    ? String(flat.dropFirst().dropLast()) : flat
                return "<code style=\"\(MarkdownHTML.monospace)\">\(escape(tight))</code>"
            case let .image(url):
                let alt = clipped(token.contentRange)
                guard let href = MarkdownHTML.safeURL(url), href.lowercased().hasPrefix("http") else {
                    return escape(alt)
                }
                return "<img src=\"\(escape(href))\" alt=\"\(escape(alt))\">"
            case let .link(url):
                let label = children(node)
                guard !label.isEmpty else { return "" }
                guard let href = MarkdownHTML.safeURL(url) else { return label }
                return "<a href=\"\(escape(href))\">\(label)</a>"
            case let .autolink(url):
                let shown = clipped(token.contentRange)
                guard !shown.isEmpty else { return "" }
                let address = MarkdownHTML.autolinkHref(url)
                guard let href = MarkdownHTML.safeURL(address) else { return escape(shown) }
                return "<a href=\"\(escape(href))\">\(escape(shown))</a>"
            case let .footnoteReference(label):
                _ = label
                let shown = clipped(token.contentRange)
                return shown.isEmpty ? "" : "<sup>\(escape(shown))</sup>"
            case .math:
                // 수식은 `$`까지 넣은 **원문 글**로 — 블록 수식도 복사할 때 원문이다(`MarkdownBlockTree`가
                // `$$` 줄을 문단으로 읽는다). 받는 앱(Word · 메일)은 TeX를 조판하지 않으므로, 그림을 넣는
                // 대신 다시 수식으로 읽을 수 있는 글을 둔다.
                let raw = clipped(token.range)
                return raw.isEmpty ? "" : escape(raw)
            }
        }

        /// 마디 사이의 글과 안의 마디를 차례로.
        mutating func children(_ node: InlineNode) -> String {
            let body = node.token?.contentRange ?? node.range
            let low = max(body.location, clip.location)
            let high = min(NSMaxRange(body), NSMaxRange(clip))
            guard high > low else { return "" }
            var out = ""
            var at = low
            for child in node.children {
                let range = child.token?.range ?? child.range
                if NSMaxRange(range) <= low || range.location >= high { continue }
                if range.location > at {
                    out += plain(NSRange(location: at, length: min(range.location, high) - at))
                }
                out += span(child)
                at = max(at, min(NSMaxRange(range), high))
            }
            if at < high {
                out += plain(NSRange(location: at, length: high - at))
            }
            return out
        }

        /// 마디 사이의 글 — 이스케이프해서. 표 칸이면 그 안에 통째로 든 `<br>`은 줄바꿈 태그로(반만 고른 것은 글로).
        func plain(_ range: NSRange) -> String {
            var out = ""
            var at = range.location
            for tag in lineBreaks where tag.location >= at && NSMaxRange(tag) <= NSMaxRange(range) {
                out += escape(text.substring(with: NSRange(location: at, length: tag.location - at))) + "<br>"
                at = NSMaxRange(tag)
            }
            return out + escape(text.substring(with: NSRange(location: at, length: NSMaxRange(range) - at)))
        }
    }

    /// 자동 링크의 주소 — 메일 주소는 `mailto:`, `www.`로 시작하면 `https://`.
    static func autolinkHref(_ url: String) -> String {
        let lower = url.lowercased()
        if lower.hasPrefix("www.") { return "https://" + url }
        if !lower.contains(":"), url.contains("@") { return "mailto:" + url }
        return url
    }

    // MARK: 인라인 나무

    public struct InlineNode {
        public let token: InlineToken?
        /// 뿌리의 자리(마디가 없는 글 전체).
        public let range: NSRange
        public var children: [InlineNode]
    }

    /// 자리로 정렬된 인라인 마디들을 품은 것끼리 묶는다 — `**굵은 `코드`**`처럼 겹칠 수 있다.
    /// 스캐너가 같은 자리에서는 바깥(긴 것)을 먼저 주므로 한 번 훑어 쌓으면 된다.
    static func tree(of tokens: [InlineToken], over content: NSRange) -> InlineNode {
        var stack: [InlineNode] = [InlineNode(token: nil, range: content, children: [])]
        func contains(_ outer: NSRange, _ inner: NSRange) -> Bool {
            inner.location >= outer.location && NSMaxRange(inner) <= NSMaxRange(outer)
        }
        for token in tokens {
            while stack.count > 1 {
                let top = stack[stack.count - 1]
                guard let open = top.token, !contains(open.contentRange, token.range) else { break }
                stack.removeLast()
                stack[stack.count - 1].children.append(top)
            }
            stack.append(InlineNode(token: token, range: token.range, children: []))
        }
        while stack.count > 1 {
            let top = stack.removeLast()
            stack[stack.count - 1].children.append(top)
        }
        return stack[0]
    }
}

private extension String {
    func trimmedEnd() -> String {
        var out = self
        while let last = out.last, last.isWhitespace { out.removeLast() }
        return out
    }

    /// 앞뒤의 `<br>`과 공백을 뗀다 — 고른 자리가 줄 끝에서 시작하거나 끝난 것.
    func trimmedEnds() -> String {
        var out = self
        while true {
            let before = out
            out = out.trimmingCharacters(in: .whitespaces)
            if out.hasPrefix("<br>") { out.removeFirst(4) }
            if out.hasSuffix("<br>") { out.removeLast(4) }
            if out == before { return out }
        }
    }
}
