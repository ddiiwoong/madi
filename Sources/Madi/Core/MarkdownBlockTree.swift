import Foundation

/// 줄 판정(`MarkdownSyntax.scanLines`)을 **블록 나무**로 묶는다 — 보이는 대로 복사할 때 쓴다
/// (`MarkdownHTML`). 줄 스캐너는 줄마다 종류를 알려 주지만 "이 목록 항목이 저 항목의 하위"나
/// "이 세 줄이 한 문단"은 말해 주지 않는다.
///
/// **마디의 편집기가 그리는 것과 같은 모양이어야 한다.** 그래서 편집기가 블록으로 다루지 않는 것은
/// 여기서도 블록이 아니다:
/// - 인용 안은 다시 읽지 않는다(`> - 하나`는 목록이 아니라 인용의 글 한 줄이다). 줄 스캐너가 그렇게
///   읽고, 스타일러도 인용 줄의 글에 인라인 서식만 입힌다.
/// - 네 칸 들여 쓴 코드 블록은 코드가 아니다 — 줄 스캐너에 그 종류가 없다(마디는 울타리만 코드로 그린다).
public indirect enum MarkdownBlock {
    /// `# 제목`. `setext` 제목도 여기로 온다(밑줄 줄은 버린다).
    case heading(level: Int, content: NSRange)
    /// 줄마다 하나씩 — 그리는 쪽이 줄바꿈으로 잇는다.
    case paragraph(contents: [NSRange])
    case list(ordered: Bool, start: Int, items: [MarkdownListItem])
    /// 인용 덩이. 빈 인용 줄(`>`)이 안의 문단을 가른다.
    case quote(paragraphs: [[NSRange]], alert: GithubAlert?)
    /// 울타리 코드 블록. `body`는 줄마다 하나이고 울타리의 들여쓰기만큼 앞을 뗀 자리다.
    case code(language: String, body: [NSRange], fenceLines: [NSRange])
    case table(MarkdownTable)
    case thematicBreak(line: NSRange)

    /// 이 블록이 글에서 차지하는 자리 — 고른 자리와 겹치는지 볼 때.
    public var span: NSRange {
        var ranges: [NSRange] = []
        switch self {
        case let .heading(_, content): ranges = [content]
        case let .paragraph(contents): ranges = contents
        case let .list(_, _, items): ranges = items.map(\.span)
        case let .quote(paragraphs, _): ranges = paragraphs.flatMap { $0 }
        case let .code(_, body, fenceLines): ranges = body + fenceLines
        case let .table(table): ranges = table.rows.map(\.range)
        case let .thematicBreak(line): ranges = [line]
        }
        return MarkdownBlock.union(ranges)
    }

    static func union(_ ranges: [NSRange]) -> NSRange {
        var start = Int.max
        var end = Int.min
        for range in ranges where range.location != NSNotFound {
            start = min(start, range.location)
            end = max(end, NSMaxRange(range))
        }
        guard start <= end else { return NSRange(location: 0, length: 0) }
        return NSRange(location: start, length: end - start)
    }
}

public struct MarkdownListItem {
    /// 할 일 상자 `[ ]` · `[x]`의 자리. 할 일이 아니면 nil.
    public let taskBox: NSRange?
    public let checked: Bool?
    /// 항목의 첫 줄 글(표식과 상자 뒤).
    public let lead: NSRange
    /// 이어지는 블록(항목 안의 문단 · 하위 목록 · 코드 블록).
    public let blocks: [MarkdownBlock]

    var span: NSRange {
        MarkdownBlock.union([taskBox, lead].compactMap { $0 } + blocks.map(\.span))
    }
}

public enum MarkdownBlockTree {

    /// 문서 전체를 블록 나무로. `lines`는 `MarkdownSyntax.scanLines`의 것이다.
    public static func blocks(in text: NSString, lines: [LineToken]) -> [MarkdownBlock] {
        var builder = Builder(text: text, lines: lines,
                              tables: MarkdownTable.blocks(in: text, lines: lines),
                              alerts: GithubAlert.map(lines: lines, in: text))
        return builder.blocks(minIndent: 0)
    }

    /// 줄 앞의 들여쓰기 폭(칸). 탭은 네 칸 — 스타일러의 `indentColumns`와 같은 규칙이다.
    public static func indentColumns(of line: LineToken, in text: NSString) -> Int {
        var columns = 0
        var index = line.range.location
        while index < NSMaxRange(line.range), index < text.length {
            switch text.character(at: index) {
            case 0x20: columns += 1
            case 0x09: columns += 4 - columns % 4
            default: return columns
            }
            index += 1
        }
        return columns
    }

    private struct Builder {
        let text: NSString
        let lines: [LineToken]
        let tables: [MarkdownTable]
        let alerts: [Int: GithubAlert]
        var index = 0

        func indent(_ line: LineToken) -> Int {
            MarkdownBlockTree.indentColumns(of: line, in: text)
        }

        /// 들여쓰기가 `minIndent`보다 얕은 줄에서 멈춘다 — 그 줄은 바깥 블록의 것이다.
        mutating func blocks(minIndent: Int) -> [MarkdownBlock] {
            var out: [MarkdownBlock] = []
            while index < lines.count {
                let line = lines[index]
                if line.kind == .blank {
                    // 빈 줄 하나로 블록이 끊긴다. 들여 쓴 글이 이어지면 같은 블록 안이다.
                    guard minIndent > 0 else {
                        index += 1
                        continue
                    }
                    var ahead = index
                    while ahead < lines.count, lines[ahead].kind == .blank { ahead += 1 }
                    guard ahead < lines.count, indent(lines[ahead]) >= minIndent else { return out }
                    index = ahead
                    continue
                }
                if indent(line) < minIndent { return out }
                switch line.kind {
                case let .heading(level):
                    out.append(.heading(level: level, content: line.contentRange))
                    index += 1
                case .setextUnderline:
                    index += 1
                case .thematicBreak:
                    out.append(.thematicBreak(line: line.range))
                    index += 1
                case .quote:
                    out.append(quote())
                case .listItem:
                    out.append(list(baseIndent: indent(line)))
                case .codeFence:
                    out.append(code())
                case .linkDefinition:
                    // 렌더러가 삼키는 줄이다 — 내지 않는다(Windows판의 `LinkReference`와 같다).
                    index += 1
                case .tableRow, .tableDelimiter:
                    if let table = tables.first(where: { $0.rows.first?.lineNumber == line.lineNumber }) {
                        out.append(.table(table))
                        index += table.rows.count
                    } else {
                        out.append(paragraph(minIndent: minIndent))
                    }
                case .codeBody, .footnoteDefinition, .paragraph:
                    out.append(paragraph(minIndent: minIndent))
                case .blank:
                    index += 1
                }
            }
            return out
        }

        /// 이어지는 글줄 하나의 문단. 표 줄 · 코드 본문이 홀로 남은 것도 글줄로 본다.
        mutating func paragraph(minIndent: Int) -> MarkdownBlock {
            var contents: [NSRange] = []
            while index < lines.count {
                let line = lines[index]
                guard indent(line) >= minIndent else { break }
                switch line.kind {
                case .paragraph, .footnoteDefinition, .codeBody:
                    contents.append(line.contentRange)
                case .tableRow, .tableDelimiter:
                    // 표가 아닌 `|` 줄(구분 행이 없다). 표로 시작하는 줄이면 여기서 끊는다.
                    guard !tables.contains(where: { $0.rows.first?.lineNumber == line.lineNumber }) else {
                        return .paragraph(contents: contents)
                    }
                    contents.append(line.range)
                default:
                    return .paragraph(contents: contents)
                }
                index += 1
            }
            return .paragraph(contents: contents)
        }

        /// 이어지는 인용 줄 — 빈 인용 줄(`>`)이 문단을 가른다. 알림 상자는 첫 줄의 `[!NOTE]`로 가린다.
        mutating func quote() -> MarkdownBlock {
            var paragraphs: [[NSRange]] = []
            var current: [NSRange] = []
            var alert: GithubAlert?
            var first = true
            while index < lines.count, case .quote = lines[index].kind {
                let line = lines[index]
                if first {
                    alert = alerts[index]
                    first = false
                }
                let content = line.contentRange
                if content.length == 0
                    || text.substring(with: content).trimmingCharacters(in: .whitespaces).isEmpty {
                    if !current.isEmpty {
                        paragraphs.append(current)
                        current = []
                    }
                } else {
                    current.append(content)
                }
                index += 1
            }
            if !current.isEmpty { paragraphs.append(current) }
            return .quote(paragraphs: paragraphs, alert: alert)
        }

        /// 울타리 코드 블록 — 여는 줄부터 닫는 울타리까지. 닫히지 않았으면 글 끝까지.
        mutating func code() -> MarkdownBlock {
            let open = lines[index]
            let fenceIndent = indent(open)
            var fenceLines = [open.range]
            var body: [NSRange] = []
            index += 1
            while index < lines.count {
                let line = lines[index]
                if line.kind == .codeFence {
                    fenceLines.append(line.range)
                    index += 1
                    break
                }
                guard line.kind == .codeBody else { break }
                body.append(stripIndent(line.range, columns: fenceIndent))
                index += 1
            }
            let language = (open.language ?? "").trimmingCharacters(in: .whitespaces)
                .split(whereSeparator: \.isWhitespace).first.map(String.init)?.lowercased() ?? ""
            return .code(language: language, body: body, fenceLines: fenceLines)
        }

        /// 울타리와 같은 폭의 들여쓰기만 뗀다 — 코드 안에서 더 들여 쓴 줄은 그대로 남는다.
        func stripIndent(_ range: NSRange, columns: Int) -> NSRange {
            var consumed = 0
            var at = range.location
            while at < NSMaxRange(range), consumed < columns, at < text.length {
                switch text.character(at: at) {
                case 0x20: consumed += 1
                case 0x09: consumed += 4 - consumed % 4
                default: return NSRange(location: at, length: NSMaxRange(range) - at)
                }
                at += 1
            }
            return NSRange(location: at, length: NSMaxRange(range) - at)
        }

        /// 한 겹의 목록. 들여쓰기가 더 깊은 줄은 항목 안의 블록이다.
        mutating func list(baseIndent: Int) -> MarkdownBlock {
            guard case let .listItem(ordered, _) = lines[index].kind else {
                return .paragraph(contents: [])
            }
            let start = number(of: lines[index]) ?? 1
            var items: [MarkdownListItem] = []
            while index < lines.count {
                var ahead = index
                while ahead < lines.count, lines[ahead].kind == .blank { ahead += 1 }
                guard ahead < lines.count else { break }
                let line = lines[ahead]
                guard case let .listItem(itemOrdered, checked) = line.kind,
                      itemOrdered == ordered, indent(line) == baseIndent else { break }
                index = ahead + 1
                let taskBox = checked != nil && line.markerRanges.count >= 2 ? line.markerRanges[1] : nil
                let blocks = self.blocks(minIndent: baseIndent + 1)
                items.append(MarkdownListItem(taskBox: taskBox, checked: checked,
                                              lead: line.contentRange, blocks: blocks))
            }
            return .list(ordered: ordered, start: start, items: items)
        }

        /// 번호 목록의 첫 번호.
        func number(of line: LineToken) -> Int? {
            guard case .listItem(ordered: true, _) = line.kind, let marker = line.markerRanges.first
            else { return nil }
            let digits = text.substring(with: marker).filter { $0.isASCII && $0.isNumber }
            return Int(digits)
        }
    }
}
