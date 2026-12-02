import Foundation

/// 대지의 HTML을 나무로 읽는 **관대한** 파서 — 서식 있는 글 붙여 넣기(`RichPaste`)가 쓴다.
///
/// 저장소는 Swift 의존성이 없다고 약속한다(README). 그래서 패키지는 들이지 않고, Foundation에 있는
/// `XMLDocument(.documentTidyHTML)`도 **재 보고** 쓰지 않기로 했다(`HTMLParsingTests`가 그 측정을 붙잡아 둔다):
/// - Word · Google 문서 · Chrome · Excel 표본은 둘 다 읽는다. 속도도 538KB에서 30ms(XMLDocument) 대
///   19ms(이 파서)로 비슷하다 — 갈 이유가 되지 않는다.
/// - 그런데 `XMLDocument`는 **평범한 대지에서 오류를 낸다**: 빈 글은 `zero length data`, 태그 없는 글
///   ("그냥 글")은 `Document is empty`로 던진다. 붙여 넣기는 어떤 대지에서도 실패하면 안 되는 길이다.
/// - 그리고 Windows판의 규칙(`richpaste.ts`)을 같은 구조로 옮기려면 노드 모델이 같아야 한다. 시험 사례를
///   그대로 옮겨 두 판이 갈리지 않게 하는 것이 이 기능의 요점이다.
///
/// 그래서 어떤 글에도 나무를 내는 파서를 직접 둔다.
///
/// 읽는 것: 태그 · 속성(따옴표 있는 것과 없는 것) · 글자 참조 · 주석(Word의 조건부 주석 `<!--[if !supportLists]-->`
/// 포함) · 빈 요소 · `script` · `style` 같은 날글 요소 · `p` · `li` · `td` · `tr`의 암묵적 닫힘.
/// 하지 않는 것: 스크립트 실행 · 그림 받기 · CSS 적용 — 붙여 넣기에 필요 없다.
public enum HTMLNode: Sendable {
    case text(String)
    case element(HTMLElement)
}

public struct HTMLElement: Sendable {
    /// 소문자 태그 이름. 파서가 만든 바깥 그릇은 `#root`다.
    public let tag: String
    /// 소문자 속성 이름 → 글자 참조를 푼 값. 값이 없는 속성(`checked` · `hidden`)은 빈 문자열이다.
    public let attributes: [String: String]
    public let children: [HTMLNode]

    public init(tag: String, attributes: [String: String] = [:], children: [HTMLNode] = []) {
        self.tag = tag
        self.attributes = attributes
        self.children = children
    }

    public func attribute(_ name: String) -> String? { attributes[name] }

    /// 이 요소 안의 글자를 모두 이은 것(태그는 빼고).
    public var plainText: String {
        var out = ""
        func visit(_ node: HTMLNode) {
            switch node {
            case let .text(text): out += text
            case let .element(element): for child in element.children { visit(child) }
            }
        }
        for child in children { visit(child) }
        return out
    }

    /// 조건에 맞는 첫 자손(깊이 우선, 자기 자신은 보지 않는다).
    public func firstDescendant(where test: (HTMLElement) -> Bool) -> HTMLElement? {
        for child in children {
            guard case let .element(element) = child else { continue }
            if test(element) { return element }
            if let found = element.firstDescendant(where: test) { return found }
        }
        return nil
    }

    /// 인라인 스타일(`style="font-weight:700; mso-list:Ignore"`) — 이름은 소문자, 값은 앞뒤 따옴표와
    /// `!important`를 떼고 소문자로(한글 워드는 `font-weight:"bold"`처럼 쓴다).
    public var css: [String: String] {
        var out: [String: String] = [:]
        for declaration in (attributes["style"] ?? "").split(separator: ";", omittingEmptySubsequences: false) {
            guard let colon = declaration.firstIndex(of: ":") else { continue }
            let name = declaration[declaration.startIndex ..< colon]
                .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !name.isEmpty else { continue }
            var value = declaration[declaration.index(after: colon)...]
                .replacingOccurrences(of: "!important", with: "", options: .caseInsensitive)
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
            while let first = value.first, first == "\"" || first == "'" { value.removeFirst() }
            while let last = value.last, last == "\"" || last == "'" { value.removeLast() }
            out[name] = value
        }
        return out
    }
}

public enum HTMLParser {

    /// 글을 나무로. 어떤 글에도 나무를 돌려준다 — 못 읽는 글은 글자로 남는다.
    public static func parse(_ html: String) -> HTMLElement {
        var parser = Worker(Array(html))
        return parser.run()
    }

    /// 내용을 글로 읽는 요소 — 안의 `<`는 태그가 아니다.
    static let rawText: Set<String> = ["script", "style", "textarea", "title", "xmp", "noscript", "noembed"]

    /// 닫는 태그가 없는 요소.
    static let void: Set<String> = [
        "area", "base", "basefont", "br", "col", "embed", "frame", "hr", "img", "input",
        "isindex", "keygen", "link", "meta", "param", "source", "track", "wbr", "o:p",
    ]

    /// 여는 태그가 **먼저 닫는** 요소들. 암묵적 닫힘 — Word와 Excel은 `</p>` · `</td>`를 빼먹는다.
    static func implicitlyClosed(byOpening tag: String) -> Set<String> {
        switch tag {
        case "p", "div", "ul", "ol", "table", "blockquote", "pre", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
             "address", "article", "aside", "details", "fieldset", "figure", "footer", "form", "header",
             "main", "nav", "section", "dl":
            return ["p"]
        case "li":
            return ["li", "p"]
        case "dt", "dd":
            return ["dt", "dd", "p"]
        case "td", "th":
            return ["td", "th", "p"]
        case "tr":
            return ["td", "th", "tr", "p"]
        case "thead", "tbody", "tfoot":
            return ["td", "th", "tr", "thead", "tbody", "tfoot", "p"]
        case "option":
            return ["option"]
        default:
            return []
        }
    }

    private struct Frame {
        let tag: String
        let attributes: [String: String]
        var children: [HTMLNode] = []
    }

    private struct Worker {
        let source: [Character]
        var at = 0
        var stack: [Frame] = [Frame(tag: "#root", attributes: [:])]

        init(_ source: [Character]) { self.source = source }

        mutating func run() -> HTMLElement {
            var text = ""
            while at < source.count {
                let char = source[at]
                if char == "<", let next = peek(1), next == "!" || next == "/" || next == "?" || next.isLetter {
                    flush(&text)
                    tag()
                    continue
                }
                if char == "&" {
                    let (value, length) = HTMLParser.entity(in: source, at: at)
                    if let value {
                        text += value
                        at += length
                        continue
                    }
                }
                text.append(char)
                at += 1
            }
            flush(&text)
            while stack.count > 1 { close() }
            return HTMLElement(tag: "#root", attributes: [:], children: stack[0].children)
        }

        func peek(_ offset: Int) -> Character? {
            let index = at + offset
            return index < source.count ? source[index] : nil
        }

        mutating func flush(_ text: inout String) {
            if !text.isEmpty {
                stack[stack.count - 1].children.append(.text(text))
                text = ""
            }
        }

        /// 여는 태그 · 닫는 태그 · 주석 · 선언 하나를 읽는다. `at`은 `<`에 있다.
        mutating func tag() {
            if peek(1) == "!" {
                // 주석 · DOCTYPE · CDATA. 조건부 주석(`<!--[if …]-->`)도 평범한 주석이다.
                if peek(2) == "-", peek(3) == "-" {
                    at += 4
                    skip(untilRun: ["-", "-", ">"])
                    return
                }
                at += 2
                skip(untilRun: [">"])
                return
            }
            if peek(1) == "?" {
                at += 2
                skip(untilRun: [">"])
                return
            }
            if peek(1) == "/" {
                at += 2
                let name = readName()
                skip(untilRun: [">"])
                guard !name.isEmpty else { return }
                closeMatching(name)
                return
            }
            at += 1
            let name = readName()
            guard !name.isEmpty else { return }
            let (attributes, selfClosing) = readAttributes()
            if HTMLParser.rawText.contains(name) {
                skipRawText(of: name)
                return
            }
            if HTMLParser.void.contains(name) || selfClosing {
                stack[stack.count - 1].children.append(.element(HTMLElement(tag: name, attributes: attributes)))
                return
            }
            // 암묵적 닫힘은 **닫을 수 없는 것에서 멈춘다** — `<li>`를 열 때 바깥 목록의 `<ul>`을 만나면 거기서
            // 그친다(Google 문서의 하위 목록은 `<ul>` 안의 `<ul>`이고, 바깥 `<li>`를 닫으면 안 된다).
            let closes = HTMLParser.implicitlyClosed(byOpening: name)
            while stack.count > 1, let top = stack.last, closes.contains(top.tag) { close() }
            stack.append(Frame(tag: name, attributes: attributes))
        }

        /// `</name>` — 쌓인 것 가운데 가장 가까운 같은 이름까지 닫는다. 없으면 아무 일도 하지 않는다
        /// (`</div>`가 하나 더 붙은 글에서 나무가 통째로 닫히지 않게).
        mutating func closeMatching(_ name: String) {
            guard stack.contains(where: { $0.tag == name }) else { return }
            while let top = stack.last, top.tag != name { close() }
            if stack.count > 1 { close() }
        }

        mutating func close() {
            guard stack.count > 1 else { return }
            let frame = stack.removeLast()
            stack[stack.count - 1].children.append(
                .element(HTMLElement(tag: frame.tag, attributes: frame.attributes, children: frame.children)))
        }

        mutating func readName() -> String {
            var name = ""
            while at < source.count {
                let char = source[at]
                if char.isLetter || char.isNumber || char == ":" || char == "-" || char == "_" {
                    name.append(char)
                    at += 1
                    continue
                }
                break
            }
            return name.lowercased()
        }

        mutating func readAttributes() -> ([String: String], Bool) {
            var attributes: [String: String] = [:]
            var selfClosing = false
            while at < source.count {
                while at < source.count, source[at].isWhitespace { at += 1 }
                guard at < source.count else { break }
                if source[at] == ">" {
                    at += 1
                    break
                }
                if source[at] == "/" {
                    selfClosing = true
                    at += 1
                    continue
                }
                let name = readAttributeName()
                if name.isEmpty {
                    at += 1
                    continue
                }
                var value = ""
                var sawEquals = false
                let save = at
                while at < source.count, source[at].isWhitespace { at += 1 }
                if at < source.count, source[at] == "=" {
                    sawEquals = true
                    at += 1
                    while at < source.count, source[at].isWhitespace { at += 1 }
                    value = readAttributeValue()
                } else {
                    at = save
                }
                _ = sawEquals
                if attributes[name] == nil { attributes[name] = value }
            }
            return (attributes, selfClosing)
        }

        mutating func readAttributeName() -> String {
            var name = ""
            while at < source.count {
                let char = source[at]
                if char.isWhitespace || char == "=" || char == ">" || char == "/" { break }
                name.append(char)
                at += 1
            }
            return name.lowercased()
        }

        mutating func readAttributeValue() -> String {
            guard at < source.count else { return "" }
            let quote = source[at]
            var raw: [Character] = []
            if quote == "\"" || quote == "'" {
                at += 1
                while at < source.count, source[at] != quote {
                    raw.append(source[at])
                    at += 1
                }
                if at < source.count { at += 1 }
            } else {
                while at < source.count {
                    let char = source[at]
                    if char.isWhitespace || char == ">" { break }
                    raw.append(char)
                    at += 1
                }
            }
            return HTMLParser.decodeEntities(raw)
        }

        /// `script` · `style`의 내용은 버린다 — 붙여 넣을 글이 아니고, 안의 `<`는 태그가 아니다.
        mutating func skipRawText(of name: String) {
            let close = Array("</" + name)
            while at < source.count {
                if source[at] == "<", matches(close, at: at) {
                    at += close.count
                    skip(untilRun: [">"])
                    return
                }
                at += 1
            }
        }

        func matches(_ run: [Character], at index: Int) -> Bool {
            guard index + run.count <= source.count else { return false }
            for offset in 0 ..< run.count {
                if Character(source[index + offset].lowercased()) != run[offset] { return false }
            }
            return true
        }

        mutating func skip(untilRun run: [Character]) {
            while at < source.count {
                if matches(run, at: at) {
                    at += run.count
                    return
                }
                at += 1
            }
        }
    }

    // MARK: 글자 참조

    /// `source[index]`가 `&`일 때 그 자리의 글자 참조. 참조가 아니면 nil.
    static func entity(in source: [Character], at index: Int) -> (String?, Int) {
        guard index < source.count, source[index] == "&" else { return (nil, 0) }
        var cursor = index + 1
        var name = ""
        while cursor < source.count, name.count <= 32 {
            let char = source[cursor]
            if char == ";" { break }
            if char.isLetter || char.isNumber || char == "#" {
                name.append(char)
                cursor += 1
                continue
            }
            return (nil, 0)
        }
        guard cursor < source.count, source[cursor] == ";", !name.isEmpty else { return (nil, 0) }
        guard let value = value(ofEntityNamed: name) else { return (nil, 0) }
        return (value, cursor - index + 1)
    }

    static func value(ofEntityNamed name: String) -> String? {
        if name.hasPrefix("#") {
            let digits = name.dropFirst()
            let number: UInt32?
            if digits.first == "x" || digits.first == "X" {
                number = UInt32(digits.dropFirst(), radix: 16)
            } else {
                number = UInt32(digits, radix: 10)
            }
            guard let number, let scalar = Unicode.Scalar(number), number != 0 else { return nil }
            return String(Character(scalar))
        }
        return named[name] ?? named[name.lowercased()]
    }

    static func decodeEntities(_ source: [Character]) -> String {
        var out = ""
        var index = 0
        while index < source.count {
            if source[index] == "&" {
                let (value, length) = entity(in: source, at: index)
                if let value {
                    out += value
                    index += length
                    continue
                }
            }
            out.append(source[index])
            index += 1
        }
        return out
    }

    public static func decodeEntities(in text: String) -> String {
        decodeEntities(Array(text))
    }

    /// 이름 있는 참조 — 대지의 HTML에 실제로 나오는 것들. 모르는 이름은 글자 그대로 남는다.
    static let named: [String: String] = [
        "amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": "\u{00a0}",
        "ensp": "\u{2002}", "emsp": "\u{2003}", "thinsp": "\u{2009}", "zwnj": "\u{200c}", "zwj": "\u{200d}",
        "ndash": "–", "mdash": "—", "lsquo": "‘", "rsquo": "’", "sbquo": "‚", "ldquo": "“", "rdquo": "”",
        "bdquo": "„", "dagger": "†", "Dagger": "‡", "bull": "•", "hellip": "…", "permil": "‰",
        "prime": "′", "Prime": "″", "lsaquo": "‹", "rsaquo": "›", "oline": "‾", "frasl": "⁄",
        "euro": "€", "trade": "™", "larr": "←", "uarr": "↑", "rarr": "→", "darr": "↓", "harr": "↔",
        "copy": "©", "reg": "®", "deg": "°", "plusmn": "±", "sup2": "²", "sup3": "³", "micro": "µ",
        "middot": "·", "para": "¶", "sect": "§", "laquo": "«", "raquo": "»", "times": "×", "divide": "÷",
        "frac12": "½", "frac14": "¼", "frac34": "¾", "iexcl": "¡", "iquest": "¿", "cent": "¢",
        "pound": "£", "yen": "¥", "curren": "¤", "brvbar": "¦", "uml": "¨", "ordf": "ª", "not": "¬",
        "shy": "\u{00ad}", "macr": "¯", "acute": "´", "cedil": "¸", "ordm": "º", "szlig": "ß",
        "agrave": "à", "aacute": "á", "acirc": "â", "atilde": "ã", "auml": "ä", "aring": "å",
        "aelig": "æ", "ccedil": "ç", "egrave": "è", "eacute": "é", "ecirc": "ê", "euml": "ë",
        "igrave": "ì", "iacute": "í", "icirc": "î", "iuml": "ï", "ntilde": "ñ", "ograve": "ò",
        "oacute": "ó", "ocirc": "ô", "otilde": "õ", "ouml": "ö", "oslash": "ø", "ugrave": "ù",
        "uacute": "ú", "ucirc": "û", "uuml": "ü", "yacute": "ý", "yuml": "ÿ",
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "theta": "θ",
        "lambda": "λ", "mu": "μ", "pi": "π", "sigma": "σ", "tau": "τ", "phi": "φ", "omega": "ω",
        "Alpha": "Α", "Beta": "Β", "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ",
        "Pi": "Π", "Sigma": "Σ", "Phi": "Φ", "Omega": "Ω",
        "minus": "−", "lowast": "∗", "radic": "√", "infin": "∞", "ne": "≠", "le": "≤", "ge": "≥",
        "sum": "∑", "prod": "∏", "int": "∫", "part": "∂", "nabla": "∇", "isin": "∈", "notin": "∉",
        "cap": "∩", "cup": "∪", "sub": "⊂", "sup": "⊃", "sube": "⊆", "supe": "⊇", "and": "∧", "or": "∨",
        "there4": "∴", "sim": "∼", "cong": "≅", "asymp": "≈", "equiv": "≡", "prop": "∝", "ang": "∠",
        "loz": "◊", "spades": "♠", "clubs": "♣", "hearts": "♥", "diams": "♦",
    ]
}
