import Foundation

/// 서식 있는 글을 마크다운으로 — 다른 앱(Word · 한글 · Google 문서 · Pages · 웹 페이지 · Excel)에서 복사한 것을
/// 붙여 넣을 때. 대지의 HTML을 읽어 제목 · 목록(할 일 포함) · 인용 · 표 · 코드 · 구분선 · 굵게 · 기울임 ·
/// 취소선 · 인라인 코드 · 링크 · 그림(웹 주소만)을 마크다운으로 옮긴다. 밑줄 · 색 · 크기는 마크다운에 없어 버린다.
///
/// 옮기지 않고 nil을 돌려주는 때 — 그러면 늘 하던 대로 글만 붙는다:
/// - 서식이 하나도 없다(그냥 글). 옮기면 `*` 같은 글자에 `\`만 붙는다.
/// - 코드 편집기(VS Code · Xcode · JetBrains · 터미널)에서 복사했다 — 색만 입힌 고정폭 글 한 덩이다.
///
/// Windows판(`windows/editor/src/core/richpaste.ts`)과 **같은 규칙**이고 시험 사례도 같다. 두 판이 갈리면
/// 같은 글을 붙여 넣어도 다른 마크다운이 나온다.
public enum RichPaste {

    /// 붙여 넣을 마크다운. 옮길 것이 없으면(서식 없음 · 코드 편집기에서 복사) nil.
    public static func markdown(fromHTML html: String) -> String? {
        markdown(from: HTMLParser.parse(html))
    }

    public static func markdown(from root: HTMLElement) -> String? {
        if isCodeCopy(root) { return nil }
        let converter = Converter()
        let text = converter.blocks(root, Context.base)
            .joined(separator: "\n\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return converter.formatted && !text.isEmpty ? text : nil
    }

    /// 붙여 넣을 자리에 맞춘 글 — 블록(여러 줄 · 제목 · 목록 · 표 …)은 제 줄에 놓는다: 캐럿 앞에 글이 있으면
    /// 빈 줄 하나를 두고 시작하고, 뒤에 글이 있으면 빈 줄 하나를 두고 끝낸다. 한 줄 글(굵은 낱말 하나)은 그 자리에 그대로.
    public static func placed(_ markdown: String, before: String, after: String) -> String {
        guard isBlock(markdown) else { return markdown }
        let lead = before.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : "\n\n"
        let tail = after.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : "\n\n"
        return lead + markdown + tail
    }

    static func isBlock(_ markdown: String) -> Bool {
        if markdown.contains("\n") { return true }
        if markdown == "---" { return true }
        for prefix in ["> ", "```", "~~~", "| "] where markdown.hasPrefix(prefix) { return true }
        let scalars = Array(markdown)
        // `#{1,6} `
        var hashes = 0
        while hashes < scalars.count, scalars[hashes] == "#" { hashes += 1 }
        if hashes >= 1, hashes <= 6, hashes < scalars.count, scalars[hashes] == " " { return true }
        // `[-+*] `
        if scalars.count >= 2, "-+*".contains(scalars[0]), scalars[1] == " " { return true }
        // `\d+[.)] `
        var digits = 0
        while digits < scalars.count, scalars[digits].isASCII, scalars[digits].isNumber { digits += 1 }
        if digits > 0, digits + 1 < scalars.count, scalars[digits] == "." || scalars[digits] == ")",
           scalars[digits + 1] == " " { return true }
        return false
    }

    // MARK: 스타일

    struct Style: Equatable {
        var bold = false
        var italic = false
        var strike = false
        var code = false
        var href: String?
    }

    struct Context {
        var bold = false
        var italic = false
        var strike = false
        var code = false
        var href: String?
        /// 굵게를 적지 않는다 — 제목 · 표의 머리 줄은 이미 굵다(Word는 머리 칸의 글을 `<b>`로 감싼다).
        var plainBold = false
        /// 감싼 요소가 알려 준 코드 블록의 언어(GitHub — `<div class="highlight-source-js"><pre>`).
        var language: String?

        static let base = Context()

        var style: Style {
            Style(bold: bold && !plainBold, italic: italic, strike: strike, code: code, href: href)
        }
    }

    enum Run {
        case text(String, Style)
        case image(String, Style)
        case lineBreak

        var style: Style {
            switch self {
            case let .text(_, style), let .image(_, style): return style
            case .lineBreak: return Style()
            }
        }
    }

    /// Word의 목록 문단 하나 — 이어진 것끼리 모아 목록 하나로 쓴다.
    struct WordItem {
        /// Word의 목록 번호(`l0` · `l1`) — 다르면 다른 목록이다(글머리 목록 다음의 번호 목록이 3.부터 이어지지 않게).
        let list: String
        let level: Int
        let ordered: Bool
        let text: String
    }

    enum Entry {
        case text(String)
        case word(WordItem)
    }

    static let skip: Set<String> = [
        "head", "style", "script", "noscript", "template", "meta", "link", "title", "iframe", "object",
        "embed", "svg", "canvas", "button", "select", "option", "datalist", "textarea", "input", "video",
        "audio", "map", "area", "colgroup", "col",
    ]
    /// 글 덩이를 감싸기만 하는 블록 — 안의 것을 차례로. 표의 칸은 레이아웃 표(메일)를 풀 때만 여기로 온다.
    static let containers: Set<String> = [
        "html", "body", "#root", "div", "p", "section", "article", "main", "header", "footer", "aside",
        "nav", "figure", "figcaption", "address", "center", "details", "summary", "dl", "dt", "dd",
        "fieldset", "form", "hgroup", "legend", "caption", "thead", "tbody", "tfoot", "tr", "td", "th",
    ]
    static let blocks: Set<String> = ["ul", "ol", "li", "blockquote", "pre", "table", "hr",
                                      "h1", "h2", "h3", "h4", "h5", "h6"]
    static let codeTags: Set<String> = ["code", "kbd", "samp", "tt"]

    // MARK: 옮기기

    final class Converter {
        /// 마크다운 서식을 하나라도 썼는가 — 아니면 옮기지 않는다.
        var formatted = false

        /// 요소 안의 블록들. 인라인 요소가 블록을 품어도(Google 문서의 `<b>`) 그 스타일을 안고 들어간다.
        func blocks(_ parent: HTMLElement, _ context: Context) -> [String] {
            var entries: [Entry] = []
            var runs: [Run] = []

            func flush() {
                let text = paragraph(runs)
                if !text.isEmpty { entries.append(.text(text)) }
                runs = []
            }

            func visit(_ node: HTMLNode, _ outer: Context) {
                switch node {
                case let .text(text):
                    runs.append(.text(text, outer.style))
                case let .element(element):
                    let tag = element.tag
                    if RichPaste.skip.contains(tag) || RichPaste.hidden(element) { return }
                    let inner = RichPaste.styled(element, tag, outer)
                    if RichPaste.containers.contains(tag) || RichPaste.blocks.contains(tag) {
                        flush()
                        entries.append(contentsOf: block(element, tag, inner))
                        return
                    }
                    if tag == "br" {
                        runs.append(.lineBreak)
                        return
                    }
                    if tag == "img" {
                        if let markdown = RichPaste.image(element) {
                            runs.append(.image(markdown, inner.style))
                        }
                        return
                    }
                    for child in element.children { visit(child, inner) }
                }
            }

            for child in parent.children { visit(child, context) }
            flush()
            return groupWordLists(entries)
        }

        func block(_ node: HTMLElement, _ tag: String, _ context: Context) -> [Entry] {
            if tag.count == 2, tag.first == "h", let level = Int(String(tag.last!)), (1 ... 6).contains(level) {
                return heading(node, level, context).map(Entry.text)
            }
            switch tag {
            case "ul", "ol":
                return nonEmpty(list(node, ordered: tag == "ol", context))
            case "li":
                return nonEmpty(items([[node]], ordered: false, start: 1, context))
            case "blockquote":
                return nonEmpty(quote(node, context))
            case "pre":
                return nonEmpty(code(node, context))
            case "table":
                return table(node, context)
            case "hr":
                formatted = true
                return [.text("---")]
            default:
                break
            }
            if tag == "p" || tag == "div" {
                if let item = wordItem(node, context) { return [.word(item)] }
                if RichPaste.hasClass("MsoTitle", node) { return heading(node, 1, context).map(Entry.text) }
            }
            return blocks(node, context).map(Entry.text)
        }

        func heading(_ node: HTMLElement, _ level: Int, _ context: Context) -> [String] {
            var inner = context
            inner.plainBold = true
            var text = inlineText(node, inner)
            if text.isEmpty { return [] }
            // Word의 번호 붙은 제목(`<h1 style="mso-list:l0 level1 lfo1">`) — 번호(`1.` · `1.1` · `가.`)는
            // 표식 칸에 있어 글에서 빠진다. 되살린다.
            let list = node.css["mso-list"] ?? ""
            if RichPaste.wordLevel(in: list) != nil,
               let marker = node.firstDescendant(where: RichPaste.isWordMarker) {
                let number = RichPaste.collapseSpaces(marker.plainText)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if number.unicodeScalars.contains(where: { $0.properties.isAlphabetic || RichPaste.isDigit($0) }) {
                    text = "\(number) \(text)"
                }
            }
            formatted = true
            return [String(repeating: "#", count: level) + " " + text]
        }

        /// `<ul>` · `<ol>`. 목록 바로 안의 목록(Google 문서)은 앞 항목의 하위 목록이다.
        func list(_ node: HTMLElement, ordered: Bool, _ context: Context) -> String {
            var items: [[HTMLElement]] = []
            for child in node.children {
                guard case let .element(element) = child else { continue }
                let tag = element.tag
                if RichPaste.skip.contains(tag) || RichPaste.hidden(element) { continue }
                if (tag == "ul" || tag == "ol"), !items.isEmpty {
                    items[items.count - 1].append(element)
                } else {
                    items.append([element])
                }
            }
            let parsed = Int(node.attribute("start") ?? "") ?? 1
            return self.items(items, ordered: ordered, start: parsed >= 0 ? parsed : 1, context)
        }

        func items(_ items: [[HTMLElement]], ordered: Bool, start: Int, _ context: Context) -> String {
            guard !items.isEmpty else { return "" }
            formatted = true
            var lines: [String] = []
            for (index, group) in items.enumerated() {
                guard let head = group.first else { continue }
                let nested = group.dropFirst()
                let inner = RichPaste.styled(head, head.tag, context)
                var blocks = self.blocks(head, inner)
                for list in nested {
                    blocks.append(self.list(list, ordered: list.tag == "ol", context))
                }
                blocks.removeAll { $0.isEmpty }
                var task = RichPaste.task(of: head)
                // 상자 글자로 그린 할 일(☐ · ☑ · ☒ — 마디가 복사할 때 쓰는 꼴, Word의 글머리 기호) — 글자를 떼고 할 일로.
                if task.isEmpty, let first = blocks.first,
                   let glyph = first.first, "☐☑☒".contains(glyph) {
                    let rest = first.dropFirst()
                    if rest.first?.isWhitespace == true {
                        task = glyph == "☐" ? "[ ] " : "[x] "
                        blocks[0] = String(rest.drop(while: \.isWhitespace))
                    }
                }
                lines.append(RichPaste.listItem(ordered ? "\(start + index)." : "-", task, blocks))
            }
            return lines.joined(separator: "\n")
        }

        func quote(_ node: HTMLElement, _ context: Context) -> String {
            let body = blocks(node, context).joined(separator: "\n\n")
            if body.isEmpty { return "" }
            formatted = true
            return body.split(separator: "\n", omittingEmptySubsequences: false)
                .map { $0.isEmpty ? ">" : "> " + $0 }
                .joined(separator: "\n")
        }

        /// `<pre>` — 안에 `<code>`가 있으면 그것만(ChatGPT는 `<pre>` 안에 언어 이름 · "Copy code" 단추를 둔다).
        func code(_ node: HTMLElement, _ context: Context) -> String {
            let code = node.firstDescendant { $0.tag == "code" } ?? node
            let text = RichPaste.preText(code)
                .replacingOccurrences(of: "\r\n", with: "\n")
                .replacingOccurrences(of: "\r", with: "\n")
                .replacingOccurrences(of: "\u{00a0}", with: " ")
                .droppingTrailingNewline()
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "" }
            let language = RichPaste.language(of: code) ?? RichPaste.language(of: node) ?? context.language ?? ""
            let fence = String(repeating: "`", count: max(3, RichPaste.longestBacktickRun(in: text) + 1))
            formatted = true
            return "\(fence)\(language)\n\(text)\n\(fence)"
        }

        /// GFM 표 — 첫 줄이 머리(GFM은 머리가 있어야 한다 — Word · Excel의 표는 `<th>`가 없어도 첫 줄이 머리다).
        /// 합친 칸(colspan · rowspan)은 빈 칸으로 채운다. 칸 하나 · 줄 하나뿐이면(Excel의 한 칸 · 한 줄) 표가 아니라
        /// 글. 레이아웃 표(메일 — `role="presentation"`, 칸 안에 또 표)는 풀어서 글로.
        func table(_ node: HTMLElement, _ context: Context) -> [Entry] {
            if node.attribute("role") == "presentation" || node.firstDescendant(where: { $0.tag == "table" }) != nil {
                return blocks(node, context).map(Entry.text)
            }
            let rows = RichPaste.tableRows(node)
            // 머리 칸(`<th>`) 없는 한 줄 — 머리만 있는 표가 된다. 메일의 레이아웃 표이거나 Excel의 한 줄이다.
            if rows.count == 1, !RichPaste.rowCells(rows[0]).contains(where: { $0.tag == "th" }) {
                return blocks(node, context).map(Entry.text)
            }
            var grid: [[String]] = []
            var aligns: [Int: String] = [:]
            var covered: [Int: Int] = [:]       // 열 → 위 칸의 rowspan이 아직 덮는 줄 수
            for (rowIndex, row) in rows.enumerated() {
                var cells: [Int: String] = [:]
                var column = 0
                func skipCovered() {
                    while let left = covered[column], left > 0 {
                        covered[column] = left - 1
                        cells[column] = ""
                        column += 1
                    }
                }
                for cell in RichPaste.rowCells(row) {
                    // 칸 자체의 스타일도 — Google 스프레드시트는 굵은 칸을 `<td style="font-weight:bold">`로 준다.
                    var cellContext = context
                    cellContext.plainBold = rowIndex == 0
                    let text = cellText(cell, RichPaste.styled(cell, cell.tag, cellContext))
                    let across = RichPaste.clamp(cell.attribute("colspan"), max: 50)
                    let down = RichPaste.clamp(cell.attribute("rowspan"), max: 1000)
                    for part in 0 ..< across {
                        skipCovered()
                        if rowIndex == 0 { aligns[column] = RichPaste.align(of: cell) }
                        cells[column] = part == 0 ? text : ""
                        if down > 1 { covered[column] = down - 1 }
                        column += 1
                    }
                }
                for (at, left) in covered where at >= column && left > 0 {
                    covered[at] = left - 1
                    cells[at] = ""
                }
                let width = (cells.keys.max() ?? -1) + 1
                grid.append((0 ..< width).map { cells[$0] ?? "" })
            }
            let width = grid.map(\.count).max() ?? 0
            if width == 0 || grid.allSatisfy({ $0.allSatisfy(\.isEmpty) }) { return [] }
            if grid.count == 1, width == 1 {
                guard let only = RichPaste.rowCells(rows[0]).first else { return [] }
                return blocks(only, context).map(Entry.text)
            }
            formatted = true
            func line(_ cells: [String]) -> String {
                "| " + (0 ..< width).map { $0 < cells.count ? cells[$0] : "" }.joined(separator: " | ") + " |"
            }
            let rule = "| " + (0 ..< width).map { aligns[$0] ?? "---" }.joined(separator: " | ") + " |"
            var out = [line(grid[0]), rule]
            out.append(contentsOf: grid.dropFirst().map(line))
            return [.text(out.joined(separator: "\n"))]
        }

        /// 칸 안의 글 한 줄 — 칸 안의 문단 · 줄바꿈은 띄어쓰기로. `|`는 칸을 나누지 않게
        /// (코드 조각 안은 마디의 표가 나누지 않는다).
        func cellText(_ cell: HTMLElement, _ context: Context) -> String {
            RichPaste.cellBreaks(RichPaste.escapingPipesOutsideCode(inlineText(cell, context, breaks: true)))
        }

        /// 요소의 글을 한 줄로 — 안의 블록 경계와 줄바꿈은 띄어쓰기(제목 · 표의 칸). 줄 머리가 아니므로
        /// 줄 머리 표식은 이스케이프하지 않는다. `breaks`면(표의 칸) `<br>` 자리에 `cellBreak`를 둔다 — 칸 안의 `<br>`은 마디의
        /// 격자가 줄을 바꾸는 자리라 마디에서 복사한 표가 그대로 돌아온다. 칸 안의 문단 경계는 전처럼 띄어쓰기.
        func inlineText(_ node: HTMLElement, _ context: Context, breaks: Bool = false) -> String {
            var runs: [Run] = []
            func visit(_ child: HTMLNode, _ outer: Context) {
                switch child {
                case let .text(text):
                    runs.append(.text(breaks ? text.replacingOccurrences(of: RichPaste.cellBreak, with: "") : text,
                                      outer.style))
                case let .element(element):
                    let tag = element.tag
                    if RichPaste.skip.contains(tag) || RichPaste.hidden(element) { return }
                    let inner = RichPaste.styled(element, tag, outer)
                    if tag == "img" {
                        if let markdown = RichPaste.image(element) {
                            runs.append(.image(markdown, inner.style))
                        }
                        return
                    }
                    if breaks, tag == "br" {
                        runs.append(.text(RichPaste.cellBreak, outer.style))
                        return
                    }
                    let gap = tag == "br" || RichPaste.containers.contains(tag) || RichPaste.blocks.contains(tag)
                    if gap { runs.append(.text(" ", outer.style)) }
                    for grandchild in element.children { visit(grandchild, inner) }
                    if gap { runs.append(.text(" ", outer.style)) }
                }
            }
            for child in node.children { visit(child, context) }
            return RichPaste.collapseNewlines(inline(runs)).trimmingCharacters(in: .whitespaces)
        }

        /// 문단 — 줄마다 앞뒤 공백을 떼고, 빈 줄은 하나로, 줄 머리의 표식(`#` · `-` · `1.` · `>` …)은 이스케이프.
        func paragraph(_ runs: [Run]) -> String {
            guard !runs.isEmpty else { return "" }
            var lines: [String] = []
            for raw in inline(runs).split(separator: "\n", omittingEmptySubsequences: false) {
                let line = raw.trimmingCharacters(in: .whitespaces)
                if line.isEmpty, lines.isEmpty || lines.last == "" { continue }
                lines.append(line)
            }
            while lines.last == "" { lines.removeLast() }
            return lines.map(RichPaste.escapeLineStart).joined(separator: "\n")
        }

        /// 글 조각들을 한 줄의 마크다운으로. 표식은 스타일이 바뀌는 자리에만 단다
        /// (`<b>a</b><b>b</b>`가 `**a****b**`가 되지 않게) — 열 때는 오래 갈 것을 바깥에(덜 닫고 다시 열게),
        /// 닫고 여는 표식은 공백 바깥에(`** 굵게**`는 굵게가 아니다). 같은 스타일의 이웃은 먼저 합쳐
        /// 이스케이프를 이은 글에서 본다.
        func inline(_ runs: [Run]) -> String {
            let segments = RichPaste.normalized(runs)
            var tokens: [Token] = []
            var stack: [String] = []
            var pending = ""

            func closeWhile(_ keep: (String) -> Bool) {
                while stack.contains(where: { !keep($0) }) {
                    let key = stack.removeLast()
                    tokens.append(.mark(open: false, key: key, mark: RichPaste.closeMark(key)))
                }
            }
            func flushPending() {
                if !pending.isEmpty { tokens.append(.text(pending, plain: true)) }
                pending = ""
            }

            for (index, segment) in segments.enumerated() {
                if case .lineBreak = segment {
                    closeWhile { _ in false }
                    flushPending()
                    tokens.append(.text("\n", plain: false))
                    continue
                }
                var lead = ""
                var trail = ""
                let core: String
                var plain = false
                switch segment {
                case let .text(text, style):
                    let split = RichPaste.splitSpaces(text)
                    if split.core.isEmpty {
                        pending += text
                        continue
                    }
                    lead = split.lead
                    trail = split.trail
                    plain = !style.code
                    core = plain ? RichPaste.escapeInline(split.core) : RichPaste.codeSpan(split.core)
                case let .image(markdown, _):
                    core = markdown
                case .lineBreak:
                    continue
                }
                if !plain { formatted = true }
                let target = RichPaste.keys(of: segment.style)
                closeWhile { target.contains($0) }
                pending += lead
                flushPending()
                let opening = target.filter { !stack.contains($0) }.sorted { a, b in
                    let lastingA = RichPaste.lasting(segments, from: index, key: a)
                    let lastingB = RichPaste.lasting(segments, from: index, key: b)
                    if lastingA != lastingB { return lastingA > lastingB }
                    return RichPaste.rank(a) < RichPaste.rank(b)
                }
                for key in opening {
                    stack.append(key)
                    tokens.append(.mark(open: true, key: key, mark: RichPaste.openMark(key)))
                    formatted = true
                }
                tokens.append(.text(core, plain: plain))
                pending = trail
            }
            closeWhile { _ in false }
            flushPending()
            RichPaste.fixFlanking(&tokens)
            return tokens.map(\.rendered).joined()
        }

        /// Word의 목록 문단(`mso-list: l0 level2 lfo1`) — 단계와 번호 꼴(앞의 표식 `1.` · `a)` · `·` · `o` · `§`)을 읽는다.
        func wordItem(_ node: HTMLElement, _ context: Context) -> WordItem? {
            guard let list = node.css["mso-list"], let level = RichPaste.wordLevel(in: list) else { return nil }
            let marker = node.firstDescendant(where: RichPaste.isWordMarker)
            let sign = (marker?.plainText ?? "").filter { !$0.isWhitespace && $0 != "\u{00a0}" }
            return WordItem(list: RichPaste.wordListName(in: list),
                            level: max(1, level),
                            ordered: RichPaste.isOrderedSign(sign),
                            text: blocks(node, context).joined(separator: " "))
        }

        func groupWordLists(_ entries: [Entry]) -> [String] {
            var out: [String] = []
            var items: [WordItem] = []
            func flush() {
                if !items.isEmpty { out.append(wordList(items)) }
                items = []
            }
            for entry in entries {
                switch entry {
                case let .text(text):
                    flush()
                    out.append(text)
                case let .word(item):
                    if let first = items.first, first.list != item.list { flush() }
                    items.append(item)
                }
            }
            flush()
            return out
        }

        /// 이어진 Word 목록 문단 → 목록. 하위 단계는 윗 항목의 글 자리만큼 들여 쓴다
        /// (`1. `이면 3칸, `- `이면 2칸 — CommonMark).
        func wordList(_ items: [WordItem]) -> String {
            formatted = true
            struct Level {
                let level: Int
                let indent: Int
                var count: Int
                var content: Int
                var ordered: Bool
            }
            var stack: [Level] = []
            var lines: [String] = []
            for item in items {
                while let last = stack.last, last.level > item.level { stack.removeLast() }
                if stack.last == nil || stack.last!.level < item.level {
                    stack.append(Level(level: item.level, indent: stack.last?.content ?? 0,
                                       count: 0, content: 0, ordered: item.ordered))
                }
                // 같은 단계에서 꼴이 바뀌면(글머리 → 번호) 마크다운에서는 새 목록 — 번호를 1부터.
                if stack[stack.count - 1].ordered != item.ordered {
                    stack[stack.count - 1].ordered = item.ordered
                    stack[stack.count - 1].count = 0
                }
                stack[stack.count - 1].count += 1
                let top = stack[stack.count - 1]
                let marker = item.ordered ? "\(top.count)." : "-"
                stack[stack.count - 1].content = top.indent + marker.count + 1
                let pad = String(repeating: " ", count: top.indent)
                let body = RichPaste.listItem(marker, "", item.text.isEmpty ? [] : [item.text])
                lines.append(pad + RichPaste.indentContinuations(body, by: pad))
            }
            return lines.joined(separator: "\n")
        }
    }

    // MARK: 목록 항목

    /// 항목 하나 — 첫 블록은 표식 줄에, 나머지는 표식 폭만큼 들여 쓴다. 하위 목록은 빈 줄 없이(촘촘한 목록).
    static func listItem(_ marker: String, _ task: String, _ blocks: [String]) -> String {
        let pad = String(repeating: " ", count: marker.count + 1)
        func indent(_ text: String) -> String {
            text.split(separator: "\n", omittingEmptySubsequences: false)
                .map { $0.isEmpty ? "" : pad + $0 }
                .joined(separator: "\n")
        }
        guard let first = blocks.first else {
            return task.isEmpty ? marker : marker + " " + trimmedEnd(task)
        }
        var out: String
        if isListBlock(first) {
            out = marker + "\n" + indent(first)
        } else {
            // 할 일이 아닌 항목이 `[ ]`로 시작하면 할 일 상자가 된다.
            let head = task.isEmpty && looksLikeTaskBox(first) ? "\\" + first : first
            out = marker + " " + task + String(indent(head).dropFirst(pad.count))
        }
        for block in blocks.dropFirst() {
            out += (isListBlock(block) ? "\n" : "\n\n") + indent(block)
        }
        return out
    }

    static func isListBlock(_ block: String) -> Bool {
        let chars = Array(block)
        guard let first = chars.first else { return false }
        if "-+*".contains(first) { return chars.count == 1 || chars[1] == " " }
        var digits = 0
        while digits < chars.count, chars[digits].isASCII, chars[digits].isNumber { digits += 1 }
        guard digits > 0, digits < chars.count, chars[digits] == "." || chars[digits] == ")" else { return false }
        return digits + 1 == chars.count || chars[digits + 1] == " "
    }

    /// `[ ]` · `[x]`로 시작하는가 — 그 뒤는 공백이거나 줄 끝이다.
    static func looksLikeTaskBox(_ text: String) -> Bool {
        let chars = Array(text)
        guard chars.count >= 3, chars[0] == "[", chars[2] == "]",
              chars[1] == " " || chars[1] == "x" || chars[1] == "X" else { return false }
        return chars.count == 3 || chars[3].isWhitespace
    }

    /// 할 일 상자 — GitHub(`<input type=checkbox>`), Google 문서(`role="checkbox"`), Notion(`checkbox-on` · `checkbox-off`).
    static func task(of item: HTMLElement) -> String {
        if item.attribute("role") == "checkbox" {
            return item.attribute("aria-checked") == "true" ? "[x] " : "[ ] "
        }
        guard let first = leadingElement(item) else { return "" }
        if first.tag == "input", (first.attribute("type") ?? "").lowercased() == "checkbox" {
            return first.attribute("checked") != nil ? "[x] " : "[ ] "
        }
        if hasClass("checkbox-on", first) { return "[x] " }
        if hasClass("checkbox-off", first) { return "[ ] " }
        return ""
    }

    /// 항목의 글보다 앞에 오는 요소(감싼 `<p>` · `<span>` · `<label>` · `<div>` 안까지) — 글이 먼저 나오면 nil.
    static func leadingElement(_ node: HTMLElement) -> HTMLElement? {
        for child in node.children {
            switch child {
            case let .text(text):
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return nil }
            case let .element(element):
                if element.tag == "input" || hasClass("checkbox-on", element) || hasClass("checkbox-off", element) {
                    return element
                }
                if ["p", "span", "label", "div"].contains(element.tag) { return leadingElement(element) }
                return nil
            }
        }
        return nil
    }

    // MARK: 인라인 표식

    enum Token {
        case text(String, plain: Bool)
        case mark(open: Bool, key: String, mark: String)

        var rendered: String {
            switch self {
            case let .text(text, _): return text
            case let .mark(_, _, mark): return mark
            }
        }
        var isText: Bool { if case .text = self { return true }; return false }
        var isPlainText: Bool { if case let .text(_, plain) = self { return plain }; return false }
        var key: String? { if case let .mark(_, key, _) = self { return key }; return nil }
        var isOpen: Bool { if case let .mark(open, _, _) = self { return open }; return false }
        var isClose: Bool { if case let .mark(open, _, _) = self { return !open }; return false }
    }

    static let rankOrder = ["link", "strike", "bold", "italic"]

    static func keys(of style: Style) -> [String] {
        var keys: [String] = []
        if let href = style.href { keys.append("link " + href) }
        if style.strike { keys.append("strike") }
        if style.bold { keys.append("bold") }
        if style.italic { keys.append("italic") }
        return keys
    }

    static func rank(_ key: String) -> Int {
        let head = key.split(separator: " ", maxSplits: 1).first.map(String.init) ?? key
        return rankOrder.firstIndex(of: head) ?? rankOrder.count
    }

    static func openMark(_ key: String) -> String {
        if key.hasPrefix("link ") { return "[" }
        return key == "strike" ? "~~" : key == "bold" ? "**" : "*"
    }

    static func closeMark(_ key: String) -> String {
        if key.hasPrefix("link ") { return "](" + String(key.dropFirst(5)) + ")" }
        return openMark(key)
    }

    /// `index`부터 이 스타일이 몇 조각 이어지는가(공백만인 조각은 건너뛴다, 줄바꿈에서 끝난다).
    static func lasting(_ segments: [Run], from index: Int, key: String) -> Int {
        var count = 0
        var at = index
        while at < segments.count {
            let segment = segments[at]
            at += 1
            if case .lineBreak = segment { break }
            if case let .text(text, _) = segment,
               text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            if !keys(of: segment.style).contains(key) { break }
            count += 1
        }
        return count
    }

    /// 공백을 HTML처럼 하나로 접고(문단의 앞은 버린다), 같은 스타일의 이웃 글은 합친다.
    static func normalized(_ runs: [Run]) -> [Run] {
        var out: [Run] = []
        var afterSpace = true
        for run in runs {
            switch run {
            case .lineBreak:
                out.append(run)
                afterSpace = true
            case .image:
                out.append(run)
                afterSpace = false
            case let .text(raw, style):
                var text = collapseWhitespace(raw)
                if afterSpace, text.hasPrefix(" ") { text.removeFirst() }
                if text.isEmpty { continue }
                afterSpace = text.hasSuffix(" ")
                if case let .text(lastText, lastStyle)? = out.last, lastStyle == style {
                    out[out.count - 1] = .text(lastText + text, style)
                } else {
                    out.append(.text(text, style))
                }
            }
        }
        return out
    }

    /// 표식 앞뒤의 문장 부호 — CommonMark는 문장 부호 바로 뒤의 닫는 `**`를, 뒤에 글자(한글 조사)가
    /// 붙으면 닫는 표식으로 읽지 않는다(`**마디(Madi)**는`이 굵게가 되지 않는다). 그럴 때는 그 문장 부호를
    /// 표식 바깥으로 옮긴다(`**마디(Madi**)는`) — 괄호 하나가 덜 굵다. 여는 쪽도 같다
    /// (`는**(중요)**` → `는(**중요)**`).
    static func fixFlanking(_ tokens: inout [Token]) {
        var start = 0
        while start < tokens.count {
            guard !tokens[start].isText, isEmphasisMark(tokens[start]) else {
                start += 1
                continue
            }
            var end = start
            while end < tokens.count, !tokens[end].isText, isEmphasisMark(tokens[end]) { end += 1 }
            let group = tokens[start ..< end]
            let before = charBefore(tokens, start)
            let after = charAfter(tokens, end)
            let previousIsPlain = start > 0 && tokens[start - 1].isPlainText
            let nextIsPlain = end < tokens.count && tokens[end].isPlainText

            if group.contains(where: \.isClose), !rightFlanking(before, after), isPunct(before), !isSpace(after),
               previousIsPlain, case let .text(text, _) = tokens[start - 1] {
                let moved = trailingPunctuation(text)
                if !moved.isEmpty, moved.count < text.count, !moved.contains("\\") {
                    tokens[start - 1] = .text(String(text.dropLast(moved.count)), plain: true)
                    if nextIsPlain, case let .text(next, _) = tokens[end] {
                        tokens[end] = .text(moved + next, plain: true)
                    } else {
                        tokens.insert(.text(moved, plain: true), at: end)
                    }
                }
            } else if group.contains(where: \.isOpen), !leftFlanking(before, after), isPunct(after),
                      !isSpace(before), nextIsPlain, case let .text(text, _) = tokens[end] {
                let moved = leadingPunctuation(text)
                if !moved.isEmpty, moved.count < text.count, !moved.contains("\\") {
                    tokens[end] = .text(String(text.dropFirst(moved.count)), plain: true)
                    if previousIsPlain, case let .text(previous, _) = tokens[start - 1] {
                        tokens[start - 1] = .text(previous + moved, plain: true)
                    } else {
                        tokens.insert(.text(moved, plain: true), at: start)
                        end += 1
                    }
                }
            }
            start = max(end, start + 1)
        }
    }

    static func isEmphasisMark(_ token: Token) -> Bool {
        guard let key = token.key else { return false }
        return !key.hasPrefix("link ")
    }

    static func charBefore(_ tokens: [Token], _ index: Int) -> Character? {
        var at = index - 1
        while at >= 0 {
            if let last = tokens[at].rendered.last { return last }
            at -= 1
        }
        return nil
    }

    static func charAfter(_ tokens: [Token], _ index: Int) -> Character? {
        var at = index
        while at < tokens.count {
            if let first = tokens[at].rendered.first { return first }
            at += 1
        }
        return nil
    }

    static func isSpace(_ char: Character?) -> Bool {
        guard let char else { return true }
        return char.isWhitespace
    }

    static func isPunct(_ char: Character?) -> Bool {
        guard let char, let scalar = char.unicodeScalars.first, char.unicodeScalars.count == 1 else { return false }
        return scalar.properties.generalCategory.isPunctuationOrSymbol
    }

    static func leftFlanking(_ before: Character?, _ after: Character?) -> Bool {
        !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before))
    }

    static func rightFlanking(_ before: Character?, _ after: Character?) -> Bool {
        !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after))
    }

    static func leadingPunctuation(_ text: String) -> String {
        String(text.prefix { isPunct($0) })
    }

    static func trailingPunctuation(_ text: String) -> String {
        String(text.reversed().prefix { isPunct($0) }.reversed())
    }

    // MARK: 이스케이프

    /// 글 속의 마크다운 표식 글자 — 뜻이 생길 때만 `\`를 붙인다(마디의 편집기는 `\`를 감추지 않는다).
    /// 양옆이 공백인 `*`(`5 * 3`), 낱말 속의 `_`(`snake_case`), 한 개짜리 `~`(`3~5개`), 문장 부호가
    /// 뒤따르지 않는 `\`(`C:\Users`)는 그대로.
    /// 칸 안의 `<br>` 자리 — 글을 이스케이프하는 동안 지나가게 쓰지 않는 글자(사용 영역 U+E000)로 두었다가 `cellBreaks`가 `<br>`로.
    static let cellBreak = "\u{E000}"

    /// `cellBreak`를 `<br>`로. 칸의 맨 앞 · 맨 끝의 것과 그 옆의 빈칸은 뗀다(`<td><br>글</td>`).
    static func cellBreaks(_ text: String) -> String {
        guard text.contains(cellBreak) else { return text }
        let pattern = "^[ \(cellBreak)]+|[ \(cellBreak)]+$"
        let trimmed = text.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
        return trimmed.replacingOccurrences(of: " *\(cellBreak) *", with: "<br>", options: .regularExpression)
    }

    static func escapeInline(_ text: String) -> String {
        let chars = Array(text)
        var out = ""
        for index in chars.indices {
            let char = chars[index]
            let before: Character? = index > 0 ? chars[index - 1] : nil
            let after: Character? = index + 1 < chars.count ? chars[index + 1] : nil
            switch char {
            case "\\":
                out += after == nil || isASCIIPunctuation(after!) ? "\\\\" : "\\"
            case "*":
                // 양옆이 **있고** 둘 다 공백인 `*`만 글자다(`5 * 3`). 글의 끝에 붙은 `*`는 표식이 될 수 있다.
                let loose = before.map(\.isWhitespace) == true && after.map(\.isWhitespace) == true
                out += loose ? "*" : "\\*"
            case "_":
                out += isWordChar(before) && isWordChar(after) ? "_" : "\\_"
            case "`":
                out += "\\`"
            case "]":
                out += after == "(" || after == "[" ? "\\]" : "]"
            case "~":
                out += after == "~" || before == "~" ? "\\~" : "~"
            case "<":
                out += after.map { ($0.isASCII && $0.isLetter) || $0 == "/" || $0 == "!" || $0 == "?" } == true
                    ? "\\<" : "<"
            case "&":
                out += startsEntity(chars, at: index) ? "\\&" : "&"
            default:
                out.append(char)
            }
        }
        return out
    }

    /// `&amp;` · `&#44032;` 꼴로 시작하는가 — 그런 `&`만 이스케이프한다(`a & b`의 `&`는 그대로).
    static func startsEntity(_ chars: [Character], at index: Int) -> Bool {
        var at = index + 1
        guard at < chars.count else { return false }
        if chars[at] == "#" {
            at += 1
            var hex = false
            if at < chars.count, chars[at] == "x" || chars[at] == "X" {
                hex = true
                at += 1
            }
            var digits = 0
            while at < chars.count, hex ? chars[at].isHexDigit : (chars[at].isASCII && chars[at].isNumber) {
                digits += 1
                at += 1
            }
            return digits > 0 && at < chars.count && chars[at] == ";"
        }
        guard chars[at].isLetter, chars[at].isASCII else { return false }
        at += 1
        while at < chars.count, chars[at].isASCII, chars[at].isLetter || chars[at].isNumber { at += 1 }
        return at < chars.count && chars[at] == ";"
    }

    static func isASCIIPunctuation(_ char: Character) -> Bool {
        guard let ascii = char.asciiValue else { return false }
        return (0x21 ... 0x2F).contains(ascii) || (0x3A ... 0x40).contains(ascii)
            || (0x5B ... 0x60).contains(ascii) || (0x7B ... 0x7E).contains(ascii)
    }

    static func isWordChar(_ char: Character?) -> Bool {
        guard let char, let scalar = char.unicodeScalars.first else { return false }
        return scalar.properties.isAlphabetic || isDigit(scalar)
    }

    static func isDigit(_ scalar: Unicode.Scalar) -> Bool {
        scalar.properties.numericType == .decimal
    }

    /// 줄 머리에서 블록이 되는 글(`# ` · `- ` · `+ ` · `> ` · `1. ` · `===` · `$$` · `[a]: `)을 글로.
    static func escapeLineStart(_ line: String) -> String {
        let chars = Array(line)
        guard let first = chars.first else { return line }
        // `#{1,6}` · `[-+]` 다음이 공백이거나 줄 끝.
        if first == "#" {
            var hashes = 0
            while hashes < chars.count, chars[hashes] == "#" { hashes += 1 }
            if hashes <= 6, hashes == chars.count || chars[hashes].isWhitespace { return "\\" + line }
        }
        if first == "-" || first == "+" {
            if chars.count == 1 || chars[1].isWhitespace { return "\\" + line }
        }
        if first == ">" { return "\\" + line }
        if line.hasPrefix("$$") { return "\\" + line }
        if first == "=" || first == "-" {
            let body = line.trimmingCharacters(in: .whitespaces)
            if !body.isEmpty, body.allSatisfy({ $0 == first }) { return "\\" + line }
        }
        if first == "[", let close = chars.firstIndex(of: "]"), close + 1 < chars.count, chars[close + 1] == ":" {
            return "\\" + line
        }
        // `\d{1,9}[.)]` 다음이 공백이거나 줄 끝.
        var digits = 0
        while digits < chars.count, chars[digits].isASCII, chars[digits].isNumber { digits += 1 }
        if digits >= 1, digits <= 9, digits < chars.count, chars[digits] == "." || chars[digits] == ")",
           digits + 1 == chars.count || chars[digits + 1].isWhitespace {
            return String(chars[0 ..< digits]) + "\\" + String(chars[digits...])
        }
        return line
    }

    static func codeSpan(_ text: String) -> String {
        let ticks = String(repeating: "`", count: longestBacktickRun(in: text) + 1)
        let pad = text.hasPrefix("`") || text.hasSuffix("`") ? " " : ""
        return ticks + pad + text + pad + ticks
    }

    static func longestBacktickRun(in text: String) -> Int {
        var longest = 0
        var run = 0
        for char in text {
            if char == "`" {
                run += 1
                longest = max(longest, run)
            } else {
                run = 0
            }
        }
        return longest
    }

    // MARK: 요소 읽기

    static func nonEmpty(_ text: String) -> [Entry] {
        text.isEmpty ? [] : [.text(text)]
    }

    static func hasClass(_ name: String, _ node: HTMLElement) -> Bool {
        let classes = node.attribute("class") ?? ""
        return classes.split(whereSeparator: { $0.isWhitespace }).contains { $0 == name }
    }

    static func hidden(_ node: HTMLElement) -> Bool {
        if node.attribute("hidden") != nil { return true }
        let css = node.css
        return css["display"] == "none" || css["visibility"] == "hidden" || css["mso-hide"] == "all"
            || isWordMarker(node)
    }

    /// Word 목록의 표식 글자(`·` · `1.`) — 목록으로 옮기면서 따로 읽고, 글에서는 뺀다.
    static func isWordMarker(_ node: HTMLElement) -> Bool {
        (node.css["mso-list"] ?? "").lowercased() == "ignore"
    }

    /// 요소가 바꾸는 스타일 — 태그 다음에 인라인 스타일(그것이 이긴다 — Google 문서의 `<b style="font-weight:normal">`).
    static func styled(_ node: HTMLElement, _ tag: String, _ outer: Context) -> Context {
        var next = outer
        switch tag {
        case "b", "strong":
            next.bold = true
        case "i", "em":
            next.italic = true
        case "s", "strike", "del":
            next.strike = true
        case "a":
            if let href = safeHref(node.attribute("href")) { next.href = href }
        case "font":
            if let face = node.attribute("face"), !face.isEmpty { next.code = isMono(face) }
        default:
            break
        }
        if codeTags.contains(tag) { next.code = true }
        let css = node.css
        if let weight = css["font-weight"] {
            if ["bold", "bolder", "600", "700", "800", "900"].contains(weight) { next.bold = true }
            else if ["normal", "lighter", "100", "200", "300", "400", "500"].contains(weight) { next.bold = false }
        }
        if let style = css["font-style"] {
            if style.hasPrefix("italic") || style.hasPrefix("oblique") { next.italic = true }
            else if style == "normal" { next.italic = false }
        }
        // 취소선은 더하기만 — CSS에서 `text-decoration: none`은 바깥 요소의 선을 지우지 못한다.
        if (css["text-decoration-line"] ?? css["text-decoration"] ?? "").contains("line-through") {
            next.strike = true
        }
        if let family = css["font-family"], !codeTags.contains(tag) { next.code = isMono(family) }
        if let language = language(of: node) { next.language = language }
        return next
    }

    /// 고정폭 글꼴(첫 글꼴로 본다) — Word · Google 문서는 코드를 글꼴로 적는다.
    static func isMono(_ family: String) -> Bool {
        var first = (family.split(separator: ",").first.map(String.init) ?? "")
            .trimmingCharacters(in: .whitespaces).lowercased()
        while let head = first.first, head == "\"" || head == "'" { first.removeFirst() }
        while let tail = first.last, tail == "\"" || tail == "'" { first.removeLast() }
        if first == "hack" { return true }
        for needle in ["mono", "code", "consolas", "courier", "menlo", "monaco", "sf mono",
                       "lucida console", "d2coding", "inconsolata"] where first.contains(needle) {
            return true
        }
        return false
    }

    /// 코드의 언어 — `language-js` · `lang-js` · `highlight-source-js`(GitHub). 이름이 없거나 그냥 글이면 nil.
    static func language(of node: HTMLElement) -> String? {
        let classes = node.attribute("class") ?? ""
        for token in classes.split(whereSeparator: { $0.isWhitespace }) {
            for prefix in ["language-", "lang-", "highlight-source-"] where token.hasPrefix(prefix) {
                let name = String(token.dropFirst(prefix.count)).lowercased()
                guard !name.isEmpty, name.allSatisfy({ $0.isLetter || $0.isNumber || "+#.-_".contains($0) })
                else { continue }
                return ["none", "plaintext", "plain", "text", "nohighlight"].contains(name) ? "" : name
            }
        }
        return nil
    }

    /// 링크 주소 — 스크립트 · `data:`는 버린다. 공백 · 괄호는 `%`로(마크다운의 주소가 끝나지 않게).
    static func safeHref(_ href: String?) -> String? {
        var url = (href ?? "")
        url.removeAll { $0 == "\t" || $0 == "\n" || $0 == "\r" }
        url = url.trimmingCharacters(in: .whitespaces)
        guard !url.isEmpty, url != "#" else { return nil }
        let lower = url.lowercased()
        for scheme in ["javascript:", "vbscript:", "data:"] where lower.hasPrefix(scheme) { return nil }
        var out = ""
        for char in url {
            if " ()<>".contains(char), let ascii = char.asciiValue {
                out += String(format: "%%%02X", ascii)
            } else {
                out.append(char)
            }
        }
        return out
    }

    /// 그림 — 웹 주소(`http` · `https`)만. Word의 그림은 지워질 임시 파일이고, `data:`는 글이 수 MB가 된다.
    static func image(_ node: HTMLElement) -> String? {
        let src = (node.attribute("src") ?? "").trimmingCharacters(in: .whitespaces)
        let lower = src.lowercased()
        guard lower.hasPrefix("http://") || lower.hasPrefix("https://"), let href = safeHref(src) else { return nil }
        var alt = collapseSpaces(node.attribute("alt") ?? "").trimmingCharacters(in: .whitespaces)
        alt = alt.reduce(into: "") { out, char in
            if char == "[" || char == "]" || char == "\\" { out.append("\\") }
            out.append(char)
        }
        return "![\(alt)](\(href))"
    }

    static func align(of cell: HTMLElement) -> String {
        let align = (cell.attribute("align") ?? cell.css["text-align"] ?? "").lowercased()
        switch align {
        case "center": return ":---:"
        case "right": return "---:"
        case "left": return ":---"
        default: return "---"
        }
    }

    static func clamp(_ value: String?, max limit: Int) -> Int {
        guard let value, let number = Int(value.trimmingCharacters(in: .whitespaces)) else { return 1 }
        return min(Swift.max(number, 1), limit)
    }

    static func tableRows(_ table: HTMLElement) -> [HTMLElement] {
        var rows: [HTMLElement] = []
        for child in table.children {
            guard case let .element(element) = child else { continue }
            if element.tag == "tr" {
                rows.append(element)
            } else if ["thead", "tbody", "tfoot"].contains(element.tag) {
                for grandchild in element.children {
                    if case let .element(row) = grandchild, row.tag == "tr" { rows.append(row) }
                }
            }
        }
        return rows
    }

    static func rowCells(_ row: HTMLElement) -> [HTMLElement] {
        row.children.compactMap { child in
            guard case let .element(element) = child,
                  element.tag == "td" || element.tag == "th", !hidden(element) else { return nil }
            return element
        }
    }

    /// `<pre>`의 글 — `<br>`과 줄 단위 블록(`<div>` 한 줄씩 그리는 사이트)은 줄바꿈.
    static func preText(_ node: HTMLElement) -> String {
        var out = ""
        func visit(_ child: HTMLNode) {
            switch child {
            case let .text(text):
                out += text
            case let .element(element):
                let tag = element.tag
                if skip.contains(tag) { return }
                if tag == "br" {
                    out += "\n"
                    return
                }
                for grandchild in element.children { visit(grandchild) }
                if ["div", "p", "li", "tr"].contains(tag), !out.hasSuffix("\n") { out += "\n" }
            }
        }
        for child in node.children { visit(child) }
        return out
    }

    /// 코드 편집기 · 터미널에서 복사한 것 — 고정폭 · 공백 그대로(`white-space: pre`)인 덩이 하나, 또는 `<pre>` 하나뿐.
    static func isCodeCopy(_ root: HTMLElement) -> Bool {
        let content = meaningful(root)
        guard content.count == 1, case let .element(only) = content[0] else { return false }
        if only.tag == "pre" { return true }
        let css = only.css
        return (css["white-space"] ?? "").hasPrefix("pre") && isMono(css["font-family"] ?? "")
    }

    static func meaningful(_ node: HTMLElement) -> [HTMLNode] {
        var out: [HTMLNode] = []
        for child in node.children {
            switch child {
            case let .text(text):
                if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { out.append(child) }
            case let .element(element):
                let tag = element.tag
                if skip.contains(tag) { continue }
                if tag == "html" || tag == "body" || tag == "#root" {
                    out.append(contentsOf: meaningful(element))
                } else {
                    out.append(child)
                }
            }
        }
        return out
    }

    // MARK: Word 목록 표식

    /// `mso-list: l0 level2 lfo1`의 `level2` → 2.
    static func wordLevel(in list: String) -> Int? {
        let lower = list.lowercased()
        guard let at = lower.range(of: "level") else { return nil }
        let digits = lower[at.upperBound...].prefix { $0.isASCII && $0.isNumber }
        return digits.isEmpty ? nil : Int(digits)
    }

    /// `mso-list: l0 level2 lfo1`의 `l0`.
    static func wordListName(in list: String) -> String {
        for token in list.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }) {
            if token.first == "l", token.dropFirst().allSatisfy({ $0.isASCII && $0.isNumber }),
               token.count > 1 {
                return String(token)
            }
        }
        return ""
    }

    /// 번호 꼴 표식인가 — `1.` · `(1)` · `1.2.` · `a)` · `가.` · `①`.
    static func isOrderedSign(_ sign: String) -> Bool {
        var chars = Array(sign)
        if chars.count == 1, let scalar = chars[0].unicodeScalars.first,
           (0x2460 ... 0x2473).contains(scalar.value) { return true }
        if chars.first == "(" { chars.removeFirst() }
        guard let last = chars.last, last == "." || last == ")" else { return false }
        chars.removeLast()
        guard !chars.isEmpty else { return false }
        // `1` · `1.2` · `1.2.3`
        if chars.allSatisfy({ ($0.isASCII && $0.isNumber) || $0 == "." }), chars.last != ".",
           chars.first != "." { return true }
        // `a` ~ `zzzz`
        if chars.count <= 4, chars.allSatisfy({ $0.isASCII && $0.isLetter }) { return true }
        // 한글 한 글자(`가.`)
        if chars.count == 1, let scalar = chars[0].unicodeScalars.first,
           (0xAC00 ... 0xD7A3).contains(scalar.value) { return true }
        return false
    }

    // MARK: 글 다듬기

    /// HTML의 공백 접기 — 스페이스 · 탭 · 줄바꿈 · `&nbsp;`가 이어지면 스페이스 하나.
    static func collapseWhitespace(_ text: String) -> String {
        var out = ""
        var inRun = false
        for char in text {
            if char == " " || char == "\t" || char == "\n" || char == "\r"
                || char == "\u{000b}" || char == "\u{000c}" || char == "\u{00a0}" {
                if !inRun {
                    out.append(" ")
                    inRun = true
                }
                continue
            }
            inRun = false
            out.append(char)
        }
        return out
    }

    /// 어떤 공백이 이어져도 스페이스 하나 — 제목의 번호 · 그림 설명.
    static func collapseSpaces(_ text: String) -> String {
        var out = ""
        var inRun = false
        for char in text {
            if char.isWhitespace || char == "\u{00a0}" {
                if !inRun {
                    out.append(" ")
                    inRun = true
                }
                continue
            }
            inRun = false
            out.append(char)
        }
        return out
    }

    /// 줄바꿈과 그 둘레의 공백을 스페이스 하나로 — 한 줄로 만들 때.
    static func collapseNewlines(_ text: String) -> String {
        var out = ""
        var index = text.startIndex
        while index < text.endIndex {
            if text[index] == "\n" {
                while let last = out.last, last.isWhitespace { out.removeLast() }
                out.append(" ")
                index = text.index(after: index)
                while index < text.endIndex, text[index].isWhitespace, text[index] != "\n" {
                    index = text.index(after: index)
                }
                continue
            }
            out.append(text[index])
            index = text.index(after: index)
        }
        return out
    }

    /// 앞뒤의 스페이스를 떼어 따로 돌려준다 — 표식을 공백 바깥에 두기 위해.
    static func splitSpaces(_ text: String) -> (lead: String, core: String, trail: String) {
        let lead = String(text.prefix { $0 == " " })
        let rest = text.dropFirst(lead.count)
        let trail = String(rest.reversed().prefix { $0 == " " }.reversed())
        let core = String(rest.dropLast(trail.count))
        return (lead, core, trail)
    }

    static func trimmedEnd(_ text: String) -> String {
        var out = text
        while let last = out.last, last.isWhitespace { out.removeLast() }
        return out
    }

    /// 코드 조각 밖의 `|`에만 `\`를 붙인다 — 표의 칸을 나누지 않게.
    static func escapingPipesOutsideCode(_ text: String) -> String {
        let chars = Array(text)
        var out = ""
        var index = 0
        while index < chars.count {
            if chars[index] == "`" {
                var run = 0
                while index + run < chars.count, chars[index + run] == "`" { run += 1 }
                let fence = String(repeating: "`", count: run)
                // 닫는 같은 길이의 울타리를 찾는다. 없으면 울타리가 아니라 글자다.
                var at = index + run
                var close: Int?
                while at < chars.count {
                    if chars[at] == "`" {
                        var inner = 0
                        while at + inner < chars.count, chars[at + inner] == "`" { inner += 1 }
                        if inner == run {
                            close = at
                            break
                        }
                        at += inner
                        continue
                    }
                    at += 1
                }
                if let close {
                    out += fence + String(chars[(index + run) ..< close]) + fence
                    index = close + run
                    continue
                }
                out += fence
                index += run
                continue
            }
            if chars[index] == "|" {
                out += "\\|"
            } else {
                out.append(chars[index])
            }
            index += 1
        }
        return out
    }

    /// 여러 줄 블록의 둘째 줄부터 들여쓰기를 더한다(Word 목록의 하위 단계).
    static func indentContinuations(_ text: String, by pad: String) -> String {
        guard !pad.isEmpty else { return text }
        var lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        for index in lines.indices.dropFirst() where !lines[index].isEmpty {
            lines[index] = pad + lines[index]
        }
        return lines.joined(separator: "\n")
    }
}

private extension String {
    func droppingTrailingNewline() -> String {
        hasSuffix("\n") ? String(dropLast()) : self
    }
}

private extension Unicode.GeneralCategory {
    /// 정규식의 `\p{P}` · `\p{S}` — Windows판의 `fixFlanking`이 보는 집합과 같다.
    var isPunctuationOrSymbol: Bool {
        switch self {
        case .connectorPunctuation, .dashPunctuation, .openPunctuation, .closePunctuation,
             .initialPunctuation, .finalPunctuation, .otherPunctuation,
             .mathSymbol, .currencySymbol, .modifierSymbol, .otherSymbol:
            return true
        default:
            return false
        }
    }
}
