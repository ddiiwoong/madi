import Foundation

/// 글줄 안의 **인라인 수식**(`$…$`, `` $`…`$ ``)을 찾는다. 순수하다 — Foundation만 쓴다.
///
/// 기준은 GitHub의 수식 문법과 pandoc의 `tex_math_dollars`다. 값을 적은 글(`$20 and $30`)이
/// 수식이 되지 않는 것이 이 규칙의 핵심이다:
///
/// 1. 한 줄 안의 `$…$`. 줄을 넘지 않는다(이 함수는 줄 하나만 본다).
/// 2. 여는 `$` 바로 오른쪽은 공백이 아니다.
/// 3. 닫는 `$` 바로 왼쪽은 공백이 아니고, 바로 오른쪽이 숫자면 닫지 않는다.
/// 4. `\$`는 글자 `$`다 — 열지도 닫지도 않는다. 수식 안의 `\$`도 닫지 않고 내용에 남는다.
/// 5. 내용이 비면(`$$`) 수식이 아니다. 블록 수식(`$$` 줄, ```` ```math ````)은 `RenderedBlock`이 따로 찾는다.
/// 6. `` $`…`$ `` — 인라인 코드 바로 앞뒤에 `$`가 붙으면 그 코드 **내용**이 수식이다(GitHub).
///    그래서 내용에 `$`를 쓸 수 있다.
/// 7. 인라인 코드 · HTML 태그 · 링크 주소 안에서는 수식이 아니다(`blocked`와 `code`로 받는다).
///    표 칸 · 제목 · 목록 · 인용 · 링크 **글** 안에서는 수식이다.
/// 8. 왼쪽부터 짝을 찾는다. 여는 `$`가 짝을 못 찾으면 글자로 두고 다음 `$`부터 다시 본다.
public enum InlineMath {

    public struct Span: Equatable, Sendable {
        /// `$`까지 넣은 전체 — 편집기가 이 자리를 그림으로 바꾼다.
        public let range: NSRange
        /// 그릴 수식 원문의 자리 — `$`와, `` $`…`$ ``의 백틱을 뺀 안쪽.
        public let content: NSRange
        /// 여는 표시(`$` 또는 `` $` ``)와 닫는 표시.
        public let opener: NSRange
        public let closer: NSRange

        public init(range: NSRange, content: NSRange, opener: NSRange, closer: NSRange) {
            self.range = range
            self.content = content
            self.opener = opener
            self.closer = closer
        }
    }

    static let dollar: UInt16 = 0x24

    /// `line` 안의 인라인 수식. 위치 순이고 서로 겹치지 않는다.
    ///
    /// - Parameters:
    ///   - code: 인라인 코드가 차지한 자리(백틱까지). 규칙 6이 이것을 본다.
    ///   - blocked: `$`를 찾지 않는 자리 — 인라인 코드, 링크 · 그림의 대괄호와 주소, 자동 링크,
    ///     각주 참조. 부르는 쪽(`MarkdownSyntax.scanInline`)이 모은다. HTML 태그는 여기서 더한다.
    public static func spans(in line: NSString, code: [NSRange] = [],
                             blocked: IndexSet = IndexSet()) -> [Span] {
        let length = line.length
        guard length >= 3 else { return [] }                 // `$x$`가 가장 짧다
        var closedOff = blocked
        for tag in htmlTagRanges(in: line) {
            closedOff.insert(integersIn: tag.location ..< NSMaxRange(tag))
        }

        var found: [Span] = []
        var index = 0
        while index < length {
            guard line.character(at: index) == dollar, !closedOff.contains(index),
                  !isEscaped(index, in: line) else {
                index += 1
                continue
            }
            if let span = codeWrapped(openingAt: index, in: line, code: code) {
                found.append(span)
                index = NSMaxRange(span.range)
                continue
            }
            if let span = plain(openingAt: index, in: line, blocked: closedOff) {
                found.append(span)
                index = NSMaxRange(span.range)
                continue
            }
            // 짝을 못 찾은 여는 `$`는 글자다 — 다음 `$`부터 다시 본다(규칙 8).
            index += 1
        }
        return found
    }

    /// 평범한 `$…$`. 닫지 못하는 `$`를 만나면 **그 줄의 다음 `$`**를 닫는 쪽으로 다시 본다 —
    /// `가격은 $20이고 $30이다`가 수식이 되지 않는 까닭이 이것이다(둘 다 닫지 못한다).
    static func plain(openingAt open: Int, in line: NSString, blocked: IndexSet) -> Span? {
        let length = line.length
        let start = open + 1
        guard start < length, !isSpace(line.character(at: start)) else { return nil }   // 규칙 2
        var cursor = start
        while cursor < length {
            // 코드나 링크 주소로 넘어가면 그만둔다 — 그 안의 `$`는 글자다.
            if blocked.contains(cursor) { return nil }
            guard line.character(at: cursor) == dollar, !isEscaped(cursor, in: line) else {
                cursor += 1
                continue
            }
            // 규칙 5(내용이 비지 않는다) · 규칙 3(왼쪽은 공백이 아니고 오른쪽은 숫자가 아니다).
            if cursor > start, !isSpace(line.character(at: cursor - 1)), !isDigit(at: cursor + 1, in: line) {
                return Span(range: NSRange(location: open, length: cursor - open + 1),
                            content: NSRange(location: start, length: cursor - start),
                            opener: NSRange(location: open, length: 1),
                            closer: NSRange(location: cursor, length: 1))
            }
            cursor += 1
        }
        return nil
    }

    /// `` $`…`$ `` — 여는 `$` 바로 뒤에서 인라인 코드가 시작하고 그 코드 바로 뒤가 `$`인 꼴.
    static func codeWrapped(openingAt open: Int, in line: NSString, code: [NSRange]) -> Span? {
        guard let run = code.first(where: { $0.location == open + 1 }), run.length >= 3 else { return nil }
        let closer = NSMaxRange(run)
        guard closer < line.length, line.character(at: closer) == dollar,
              !isEscaped(closer, in: line) else { return nil }
        let content = NSRange(location: run.location + 1, length: run.length - 2)
        guard content.length > 0 else { return nil }
        return Span(range: NSRange(location: open, length: closer - open + 1),
                    content: content,
                    opener: NSRange(location: open, length: 2),
                    closer: NSRange(location: closer - 1, length: 2))
    }

    /// 앞의 역슬래시가 홀수 개면 이스케이프된 글자다. 강조의 판정(`EmphasisDelimiters`)과 같은 규칙을
    /// 쓴다 — `\$`와 `\*`가 다르게 읽히면 안 된다.
    static func isEscaped(_ index: Int, in line: NSString) -> Bool {
        EmphasisDelimiters.isEscaped(index, in: line)
    }

    static func isSpace(_ unit: UInt16) -> Bool {
        unit == 0x20 || unit == 0x09 || unit == 0x0A || unit == 0x0D
    }

    static func isDigit(at index: Int, in line: NSString) -> Bool {
        guard index < line.length else { return false }
        let unit = line.character(at: index)
        return unit >= 0x30 && unit <= 0x39
    }

    /// 줄 안의 HTML 태그. 태그 안의 `$`는 수식이 아니다 — `<a title="$5">`.
    ///
    /// `<`가 없는 줄에서는 정규식을 돌리지 않는다(문서의 거의 모든 줄이 그렇다). 태그처럼
    /// 생긴 것만 잡으므로 `a < b`의 `<`는 아무것도 막지 않는다.
    static func htmlTagRanges(in line: NSString) -> [NSRange] {
        guard line.range(of: "<", options: .literal).location != NSNotFound else { return [] }
        let whole = NSRange(location: 0, length: line.length)
        return htmlTag.matches(in: line as String, options: [], range: whole).map(\.range)
    }

    private static let htmlTag: NSRegularExpression = {
        guard let expression = try? NSRegularExpression(pattern: #"</?[A-Za-z][^<>]*>|<![^<>]*>"#) else {
            preconditionFailure("invalid built-in pattern")
        }
        return expression
    }()
}
