import AppKit

/// Custom attribute marking syntax punctuation the layout manager should not
/// draw. Hiding happens at glyph generation, so the characters stay in the
/// document and editing still sees them — they merely take no space.
extension NSAttributedString.Key {
    static let mdHiddenMarker = NSAttributedString.Key("mdHiddenMarker")
    static let mdLinkTarget = NSAttributedString.Key("mdLinkTarget")
    /// 체크박스 `[ ]`의 세 글자. 값은 여는 대괄호의 위치(`Int`)다 — 누르면 편집기가 그 칸을
    /// 뒤집는다(`MarkdownEditorView.handleClick`).
    static let mdTaskBox = NSAttributedString.Key("mdTaskBox")
    /// 각주의 오갈 곳. `definition:<라벨>`(참조 → 정의) 또는 `reference:<라벨>`(정의 → 첫 참조).
    /// ⌘클릭하면 편집기가 그리로 캐럿을 옮긴다.
    static let mdFootnoteJump = NSAttributedString.Key("mdFootnoteJump")
}

/// Applies rendered-looking attributes to the markdown source in place.
///
/// This is what makes "the viewer is editable" true: there is one text storage
/// holding markdown, and it is drawn as a formatted document. Syntax markers on
/// the line the caret sits on stay visible so the structure can be edited; on
/// every other line they are hidden.
@MainActor
public final class MarkdownStyler {

    public var theme = MarkdownTheme()
    /// 코드 보기 — render the raw markdown instead of the formatted document:
    /// monospace throughout, every marker visible. The text storage is the same
    /// either way, so this is purely how it is drawn.
    public var codeView = false

    /// 글 파일(`.txt` · `.log`) — 코드 보기에서 마크다운 표식(`#` · `-` · `**`)을 흐리게 하지 않는다. 마크다운이 아닌 글에서
    /// 그것들은 표식이 아니라 내용이다(로그의 `# 주석`, `- ` 줄). 코드 보기를 끄면(마크다운으로 보기) 상관이 없다.
    public var plainText = false
    /// 코드 블록의 범위(여는 펜스부터 닫는 펜스까지).
    ///
    /// 배경을 **그리는 쪽**이 읽는다. 글자마다 배경색을 주면 글자가 있는 만큼만
    /// 칠해져 오른쪽이 들쭉날쭉해지므로, 블록 하나를 둥근 사각형 하나로 그리도록
    /// 범위만 넘긴다. 코드 보기에서는 비어 있다(그때는 문서 전체가 날 글자다).
    public private(set) var codeBlockRanges: [NSRange] = []

    /// 설정에서 오는 켜고 끄기. 설정 화면의 각 항목이 **실제로 여기에 닿는다** —
    /// 아무 일도 하지 않는 설정은 사용자가 자기 잘못을 찾느라 시간을 버리게 만든다.
    public var highlightsCode = true
    public var alignsTables = true
    public var appliesSyntheticSlant = true

    /// 그림 하나가 놓일 자리. 그리는 쪽이 읽는다.
    public struct ImagePlacement: Equatable {
        public let lineRange: NSRange
        public let size: CGSize
        public let image: NSImage
        /// 글 넓이의 가운데에 놓는가. 수식 블록이 그렇다(TeX·KaTeX의 표시 수식 관례). 그림과
        /// 다이어그램은 글처럼 왼쪽에 붙는다.
        public var centered = false
        /// 글 칸의 왼쪽 끝에 놓는가 — 그림 안에 글자의 들여쓰기가 들어 있는 것(넓은 코드 블록). 줄 조각의 자리를 따르면
        /// 줄 조각 여백만큼 더 들어가 다른 코드 블록의 글과 5pt 어긋났다(그림으로 봄).
        public var alignsToColumn = false
        /// 그림 아래에 비워 둔 가로 막대의 자리(pt). 넓힌 자리(`wideAreaWidth`)에도 다 들지 않는 넓은 그림만 갖는다 —
        /// 가로 보기(`WidePlacementView`)가 이 자리에 늘 보이는 막대를 그린다.
        public var scrollBarSpace: CGFloat = 0

        public init(lineRange: NSRange, size: CGSize, image: NSImage, centered: Bool = false,
                    alignsToColumn: Bool = false, scrollBarSpace: CGFloat = 0) {
            self.lineRange = lineRange
            self.size = size
            self.image = image
            self.centered = centered
            self.alignsToColumn = alignsToColumn
            self.scrollBarSpace = scrollBarSpace
        }
    }

    public private(set) var imagePlacements: [ImagePlacement] = []

    /// 글줄 **안에** 그릴 인라인 수식 하나(`$…$`). 그리는 쪽(`DecoratedTextView`)이 읽는다.
    ///
    /// 블록 그림(`ImagePlacement`)과 다른 점: 줄을 통째로 차지하지 않고 글자 사이에 놓인다. 그래서
    /// `$…$` 글자를 **투명하게** 두고 그 폭을 그림 폭에 맞춰(`.kern`) 자리를 만든 뒤, 그 자리에 그린다
    /// — 체크박스·알림 머리와 같은 길이다. 문서 바이트는 바뀌지 않는다.
    public struct InlineMathPlacement: Equatable {
        /// `$`까지 넣은 글자 자리. 투명하게 칠해져 있다.
        public let range: NSRange
        /// 그릴 크기(pt).
        public let size: CGSize
        public let image: NSImage
        /// 그림의 아래 끝이 글줄 기준선보다 아래로 내려가는 양(pt).
        public let baselineDrop: CGFloat

        public init(range: NSRange, size: CGSize, image: NSImage, baselineDrop: CGFloat) {
            self.range = range
            self.size = size
            self.image = image
            self.baselineDrop = baselineDrop
        }
    }

    /// 이번 패스의 인라인 수식 자리(위치 순).
    public private(set) var inlineMathPlacements: [InlineMathPlacement] = []
    /// 이번 패스에서 인라인 수식을 하나라도 보았는가(그렸든, 아직 그리는 중이든, 캐럿이 닿아 원문이든).
    /// 편집기가 "그림이 도착하면 다시 칠할 것이 있는가"를 이것으로 안다 — 블록이 없는 문서에도 수식이
    /// 있을 수 있다.
    public private(set) var hasInlineMath = false

    /// 그림을 읽어 주는 곳. 편집기가 넣어 준다. 없으면 그림을 그리지 않는다.
    var imageStore: InlineImageStore?

    /// Mermaid·수식 블록을 그려 주는 곳(`DiagramRenderer`). 없으면 원문으로 둔다 —
    /// 블록 편집기와 대부분의 테스트가 그렇다.
    var renderedBlockImages: RenderedBlockImages?
    /// 지금 화면이 다크인가. Mermaid 테마와 수식 글자 색을 고른다. 편집기가 칠하기 전에 넣는다.
    public var isDarkAppearance = false
    /// 이번 패스에서 찾은 다이어그램·수식 블록. 편집기가 "그림이 도착하면 다시 칠할 것이
    /// 있는가"를 이것으로 안다.
    public private(set) var renderedBlocks: [RenderedBlock] = []
    /// 이번 패스에서 아직 그리는 중이던 블록과 인라인 수식의 수. 프린트·PDF가 그림을 기다릴지
    /// 이것으로 안다. 둘을 따로 세는 이유: 블록 패스와 인라인 패스가 서로 다른 때에 끝나므로 한
    /// 변수에 쓰면 뒤에 끝난 쪽이 앞의 수를 지운다.
    public var pendingRenderedBlockCount: Int { pendingBlockCount + pendingInlineMathCount }
    private var pendingBlockCount = 0
    private var pendingInlineMathCount = 0
    /// 상대 경로의 기준이 되는 문서 위치. 저장하지 않은 문서는 nil이다.
    public var documentURL: URL?

    /// 상자로 그릴 체크박스 하나 — 캐럿이 없는 줄의 `[ ]` · `[x]`.
    public struct TaskBox: Equatable {
        /// `[ ]` 세 글자.
        public let range: NSRange
        public let checked: Bool
    }

    /// 체크박스를 **상자로 그릴지.** 켜면 캐럿이 없는 줄의 `[ ]` 세 글자를 투명하게 하고 그 자리를
    /// `taskBoxes`로 알린다 — 텍스트 뷰가 거기에 상자를 그린다(`DecoratedTextView`). 글자는 문서에
    /// 그대로 있어 폭도 클릭도 같다. 기본 편집기만 켠다: 블록 편집기는 상자를 그리는 쪽을 잇지
    /// 않았으므로, 켜면 글자만 사라진다.
    public var drawsTaskBoxes = false

    /// 목록의 글머리 하나 — 캐럿이 없는 줄의 `-` · `*` · `+` 한 글자와 그 목록의 겹(1부터).
    public struct ListBullet: Equatable {
        public let range: NSRange
        public let depth: Int
    }

    /// 목록의 글머리와 구분선을 **그릴지**(사용자 — "목록, 구분선도 보여주는건 어색"). 켜면 캐럿이 없는 줄에서:
    /// - 번호 없는 목록의 `-` · `*` · `+`를 투명하게 하고 그 자리에 점을 그린다(겹마다 ● ○ ■, 브라우저와 같다).
    ///   체크박스 줄은 점 없이 상자만 — GitHub와 같다.
    /// - 번호 목록의 `1.`은 글자 그대로 두되 흐리게 하지 않는다 — 그것이 그려진 모양이다.
    /// - 구분선(`---` · `***` · `___`)의 글자를 투명하게 하고 글 칸 폭의 선을 그린다.
    /// 글자는 문서에 그대로 있어 폭도 캐럿도 같다(`drawsTaskBoxes`와 같은 길). 캐럿이 있는 줄은 원문이다. 기본 편집기만
    /// 켠다 — 블록 편집기는 그리는 쪽을 잇지 않았다.
    public var drawsListMarks = false
    /// 그릴 글머리(`drawsListMarks`). 위치 순.
    public private(set) var listBullets: [ListBullet] = []
    /// 선으로 그릴 구분선 줄(`drawsListMarks`). 위치 순.
    public private(set) var thematicBreaks: [NSRange] = []
    /// 이번 패스에서 상자로 그릴 체크박스(위치 순).
    public private(set) var taskBoxes: [TaskBox] = []

    /// 캐럿이 없는 표를 **격자로 그릴지**(`TableGrid`). 기본 편집기만 켠다 — 블록 편집기는 그림을
    /// 그리는 쪽을 잇지 않았고, 표를 따로 다룬다.
    public var drawsTables = false
    /// 이번 패스에서 격자로 그린 표 — 머리 행(격자 그림이 놓인 줄)과 그 격자. 편집기가 ⌘클릭을 받을 때
    /// 점 아래의 링크를 이것으로 찾는다.
    public struct DrawnTable {
        public let headerLine: NSRange
        let grid: TableGrid
    }

    public private(set) var drawnTables: [DrawnTable] = []
    /// 이번 패스에서 격자로 그린 표의 수. 테스트가 쓴다.
    public var drawnTableCount: Int { drawnTables.count }
    /// 격자로 그려 원문을 접은 표들. 찾기 표시를 거기에 칠하지 않는다 — 숨긴 글자의 바탕은 격자 밖에
    /// 엉뚱하게 남는다. 지금 찾은 곳이 든 표는 원문으로 펼쳐지므로 보인다.
    private var foldedTableRanges: [NSRange] = []
    /// 지은 격자. 표의 원문과 글 넓이·글꼴이 같으면 다시 재지 않는다 — 글자 하나를 칠 때마다 문서의
    /// 모든 표를 다시 재면 표가 많은 문서에서 타이핑이 느려진다.
    private var tableGridCache: [String: (grid: TableGrid, image: NSImage)] = [:]

    /// 인용 막대 하나 — 이어진 인용 줄들의 왼쪽에 세로로 긋는다.
    ///
    /// 전에는 줄마다 `>`가 흐린 글자로 남아 막대 노릇을 했다. 줄마다 따로 찍힌 `>`는 이어진 선으로
    /// 읽히지 않고, 빈 인용 줄에는 `>` 하나만 덩그러니 남았다. 이제 `>`는 다른 마커처럼 캐럿이 없는
    /// 줄에서 숨고, 그 자리에 덩이 하나에 막대 하나를 그린다(`DecoratedTextView`).
    public struct QuoteBar: Equatable {
        /// 걸친 줄들 — 첫 줄의 처음부터 끝 줄의 끝까지(줄바꿈 제외).
        public let range: NSRange
        /// 몇 겹째인가. 1이 가장 바깥이다(`>>`의 안쪽 막대는 2).
        public let level: Int
        /// 알림 상자(`> [!NOTE]`)면 그 종류. 바깥 막대만 갖는다.
        public let alert: GithubAlert?
    }

    /// 이번 패스의 인용 막대(위치 순, 같은 자리에서는 바깥 막대가 먼저).
    public private(set) var quoteBars: [QuoteBar] = []

    /// 알림 상자의 머리 — 표식 `[!NOTE]` 자리에 GitHub처럼 아이콘과 제목(`Note`)을 그린다.
    ///
    /// 표식 글자는 문서에 그대로 두고 투명하게 칠한 뒤, 그 폭을 제목 폭에 맞춘다(마지막 글자의 `.kern`).
    /// 상자로 그리는 체크박스와 같은 길이다 — 글자를 숨기면(폭 0) 그릴 자리가 없고, 글자를 바꾸면 원문이
    /// 달라진다. 캐럿이 그 줄에 오면 표식을 원문으로 보인다(다른 마커와 같다).
    public struct AlertTitle: Equatable {
        /// 표식 글자(`[!NOTE]`, 앞뒤 공백 뺌).
        public let range: NSRange
        public let alert: GithubAlert
    }

    /// 이번 패스에서 그릴 알림 머리(위치 순).
    public private(set) var alertTitles: [AlertTitle] = []
    /// 알림 머리를 그릴지. 기본 편집기만 켠다(블록 편집기는 그리는 쪽을 잇지 않았다).
    public var drawsAlertTitles = false

    /// 인용 한 겹의 들여쓰기, 막대가 글 칸 왼쪽에서 들어간 자리, 막대 굵기.
    static let quoteIndentStep: CGFloat = 16
    static let quoteBarInset: CGFloat = 2
    static let quoteBarWidth: CGFloat = 3

    /// `depth`겹 인용 줄의 글이 시작하는 자리. 한 겹이면 18pt(전과 같다).
    static func quoteIndent(depth: Int) -> CGFloat {
        quoteIndentStep * CGFloat(max(1, depth)) + quoteBarInset
    }
    /// 그림을 줄일 때 쓰는 글 넓이.
    public var contentWidth: Double = 700

    /// 글 칸의 폭 — 줄 조각 여백을 뺀, 글이 실제로 줄을 바꾸는 폭(`DecoratedTextView.textColumnWidth`와 같다).
    /// 코드 줄이 넘치는지를 이것으로 잰다.
    public var textColumnWidth: Double = 700

    /// 넓은 그림이 쓸 수 있는 폭 — 글 칸의 왼쪽 끝부터 창 오른쪽의 빈자리까지(`DecoratedTextView.wideAreaWidth`와 같다).
    /// 글 칸보다 좁으면 글 칸이다. 넓은 표는 이 폭까지 열을 편다. 이 폭에도 다 들지 않는 그림만 가로 막대를 갖는다
    /// (사용자 — "표 너비가 크면 다 안보이는", 고른 것: 오른쪽 빈자리까지 넓혀 보이고, 넘치면 잘린 쪽 표시와 늘 보이는 막대).
    public var wideAreaWidth: Double = 0

    /// 넓은 그림이 실제로 쓰는 폭.
    private var wideArea: Double { max(textColumnWidth, wideAreaWidth) }

    /// 가로 막대가 차지하는 높이 — 그림과의 틈, 막대, 아래 틈.
    static let wideScrollBarSpace: CGFloat = 12

    /// 넓은 그림이 넓힌 자리에도 다 들지 않으면 막대의 자리, 들면 0.
    private func scrollBarSpace(forWidth width: CGFloat) -> CGFloat {
        Double(width) > wideArea + 0.5 ? Self.wideScrollBarSpace : 0
    }

    /// 넓은 것을 **줄을 바꾸지 않고 가로로 굴리게** 둘지(사용자 — "코드랑 표 둘 다 추천안으로"). 켜면:
    /// - 글 칸보다 긴 줄이 있는 코드 블록은 캐럿이 밖에 있을 때 줄을 바꾸지 않은 그림이 된다(`placeWideCode`).
    /// - 격자로 그린 표의 열은 읽을 만한 폭보다 좁아지지 않는다 — 그래서 글 칸보다 넓어질 수 있다(`TableGrid`).
    /// - 원문으로 보이는 표의 행이 글 칸보다 길면 막대를 맞추지 않는다(줄이 바뀌어 맞출 수 없다).
    /// 넓은 그림은 텍스트 뷰가 가로로 굴리는 보기에 담는다(`WidePlacementView`). 기본 편집기만 켠다. 내보내기(PDF ·
    /// 프린트)에서는 전처럼 줄을 바꾼다 — 종이는 굴릴 수 없다.
    public var scrollsWideBlocks = false

    /// 이번 패스에서 그림으로 놓은 넓은 코드 블록 — 그림이 놓인 줄(여는 펜스 줄) → 그림. 누른 자리의 글자를 찾는다.
    private(set) var codeRenderings: [NSRange: CodeBlockRendering] = [:]
    /// 코드 블록의 판정과 그림. 블록의 원문과 글 칸 폭 · 글꼴이 같으면 다시 재지 않는다(`tableGridCache`와 같은 이유).
    private enum CachedCode {
        case fits
        case wide(CodeBlockRendering)
    }
    private var codeCache: [String: CachedCode] = [:]
    /// 이번 패스의 펜스 블록들 — 여는 펜스 줄부터 닫는 펜스 줄까지, 그 줄들의 번호(`lines`의 자리).
    private var fencedBlocks: [(range: NSRange, lines: Range<Int>)] = []
    /// 넓게 굴리는 것들을 이번 패스에 쓰는가 — 켜져 있고, 원본 보기도 내보내기도 아닐 때.
    private var widensBlocks: Bool { scrollsWideBlocks && !codeView && !theme.isForOutput }

    private let syntax = MarkdownSyntax()

    /// 이번 패스에서 쓸 링크 정의 표. **패스마다 한 번** 모은다 — 참조 링크의 주소는
    /// 그 줄에 없으므로 인라인 스캔이 이것을 받아야 하고, 줄마다 다시 모으면 문서
    /// 전체를 줄 수만큼 훑는다.
    private var definitions = LinkDefinitions.empty

    public init() {}

    public struct SearchState {
        public var ranges: [NSRange] = []
        public var currentIndex: Int?
        public init() {}
    }

    /// - Parameters:
    ///   - caretLine: 1-based line the insertion point is on, or nil when the
    ///     view has no selection. Markers on that line are left visible.
    ///   - blockLine: 그림으로 그린 블록(표 · 다이어그램 · 수식 · 그림 · 넓은 코드)이 원문을 보일
    ///     기준 줄. nil이면 `caretLine`을 따른다. 둘을 가르는 이유: **글을 고르면 표식을 드러내지
    ///     않는다**(고르는 것은 보는 것이다 — `caretLine`이 nil이 된다). 그런데 블록까지 함께 접히면
    ///     표 안의 글을 고르는 순간 그 표가 격자로 바뀌어 고르던 글이 사라진다. 그래서 블록은 고른
    ///     것의 **움직이는 끝**을 따른다.
    ///   - dirtyRange: restrict attribute writes to the lines intersecting this
    ///     range. Lines are still SCANNED from the top — whether a line sits
    ///     inside a fenced code block depends on every line before it, so a
    ///     window-only scan would mis-classify code as prose. Scanning is cheap;
    ///     writing attributes and invalidating layout is what costs.
    ///   - lines: 이 글의 줄 판정(`MarkdownSyntax.scanLines`). 부르는 쪽이 이미 갖고 있으면
    ///     넘긴다 — **지금 글의 것이어야 한다.** nil이면 여기서 훑는다.
    public func style(_ storage: NSTextStorage, caretLine: Int?, blockLine: Int? = nil,
                      search: SearchState,
                      dirtyRange: NSRange? = nil, lines scanned: [LineToken]? = nil) {
        let openLine = blockLine ?? caretLine
        let text = storage.string as NSString
        let full = NSRange(location: 0, length: text.length)
        var writeRange = dirtyRange.map { text.lineRange(for: NSIntersectionRange($0, full)) } ?? full
        let lines = scanned ?? syntax.scanLines(in: text)

        // 편집이 표에 닿으면 **표 전체**를 다시 칠한다. 한 칸을 넓히면 그 열의 너비가
        // 바뀌므로 다른 행의 글자 간격이 낡는다. 그 줄만 칠하면 표가 어긋난 채 남는다.
        // 격자로 그리는 표도 그렇다 — 캐럿이 표의 한 행으로 들어와도 바뀌는 것은 표 전체다.
        if alignsTables || drawsTables, writeRange.length != full.length {
            writeRange = Self.extendedOverPipeLines(writeRange, in: text, limit: full)
            writeRange = extendedOverTables(writeRange, in: text, limit: full, lines: lines)
        }
        // 다이어그램·수식 블록도 **통째로** 칠한다. 블록은 캐럿이 안에 있으면 원문, 밖에 있으면
        // 그림인데, 캐럿이 블록의 가운데 줄로 들어와도 바뀌는 것은 블록 전체다 — 그 줄만 칠하면
        // 나머지 줄은 접힌 채 남는다.
        renderedBlocks = (renderedBlockImages != nil && !codeView)
            ? RenderedBlock.blocks(in: text, lines: lines) : []
        if writeRange.length != full.length, !renderedBlocks.isEmpty {
            writeRange = Self.extended(writeRange, over: renderedBlocks.map(\.range), in: text, limit: full)
        }
        // 코드 블록도 통째로 — 캐럿이 블록에 들고 나면 블록 전체가 그림 ↔ 원문으로 바뀐다(다이어그램과 같다).
        fencedBlocks = widensBlocks ? Self.fencedCodeBlocks(in: lines) : []
        if writeRange.length != full.length, !fencedBlocks.isEmpty {
            writeRange = Self.extended(writeRange, over: fencedBlocks.map(\.range), in: text, limit: full)
        }

        // 인라인 수식은 패스마다 문서 전체로 다시 모은다(`placeImages`와 같은 이유). 표 칸의 수식은
        // 격자 안에 그려지므로 `placeTables`가 이 깃발을 세운다 — 그래서 여기서 한 번만 내린다.
        inlineMathPlacements = []
        hasInlineMath = false
        pendingInlineMathCount = 0

        storage.beginEditing()
        defer { storage.endEditing() }

        if codeView {
            // 코드 보기에서는 문서 전체가 날 글자다 — 블록도 그림도 그릴 근거가 없다.
            codeBlockRanges = []
            codeRenderings = [:]
            imagePlacements = []
            taskBoxes = []
            listBullets = []
            thematicBreaks = []
            quoteBars = []
            alertTitles = []
            drawnTables = []
            let style = NSMutableParagraphStyle()
            style.lineSpacing = theme.lineSpacing * 0.5
            storage.setAttributes([
                .font: theme.monoFont,
                .foregroundColor: theme.text,
                .paragraphStyle: style,
            ], range: writeRange)
            // `setAttributes` above already replaced every attribute in the
            // range, hiding included; this makes that reliance explicit so a
            // later switch to `addAttributes` cannot leave markers invisible.
            storage.removeAttribute(.mdHiddenMarker, range: writeRange)
            for line in lines where !plainText {
                guard NSIntersectionRange(line.range, writeRange).length > 0 else { continue }
                for marker in line.markerRanges where marker.length > 0 {
                    storage.addAttribute(.foregroundColor, value: theme.dim, range: marker)
                }
            }
            for (index, range) in search.ranges.enumerated()
            where NSMaxRange(range) <= text.length && NSIntersectionRange(range, writeRange).length > 0 {
                highlightMatch(range, isCurrent: index == search.currentIndex, in: storage)
            }
            return
        }

        storage.setAttributes([
            .font: theme.bodyFont,
            .foregroundColor: theme.text,
            .paragraphStyle: paragraphStyle(for: .paragraph),
        ], range: writeRange)

        codeBlockRanges = codeBlocks(in: lines)
        taskBoxes = drawsTaskBoxes ? Self.taskBoxes(in: lines, caretLine: caretLine) : []
        listBullets = drawsListMarks ? Self.listBullets(in: lines, caretLine: caretLine, text: text) : []
        thematicBreaks = drawsListMarks
            ? lines.filter { $0.kind == .thematicBreak && $0.lineNumber != caretLine }.map(\.range) : []
        definitions = LinkDefinitions(scanning: text, lines: lines)
        // `> [!NOTE]`로 시작하는 인용 덩이는 색이 있는 안내 상자다. 줄 하나만 보고는
        // 알 수 없어서(덩이의 첫 줄이 종류를 말한다) 미리 한 번 훑는다.
        let alerts = GithubAlert.map(lines: lines, in: text)
        quoteBars = Self.quoteBars(in: lines, alerts: alerts)
        alertTitles = drawsAlertTitles ? Self.alertTitles(in: lines, alerts: alerts, caretLine: caretLine, text: text) : []
        for (index, line) in lines.enumerated() {
            guard line.range.length == 0 || NSIntersectionRange(line.range, writeRange).length > 0
                    || NSLocationInRange(line.range.location, writeRange) else { continue }
            let quoteContinues: Bool
            if case .quote = line.kind, index + 1 < lines.count, case .quote = lines[index + 1].kind {
                quoteContinues = true
            } else {
                quoteContinues = false
            }
            apply(line, in: storage, text: text, caretLine: caretLine, alert: alerts[index],
                  quoteContinues: quoteContinues)
        }

        placeImages(lines, in: storage, text: text, caretLine: openLine, writeRange: writeRange)

        if highlightsCode {
            highlightCode(lines: lines, in: storage, text: text, writeRange: writeRange)
        }
        // 표 맞추기는 **마커 숨김이 끝난 뒤**여야 한다. 보이는 너비를 재려면
        // 어느 글자가 숨었는지 이미 정해져 있어야 하기 때문이다.
        if alignsTables {
            alignTables(lines, in: storage, text: text, writeRange: writeRange)
        }
        // 맞춘 뒤에 격자로 바꾼다 — 캐럿이 든 표는 위에서 맞춘 원문으로 남는다.
        if drawsTables {
            placeTables(lines, in: storage, text: text, caretLine: openLine, search: search,
                        writeRange: writeRange)
        } else {
            drawnTables = []
            foldedTableRanges = []
        }
        // 긴 줄의 코드 블록 — 구문 강조가 끝난 뒤(그림은 따로 칠하지만 원문 쪽 색이 먼저 정해져 있어야 같은 패스가 맞다).
        if widensBlocks {
            placeWideCode(lines, in: storage, text: text, caretLine: openLine, search: search, writeRange: writeRange)
        } else {
            codeRenderings = [:]
        }
        // 마지막이다 — 블록의 줄에 앞의 패스가 준 속성을 통째로 덮어쓴다.
        if !renderedBlocks.isEmpty {
            placeRenderedBlocks(lines, in: storage, text: text, caretLine: openLine,
                                writeRange: writeRange)
        } else {
            pendingBlockCount = 0
        }
        // 인라인 수식은 블록 다음이다 — 블록의 줄은 통째로 덮어쓰이므로 그 뒤에 글줄 안의 자리를 만든다.
        placeInlineMath(lines, in: storage, text: text, caretLine: caretLine, writeRange: writeRange)

        for (index, range) in search.ranges.enumerated()
        where NSMaxRange(range) <= text.length && NSIntersectionRange(range, writeRange).length > 0
            && !foldedTableRanges.contains(where: { NSIntersectionRange($0, range).length > 0 }) {
            highlightMatch(range, isCurrent: index == search.currentIndex, in: storage)
        }
    }

    /// 찾은 곳 하나 — 호박색 바탕에 짙은 글자. 글자 색을 함께 바꾸는 까닭은 `MarkdownTheme.searchText`.
    /// 투명하게 칠해 둔 글자(상자로 그리는 체크박스의 `[ ]`)는 그대로 둔다 — 칠하면 상자 위에 글자가 보인다.
    private func highlightMatch(_ range: NSRange, isCurrent: Bool, in storage: NSTextStorage) {
        storage.addAttribute(.backgroundColor,
                             value: isCurrent ? theme.currentSearchHighlight : theme.searchHighlight,
                             range: range)
        storage.enumerateAttribute(.foregroundColor, in: range) { value, run, _ in
            if let color = value as? NSColor, color == .clear { return }
            storage.addAttribute(.foregroundColor, value: theme.searchText, range: run)
        }
    }

    // MARK: 코드 구문 강조

    /// 코드 본문 줄들을 **블록 단위로 묶어** 한 번에 강조한다.
    ///
    /// 줄 하나씩 넘기면 안 된다 — `/* */`나 `"""`처럼 줄을 넘나드는 구문은 블록 전체를
    /// 봐야 어디서 끝나는지 알 수 있다. 그래서 더럽혀진 범위가 블록의 일부뿐이어도
    /// 블록은 통째로 훑고, **쓰는 것만** 그 범위로 좁힌다(비용은 쓰기와 레이아웃 무효화에
    /// 있고 훑기는 싸다 — 줄 스캔이 이미 같은 이유로 늘 전체를 본다).
    private func highlightCode(lines: [LineToken], in storage: NSTextStorage,
                               text: NSString, writeRange: NSRange) {
        var run: [LineToken] = []

        func flush() {
            defer { run = [] }
            guard let first = run.first, let last = run.last,
                  let language = CodeLanguage.named(first.language) else { return }
            let start = first.range.location
            let end = NSMaxRange(last.range)
            guard end > start, NSMaxRange(NSRange(location: start, length: end - start)) <= text.length
            else { return }
            let blockRange = NSRange(location: start, length: end - start)
            guard NSIntersectionRange(blockRange, writeRange).length > 0 else { return }

            for span in CodeHighlighter.spans(in: text.substring(with: blockRange), language: language) {
                let absolute = NSRange(location: blockRange.location + span.range.location,
                                       length: span.range.length)
                guard NSMaxRange(absolute) <= text.length,
                      NSIntersectionRange(absolute, writeRange).length > 0 else { continue }
                storage.addAttribute(.foregroundColor,
                                     value: theme.codeColor(for: span.role), range: absolute)
            }
        }

        for line in lines {
            if line.kind == .codeBody { run.append(line) } else { flush() }
        }
        flush()
    }

    /// 고친 둘레에 잇닿은, 막대(`|`)가 든 줄들까지 넓힌다. `range`는 줄 단위다.
    ///
    /// 표의 생김새는 고친 줄 밖에서도 바뀐다(`TableStyleConsistencyTests`에서 잼): 행 하나의 첫 막대를 지우면 그 줄이 표에서
    /// 빠지면서 표가 둘로 갈리고 아래쪽이 **새 표**가 된다. 새 표는 고친 줄에 걸치지 않아 `extendedOverTables`가 넣지 않는다.
    /// 머리 행 · 구분 행을 고쳐 표가 사라지면, 남은 행에는 옛 맞추기 간격이나 숨김 · 접힘이 그대로 남는다. 표의 행은 모두
    /// 막대를 담으므로(`MarkdownSyntax` — 막대가 든 줄이 행이다) 잇닿은 막대 줄을 넣으면 옛 표와 새 표의 행이 다 들어온다.
    /// 막대가 없는 줄에서 멈추므로 넓어지는 것은 표 하나 크기다.
    static func extendedOverPipeLines(_ range: NSRange, in text: NSString, limit: NSRange) -> NSRange {
        func hasPipe(_ line: NSRange) -> Bool {
            text.range(of: "|", options: .literal, range: line).location != NSNotFound
        }
        var start = max(limit.location, range.location)
        while start > limit.location {
            let previous = text.lineRange(for: NSRange(location: start - 1, length: 0))
            guard hasPipe(previous) else { break }
            start = previous.location
        }
        var end = min(NSMaxRange(limit), NSMaxRange(range))
        while end < NSMaxRange(limit) {
            let next = text.lineRange(for: NSRange(location: end, length: 0))
            guard hasPipe(next), NSMaxRange(next) > end else { break }
            end = NSMaxRange(next)
        }
        return NSRange(location: start, length: max(0, end - start))
    }

    /// `range`가 걸친 표들을 통째로 감싸도록 넓힌다.
    ///
    /// 표 하나가 통째로 들어와야 열 너비를 다시 잴 수 있다. 줄 스캔은 늘 전체를 하므로
    /// 여기서 드는 비용은 넓힌 만큼의 **쓰기**뿐이고, 표는 보통 몇 줄이다.
    private func extendedOverTables(_ range: NSRange, in text: NSString,
                                    limit: NSRange, lines: [LineToken]) -> NSRange {
        let tables = MarkdownTable.blocks(in: text, lines: lines)
        guard !tables.isEmpty else { return range }

        var start = range.location
        var end = NSMaxRange(range)
        for table in tables {
            guard let first = table.rows.first, let last = table.rows.last else { continue }
            let block = NSRange(location: first.range.location,
                                length: max(0, NSMaxRange(last.range) - first.range.location))
            guard NSIntersectionRange(block, range).length > 0
                    || NSLocationInRange(block.location, range) else { continue }
            start = min(start, block.location)
            end = max(end, NSMaxRange(block))
        }
        let grown = NSRange(location: start, length: max(0, end - start))
        return NSIntersectionRange(text.lineRange(for: NSIntersectionRange(grown, limit)), limit)
    }

    /// 자기 줄을 통째로 차지하는 그림을 **문서를 고치지 않고** 보여 준다.
    ///
    /// 왜 이렇게 하는가(실측): 보통 글자에 `.attachment` 속성만 주면 줄 높이가 18pt에서
    /// 꼼짝도 하지 않는다. 첨부는 `U+FFFC`가 문서에 실제로 있어야 동작하고(그 경우 80pt),
    /// 글자를 끼워 넣으면 원문이 달라진다. `minimumLineHeight`는 글자를 하나도 더하지
    /// 않고 같은 80pt를 확보한다. 그래서 자리는 여기서 비우고 그림은 뷰가 그린다.
    ///
    /// 한계: **자기 줄을 통째로 차지하는 그림만** 보여 준다. 글 사이에 끼인 그림은
    /// 가로 자리를 잡는 일이 전혀 다른 문제라 원문을 그대로 둔다.
    /// 캐럿이 있는 줄도 원문을 보인다 — 이 편집기의 일관된 성질이다.
    private func placeImages(_ lines: [LineToken], in storage: NSTextStorage,
                             text: NSString, caretLine: Int?, writeRange: NSRange) {
        // 그림을 읽을 곳이 없어도 목록은 비운다 — 뒤의 패스(표 격자)가 이 목록에 더한다.
        guard let imageStore else {
            imagePlacements = []
            return
        }
        var placements: [ImagePlacement] = []

        // 자리 목록은 **문서 전체**로 다시 만든다. 쓰기(숨김·줄 높이)만 `writeRange`로 좁힌다.
        //
        // 전에는 목록도 `writeRange` 안의 그림으로만 만들어, 부분 칠하기(타이핑 한 번)마다
        // 다른 줄의 그림이 목록에서 빠졌다 — 줄 높이는 그림 크기로 남은 채 빈 자리만
        // 그려졌다. 목록을 지난 패스에서 이어 받을 수는 없다: 글이 밀리면 옛 자리는 낡는다.
        // 줄 전체가 그림인 줄만 `![`로 시작하므로 그 줄만 인라인 스캔한다 — 문서 전체를
        // 훑어도 싸다.
        for line in lines {
            guard line.kind == .paragraph, line.contentRange.length > 0,
                  line.lineNumber != caretLine,
                  startsWithImageMarker(line.contentRange, in: text) else { continue }
            let writes = NSIntersectionRange(line.range, writeRange).length > 0

            // 줄 전체가 그림 하나여야 한다.
            let tokens = syntax.scanInline(in: text, range: line.contentRange,
                                           definitions: definitions)
            guard tokens.count == 1, case let .image(raw) = tokens[0].kind else { continue }
            let token = tokens[0]
            let trimmed = trimmedRange(line.contentRange, in: text)
            // 끝의 `\` 하나(CommonMark의 줄바꿈 표시)는 그림 줄로 본다 — `![a](a.png)\`가 링크 글로 남았다(사용자 문서에서
            // 봄: "사진 링크만 나오고 화면이 안 나와"). 그 `\`도 그림과 함께 숨긴다.
            var hidden = token.range
            if !NSEqualRanges(token.range, trimmed) {
                guard token.range.location == trimmed.location, NSMaxRange(trimmed) == NSMaxRange(token.range) + 1,
                      text.character(at: NSMaxRange(token.range)) == 0x5C else { continue }
                hidden = trimmed
            }

            // 로컬이 먼저다. 못 풀면 원격을 묻는데, 저장소가 꺼져 있으면 nil을
            // 돌려주므로 **게이트는 한 곳**(InlineImageStore.loadsRemote)이다.
            // 원격은 아직 안 받았으면 nil이고, 도착하면 다시 칠하면서 자리가 생긴다.
            let resolved: NSImage?
            if let url = ImageReference.localURL(for: raw, relativeTo: documentURL) {
                resolved = imageStore.image(at: url)
            } else if let url = ImageReference.remoteURL(for: raw) {
                resolved = imageStore.remoteImage(at: url)
            } else {
                resolved = nil
            }
            guard let image = resolved else { continue }
            // AppKit의 CGSize를 Core의 Foundation 전용 타입으로 바꿔 넘긴다.
            let pixels = ImageReference.Size(width: Double(image.size.width),
                                             height: Double(image.size.height))
            let display = ImageReference.displaySize(for: pixels, maxWidth: contentWidth)
            let size = CGSize(width: display.width, height: display.height)
            guard size.height > 0 else { continue }

            placements.append(ImagePlacement(lineRange: line.range, size: size, image: image))
            guard writes else { continue }

            // 글자를 모두 숨긴다 — 마커만이 아니라 `alt`와 경로까지. 그림이 보이는
            // 자리에 원문이 함께 보일 이유가 없다.
            hide(hidden, in: storage)

            let style = NSMutableParagraphStyle()
            style.lineSpacing = theme.lineSpacing
            style.paragraphSpacing = theme.paragraphSpacing
            style.minimumLineHeight = size.height + 4
            style.maximumLineHeight = size.height + 4
            storage.addAttribute(.paragraphStyle, value: style, range: line.range)
        }
        imagePlacements = placements
    }

    // MARK: 다이어그램·수식

    /// `range`가 닿는 블록을 통째로 감싸도록 넓힌다(`extendedOverTables`와 같은 이유).
    static func extended(_ range: NSRange, over blocks: [NSRange], in text: NSString,
                         limit: NSRange) -> NSRange {
        var start = range.location
        var end = NSMaxRange(range)
        for block in blocks where NSIntersectionRange(block, range).length > 0
            || NSLocationInRange(range.location, block) || NSLocationInRange(block.location, range) {
            start = min(start, block.location)
            end = max(end, NSMaxRange(block))
        }
        let grown = NSRange(location: start, length: max(0, end - start))
        return NSIntersectionRange(text.lineRange(for: NSIntersectionRange(grown, limit)), limit)
    }

    /// 블록을 그림으로 바꾼다 — **문서를 고치지 않고**(`placeImages`와 같은 길).
    ///
    /// 여는 줄이 그림의 높이를 갖고 나머지 줄은 높이 0으로 접힌다. 글자는 모두 숨는다.
    /// 캐럿이 블록 안에 있으면 원문을 보인다 — 고치려면 원문이 보여야 하고, 캐럿이 있는 줄의
    /// 마커를 보이는 이 편집기의 성질을 블록 단위로 넓힌 것이다. 그림이 아직 없거나(그리는 중)
    /// 그리지 못했으면 원문 그대로 둔다 — 틀린 Mermaid를 고칠 수 있어야 한다.
    ///
    /// 자리 목록은 `placeImages`처럼 **문서 전체**로 만들고, 속성 쓰기만 `writeRange`로 좁힌다.
    private func placeRenderedBlocks(_ lines: [LineToken], in storage: NSTextStorage,
                                     text: NSString, caretLine: Int?, writeRange: NSRange) {
        guard let renderer = renderedBlockImages else { return }
        let textColor = resolvedTextColorHex()
        let fontFamily = resolvedFontFamily()

        var placements = imagePlacements
        var shownAsImage: [NSRange] = []
        var dollarSources: [NSRange] = []
        var pending = 0
        defer { pendingBlockCount = pending }

        for block in renderedBlocks {
            let writes = NSIntersectionRange(block.range, writeRange).length > 0
                || NSLocationInRange(block.range.location, writeRange)
            let blockLines = lines[(block.firstLine - 1) ... (block.lastLine - 1)]

            var image: NSImage?
            if caretLine.map(block.contains(line:)) != true {
                let request = RenderRequest(kind: block.kind, source: block.source,
                                            isDark: isDarkAppearance,
                                            fontSize: Double(theme.bodyPointSize),
                                            textColor: textColor, fontFamily: fontFamily)
                switch renderer.image(for: request) {
                case let .ready(ready): image = ready
                case .pending: pending += 1
                case .failed: break
                }
            }

            guard let image else {
                // 원문으로 둔다. `$$` 블록의 줄은 문단으로 칠해졌으므로 코드처럼 다시 칠한다 —
                // `x_1 + y_1`의 `_`가 기울임 표시로 읽혀 숨으면 고칠 수식이 망가져 보인다.
                if block.delimiter == .dollars {
                    dollarSources.append(block.range)
                    if writes { showAsCode(blockLines, in: storage, text: text) }
                }
                continue
            }

            let pixels = ImageReference.Size(width: Double(image.size.width),
                                             height: Double(image.size.height))
            let display = ImageReference.displaySize(for: pixels, maxWidth: contentWidth)
            let size = CGSize(width: display.width, height: display.height)
            guard size.height > 0, let first = blockLines.first else { continue }
            placements.append(ImagePlacement(lineRange: first.range, size: size, image: image,
                                             centered: block.kind == .math))
            shownAsImage.append(block.range)
            guard writes else { continue }

            for line in blockLines {
                if line.range.length > 0 { hide(line.range, in: storage) }
                // 줄바꿈까지 덮는다 — 문단 스타일은 줄바꿈 글자까지가 한 문단이다.
                // **줄바꿈은 숨기지 않는다**: 숨긴 글자는 폭 0의 제어 문자가 되고, 줄바꿈이
                // 그렇게 되면 줄이 끊기지 않아 블록 뒤의 글이 그림 줄에 붙는다.
                let paragraph = text.lineRange(for: NSRange(location: line.range.location, length: 0))
                let style = NSMutableParagraphStyle()
                if line.lineNumber == block.firstLine {
                    style.paragraphSpacing = theme.paragraphSpacing
                    style.minimumLineHeight = size.height + 8
                    style.maximumLineHeight = size.height + 8
                } else {
                    // 접는다. 0은 "제한 없음"이라 아주 작은 값을 준다.
                    style.minimumLineHeight = 0
                    style.maximumLineHeight = 0.001
                }
                storage.addAttribute(.paragraphStyle, value: style, range: paragraph)
            }
        }

        // 그림이 된 펜스 블록은 회색 상자를 그리지 않는다. 원문으로 보이는 `$$` 블록은 코드처럼
        // 상자를 그린다. 그리는 쪽이 이분 탐색하므로 **위치 순**이어야 한다.
        codeBlockRanges = (codeBlockRanges.filter { range in
            !shownAsImage.contains { NSIntersectionRange($0, range).length > 0 }
        } + dollarSources).sorted { $0.location < $1.location }
        imagePlacements = placements.sorted { $0.lineRange.location < $1.lineRange.location }
    }

    /// `$$` 블록의 원문을 코드처럼 칠한다 — 고정폭, 코드 색, 마커 숨김 없음.
    private func showAsCode(_ lines: ArraySlice<LineToken>, in storage: NSTextStorage, text: NSString) {
        let style = paragraphStyle(for: .codeBody)
        for line in lines where line.range.length > 0 {
            storage.setAttributes([
                .font: theme.monoFont,
                .foregroundColor: theme.codeText,
                .paragraphStyle: style,
            ], range: line.range)
        }
    }

    // MARK: 인라인 수식

    /// 글 안의 `$…$`를 **글줄 안에** 그린다 — 문서를 고치지 않고.
    ///
    /// `$…$` 글자를 투명하게 두고 그 폭을 그림 폭에 맞춰(`.kern`) 자리를 만든 뒤, 그리는 쪽이 그 자리의
    /// 기준선에 그림을 놓는다(`DecoratedTextView.inlineMathFrame`). 체크박스·알림 머리와 같은 길이다 —
    /// 보통 글자에 `.attachment` 속성만 주는 길은 실측으로 막혔다(줄 높이가 꼼짝도 하지 않았다).
    ///
    /// 원문을 보이는 때는 다른 인라인 표식(`**`, 백틱)과 같다 — **캐럿이 그 줄에 있으면** 원문이다.
    /// 그리는 중이거나 KaTeX가 못 그린 수식도 원문으로 둔다(블록 수식과 같은 결).
    ///
    /// 자리 목록은 `placeImages`처럼 **문서 전체**로 만들고 쓰기만 `writeRange`로 좁힌다. 둘레 밖에서
    /// 수식이 새로 그림이 되는 길도 막는다 — 자리가 아직 없으면(글자가 투명하지 않으면) 둘레 밖이어도 쓴다.
    ///
    /// 표의 행은 건드리지 않는다. 격자로 그린 표는 칸 안에 수식을 **첨부로** 품고(`cellText`), 원문으로
    /// 보이는 표는 열 맞추기가 글자 폭을 재므로 글자 폭을 바꾸면 열이 어긋난다.
    private func placeInlineMath(_ lines: [LineToken], in storage: NSTextStorage, text: NSString,
                                 caretLine: Int?, writeRange: NSRange) {
        guard let renderer = renderedBlockImages, !codeView else { return }
        let textColor = resolvedTextColorHex()
        let fontFamily = resolvedFontFamily()
        var placements: [InlineMathPlacement] = []
        /// 앞머리가 차지한 마지막 줄. `$`가 있는 줄을 처음 만날 때 한 번만 센다.
        var frontMatterEnd: Int?

        for line in lines {
            guard Self.canHoldInlineMath(line.kind), line.contentRange.length > 0,
                  text.range(of: "$", options: .literal, range: line.contentRange).location != NSNotFound
            else { continue }
            if frontMatterEnd == nil { frontMatterEnd = Self.frontMatterLineCount(in: text) }
            // 앞머리(`---` … `---`)의 값에 든 `$`는 수식이 아니다 — 거기는 글이 아니라 메타데이터다.
            guard line.lineNumber > (frontMatterEnd ?? 0) else { continue }
            // 블록 수식의 줄은 블록이 맡는다. 한 줄짜리 `$$ E = mc^2 $$`는 줄 갈래로는 문단이고 그
            // 안쪽이 인라인 수식의 꼴(`$ E = mc^2 $`)이기도 해서, 막지 않으면 같은 수식을 두 번 그린다.
            guard !renderedBlocks.contains(where: { $0.contains(line: line.lineNumber) }) else { continue }

            let tokens = syntax.scanInline(in: text, range: line.contentRange, definitions: definitions)
            let math = tokens.filter { $0.kind == .math }
            guard !math.isEmpty else { continue }
            hasInlineMath = true
            guard line.lineNumber != caretLine else { continue }

            let font = surroundingFont(of: line)
            var neededHeight: CGFloat = 0
            var wroteAny = false
            for token in math {
                let request = RenderRequest(kind: .math, source: text.substring(with: token.contentRange),
                                            isDark: isDarkAppearance, fontSize: Double(font.pointSize),
                                            textColor: textColor, fontFamily: fontFamily, isInline: true)
                var image: NSImage?
                switch renderer.image(for: request) {
                case let .ready(ready): image = ready
                case .pending: pendingInlineMathCount += 1
                case .failed: break
                }
                guard let image, image.size.width > 0, image.size.height > 0 else { continue }
                // 글 칸보다 넓은 수식은 줄인다 — 글 칸 밖은 그려도 보이지 않는다. 기준선 깊이도 같은 비율로.
                let scale = min(1, CGFloat(textColumnWidth) / image.size.width)
                let size = CGSize(width: (image.size.width * scale).rounded(),
                                  height: image.size.height * scale)
                let drop = renderer.baselineDrop(for: request) * scale
                placements.append(InlineMathPlacement(range: token.range, size: size, image: image,
                                                      baselineDrop: drop))
                let writes = NSIntersectionRange(token.range, writeRange).length > 0
                    || !Self.isReservedForInlineMath(token.range, in: storage)
                guard writes else { continue }
                reserveInlineMath(token.range, width: size.width, in: storage)
                wroteAny = true
                // 그림이 글줄보다 높으면 그 줄을 넓힌다 — 그러지 않으면 수식의 위가 윗줄에 겹친다.
                let ascent = max(font.ascender, size.height - drop)
                let descent = max(-font.descender, drop)
                neededHeight = max(neededHeight, (ascent + descent).rounded(.up))
            }
            if wroteAny, neededHeight > 0 {
                growLineHeight(of: line, to: neededHeight, in: storage)
            }
        }
        inlineMathPlacements = placements.sorted { $0.range.location < $1.range.location }
    }

    /// 인라인 수식을 그릴 수 있는 줄인가. 표의 행은 뺀다(위의 설명) — 코드와 표식 줄도 글이 아니다.
    nonisolated static func canHoldInlineMath(_ kind: BlockKind) -> Bool {
        switch kind {
        case .heading, .quote, .listItem, .paragraph, .footnoteDefinition:
            return true
        case .codeFence, .codeBody, .tableRow, .tableDelimiter, .thematicBreak,
             .setextUnderline, .linkDefinition, .blank:
            return false
        }
    }

    /// 앞머리가 차지한 줄 수(1부터 센 마지막 줄). 없으면 0.
    ///
    /// 판정은 `FrontMatter.parse`에 맡긴다 — 여는 `---`와 닫는 `---`·`...`의 규칙이 두 곳으로 갈리면
    /// 카드가 먹은 줄에 수식이 그려진다. 문서가 `---`로 시작할 때만 묻는다(그 한 줄만 보면 알 수 있고,
    /// `parse`는 문서 전체를 복사한다).
    nonisolated static func frontMatterLineCount(in text: NSString) -> Int {
        guard text.length >= 3, text.hasPrefix("---") else { return 0 }
        guard let matter = FrontMatter.parse(text as String) else { return 0 }
        return matter.raw.reduce(0) { $1 == "\n" ? $0 + 1 : $0 }
    }

    /// 수식 둘레의 본문 글꼴 — 제목 안의 수식은 제목 크기다("글자 크기는 둘레 본문과 같게").
    private func surroundingFont(of line: LineToken) -> NSFont {
        if case let .heading(level) = line.kind { return theme.headingFont(level: level) }
        return theme.bodyFont
    }

    /// 수식 글꼴 목록(CSS `font-family`) — 그림의 `\text{}`가 본문과 같은 글꼴로 조판되게.
    private func resolvedFontFamily() -> String {
        let family = theme.bodyFontFamily.map { "\"\($0.replacingOccurrences(of: "\"", with: ""))\", " } ?? ""
        return family + "-apple-system, sans-serif"
    }

    /// `$…$` 글자를 투명하게 하고 그 폭을 그림 폭에 맞춘다(`reserveAlertTitle`과 같은 길).
    ///
    /// 밑줄 · 바탕도 걷는다 — 링크 글 안의 수식(`[$x$](…)`)은 링크 색과 밑줄을 물려받는데, 폭 0이 아닌
    /// 투명한 글자에 밑줄은 그대로 그려져 그림 아래에 선이 남는다.
    private func reserveInlineMath(_ range: NSRange, width: CGFloat, in storage: NSTextStorage) {
        guard range.length > 0, NSMaxRange(range) <= storage.length else { return }
        for key in [NSAttributedString.Key.kern, .underlineStyle, .strikethroughStyle, .backgroundColor] {
            storage.removeAttribute(key, range: range)
        }
        // 저장소의 속성 그대로 잰 뒤(`reserveAlertTitle`과 같은 이유) 투명하게 한다.
        let natural = storage.attributedSubstring(from: range).size().width
        storage.addAttribute(.foregroundColor, value: NSColor.clear, range: range)
        guard natural > 0 else { return }
        // 모든 글자에 나눠 준다 — 한 글자에 몰면 줄일 때 그 글자의 폭보다 더 줄일 수 없다.
        storage.addAttribute(.kern, value: (width - natural) / CGFloat(range.length), range: range)
    }

    /// 그 자리가 이미 그림 자리로 비워져 있는가 — 글자가 투명하다. `isFolded`와 같은 구실이다.
    static func isReservedForInlineMath(_ range: NSRange, in storage: NSTextStorage) -> Bool {
        guard range.length > 0, NSMaxRange(range) <= storage.length else { return false }
        let color = storage.attribute(.foregroundColor, at: range.location, effectiveRange: nil) as? NSColor
        return color == .clear
    }

    /// 줄 높이를 적어도 `height`로 — 지금 문단 모양을 그대로 두고 최소 높이만 올린다.
    private func growLineHeight(of line: LineToken, to height: CGFloat, in storage: NSTextStorage) {
        let paragraph = storage.mutableString.lineRange(for: NSRange(location: line.range.location, length: 0))
        guard paragraph.length > 0, NSMaxRange(paragraph) <= storage.length else { return }
        let current = storage.attribute(.paragraphStyle, at: line.range.location,
                                        effectiveRange: nil) as? NSParagraphStyle
        guard let style = (current ?? paragraphStyle(for: line.kind)).mutableCopy()
            as? NSMutableParagraphStyle else { return }
        guard height > style.minimumLineHeight else { return }
        style.minimumLineHeight = height
        storage.addAttribute(.paragraphStyle, value: style, range: paragraph)
    }

    /// 본문 글자 색을 지금 외관에서 푼 `#rrggbb`. 수식 글자 색이다.
    private func resolvedTextColorHex() -> String {
        var hex = isDarkAppearance ? "#ffffff" : "#000000"
        let appearance = NSAppearance(named: isDarkAppearance ? .darkAqua : .aqua)
        appearance?.performAsCurrentDrawingAppearance {
            guard let color = theme.text.usingColorSpace(.sRGB) else { return }
            hex = String(format: "#%02x%02x%02x",
                         Int((color.redComponent * 255).rounded()),
                         Int((color.greenComponent * 255).rounded()),
                         Int((color.blueComponent * 255).rounded()))
        }
        return hex
    }

    /// 앞의 스페이스·탭 뒤가 `![`인가. 줄 전체가 그림이려면 다듬은 내용이 `![`로 시작해야 한다.
    private func startsWithImageMarker(_ range: NSRange, in text: NSString) -> Bool {
        var index = range.location
        let end = NSMaxRange(range)
        while index < end, text.character(at: index) == 0x20 || text.character(at: index) == 0x09 {
            index += 1
        }
        return index + 1 < end && text.character(at: index) == 0x21 && text.character(at: index + 1) == 0x5B
    }

    /// 앞뒤 공백을 뺀 범위.
    private func trimmedRange(_ range: NSRange, in text: NSString) -> NSRange {
        var start = range.location
        var end = NSMaxRange(range)
        func isSpace(_ index: Int) -> Bool {
            let scalar = text.character(at: index)
            return scalar == 32 || scalar == 9
        }
        while start < end, isSpace(start) { start += 1 }
        while end > start, isSpace(end - 1) { end -= 1 }
        return NSRange(location: start, length: end - start)
    }

    /// 이어진 코드 줄을 블록으로 묶는다. **펜스 줄까지 넣는다** — 펜스는 마커라
    /// 폭 0으로 접히지만 줄 높이는 차지하므로, 배경에 넣으면 위아래 여백이 된다.
    private func codeBlocks(in lines: [LineToken]) -> [NSRange] {
        var blocks: [NSRange] = []
        var start: Int?
        var end = 0
        for line in lines {
            if line.kind == .codeFence || line.kind == .codeBody {
                if start == nil { start = line.range.location }
                end = NSMaxRange(line.range)
            } else if let begin = start {
                blocks.append(NSRange(location: begin, length: max(0, end - begin)))
                start = nil
            }
        }
        if let begin = start {
            blocks.append(NSRange(location: begin, length: max(0, end - begin)))
        }
        return blocks
    }

    // MARK: 긴 줄의 코드 블록 — 줄을 바꾸지 않고 가로로

    /// 펜스 블록들 — 여는 펜스 줄부터 닫는 펜스 줄까지(닫히지 않으면 문서 끝까지). `codeBlocks`(바탕)는 이어진 코드
    /// 줄을 하나로 묶지만 이것은 펜스 한 쌍마다다 — 붙은 두 블록은 따로 그림이 된다.
    static func fencedCodeBlocks(in lines: [LineToken]) -> [(range: NSRange, lines: Range<Int>)] {
        var blocks: [(range: NSRange, lines: Range<Int>)] = []
        var open: Int?
        func close(at end: Int) {
            guard let start = open else { return }
            let first = lines[start].range.location
            blocks.append((NSRange(location: first, length: NSMaxRange(lines[end].range) - first), start ..< end + 1))
            open = nil
        }
        for (index, line) in lines.enumerated() {
            switch line.kind {
            case .codeFence:
                if open == nil { open = index } else { close(at: index) }
            case .codeBody:
                continue
            default:
                if let start = open { close(at: max(start, index - 1)) }
            }
        }
        if open != nil { close(at: lines.count - 1) }
        return blocks
    }

    /// 글 칸보다 긴 줄이 있는 코드 블록을 **줄을 바꾸지 않은 그림**으로 바꾼다 — 문서를 고치지 않고(표 격자와 같은 길).
    ///
    /// 여는 펜스 줄이 그림의 높이를 갖고 나머지 줄은 높이 0으로 접힌다. 글자는 모두 숨는다. 그림은 글 칸보다 넓으므로
    /// 텍스트 뷰가 가로로 굴리는 보기에 담는다. 캐럿이 블록에 있거나 지금 찾은 곳이 블록에 있으면 원문(줄을 바꾼 글)으로
    /// 둔다 — 고치려면, 찾은 글자를 보려면 원문이 보여야 한다. 긴 줄이 없는 블록은 손대지 않는다(늘 글이다). 그림이 된
    /// 다이어그램 · 수식 블록도 손대지 않는다.
    ///
    /// 자리 목록은 문서 전체로 만들고 속성 쓰기만 `writeRange`로 좁힌다. 그림은 저장소의 속성이 아니라 블록의 글에서 새로
    /// 칠해 만든다 — 접어 둔 블록의 저장소 속성은 숨긴 글자뿐이다.
    private func placeWideCode(_ lines: [LineToken], in storage: NSTextStorage, text: NSString,
                               caretLine: Int?, search: SearchState, writeRange: NSRange) {
        let currentMatch = search.currentIndex.flatMap { search.ranges.indices.contains($0) ? search.ranges[$0] : nil }
        let diagrams = renderedBlocks.map(\.range)
        var placements = imagePlacements
        var renderings: [NSRange: CodeBlockRendering] = [:]
        var used: Set<String> = []
        let mono = theme.monoFont
        let advance = max(1, ("M" as NSString).size(withAttributes: [.font: mono]).width)
        let available = textColumnWidth - Double(Self.codeIndent)

        for block in fencedBlocks {
            guard !diagrams.contains(where: { NSIntersectionRange($0, block.range).length > 0 }) else { continue }
            let blockLines = lines[block.lines]
            let isOpen = caretLine.map { line in blockLines.contains { $0.lineNumber == line } } == true
                || currentMatch.map { NSIntersectionRange($0, block.range).length > 0
                    || NSLocationInRange($0.location, block.range) } == true
            guard !isOpen, let first = blockLines.first else { continue }

            let key = codeCacheKey(text.substring(with: block.range))
            used.insert(key)
            let rendering: CodeBlockRendering
            switch codeCache[key] {
            case .fits?:
                continue
            case let .wide(cached)?:
                rendering = cached
            case nil:
                guard Self.hasLongLine(blockLines, in: text, font: mono, advance: Double(advance), available: available)
                else {
                    codeCache[key] = .fits
                    continue
                }
                let built = codeText(for: blockLines, in: text)
                rendering = CodeBlockRendering(text: built.text, documentIndices: built.indices,
                                               documentEnd: NSMaxRange(block.range))
                codeCache[key] = .wide(rendering)
            }
            let bar = scrollBarSpace(forWidth: rendering.size.width)
            let height = rendering.size.height + bar
            placements.append(ImagePlacement(lineRange: first.range, size: rendering.size, image: rendering.image,
                                             alignsToColumn: true, scrollBarSpace: bar))
            renderings[first.range] = rendering

            guard NSIntersectionRange(block.range, writeRange).length > 0
                    || NSLocationInRange(block.range.location, writeRange)
                    || !Self.isFolded(header: first.range, rest: blockLines.dropFirst().map(\.range),
                                      height: height, in: storage) else { continue }
            for line in blockLines {
                if line.range.length > 0 {
                    hide(line.range, in: storage)
                    for key in [NSAttributedString.Key.kern, .underlineStyle, .strikethroughStyle, .backgroundColor] {
                        storage.removeAttribute(key, range: line.range)
                    }
                }
                let paragraph = text.lineRange(for: NSRange(location: line.range.location, length: 0))
                let style = NSMutableParagraphStyle()
                if line.lineNumber == first.lineNumber {
                    // 그림의 높이 그대로 — 그림 안에 줄 간격이 다 들어 있다. 넘치면 막대의 자리를 더한다.
                    style.minimumLineHeight = height
                    style.maximumLineHeight = height
                } else {
                    style.minimumLineHeight = 0
                    style.maximumLineHeight = 0.001
                }
                storage.addAttribute(.paragraphStyle, value: style, range: paragraph)
            }
        }
        // 지금 문서에 없는 블록의 판정은 버린다 — 고칠 때마다 옛 꼴이 쌓인다.
        codeCache = codeCache.filter { used.contains($0.key) }
        codeRenderings = renderings
        imagePlacements = placements.sorted { $0.lineRange.location < $1.lineRange.location }
    }

    /// 코드 줄의 들여쓰기(`paragraphStyle(for: .codeBody)`의 머리 들여쓰기).
    static let codeIndent: CGFloat = 10

    /// 블록에 글 칸보다 긴 줄이 있는가. 줄의 글자 수로 먼저 거른다 — 한 글자는 고정폭 한 칸의 두 배(한글)를 넘지 않고
    /// 탭은 여덟 칸이라, 그 어림으로도 칸 안이면 재지 않는다. 줄 끝의 공백은 재지 않는다(줄을 바꾸지 않고 매달린다).
    static func hasLongLine(_ lines: ArraySlice<LineToken>, in text: NSString, font: NSFont,
                            advance: Double, available: Double) -> Bool {
        for line in lines where line.kind == .codeBody && line.range.length > 0 {
            let tabs = Double(text.substring(with: line.range).filter { $0 == "\t" }.count)
            let bound = (Double(line.range.length) * 2 + tabs * 8) * advance
            guard bound > available else { continue }
            let content = text.substring(with: line.range)
            let trimmed = content.replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression)
            let width = (trimmed as NSString).size(withAttributes: [.font: font]).width
            if Double(width) > available + 0.5 { return true }
        }
        return false
    }

    /// 그림으로 그릴 블록의 글 — 편집기가 코드 줄을 칠하는 것과 같게(`apply`의 `.codeFence` · `.codeBody`, 구문 강조).
    /// 숨기는 표시(펜스의 백틱)는 뺀다. 글의 자리마다 문서의 자리를 함께 돌려준다.
    private func codeText(for lines: ArraySlice<LineToken>, in text: NSString) -> (text: NSAttributedString, indices: [Int]) {
        let result = NSMutableAttributedString()
        var indices: [Int] = []
        let fenceAttributes: [NSAttributedString.Key: Any] = [
            .font: theme.monoFont, .foregroundColor: theme.dim, .paragraphStyle: paragraphStyle(for: .codeFence),
        ]
        let bodyAttributes: [NSAttributedString.Key: Any] = [
            .font: theme.monoFont, .foregroundColor: theme.codeText, .paragraphStyle: paragraphStyle(for: .codeBody),
        ]
        // 구문 강조 — 본문 줄들을 한 덩이로(줄을 넘나드는 구문 때문에).
        var colors: [(range: NSRange, color: NSColor)] = []
        let body = lines.filter { $0.kind == .codeBody }
        if highlightsCode, let start = body.first, let end = body.last,
           let language = CodeLanguage.named(start.language) {
            let range = NSRange(location: start.range.location, length: NSMaxRange(end.range) - start.range.location)
            for span in CodeHighlighter.spans(in: text.substring(with: range), language: language) {
                colors.append((NSRange(location: range.location + span.range.location, length: span.range.length),
                               theme.codeColor(for: span.role)))
            }
        }
        var previous: (end: Int, attributes: [NSAttributedString.Key: Any])?
        for line in lines {
            if let previous {
                result.append(NSAttributedString(string: "\n", attributes: previous.attributes))
                indices.append(previous.end)
            }
            var visible = line.range
            if line.kind == .codeFence, let marker = line.markerRanges.first, marker.length > 0 {
                let start = min(NSMaxRange(marker), NSMaxRange(line.range))
                visible = NSRange(location: start, length: NSMaxRange(line.range) - start)
            }
            let attributes = line.kind == .codeFence ? fenceAttributes : bodyAttributes
            let start = result.length
            result.append(NSAttributedString(string: text.substring(with: visible), attributes: attributes))
            indices.append(contentsOf: visible.location ..< NSMaxRange(visible))
            if line.kind == .codeBody {
                for (range, color) in colors {
                    let overlap = NSIntersectionRange(range, visible)
                    guard overlap.length > 0 else { continue }
                    result.addAttribute(.foregroundColor, value: color,
                                        range: NSRange(location: start + overlap.location - visible.location,
                                                       length: overlap.length))
                }
            }
            previous = (NSMaxRange(line.range), attributes)
        }
        return (result, indices)
    }

    /// 코드 그림을 다시 쓸 수 있는지 가리는 열쇠 — 원문, 글 칸 폭, 글꼴, 줄 간격, 색 테마, 외관.
    private func codeCacheKey(_ source: String) -> String {
        "\(textColumnWidth)|\(theme.bodyPointSize)|\(theme.lineSpacingScale)|\(theme.codeFontFamily ?? "")|"
            + "\(theme.colorTheme.rawValue)|\(isDarkAppearance)|\(highlightsCode)\n" + source
    }

    // MARK: 표 열 맞추기

    /// 표의 칸을 **글자 간격으로** 늘려 막대가 같은 자리에 오게 한다.
    ///
    /// 왜 이렇게 하는가: 흔한 방법은 칸에 공백을 끼워 넣는 것인데, 그러면 저장할 때
    /// **원문이 달라진다.** 이 앱은 편집기이고 문서를 바이트 그대로 지키는 것이 전제다.
    /// `.kern`은 글자의 나아감만 늘리므로 글자를 하나도 더하지 않고 같은 효과를 낸다.
    ///
    /// 한계를 알고 쓴다: 캐럿이 있는 줄은 마커가 보이므로 그 줄의 칸이 열 너비보다
    /// 넓어질 수 있다. 그때는 늘리지 않고(음수 간격은 글자를 겹치게 한다) 그 줄만
    /// 오른쪽으로 밀린 채 둔다. 편집 중인 줄이 원문 그대로 보이는 것은 이 편집기의
    /// 일관된 성질이다.
    private func alignTables(_ lines: [LineToken], in storage: NSTextStorage,
                             text: NSString, writeRange: NSRange) {
        for table in MarkdownTable.blocks(in: text, lines: lines) {
            guard table.columnCount > 0 else { continue }
            let blockRange = tableRange(table)
            guard NSIntersectionRange(blockRange, writeRange).length > 0 else { continue }

            // 1. 열 너비 — 각 열에서 가장 넓은 칸을 따른다.
            //    너비는 **먼저 전부 재고** 나중에 간격을 준다. 재면서 주면 앞 칸에
            //    준 간격이 뒤 칸의 측정에 섞여 들어간다.
            //    재는 것은 칸의 글이 아니라 **막대와 막대 사이 전체**다(`slot`). 칸 둘레의
            //    공백은 행마다 다르다 — 구분 행은 흔히 `|:---|`로 공백 없이 쓰고 본문 행은
            //    `| 기능 |`로 쓴다. 글만 재서 맞추면 공백만큼(고정폭 두 칸, 약 17pt) 막대가
            //    어긋났다(실측: 구분 행의 막대가 70.7 / 122.7 / 165.9, 다른 행은 88.1 / 157.3 / 217.9).
            // 행이 글 칸보다 길면 맞추지 않는다 — 그 행은 줄이 바뀌어 막대가 다음 줄로 떨어지므로 맞출 수 없고, 맞추려고
            // 넣은 간격이 줄을 더 바꿔 원문이 더 어지러워졌다(받은 Notion 문서의 표에서 봄).
            if widensBlocks, table.rows.contains(where: {
                Double(visibleWidth(of: $0.range, in: storage)) > textColumnWidth
            }) {
                continue
            }
            var measured: [Int: [Int: CGFloat]] = [:]   // [줄번호: [열: 너비]]
            var widths = [CGFloat](repeating: 0, count: table.columnCount)
            for row in table.rows {
                var perColumn: [Int: CGFloat] = [:]
                for (column, cell) in row.cells.enumerated() where column < widths.count {
                    let value = visibleWidth(of: slot(of: cell, in: row), in: storage)
                    perColumn[column] = value
                    widths[column] = max(widths[column], value)
                }
                measured[row.lineNumber] = perColumn
            }

            // 2. 칸마다 부족한 만큼을 앞/뒤에 나눠 준다.
            for row in table.rows {
                for (column, cell) in row.cells.enumerated() where column < widths.count {
                    let own = measured[row.lineNumber]?[column] ?? 0
                    let pad = widths[column] - own
                    guard pad > 0.5 else { continue }

                    let (before, after): (CGFloat, CGFloat)
                    switch table.alignment(forColumn: column) {
                    case .right: (before, after) = (pad, 0)
                    case .center: (before, after) = (pad / 2, pad / 2)
                    case .left, .none: (before, after) = (0, pad)
                    }

                    // 뒤쪽 간격은 칸의 **마지막 글자**에 준다. 빈 칸은 줄 글자가
                    // 없으니 앞쪽 몫에 합쳐 앞의 막대가 떠안는다.
                    if after > 0, cell.length > 0 {
                        addKern(after, at: cell.location + cell.length - 1,
                                in: storage, text: text, writeRange: writeRange)
                    }
                    let leading = before + (cell.length == 0 ? after : 0)
                    if leading > 0, let separator = separator(before: cell, in: row) {
                        addKern(leading, at: separator.location,
                                in: storage, text: text, writeRange: writeRange)
                    }
                }
            }
        }
    }

    private func tableRange(_ table: MarkdownTable) -> NSRange {
        guard let first = table.rows.first, let last = table.rows.last else { return NSRange() }
        let start = first.range.location
        return NSRange(location: start, length: max(0, NSMaxRange(last.range) - start))
    }

    /// 칸 바로 앞의 막대. 없으면(맨 앞 막대가 없는 표) nil.
    private func separator(before cell: NSRange, in row: MarkdownTable.Row) -> NSRange? {
        row.separators.last { NSMaxRange($0) <= cell.location }
    }

    /// 칸이 차지하는 자리 — 앞 막대 바로 뒤부터 뒤 막대 바로 앞까지, 칸 둘레의 공백을 넣어서.
    /// 막대가 없는 쪽은 줄의 처음이나 끝까지다.
    private func slot(of cell: NSRange, in row: MarkdownTable.Row) -> NSRange {
        let start = separator(before: cell, in: row).map(NSMaxRange) ?? row.range.location
        let end = row.separators.first { $0.location >= NSMaxRange(cell) }?.location
            ?? NSMaxRange(row.range)
        return NSRange(location: start, length: max(0, end - start))
    }

    /// 화면에 **보이는** 너비.
    ///
    /// 글꼴을 가정하지 않는다. 전에는 본문 글꼴로 쟀는데 표는 고정폭으로 그려져서
    /// 측정과 그리기가 달랐고, 그래서 열이 어긋났다. 이제 저장소에 실제로 들어 있는
    /// 속성을 그대로 쓴 문자열을 만들어 잰다 — 고정폭이든 굵은꼴이든 맞는다.
    ///
    /// 숨긴 마커는 빼고 잰다. 자리를 차지하지 않으므로 넣으면 실제보다 넓게 나온다.
    /// 이미 준 글자 간격도 뺀다 — 넣으면 다시 칠할 때마다 간격이 쌓인다.
    private func visibleWidth(of cell: NSRange, in storage: NSTextStorage) -> CGFloat {
        guard cell.length > 0, NSMaxRange(cell) <= storage.length else { return 0 }
        let visible = NSMutableAttributedString()
        storage.enumerateAttributes(in: cell, options: []) { attributes, range, _ in
            guard attributes[.mdHiddenMarker] == nil else { return }
            let piece = NSMutableAttributedString(attributedString:
                storage.attributedSubstring(from: range))
            piece.removeAttribute(.kern, range: NSRange(location: 0, length: piece.length))
            visible.append(piece)
        }
        guard visible.length > 0 else { return 0 }
        return visible.size().width
    }

    private func addKern(_ amount: CGFloat, at location: Int, in storage: NSTextStorage,
                         text: NSString, writeRange: NSRange) {
        let range = NSRange(location: location, length: 1)
        guard NSMaxRange(range) <= text.length,
              NSIntersectionRange(range, writeRange).length > 0 else { return }
        storage.addAttribute(.kern, value: amount, range: range)
    }

    // MARK: 표를 격자로

    /// 캐럿이 없는 표를 격자 그림으로 바꾼다 — **문서를 고치지 않고**(`placeRenderedBlocks`와 같은 길).
    ///
    /// 머리 행이 격자의 높이를 갖고 나머지 행은 높이 0으로 접힌다. 글자는 모두 숨는다. 캐럿이 표 안에
    /// 있거나 지금 찾은 곳이 표 안이면 원문으로 둔다 — 고치려면, 찾은 글자를 보려면 원문이 보여야 한다.
    /// 자리 목록은 문서 전체로 만들고 속성 쓰기만 `writeRange`로 좁힌다(`placeImages`와 같은 이유).
    private func placeTables(_ lines: [LineToken], in storage: NSTextStorage, text: NSString,
                             caretLine: Int?, search: SearchState, writeRange: NSRange) {
        let currentMatch = search.currentIndex.flatMap { search.ranges.indices.contains($0) ? search.ranges[$0] : nil }
        var placements = imagePlacements
        var drawn: [DrawnTable] = []
        var used: Set<String> = []
        foldedTableRanges = []

        for table in MarkdownTable.blocks(in: text, lines: lines) {
            guard table.columnCount > 0, let first = table.rows.first else { continue }
            let block = tableRange(table)
            let isOpen = caretLine.map { line in table.rows.contains { $0.lineNumber == line } } == true
                || currentMatch.map { NSIntersectionRange($0, block).length > 0 || NSLocationInRange($0.location, block) } == true
            guard !isOpen else { continue }

            let source = text.substring(with: block)
            // `$`가 있는 표는 칸에 수식이 있을 수 있다. 격자가 캐시에서 그대로 나와도(그때는
            // `cellText`가 돌지 않는다) 그림이 도착하면 다시 지어야 하므로, 편집기가 다시 칠할 수
            // 있게 깃발은 여기서 세운다.
            if source.contains("$") { hasInlineMath = true }
            let key = tableCacheKey(source)
            used.insert(key)
            let entry: (grid: TableGrid, image: NSImage)
            if let cached = tableGridCache[key] {
                entry = cached
            } else {
                let grid = tableGrid(for: table, text: text)
                entry = (grid, grid.image(line: theme.tableLine, headerBackground: theme.tableHeaderBackground))
                tableGridCache[key] = entry
            }
            guard entry.grid.size.height > 0 else { continue }
            drawn.append(DrawnTable(headerLine: first.range, grid: entry.grid))
            foldedTableRanges.append(block)
            let bar = scrollBarSpace(forWidth: entry.grid.size.width)
            let height = entry.grid.size.height + 2 + bar
            placements.append(ImagePlacement(lineRange: first.range, size: entry.grid.size, image: entry.image,
                                             scrollBarSpace: bar))

            let writes = NSIntersectionRange(block, writeRange).length > 0 || NSLocationInRange(block.location, writeRange)
                || !Self.isFolded(header: first.range, rest: table.rows.dropFirst().map(\.range),
                                  height: height, in: storage)
            guard writes else { continue }
            for row in table.rows {
                if row.range.length > 0 {
                    hide(row.range, in: storage)
                    // 맞추기가 준 간격도 걷는다 — 숨긴 글자에 남으면 접힌 줄이 그만큼 넓어질 수 있다.
                    // 밑줄·배경도 걷는다. 폭 0인 글자에도 밑줄은 그려진다(실측: 칸의 링크 밑줄이 표 아래에
                    // 파란 점으로 남았다).
                    for key in [NSAttributedString.Key.kern, .underlineStyle, .strikethroughStyle, .backgroundColor] {
                        storage.removeAttribute(key, range: row.range)
                    }
                }
                // 줄바꿈까지 덮는다. 줄바꿈은 숨기지 않는다 — 숨기면 줄이 끊기지 않아 다음 행이 붙는다.
                let paragraph = text.lineRange(for: NSRange(location: row.range.location, length: 0))
                let style = NSMutableParagraphStyle()
                if row.lineNumber == first.lineNumber {
                    style.paragraphSpacing = theme.paragraphSpacing
                    style.minimumLineHeight = height
                    style.maximumLineHeight = height
                } else {
                    // 접는다. 0은 "제한 없음"이라 아주 작은 값을 준다.
                    style.minimumLineHeight = 0
                    style.maximumLineHeight = 0.001
                }
                storage.addAttribute(.paragraphStyle, value: style, range: paragraph)
            }
        }
        // 지금 문서에 없는 표의 격자는 버린다 — 고칠 때마다 옛 꼴이 쌓인다.
        tableGridCache = tableGridCache.filter { used.contains($0.key) }
        drawnTables = drawn
        imagePlacements = placements.sorted { $0.lineRange.location < $1.lineRange.location }
    }

    /// 격자를 다시 쓸 수 있는지 가리는 열쇠 — 원문, 글 넓이, 넓힌 자리, 글꼴, 줄 간격, 색 테마(칸의 글자 색과 선
    /// 색이 격자에 들어 있다), 내보내는 중인가(그때는 기본 색이다).
    private func tableCacheKey(_ source: String) -> String {
        // `$`가 있는 표는 칸에 수식을 **그림으로** 품을 수 있다(`cellText`). 수식이 새로 도착하면 원문은
        // 그대로여서 원문만으로는 "수식이 아직 글이던 격자"와 가를 수 없으므로, 그린 판을 열쇠에 넣는다.
        let math = source.contains("$")
            ? "|m\(renderedBlockImages?.renderGeneration ?? 0)|\(isDarkAppearance)" : ""
        return "\(contentWidth)|\(wideArea)|\(theme.bodyPointSize)|\(theme.lineSpacingScale)|\(theme.bodyFontFamily ?? "")|"
            + "\(theme.codeFontFamily ?? "")|\(appliesSyntheticSlant)|\(theme.colorTheme.rawValue)|"
            + "\(theme.isForOutput)|\(widensBlocks)\(math)\n" + source
    }

    /// 표 하나의 격자. 구분 행은 빼고, 칸의 인라인 마크업은 본문처럼 그린다(마커는 뺀다).
    func tableGrid(for table: MarkdownTable, text: NSString) -> TableGrid {
        var rows: [TableGrid.Row] = []
        for row in table.rows where row.kind != .delimiter {
            let isHeader = row.kind == .header
            let cells = (0 ..< table.columnCount).map { column -> NSAttributedString in
                guard column < row.cells.count, row.cells[column].length > 0 else { return NSAttributedString() }
                return cellText(text.substring(with: row.cells[column]), header: isHeader,
                                alignment: table.alignment(forColumn: column))
            }
            rows.append(TableGrid.Row(cells: cells, isHeader: isHeader))
        }
        let font = theme.bodyFont
        let lineHeight = ceil(font.ascender - font.descender + font.leading)
        // 넓게 굴릴 때는 열이 본문 여섯 글자 폭(+ 가장 긴 낱말)보다 좁아지지 않는다 — 넘치는 표는 가로로 굴린다.
        let readable = widensBlocks ? theme.bodyPointSize * 6 : nil
        let grid = TableGrid(rows: rows, columnCount: table.columnCount, lineHeight: lineHeight,
                             maxWidth: CGFloat(contentWidth), minimumColumnWidth: theme.bodyPointSize * 4,
                             readableWidth: readable)
        // 글 칸에 들지 않는 표는 오른쪽 빈자리까지 열을 편다 — 넓은 창에서는 다 보이고, 그래도 넘치면 열이 덜 좁다. 글 칸에
        // 드는 표는 전과 같다(칸 안에서 줄을 바꿔 글 칸에 맞춘다).
        let wider = CGFloat(contentWidth + wideArea - textColumnWidth)
        guard readable != nil, grid.size.width > CGFloat(contentWidth) + 0.5, wider > CGFloat(contentWidth) + 0.5 else {
            return grid
        }
        return TableGrid(rows: rows, columnCount: table.columnCount, lineHeight: lineHeight, maxWidth: wider,
                         minimumColumnWidth: theme.bodyPointSize * 4, readableWidth: readable)
    }

    /// 칸 하나의 글. 칸 밖과 같은 인라인 칠하기(`styleInline`)를 거친 뒤 숨긴 마커를 뺀다.
    private func cellText(_ raw: String, header: Bool, alignment: MarkdownTable.Alignment) -> NSAttributedString {
        // `\|`는 칸을 나누지 않는 막대 글자다(`MarkdownTable.parseRow`) — 그려진 칸에는 막대로 보인다.
        let source = raw.replacingOccurrences(of: "\\|", with: "|") as NSString
        let style = NSMutableParagraphStyle()
        style.lineSpacing = theme.lineSpacing * 0.5
        switch alignment {
        case .center: style.alignment = .center
        case .right: style.alignment = .right
        case .left, .none: style.alignment = .natural
        }
        let cell = NSTextStorage(string: source as String, attributes: [
            .font: header ? theme.semiboldBodyFont : theme.bodyFont,
            .foregroundColor: theme.text,
            .paragraphStyle: style,
        ])
        styleInline(in: cell, text: source, content: NSRange(location: 0, length: source.length), onCaretLine: false)
        attachInlineMath(in: cell, source: source)
        // 칸 안의 `<br>`은 줄바꿈(사용자 — Windows판에 넣은 뒤 "macOS에도 <br> 줄바꿈 넣어줘"). 뒤에서부터 바꿔 앞의 자리가 밀리지 않게.
        // 바꾼 줄바꿈은 그 자리 글자의 속성을 이어받는다 — 숨긴 표식이 아니라 남는다.
        for tag in MarkdownTable.lineBreaks(in: source, range: NSRange(location: 0, length: source.length)).reversed() {
            cell.replaceCharacters(in: tag, with: "\n")
        }
        let visible = NSMutableAttributedString()
        cell.enumerateAttribute(.mdHiddenMarker, in: NSRange(location: 0, length: cell.length)) { value, range, _ in
            guard value == nil else { return }
            visible.append(cell.attributedSubstring(from: range))
        }
        return visible
    }

    /// 격자로 그릴 칸의 `$…$`를 **그림 첨부**로 바꾼다.
    ///
    /// 여기서는 첨부 글자를 써도 된다 — 이 글은 문서가 아니라 격자를 그리려고 새로 지은 것이고, 문서
    /// 바이트는 손대지 않는다. 글줄 안의 수식(`placeInlineMath`)이 투명한 글자와 `.kern`으로 자리를
    /// 만드는 것과 달리, 첨부는 기준선과 줄 높이를 텍스트 시스템이 맞춰 준다.
    ///
    /// 아직 그리는 중인 수식은 원문으로 둔다. 도착하면 격자를 다시 짓는다 — 열쇠에 그린 판이 들어 있다
    /// (`tableCacheKey`).
    private func attachInlineMath(in cell: NSTextStorage, source: NSString) {
        guard let renderer = renderedBlockImages, source.contains("$") else { return }
        let whole = NSRange(location: 0, length: source.length)
        let math = syntax.scanInline(in: source, range: whole, definitions: definitions)
            .filter { $0.kind == .math }
        guard !math.isEmpty else { return }
        hasInlineMath = true
        let textColor = resolvedTextColorHex()
        let fontFamily = resolvedFontFamily()

        // 뒤에서부터 바꿔 앞의 자리가 밀리지 않게 한다(`<br>`과 같다).
        for token in math.reversed() {
            let request = RenderRequest(kind: .math, source: source.substring(with: token.contentRange),
                                        isDark: isDarkAppearance, fontSize: Double(theme.bodyPointSize),
                                        textColor: textColor, fontFamily: fontFamily, isInline: true)
            switch renderer.image(for: request) {
            case let .ready(image):
                guard image.size.width > 0, image.size.height > 0 else { continue }
                let drop = renderer.baselineDrop(for: request)
                let attachment = NSTextAttachment()
                attachment.image = image
                // 첨부 상자의 y는 **기준선에서 재는 아래쪽 끝**이다 — 내려간 만큼 음수로 둔다.
                attachment.bounds = CGRect(x: 0, y: -drop, width: image.size.width, height: image.size.height)
                let piece = NSMutableAttributedString(attachment: attachment)
                let span = NSRange(location: 0, length: piece.length)
                // 칸의 문단 모양(맞춤·줄 간격)과 본문 글꼴을 물려받는다 — 첨부만 든 런이 맞춤을 잃지 않게.
                if let style = cell.attribute(.paragraphStyle, at: token.range.location,
                                              effectiveRange: nil) as? NSParagraphStyle {
                    piece.addAttribute(.paragraphStyle, value: style, range: span)
                }
                piece.addAttribute(.font, value: theme.bodyFont, range: span)
                cell.replaceCharacters(in: token.range, with: piece)
            case .pending:
                pendingInlineMathCount += 1
            case .failed:
                break
            }
        }
    }

    // MARK: Blocks

    /// 이어진 인용 줄들에 겹마다 막대 하나. 줄 판정만 보므로 문서 전체를 훑어도 싸다.
    static func quoteBars(in lines: [LineToken], alerts: [Int: GithubAlert]) -> [QuoteBar] {
        var bars: [QuoteBar] = []
        // 겹 → (첫 줄 시작, 끝 줄 끝, 알림)
        var open: [Int: (start: Int, end: Int, alert: GithubAlert?)] = [:]

        func close(deeperThan depth: Int) {
            for level in open.keys.sorted() where level > depth {
                if let run = open.removeValue(forKey: level) {
                    bars.append(QuoteBar(range: NSRange(location: run.start, length: run.end - run.start),
                                         level: level, alert: run.alert))
                }
            }
        }

        for (index, line) in lines.enumerated() {
            guard case let .quote(depth) = line.kind, depth > 0 else {
                close(deeperThan: 0)
                continue
            }
            close(deeperThan: depth)
            for level in 1 ... depth {
                if var run = open[level] {
                    run.end = NSMaxRange(line.range)
                    open[level] = run
                } else {
                    open[level] = (line.range.location, NSMaxRange(line.range), level == 1 ? alerts[index] : nil)
                }
            }
        }
        close(deeperThan: 0)
        return bars.sorted { ($0.range.location, $0.level) < ($1.range.location, $1.level) }
    }

    private func apply(_ line: LineToken, in storage: NSTextStorage, text: NSString,
                       caretLine: Int?, alert: GithubAlert? = nil, quoteContinues: Bool = false) {
        guard line.range.length > 0 || line.kind == .blank else { return }
        let onCaretLine = caretLine == line.lineNumber
        var style = paragraphStyle(for: line.kind)
        if quoteContinues, let mutable = style.mutableCopy() as? NSMutableParagraphStyle {
            // 인용 덩이 안의 줄 사이는 줄 간격만 둔다 — 줄마다 문단 간격을 두면 이어진 인용이 낱줄로
            // 흩어져 보인다. 덩이 안의 문단은 빈 인용 줄(`>`)이 가른다.
            mutable.paragraphSpacing = 0
            style = mutable
        }
        if line.range.length > 0 {
            storage.addAttribute(.paragraphStyle, value: style, range: line.range)
        }

        switch line.kind {
        case let .heading(level):
            storage.addAttribute(.font, value: theme.headingFont(level: level), range: line.range)
            styleInline(in: storage, text: text, content: line.contentRange, onCaretLine: onCaretLine)

        case .quote:
            var titleRange: NSRange?
            if let alert {
                // 알림 상자. 글은 본문 색으로 읽히게 두고 **막대와 머리만** 종류 색으로
                // 칠한다 — 글 전체를 색칠하면 읽기 어려워진다.
                storage.addAttributes([.foregroundColor: theme.text], range: line.range)
                if Self.isAlertMarkerLine(line, in: text) {
                    storage.addAttributes([
                        .foregroundColor: theme.alertColor(for: alert),
                        .font: theme.semiboldBodyFont,
                    ], range: line.contentRange)
                    if drawsAlertTitles, !onCaretLine { titleRange = trimmedRange(line.contentRange, in: text) }
                }
            } else {
                storage.addAttributes([.foregroundColor: theme.quote], range: line.range)
            }

            styleInline(in: storage, text: text, content: line.contentRange, onCaretLine: onCaretLine)
            if let alert, let titleRange, titleRange.length > 0 {
                reserveAlertTitle(alert, over: titleRange, in: storage, text: text)
            }

        case let .listItem(_, checked):
            styleInline(in: storage, text: text, content: line.contentRange, onCaretLine: onCaretLine)
            // 체크박스는 표지의 두 번째 조각이다(`MarkdownSyntax`). 누를 수 있게 표시한다.
            if checked != nil, let box = Self.taskBoxRange(of: line), NSMaxRange(box) <= text.length {
                storage.addAttribute(.mdTaskBox, value: box.location, range: box)
            }

        case .codeFence:
            // 펜스 줄에 남아 보이는 것은 **언어 이름**이다(백틱은 마커로 숨는다).
            // 코드 본문과 같은 색으로 두면 코드의 첫 줄처럼 보이므로 흐린 라벨로 둔다.
            storage.addAttributes([
                .font: theme.monoFont,
                .foregroundColor: theme.dim,
            ], range: line.range)

        case .codeBody:
            // 배경은 여기서 칠하지 않는다. 글자마다 칠하면 글자가 있는 만큼만
            // 칠해져 오른쪽이 들쭉날쭉해진다. 블록 하나를 둥근 사각형 하나로
            // 그리는 일은 텍스트 뷰가 `codeBlockRanges`를 읽어서 한다.
            storage.addAttributes([
                .font: theme.monoFont,
                .foregroundColor: theme.codeText,
            ], range: line.range)

        case .setextUnderline:
            // 제목의 밑줄. 제목 글꼴로 그리면 숨겨도 그 줄만큼 큰 빈 자리가 남으므로
            // 본문 크기의 흐린 표시로 둔다(마커라서 캐럿이 없는 줄에서는 숨는다).
            storage.addAttributes([
                .font: theme.bodyFont,
                .foregroundColor: theme.dim,
            ], range: line.range)

        case .linkDefinition:
            // 줄 전체를 흐리게 깐 뒤 주소에만 링크 색을 준다. 주소 뒤의 제목
            // (`"제목"`)도 렌더러가 삼키는 metadata이므로 본문 색으로 두면 그 줄에서
            // 유일하게 평범한 글처럼 튄다 — 그렇다고 숨기지는 않는다(친 글자다).
            storage.addAttributes([
                .font: theme.bodyFont,
                .foregroundColor: theme.dim,
            ], range: line.range)
            // 라벨은 마커로 접히고 주소만 남는다. 주소에 링크 색과 대상을 주어
            // ⌘클릭으로 열 수 있게 한다 — 정의 줄이 바로 그 주소를 위한 줄이다.
            if line.contentRange.length > 0, NSMaxRange(line.contentRange) <= text.length {
                storage.addAttributes([
                    .foregroundColor: theme.link,
                    .underlineStyle: NSUnderlineStyle.single.rawValue,
                    .mdLinkTarget: text.substring(with: line.contentRange),
                ], range: line.contentRange)
            }

        case .footnoteDefinition:
            // `[^1]: 글` → 위첨자 `1`과 글. 괄호와 콜론은 마커로 접히고, 라벨 뒤에 글자 간격을
            // 조금 주어 글과 붙지 않게 한다(접힌 콜론 뒤 공백도 마커라 사라진다).
            styleInline(in: storage, text: text, content: line.contentRange, onCaretLine: onCaretLine)
            if let label = MarkdownSyntax.footnoteLabelRange(ofDefinition: line), NSMaxRange(label) <= text.length {
                var attributes = footnoteAttributes(at: label.location, in: storage)
                attributes[.mdFootnoteJump] = "reference:" + text.substring(with: label)
                storage.addAttributes(attributes, range: label)
                if !onCaretLine {
                    storage.addAttribute(.kern, value: theme.bodyPointSize * 0.4,
                                         range: NSRange(location: NSMaxRange(label) - 1, length: 1))
                }
            }

        case .thematicBreak:
            storage.addAttributes([.foregroundColor: theme.rule], range: line.range)

        case .tableRow, .tableDelimiter:
            // 고정폭을 바탕으로 깐다. 열 맞추기가 글자 간격으로 이뤄지므로 글꼴이
            // 꼭 고정폭이어야 하는 것은 아니지만, 격자는 고정폭이 읽기 쉽다.
            storage.addAttribute(.font, value: theme.monoFont, range: line.range)
            // 칸 안의 인라인 마크업도 그린다. 전에는 이 줄만 건너뛰어서 표 안의
            // `**굵게**`와 `` `코드` ``가 마커째 날 글자로 보였다.
            styleInline(in: storage, text: text, content: line.contentRange,
                        onCaretLine: onCaretLine)

        case .paragraph:
            styleInline(in: storage, text: text, content: line.contentRange, onCaretLine: onCaretLine)

        case .blank:
            break
        }

        // Markers: dimmed on the caret's line, hidden everywhere else.
        for marker in line.markerRanges where marker.length > 0 && NSMaxRange(marker) <= text.length {
            if case .codeFence = line.kind {
                storage.addAttribute(.foregroundColor, value: theme.dim, range: marker)
                if !onCaretLine { hide(marker, in: storage) }
                continue
            }
            if case .thematicBreak = line.kind { continue }
            if case .tableDelimiter = line.kind { continue }

            // 알림 상자의 `>`는 종류 색으로 칠한다(캐럿이 있는 줄에서 보인다) — 막대와 같은 색이다.
            storage.addAttribute(.foregroundColor,
                                 value: alert.map(theme.alertColor(for:)) ?? theme.dim,
                                 range: marker)
            // 목록의 글머리는 그려진 모양의 일부라 남긴다. 인용의 `>`는 숨기고 그 자리에 막대를
            // 그린다(`quoteBars`). 렌더러가 삼키는 마크업은 숨긴다.
            if !onCaretLine, shouldHideMarker(for: line.kind) {
                hide(marker, in: storage)
            }
        }

        // 상자로 그리는 체크박스는 글자를 투명하게 한다 — 숨기면(폭 0) 상자를 그릴 자리가 없다.
        if drawsTaskBoxes, !onCaretLine, let box = Self.taskBoxRange(of: line), NSMaxRange(box) <= text.length {
            storage.addAttribute(.foregroundColor, value: NSColor.clear, range: box)
            equalizeTaskBoxWidth(box, in: storage)
        }

        // 글머리와 구분선 — 그리는 쪽(`DecoratedTextView`)이 점과 선을 놓는다. 글자는 자리를 지키도록 투명하게.
        if drawsListMarks, !onCaretLine {
            switch line.kind {
            case let .listItem(ordered, _):
                if ordered {
                    if let number = Self.listNumberRange(of: line, in: text) {
                        storage.addAttribute(.foregroundColor, value: theme.text, range: number)
                    }
                } else if let bullet = Self.bulletRange(of: line), NSMaxRange(bullet) <= text.length {
                    storage.addAttribute(.foregroundColor, value: NSColor.clear, range: bullet)
                }
            case .thematicBreak where NSMaxRange(line.range) <= text.length:
                storage.addAttribute(.foregroundColor, value: NSColor.clear, range: line.range)
            default:
                break
            }
        }
    }

    // MARK: 목록의 글머리

    /// 번호 없는 목록 줄의 글머리 한 글자(`-` · `*` · `+`). 첫 마커는 들여쓰기와 글머리다(`MarkdownSyntax`).
    static func bulletRange(of line: LineToken) -> NSRange? {
        guard case .listItem(ordered: false, _) = line.kind, let marker = line.markerRanges.first,
              marker.length > 0 else { return nil }
        return NSRange(location: NSMaxRange(marker) - 1, length: 1)
    }

    /// 번호 목록 줄의 번호(`12.` · `3)`) — 첫 마커에서 앞의 들여쓰기를 뺀 것.
    static func listNumberRange(of line: LineToken, in text: NSString) -> NSRange? {
        guard case .listItem(ordered: true, _) = line.kind, let marker = line.markerRanges.first,
              NSMaxRange(marker) <= text.length else { return nil }
        var start = marker.location
        while start < NSMaxRange(marker), [0x20, 0x09].contains(text.character(at: start)) { start += 1 }
        return start < NSMaxRange(marker) ? NSRange(location: start, length: NSMaxRange(marker) - start) : nil
    }

    /// 줄 앞의 들여쓰기 폭(칸). 탭은 네 칸이다.
    private static func indentColumns(of line: LineToken, in text: NSString) -> Int {
        var columns = 0
        var index = line.range.location
        while index < NSMaxRange(line.range) {
            switch text.character(at: index) {
            case 0x20: columns += 1
            case 0x09: columns += 4 - columns % 4
            default: return columns
            }
            index += 1
        }
        return columns
    }

    /// 그릴 글머리 — 캐럿이 없는 번호 없는 목록 줄마다 하나, 그 목록의 겹과 함께. 체크박스 줄은 빠진다(상자만 그린다).
    ///
    /// 겹은 들여쓰기로 센다: 이어지는 목록 줄들의 들여쓰기를 쌓아 두고, 더 들어가면 한 겹 안, 같으면 같은 겹, 덜 들어가면
    /// 그만큼 나온다. 번호 목록도 겹을 센다 — 번호 목록 안의 목록은 둘째 겹이다(브라우저의 `ol ul`). 빈 줄과 들여 쓴 이음 줄은
    /// 목록을 끊지 않고, 들여쓰기 없는 다른 줄(문단 · 제목 · 펜스 등)이 끊는다.
    static func listBullets(in lines: [LineToken], caretLine: Int?, text: NSString) -> [ListBullet] {
        var bullets: [ListBullet] = []
        var indents: [Int] = []
        for line in lines {
            guard case let .listItem(ordered, checked) = line.kind else {
                if line.kind != .blank, indentColumns(of: line, in: text) == 0 { indents = [] }
                continue
            }
            let indent = indentColumns(of: line, in: text)
            while let last = indents.last, last > indent { indents.removeLast() }
            if indents.last != indent { indents.append(indent) }
            guard !ordered, checked == nil, line.lineNumber != caretLine,
                  let bullet = bulletRange(of: line), NSMaxRange(bullet) <= text.length else { continue }
            bullets.append(ListBullet(range: bullet, depth: indents.count))
        }
        return bullets
    }

    // MARK: 알림 머리

    /// 이 인용 줄의 내용이 알림 표식(`[!NOTE]`)인가.
    static func isAlertMarkerLine(_ line: LineToken, in text: NSString) -> Bool {
        guard line.contentRange.length > 0, NSMaxRange(line.contentRange) <= text.length else { return false }
        return GithubAlert.marker(inQuoteContent: text.substring(with: line.contentRange)) != nil
    }

    /// 그릴 알림 머리 — 알림 덩이의 표식 줄 가운데 캐럿이 없는 줄. 문서 전체로 만든다(그리는 쪽이 읽는다).
    static func alertTitles(in lines: [LineToken], alerts: [Int: GithubAlert], caretLine: Int?,
                            text: NSString) -> [AlertTitle] {
        lines.enumerated().compactMap { index, line in
            guard let alert = alerts[index], line.lineNumber != caretLine,
                  isAlertMarkerLine(line, in: text) else { return nil }
            var start = line.contentRange.location
            var end = NSMaxRange(line.contentRange)
            while start < end, [0x20, 0x09].contains(text.character(at: start)) { start += 1 }
            while end > start, [0x20, 0x09].contains(text.character(at: end - 1)) { end -= 1 }
            guard end > start else { return nil }
            return AlertTitle(range: NSRange(location: start, length: end - start), alert: alert)
        }
    }

    /// 표식 글자를 투명하게 하고 그 폭을 머리(아이콘 + 제목) 폭에 맞춘다. 그리기는 `DecoratedTextView`.
    private func reserveAlertTitle(_ alert: GithubAlert, over range: NSRange, in storage: NSTextStorage,
                                   text: NSString) {
        guard NSMaxRange(range) <= text.length else { return }
        storage.removeAttribute(.kern, range: range)
        storage.addAttribute(.foregroundColor, value: NSColor.clear, range: range)
        let font = storage.attribute(.font, at: range.location, effectiveRange: nil) as? NSFont ?? theme.semiboldBodyFont
        // 저장소의 속성 그대로 잰다(`visibleWidth`와 같은 이유) — 글꼴만으로 재면 놓인 폭과 어긋난다.
        let natural = storage.attributedSubstring(from: range).size().width
        let wanted = DecoratedTextView.alertTitleWidth(alert, font: font)
        // 모든 글자에 나눠 준다. 마지막 글자 하나에 몰면 줄일 때 그 글자의 폭(`]`는 5pt 안팎)보다 더 줄일 수 없어
        // 남는다(실측: `[!WARNING]`을 80pt로 맞추려다 82.7pt에서 멈췄다).
        storage.addAttribute(.kern, value: (wanted - natural) / CGFloat(range.length), range: range)
    }

    /// 체크박스 세 글자의 폭을 칸 안의 글자와 상관없이 같게 한다 — 가운데 글자 뒤에 글자 간격을 주어 `[x]`의 폭에 맞춘다
    /// (`[ ]`는 늘리고 `[X]`는 줄인다 — 글자가 투명해 줄여도 겹쳐 보이지 않는다).
    ///
    /// 왜(사용자 — "체크박스 체크된것 안된것 비교하면 간격이 안맞아"): 글자는 투명하지만 자리는 그대로라, `x`가 공백보다
    /// 넓은 만큼(시스템 글꼴 15pt에서 `[ ]` 15.0pt · `[x]` 18.6pt · `[X]` 20.9pt) 한 일의 상자 뒤 글이 오른쪽으로 밀렸고,
    /// 상자도 세 글자의 가운데에 놓이므로 그 절반만큼 어긋났다(`DecoratedTextView.taskBoxFrame`). `[x]`에 맞추는 것은 가장 흔한 꼴이고,
    /// `[X]`(20.9pt)에 맞추면 빈 칸 뒤가 6pt나 벌어지기 때문이다. 캐럿이 있는 줄은 원문이라 맞추지 않는다.
    private func equalizeTaskBoxWidth(_ box: NSRange, in storage: NSTextStorage) {
        guard box.length == 3, NSMaxRange(box) <= storage.length else { return }
        let font = storage.attribute(.font, at: box.location, effectiveRange: nil) as? NSFont ?? theme.bodyFont
        func width(_ glyphs: String) -> CGFloat { (glyphs as NSString).size(withAttributes: [.font: font]).width }
        let pad = width("[x]") - width((storage.string as NSString).substring(with: box))
        storage.removeAttribute(.kern, range: box)
        guard abs(pad) > 0.01 else { return }
        storage.addAttribute(.kern, value: pad, range: NSRange(location: box.location + 1, length: 1))
    }

    /// 체크박스 줄의 `[ ]` 범위. 줄 판정의 두 번째 마커다(`MarkdownSyntax`).
    static func taskBoxRange(of line: LineToken) -> NSRange? {
        guard case .listItem(_, .some) = line.kind, line.markerRanges.count > 1 else { return nil }
        let box = line.markerRanges[1]
        return box.length == 3 ? box : nil
    }

    /// 캐럿이 없는 줄의 체크박스들. 캐럿이 있는 줄은 원문(`[ ]`)으로 둔다 — 다른 마커와 같다.
    static func taskBoxes(in lines: [LineToken], caretLine: Int?) -> [TaskBox] {
        lines.compactMap { line in
            guard line.lineNumber != caretLine, let box = taskBoxRange(of: line),
                  case let .listItem(_, checked?) = line.kind else { return nil }
            return TaskBox(range: box, checked: checked)
        }
    }

    private func shouldHideMarker(for kind: BlockKind) -> Bool {
        switch kind {
        case .heading, .codeFence, .setextUnderline: return true
        // `>`는 막대로 그린다(`quoteBars`).
        case .quote: return true
        // 정의 줄의 라벨(`[참조]: `)은 렌더러가 삼키는 markup이라 접는다. 주소는
        // 마커가 아니므로 남는다 — 줄 전체가 사라지면 사용자가 친 글자가 없어진다.
        case .linkDefinition: return true
        // 각주 정의의 `[^`와 `]: `. 라벨과 글은 마커가 아니라 남는다.
        case .footnoteDefinition: return true
        case .listItem, .thematicBreak, .tableRow, .tableDelimiter,
             .codeBody, .paragraph, .blank: return false
        }
    }

    // MARK: Inlines

    private func styleInline(in storage: NSTextStorage, text: NSString,
                             content: NSRange, onCaretLine: Bool) {
        guard content.location != NSNotFound, content.length > 0,
              NSMaxRange(content) <= text.length else { return }

        for token in syntax.scanInline(in: text, range: content, definitions: definitions) {
            let existing = storage.attribute(.font, at: token.range.location,
                                             effectiveRange: nil) as? NSFont ?? theme.bodyFont

            switch token.kind {
            case .strong:
                storage.addAttribute(.font, value: bold(existing), range: token.contentRange)
            case .emphasis:
                let slanted = italic(existing)
                storage.addAttribute(.font, value: slanted, range: token.contentRange)
                // 한글·일본어·중국어에는 기울임꼴이 없어 글꼴을 바꿔도 그림이 한 픽셀도
                // 달라지지 않는다(실측). 그 글자에만 강제 기울임을 더한다 — 모든 글자에
                // 주면 진짜 기울임꼴을 받는 영문이 두 번 기울어 지나치게 눕는다.
                // 글꼴 자체에 기울임꼴이 없으면(Pretendard) 영문도 강제로 기울인다.
                let hasItalic = NSFontManager.shared.traits(of: slanted).contains(.italicFontMask)
                for slantRange in SyntheticSlant.ranges(in: text, range: token.contentRange,
                                                        fontHasItalic: hasItalic,
                                                        cjk: appliesSyntheticSlant) {
                    storage.addAttribute(.obliqueness,
                                         value: SyntheticSlant.obliqueness,
                                         range: slantRange)
                }
            case .strikethrough:
                storage.addAttribute(.strikethroughStyle,
                                     value: NSUnderlineStyle.single.rawValue, range: token.contentRange)
            case .code:
                storage.addAttributes([
                    .font: theme.monoFont,
                    .backgroundColor: theme.codeBackground,
                ], range: token.contentRange)
            case let .link(url), let .image(url), let .autolink(url):
                storage.addAttributes([
                    .foregroundColor: theme.link,
                    .underlineStyle: NSUnderlineStyle.single.rawValue,
                    .mdLinkTarget: url,
                ], range: token.contentRange)
            case let .footnoteReference(label):
                var attributes = footnoteAttributes(at: token.contentRange.location, in: storage)
                attributes[.mdFootnoteJump] = "definition:" + label
                storage.addAttributes(attributes, range: token.contentRange)
            case .math:
                // 원문으로 보일 때의 모양 — 고정폭, 코드 색. `$$` 블록의 원문과 같은 결이다
                // (`showAsCode`): `x_1`의 `_`가 기울임 표시로 숨지 않고, 고칠 수식이 글과 섞이지 않는다.
                // 그림이 도착하면 이 자리가 통째로 투명해진다(`placeInlineMath`).
                storage.addAttributes([
                    .font: theme.monoFont,
                    .foregroundColor: theme.codeText,
                ], range: token.range)
            }

            for marker in token.markerRanges where marker.length > 0 {
                storage.addAttribute(.foregroundColor, value: theme.dim, range: marker)
                // 수식의 `$`는 접지 않는다. 그리지 못한 수식은 원문이 **그대로** 읽혀야 하고(블록
                // 수식의 실패와 같은 결), 보이는 대로 복사도 `$x^2$`를 낸다(`MarkdownVisibleText`).
                if !onCaretLine, token.kind != .math { hide(marker, in: storage) }
            }
        }
    }

    /// 각주 라벨의 모양 — 그 자리 글꼴의 작은 위첨자, 링크 색. 제목 안의 각주는 제목 크기를 따른다.
    private func footnoteAttributes(at location: Int, in storage: NSTextStorage) -> [NSAttributedString.Key: Any] {
        let base = storage.attribute(.font, at: location, effectiveRange: nil) as? NSFont ?? theme.bodyFont
        let size = base.pointSize * 0.72
        let font = NSFontManager.shared.convert(base, toSize: size)
        return [
            .font: font,
            .baselineOffset: base.pointSize * 0.36,
            .foregroundColor: theme.link,
        ]
    }

    private func hide(_ range: NSRange, in storage: NSTextStorage) {
        storage.addAttribute(.mdHiddenMarker, value: true, range: range)
    }

    /// 그림으로 바꿀 블록의 자리가 저장소에 이미 마련돼 있는가 — 머리 줄이 그림 높이를 갖고, 나머지 줄은 접혔고, 글자가
    /// 숨었다(`placeTables` · `placeWideCode`가 쓰는 꼴).
    ///
    /// 그림 목록은 문서 전체로 만들고 쓰기만 고친 둘레로 좁히므로, 둘레 밖에서 블록이 **새로** 그림이 되면 그림만 놓이고
    /// 자리는 없다 — 그림이 한 줄 높이에 눌려 원문 위에 겹쳐 그려진다(사용자가 본 것: 표의 글자가 여러 겹으로 포개짐).
    /// 둘레를 넓히는 규칙(`extendedOverPipeLines`)이 아는 길은 막지만, 펜스를 닫아 그 아래가 코드에서 풀리는 것처럼
    /// 멀리서 바뀌는 길도 있다. 그래서 그림을 놓을 때마다 자리를 보고, 없으면 둘레 밖이어도 쓴다. 블록마다 줄 수만큼
    /// 속성을 읽을 뿐이다.
    static func isFolded(header: NSRange, rest: [NSRange], height: CGFloat, in storage: NSTextStorage) -> Bool {
        func style(at location: Int) -> NSParagraphStyle? {
            guard location < storage.length else { return nil }
            return storage.attribute(.paragraphStyle, at: location, effectiveRange: nil) as? NSParagraphStyle
        }
        func isHidden(_ line: NSRange) -> Bool {
            line.length == 0 || (NSMaxRange(line) <= storage.length
                && storage.attribute(.mdHiddenMarker, at: line.location, effectiveRange: nil) != nil
                && storage.attribute(.mdHiddenMarker, at: NSMaxRange(line) - 1, effectiveRange: nil) != nil)
        }
        guard let top = style(at: header.location), abs(top.minimumLineHeight - height) < 0.01,
              abs(top.maximumLineHeight - height) < 0.01, isHidden(header) else { return false }
        for line in rest {
            guard let folded = style(at: line.location), folded.maximumLineHeight > 0, folded.maximumLineHeight < 1,
                  isHidden(line) else { return false }
        }
        return true
    }

    private func bold(_ font: NSFont) -> NSFont {
        NSFontManager.shared.convert(font, toHaveTrait: .boldFontMask)
    }

    private func italic(_ font: NSFont) -> NSFont {
        NSFontManager.shared.convert(font, toHaveTrait: .italicFontMask)
    }

    // MARK: Paragraph styles

    private func paragraphStyle(for kind: BlockKind) -> NSParagraphStyle {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = theme.lineSpacing
        style.paragraphSpacing = theme.paragraphSpacing

        switch kind {
        case .heading:
            style.paragraphSpacingBefore = theme.bodyPointSize * 0.9
            style.paragraphSpacing = theme.bodyPointSize * 0.3
        case let .quote(depth):
            // 겹마다 막대 하나만큼 들어간다(`quoteBars`).
            style.firstLineHeadIndent = Self.quoteIndent(depth: depth)
            style.headIndent = Self.quoteIndent(depth: depth)
        case .listItem:
            style.firstLineHeadIndent = 4
            style.headIndent = 22
            style.paragraphSpacing = theme.bodyPointSize * 0.18
        case .codeBody, .codeFence:
            style.lineSpacing = theme.lineSpacing * 0.5
            style.paragraphSpacing = 0
            style.firstLineHeadIndent = 10
            style.headIndent = 10
        default:
            break
        }
        return style
    }
}
