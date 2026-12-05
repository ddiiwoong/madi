import AppKit

@MainActor
public protocol MarkdownEditorDelegate: AnyObject {
    func markdownEditorDidChangeText(_ editor: MarkdownEditorView)
    func markdownEditor(_ editor: MarkdownEditorView, didClickLink url: String)
}

/// The editor. One `NSTextStorage` holds markdown source; the styler draws it
/// as a formatted document and the layout manager drops the glyphs of syntax
/// markers that are not on the caret's line. So the rendered view IS the
/// editable view — there is no separate preview to switch to.
@MainActor
public final class MarkdownEditorView: NSView {

    public weak var editorDelegate: MarkdownEditorDelegate?

    /// 우클릭 메뉴에 더할 항목 — 창이 **자기 편집기에만** 단다(선택한 글 번역). 나란히 보기의 번역본 칸에는
    /// 달지 않는다: 창의 번역은 원문 편집기의 선택을 읽으므로, 번역본 칸에서 고르면 엉뚱한 글이 번역된다.
    /// 메뉴를 열 때마다 묻는다(`contextMenu(at:)`).
    public var contextMenuExtras: ((MarkdownEditorView) -> [NSMenuItem])?

    /// 우클릭 메뉴의 '링크 주소 복사'가 쓰는 대지. 테스트가 바꾼다 — 사용자의 대지를 덮지 않게.
    var linkPasteboard: NSPasteboard = .general

    /// 글을 고르면 그 위에 뜨는 서식 막대(`FormatBarView`). 처음 고를 때 만든다.
    private(set) var formatBar: FormatBarView?
    /// 고르기가 멈춘 뒤에 띄운다 — 끄는 동안 막대가 따라다니며 깜빡이지 않게.
    private var formatBarWork: DispatchWorkItem?
    /// 막대를 띄우기까지 기다리는 시간. 테스트가 0으로 둔다.
    var formatBarDelay: TimeInterval = 0.18

    /// 마우스가 코드 블록 위에 있으면 그 블록의 오른쪽 위에 뜨는 `복사` 단추(`CodeCopyButtonView`). 처음 쓸 때 만든다.
    private(set) var codeCopyButton: CodeCopyButtonView?
    /// 복사 단추가 쓰는 대지. 테스트가 바꾼다 — 사용자의 대지를 덮지 않게.
    var codePasteboard: NSPasteboard = .general

    /// 저장하지 않은 문서에 붙여 넣은 그림을 잠시 두는 폴더. 문서 창이 정한다 — nil이면(나란히 보기의 번역본 등) 저장하지
    /// 않은 문서에는 그림을 넣지 않고 먼저 저장하라고 알린다.
    var imageStagingFolder: URL?

    /// 저장하지 않은 문서에 넣어 둔 그림을 막 저장한 문서 옆으로 옮기고 링크를 고친다 — 실행 취소 한 번(`그림 옮기기`).
    /// 옮긴 것이 있으면 true.
    @discardableResult
    func adoptStagedImages() -> Bool {
        guard let documentURL, let imageStagingFolder else { return false }
        do {
            guard let edit = try ImageImporter.adoptionEdit(in: storage.string as NSString, lines: currentLines(),
                                                            stagingRoot: imageStagingFolder, document: documentURL)
            else { return false }
            let selection = textView.selectedRange()
            let origin = clipView.bounds.origin
            guard perform(edit, actionName: String(localized: "그림 옮기기")) else { return false }
            // 읽던 자리도 그대로 — `perform`은 고친 곳을 보이게 굴린다.
            clipView.scroll(to: origin)
            scrollView.reflectScrolledClipView(clipView)
            // 캐럿은 그대로 — 저장했을 뿐인데 캐럿이 뛰면 안 된다. 글이 짧아진 만큼 뒤쪽이면 당긴다.
            let shift = (edit.replacement as NSString).length - edit.range.length
            let location = selection.location >= NSMaxRange(edit.range) ? selection.location + shift
                : min(selection.location, edit.range.location)
            textView.setSelectedRange(NSRange(location: max(0, min(location, storage.length)), length: 0))
            AppLog.info(String(localized: "저장하지 않았을 때 넣은 그림을 문서 옆으로 옮겼습니다"),
                        detail: ImageAttachment.assetsFolder(for: documentURL).path)
            return true
        } catch {
            AppLog.error(String(localized: "그림을 문서 옆으로 옮기지 못했습니다"), detail: error.localizedDescription)
            return false
        }
    }
    /// 펜스 블록들 — 글이 바뀔 때만 다시 센다(`blockRevision`).
    private var codeCopyBlocksCache: (revision: Int, blocks: [CodeBlockCopy.Block])?
    /// 마지막으로 본 마우스 자리(텍스트 뷰 좌표). 굴리거나 다시 칠하면 그 자리로 다시 잰다 — 마우스가 그대로 있어도
    /// 그 아래의 블록이 바뀐다.
    private var codeCopyPoint: NSPoint?

    /// 이 편집기만의 실행 취소 관리자. nil이면 창의 것을 쓴다. 한 창에 문서가 둘일 때(나란히
    /// 보기의 번역본) 쓴다 — 창의 것을 함께 쓰면 번역본을 고칠 때 원문이 '편집됨'이 된다.
    public var undoManagerOverride: UndoManager?

    public let textView: MarkdownTextView
    private let scrollView = NSScrollView()
    /// 속성을 미루지 않고 고치는 저장소(`EagerTextStorage` — 큰 문서 앞쪽의 타이핑 비용).
    private let storage = EagerTextStorage()
    private let layout = NSLayoutManager()
    private let container: NSTextContainer
    private let styler = MarkdownStyler()
    private let imageStore = InlineImageStore()
    /// 편집기와 스타일러가 **같은 테마를 봐야 한다.** 둘은 각자 인스턴스를 들고
    /// 있어서 기본값이 같을 때는 들키지 않지만, 한쪽만 바꾸면 글자 크기가 반쪽만
    /// 적용된다. 그래서 여기서 바뀔 때마다 스타일러에도 넘긴다.
    private var theme = MarkdownTheme() {
        didSet { styler.theme = theme }
    }

    private var searchState = MarkdownStyler.SearchState()
    private var currentQuery = ""
    private var lastCaretLine: Int?
    /// 글자 편집 중에 온 선택 변경 — 떠난 줄을 들고 편집이 끝나기를 기다린다(`textViewDidChangeSelection`).
    private struct PendingCaretTransition { let caret: Int?; let block: Int? }
    private var pendingCaretTransition: PendingCaretTransition?
    private var lastBlockLine: Int?
    /// 고른 것의 움직이는 끝(`updateSelectionHead`).
    private var selectionHead: Int?
    private var lastSelection: NSRange?
    private var isStyling = false
    private var pendingRestyle = false
    /// 바깥에서 끝에 붙은 줄을 알리는 단추와, 아직 보지 않은 줄 수.
    let newLinesButton = PillButton()
    private(set) var unseenNewLines = 0

    public override init(frame frameRect: NSRect) {
        // An explicit TextKit 1 stack: glyph-level hiding is only reachable
        // through NSLayoutManager, and a plain NSTextView would come up on
        // TextKit 2 where this delegate callback does not exist.
        container = NSTextContainer(size: NSSize(width: frameRect.width,
                                                 height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)
        storage.addLayoutManager(layout)
        textView = MarkdownTextView(frame: frameRect, textContainer: container)
        super.init(frame: frameRect)
        configure()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not supported") }

    private func configure() {
        layout.delegate = self
        storage.delegate = self
        // 고친 자리 근처만 다시 놓는다.
        //
        // 왜(실측, 22만 자 문서, 문서 처음에서 한 글자): 이어 놓기(기본값)에서는 한 글자가
        // 그 **뒤의 레이아웃 전부**를 무효로 만들었다(첫 미배치 글자 227,846 → 71). 텍스트
        // 뷰의 높이가 그 자리까지로 줄어 보이는 화면 전체를 다시 그렸고(16.9ms), 뒤 레이아웃이
        // 문서 끝까지 다시 돌았다. 끊어 놓기에서는 고친 줄만 다시 그린다(0.6ms).
        //
        // 대가: 아직 놓지 않은 구간의 높이는 어림이라 굴리는 동안 스크롤 막대가 조금씩 변할
        // 수 있다. 블록 좌표(나란히 보기)는 `ensureLayout`으로 끝까지 놓은 뒤에 재므로
        // 영향이 없다.
        layout.allowsNonContiguousLayout = true
        styler.theme = theme
        styler.imageStore = imageStore
        styler.drawsTaskBoxes = true
        styler.drawsListMarks = true
        styler.drawsTables = true
        styler.drawsAlertTitles = true
        // 긴 줄의 코드 블록 · 넓은 표는 줄을 바꾸지 않고 가로로 굴린다(`WidePlacementView`).
        styler.scrollsWideBlocks = true
        // 원격 그림은 나중에 도착한다. 도착하면 자리를 잡아야 하므로 다시 칠한다.
        imageStore.onRemoteImageLoaded = { [weak self] in self?.restyleAll() }
        useDiagramRenderer(DiagramRenderer.shared)

        textView.isEditable = true
        textView.isRichText = false
        textView.allowsUndo = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticTextReplacementEnabled = false
        textView.isAutomaticSpellingCorrectionEnabled = false
        textView.isContinuousSpellCheckingEnabled = false
        textView.isGrammarCheckingEnabled = false
        textView.usesFindBar = false
        textView.importsGraphics = false
        textView.setInsets(theme.textInsets, topAccessory: 0)
        applyColors()
        textView.minSize = NSSize(width: 0, height: 0)
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude,
                                  height: CGFloat.greatestFiniteMagnitude)
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.delegate = self
        textView.linkTextAttributes = [:]
        textView.clickHandler = { [weak self] index, modifiers in
            self?.handleClick(at: index, modifiers: modifiers) ?? false
        }
        textView.drawingClickHandler = { [weak self] point, modifiers in
            self?.handleDrawingClick(at: point, modifiers: modifiers) ?? false
        }
        textView.wideClickHandler = { [weak self] placement, point, event in
            self?.handleWideClick(placement, at: point, modifiers: event.modifierFlags) ?? false
        }
        textView.onColumnWidthChange = { [weak self] in self?.textColumnDidChange() }
        textView.contextMenuProvider = { [weak self] point in
            self?.contextMenu(at: point)
        }
        textView.imageInsertHandler = { [weak self] pasteboard, range in
            self?.insertImages(from: pasteboard, replacing: range) ?? false
        }
        textView.richPasteHandler = { [weak self] pasteboard in
            self?.pasteRichText(from: pasteboard) ?? false
        }
        textView.visibleCopyHandler = { [weak self] pasteboard in
            self?.writeVisibleSelection(to: pasteboard) ?? false
        }
        textView.updateDragTypeRegistration()

        scrollView.documentView = textView
        scrollView.hasVerticalScroller = true
        scrollView.hasHorizontalScroller = false
        scrollView.autohidesScrollers = true
        scrollView.drawsBackground = true
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(scrollView)
        NSLayoutConstraint.activate([
            scrollView.leadingAnchor.constraint(equalTo: leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: trailingAnchor),
            scrollView.topAnchor.constraint(equalTo: topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: bottomAnchor),
        ])

        // 바깥에서 끝에 붙은 줄이 있는데 위를 읽고 있으면 — 누르면 끝으로 간다(`applyExternalEdit`).
        newLinesButton.target = self
        newLinesButton.action = #selector(showNewLines(_:))
        newLinesButton.isHidden = true
        newLinesButton.translatesAutoresizingMaskIntoConstraints = false
        addSubview(newLinesButton)
        NSLayoutConstraint.activate([
            newLinesButton.centerXAnchor.constraint(equalTo: centerXAnchor),
            newLinesButton.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -14),
        ])
        // 코드 블록의 복사 단추 — 마우스가 어디 있는지 따라간다. 굴리면 마우스 아래의 블록이 바뀐다. 앞에 있는 앱에서만
        // 따라간다(서식 막대처럼 편집하는 동안의 도구다). 뒤에 있는 창을 누르면 첫 클릭은 창을 앞으로 가져온다.
        textView.addTrackingArea(NSTrackingArea(
            rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeInActiveApp, .inVisibleRect],
            owner: self, userInfo: nil))
        clipView.postsBoundsChangedNotifications = true
        NotificationCenter.default.addObserver(self, selector: #selector(clipBoundsDidChange(_:)),
                                               name: NSView.boundsDidChangeNotification, object: clipView)
    }

    // MARK: Content

    public var markdown: String {
        get { storage.string }
        set {
            guard newValue != storage.string else { return }
            let selected = textView.selectedRange()
            let origin = clipView.bounds.origin
            storage.replaceCharacters(in: NSRange(location: 0, length: storage.length), with: newValue)
            let clamped = min(selected.location, storage.length)
            textView.setSelectedRange(NSRange(location: clamped, length: 0))
            // 굴린 자리를 돌린다. 글을 통째로 바꾸는 동안 AppKit이 캐럿을 새 글의 끝으로 옮기고 그 끝을 보이게 하려고
            // 굴린다 — 긴 문서를 열면 처음부터 104 · 176 · 262pt 밀려 문서 메타데이터 카드가 화면 위로 사라졌다(앱에서
            // 처음 봄, Notion 내보내기 100만 자). 캐럿과 함께 자리도 바꾸기 전으로 — 디스크에서 다시 읽은 글도 읽던
            // 자리에 남는다.
            // 새 글이 더 짧으면 끝에 맞춘다.
            clipView.scroll(to: clipView.constrainBoundsRect(NSRect(origin: origin, size: clipView.bounds.size)).origin)
            scrollView.reflectScrolledClipView(clipView)
            restyleAll()
            hideNewLines()
        }
    }

    // MARK: 바깥에서 바뀐 글

    /// 바깥(다른 앱, 로그를 쓰는 프로그램)에서 바뀐 글을 들인다 — 문서 전체가 아니라 `splice`의 자리만 갈아 끼우고 그 둘레만 다시
    /// 칠한다. 편집기의 편집이 아니라 실행 취소에 싣지 않고, 편집기 대리자에게도 알리지 않는다(문서가 '편집됨'이 되면 안 된다).
    ///
    /// - 캐럿과 고른 것은 같은 글자에 남는다(`TextSplice.adjusted`). 읽던 자리(굴린 자리)도 그대로다.
    /// - **맨 아래를 보고 있었으면 새 끝을 따라간다**(`tail -f`, 콘솔 앱). 위를 읽고 있었고 끝에 붙은 것이면 그 자리에 두고
    ///   `새 줄 N개 ↓` 단추를 띄운다 — 읽던 곳이 밀려 내려가지 않게.
    /// - `keepsUndo`가 false면 실행 취소 기록을 비운다. 가운데가 바뀌면 옛 기록의 자리가 틀린다. 끝에 붙은 것은 앞의 자리를 옮기지
    ///   않으므로 남겨도 된다.
    public func applyExternalEdit(_ splice: TextSplice, keepsUndo: Bool) {
        guard NSMaxRange(splice.range) <= storage.length else { return }
        let appendsAtEnd = splice.isAppend(toLength: storage.length)
        let following = isShowingEnd
        let selection = textView.selectedRange()
        let origin = clipView.bounds.origin
        storage.replaceCharacters(in: splice.range, with: splice.replacement)
        let length = storage.length
        let moved = splice.adjusted(selection)
        let location = min(moved.location, length)
        textView.setSelectedRange(NSRange(location: location, length: min(moved.length, length - location)))
        if !keepsUndo { textView.undoManager?.removeAllActions() }
        let start = min(splice.range.location, length)
        restyle(dirty: NSRange(location: start, length: min((splice.replacement as NSString).length, length - start)))
        if !searchState.ranges.isEmpty || !currentQuery.isEmpty { scheduleSearchRefresh() }
        if following {
            scrollToEnd()
            return
        }
        clipView.scroll(to: clipView.constrainBoundsRect(NSRect(origin: origin, size: clipView.bounds.size)).origin)
        scrollView.reflectScrolledClipView(clipView)
        if appendsAtEnd {
            unseenNewLines += max(1, splice.replacement.filter { $0 == "\n" || $0 == "\r\n" }.count)
            newLinesButton.title = String(localized: "새 줄 \(unseenNewLines)개 ↓")
            newLinesButton.isHidden = false
        }
    }

    /// 보이는 칸의 아래가 글의 끝(두 줄 안)에 닿아 있는가. 글이 칸보다 짧아도 참이다.
    public var isShowingEnd: Bool {
        let visible = clipView.documentVisibleRect
        return visible.maxY >= textView.frame.height - max(24, theme.bodyPointSize * 2)
    }

    /// 글의 끝으로 굴린다 — 아래 여백까지.
    public func scrollToEnd() {
        textView.scrollRangeToVisible(NSRange(location: storage.length, length: 0))
        let bottom = max(0, textView.frame.height - clipView.bounds.height)
        clipView.scroll(to: NSPoint(x: clipView.bounds.origin.x, y: bottom))
        scrollView.reflectScrolledClipView(clipView)
        hideNewLines()
    }

    @objc private func showNewLines(_ sender: Any?) {
        scrollToEnd()
    }

    private func hideNewLines() {
        unseenNewLines = 0
        newLinesButton.isHidden = true
    }

    public var outline: [OutlineEntry] {
        if isPlainText, isCodeView { return [] }
        return Outline.entries(lines: currentLines(), in: storage.string as NSString)
    }

    // MARK: Batching

    private var batchDepth = 0
    private var restyleAfterBatch = false

    /// 안에서 일어나는 전체 다시 칠하기를 **끝에서 한 번으로** 모은다.
    ///
    /// 왜(실측, 22만 자 문서): 문서를 열 때 글 넣기 · 문서 위치 · 설정 싣기가 각자 문서
    /// 전체를 칠해 0.3초짜리 패스가 세 번 돌았다. 셋은 서로의 결과를 쓰지 않는다 — 마지막
    /// 패스만 화면에 남는다.
    public func batchUpdates(_ body: () -> Void) {
        batchDepth += 1
        body()
        batchDepth -= 1
        if batchDepth == 0, restyleAfterBatch {
            restyleAfterBatch = false
            restyleAll()
        }
    }

    /// 전체 다시 칠하기가 몇 번 돌았는지. 테스트가 모으기를 확인하는 데 쓴다.
    private(set) var fullRestyleCount = 0

    // MARK: Lines

    /// 글의 줄 판정. **글이 바뀔 때까지 다시 훑지 않는다.**
    ///
    /// 왜(실측, 22만 자 문서): 줄 스캔 한 번이 12~30ms인데 글자 하나를 칠 때마다 세 번
    /// 돌았다 — 스타일 패스, 표 넓히기, 목차. 캐럿 줄은 그때마다 문서 처음부터 줄을 셌다.
    /// 이제 한 번 훑고 나머지는 이것을 나눠 쓴다.
    ///
    /// 열쇠는 `blockRevision`이고, 그것은 **저장소가** 글자가 바뀔 때마다 올린다
    /// (`textStorage(_:didProcessEditing:...)`). 텍스트 뷰의 `textDidChange`에서 올리면
    /// 저장소가 바뀐 뒤 그 알림이 오기 전까지 낡은 표를 읽는 구간이 생긴다 — 그 사이에
    /// 불리는 선택 변경 콜백이 낡은 표로 캐럿 줄을 찾으면 범위가 문서를 넘을 수 있다.
    /// 저장소에서 올리면 그런 구간이 없다.
    ///
    /// 글자 편집 하나가 오면 **고친 자리부터만** 다시 훑는다(`MarkdownSyntax.rescan`) — 옛
    /// 결과가 바로 앞 글의 것일 때. 아니면(처음, 여러 편집이 겹침) 다음에 읽을 때 전체를 훑는다.
    private var scanCache: (revision: Int, scan: MarkdownSyntax.LineScan)?

    /// 글 그대로. `storage`는 이 파일 안에서만 보이므로, 다른 파일의 확장(`MarkdownClipboard`)은 이것을 읽는다.
    var sourceText: NSString { storage.string as NSString }

    /// 지금 글의 링크 · 각주 정의 — 인라인 스캔에 함께 넘긴다.
    func linkDefinitions() -> LinkDefinitions {
        LinkDefinitions(scanning: sourceText, lines: currentLines())
    }

    func currentLines() -> [LineToken] {
        if let cache = scanCache, cache.revision == blockRevision { return cache.scan.lines }
        fullScanCount += 1
        let scan = MarkdownSyntax().scan(storage.string as NSString)
        scanCache = (blockRevision, scan)
        return scan.lines
    }

    /// 문서 전체를 훑은 횟수. 테스트가 "편집은 전체를 훑지 않는다"를 확인하는 데 쓴다.
    private(set) var fullScanCount = 0

    /// 글자 편집 하나를 받는다. 저장소 대리자가 그 자리에서 부른다.
    private func textDidEdit(range editedRange: NSRange, changeInLength delta: Int) {
        let previous = scanCache.flatMap { $0.revision == blockRevision ? $0.scan : nil }
        invalidateBlocks()
        guard let previous,
              let next = MarkdownSyntax().rescan(storage.string as NSString, after: previous,
                                                 editedRange: editedRange, changeInLength: delta)
        else { return }
        scanCache = (blockRevision, next)
    }

    /// 코드 보기 (⌘E) — toggles between the formatted document and the raw
    /// markdown. Same storage, different drawing.
    public var isCodeView: Bool {
        get { styler.codeView }
        set {
            guard styler.codeView != newValue else { return }
            keepingEnd {
                styler.codeView = newValue
                updateTextInsets()
                restyleAll()
            }
        }
    }

    /// 글 파일(`.txt` · `.log`)인가. 원본 보기에서 마크다운 표식을 흐리게 하지 않고(`MarkdownStyler.plainText`), 목차를 비운다 —
    /// 로그의 `# 주석` 줄은 제목이 아니다. 원본 보기를 끄면(마크다운으로 보기) 마크다운 문서처럼 목차도 낸다.
    public var isPlainText: Bool {
        get { styler.plainText }
        set {
            guard styler.plainText != newValue else { return }
            keepingEnd {
                styler.plainText = newValue
                updateTextInsets()
                restyleAll()
            }
        }
    }

    /// 따라 보기에서 끝을 보고 있었으면 `change` 뒤에도 끝에 둔다 — 글자 크기 · 보기 · 글 폭이 바뀌면 글의 길이가 바뀌어 끝이
    /// 밀려난다(재 보니 원본 보기를 끄자 끝을 벗어났다). 끝은 바꾸기 **전에** 잰다 — 여백을 바꾼 뒤에는 글이 아직 다시 놓이지 않아
    /// 높이가 어림이다.
    private func keepingEnd(_ change: () -> Void) {
        let keeps = isFollowing && isShowingEnd
        change()
        if keeps { scrollToEnd() }
    }

    /// 글을 창 폭에 맞추는가 — 글 파일을 쓴 그대로 볼 때(사용자 — "텍스트 로그 일때 사이즈 조정이 되도록"). 마크다운 문서는 읽기 좋은
    /// 폭(설정 ▸ 보기의 문서 폭, 보통은 본문 크기의 56배 — 15pt에서 840pt)에서 줄을 바꾸고 남는 자리를 양옆에 둔다. 로그는 줄이 길어
    /// 그 폭에서 감기면 넓은 창을 두고도 읽기 어렵다 — 창을 넓히면 줄도 길어져야 한다. 글 파일을 마크다운으로 볼 때는 문서처럼 둔다.
    var fitsTextToWindow: Bool { isPlainText && isCodeView }

    /// 따라 보기 — 고칠 수 없게 하고 글의 끝으로 간다(사용자 — "따라 보기 모드까지 만들어줘"). 끝을 보고 있는 동안은 바깥에서
    /// 붙는 줄을 따라 내려가고, 위로 굴려 읽는 동안은 그 자리에 두고 `새 줄 N개 ↓`를 띄운다(`applyExternalEdit` — 따라 보기가
    /// 아닐 때와 같다). 고칠 수 없으니 여기서 고친 것과 바깥 변경이 부딪치지 않고(띠가 뜨지 않는다), 로그를 잘못 건드려 자동
    /// 저장이 쓰는 일도 없다.
    ///
    /// 고칠 수 없게 하는 것은 텍스트 뷰의 `isEditable` 하나다. 서식 · 줄 편집 · 체크박스 · 표 칸은 모두 `perform`을 지나고 그것이
    /// `shouldChangeText`에 묻는데, 고칠 수 없는 텍스트 뷰는 거기서 거절한다. 그림 붙여넣기 · 끌어 놓기도 `isEditable`을 본다.
    /// 고르기와 복사는 된다.
    public var isFollowing = false {
        didSet {
            guard isFollowing != oldValue else { return }
            textView.isEditable = !isFollowing
            guard isFollowing else { return }
            hideFormatBar()
            scrollToEnd()
        }
    }

    /// The view to hand to `NSPrintOperation`. Printing the text view prints
    /// what is on screen, markers hidden and all, which is what "export this
    /// document" should produce.
    public var printableView: NSView { textView }

    /// 프린트·PDF처럼 **캐럿 없는 그림**을 낼 동안 켠다. 켜 있으면 캐럿이 있는 줄도 다른 줄처럼 마커를
    /// 숨긴다 — 안 그러면 내보낸 PDF에 캐럿이 있던 줄의 `#`·`**`가 찍힌다(실측: 캐럿을 제목에 두고
    /// 내보내면 `# 제목`).
    ///
    /// 내보내는 동안은 **흰 종이에 기본 색**이다 — 고른 테마(종이의 미색 바탕, 다크의 검은 바탕)를 그대로
    /// 찍으면 잉크를 쓰고, 어느 테마에서 내보냈는지에 따라 같은 문서가 다른 PDF가 된다. 그래서 테마를
    /// `기본`으로, 텍스트 뷰의 외관을 라이트로 둔다(시스템 의미색이 라이트로 풀린다). 끝나면 되돌린다.
    public var isRenderingForOutput = false {
        didSet {
            guard isRenderingForOutput != oldValue else { return }
            theme.isForOutput = isRenderingForOutput
            textView.appearance = isRenderingForOutput ? NSAppearance(named: .aqua) : nil
            applyColors()
            // 서식 막대와 복사 단추도 텍스트 뷰 안에 있다 — 내보내는 동안 거둔다.
            if isRenderingForOutput {
                hideFormatBar()
                hideCodeCopyButton()
            }
            // 머리(메타데이터 카드)는 내보내지 않는다 — 텍스트 뷰 안에 있어 숨기지 않으면 함께 찍힌다.
            if let headerView {
                if isRenderingForOutput {
                    headerWasHidden = headerView.isHidden
                    headerView.isHidden = true
                } else {
                    headerView.isHidden = headerWasHidden
                }
                updateTextInsets()
            }
            restyleAll()
        }
    }

    // MARK: Search

    @discardableResult
    public func applySearch(query: String) -> [NSRange] {
        currentQuery = query
        let text = storage.string as NSString
        searchState.ranges = DocumentSearch.matches(in: text, query: query)
        searchState.currentIndex = searchState.ranges.isEmpty ? nil : 0
        restyleAll()
        return searchState.ranges
    }

    public func clearSearch() {
        currentQuery = ""
        guard !searchState.ranges.isEmpty || searchState.currentIndex != nil else { return }
        searchState = MarkdownStyler.SearchState()
        restyleAll()
    }

    public var searchMatchCount: Int { searchState.ranges.count }
    public var currentSearchMatch: Int? { searchState.currentIndex }

    /// Step to the next or previous match and scroll it into view.
    public func stepSearch(forward: Bool) {
        guard !searchState.ranges.isEmpty else { return }
        let count = searchState.ranges.count
        let current = searchState.currentIndex ?? 0
        let next = ((current + (forward ? 1 : -1)) % count + count) % count
        searchState.currentIndex = next
        restyleAll()
        reveal(searchState.ranges[next])
    }

    public func reveal(_ range: NSRange) {
        guard NSMaxRange(range) <= storage.length else { return }
        textView.scrollRangeToVisible(range)
        textView.showFindIndicator(for: range)
    }

    /// 지금 찾기 질의. 창의 바꾸기 막대가 읽는다.
    public var searchQuery: String { currentQuery }

    // MARK: 바꾸기

    /// 바꿀 수 있는가. 고칠 수 없게 하는 것은 텍스트 뷰의 `isEditable` 하나이므로(따라 보기, 설정 창의 미리보기)
    /// 그것만 본다 — `isFollowing` 등을 따로 세면 새로 생기는 '고칠 수 없는' 길을 놓친다.
    public var canReplace: Bool { textView.isEditable }

    /// 지금 찾은 곳 하나를 바꾸고 **다음 찾은 곳으로** 간다. 실행 취소 한 번에 되돌아간다.
    ///
    /// 바꾸기 전에 그 범위가 아직 질의에 맞는지 본다(`DocumentReplace.stillMatches`) — 찾은 뒤 글이
    /// 바뀌었으면 범위가 낡아 엉뚱한 글자를 바꾼다.
    @discardableResult
    public func replaceCurrentMatch(with replacement: String) -> Bool {
        guard canReplace,
              let index = searchState.currentIndex,
              searchState.ranges.indices.contains(index) else { return false }
        let text = storage.string as NSString
        guard let edit = DocumentReplace.one(searchState.ranges[index], in: text, query: currentQuery,
                                             with: replacement),
              perform(edit, actionName: String(localized: "바꾸기")) else { return false }
        refreshSearchAfterReplace(caret: edit.selection.location)
        return true
    }

    /// 찾은 곳 **모두**를 바꾼다. 바꾼 곳의 수를 돌려준다.
    ///
    /// 편집 하나(`DocumentReplace.all`)로 넣으므로 실행 취소도 한 번이고, 다시 칠하기도 그 범위 한 번 +
    /// 찾기 표시 한 번이다 — 찾은 곳마다 따로 고치면 큰 문서에서 곳마다 다시 칠한다.
    @discardableResult
    public func replaceAllMatches(with replacement: String) -> Int {
        guard canReplace else { return 0 }
        let text = storage.string as NSString
        guard let outcome = DocumentReplace.all(in: text, query: currentQuery, with: replacement),
              perform(outcome.edit, actionName: String(localized: "모두 바꾸기")) else { return 0 }
        refreshSearchAfterReplace(caret: outcome.edit.selection.location)
        return outcome.count
    }

    /// 바꾼 뒤 찾기를 다시 센다 — 바꾼 글에서 캐럿 뒤의 일치가 '지금 찾은 곳'이 된다(없으면 처음으로 돈다).
    private func refreshSearchAfterReplace(caret: Int) {
        let text = storage.string as NSString
        searchState.ranges = DocumentSearch.matches(in: text, query: currentQuery)
        searchState.currentIndex = DocumentSearch.index(ofMatchAtOrAfter: caret, in: searchState.ranges)
        restyleAll()
        if let index = searchState.currentIndex, searchState.ranges.indices.contains(index) {
            reveal(searchState.ranges[index])
        }
    }

    public func moveCaret(to range: NSRange) {
        guard NSMaxRange(range) <= storage.length else { return }
        textView.setSelectedRange(NSRange(location: range.location, length: 0))
        textView.scrollRangeToVisible(range)
    }

    // MARK: Block coordinates (나란히 보기)

    /// 세로 스크롤 막대를 보일지. 설정 창의 미리보기처럼 글이 칸에 다 들어가는 곳은 끈다.
    public var showsVerticalScroller: Bool {
        get { scrollView.hasVerticalScroller }
        set { scrollView.hasVerticalScroller = newValue }
    }

    /// 스크롤이 일어나는 클립 뷰. 나란히 보기가 이것의 경계 변경을 듣는다.
    public var clipView: NSClipView { scrollView.contentView }

    /// 글이 바뀔 때마다 늘어난다. 블록 나누기와 짝짓기를 다시 해야 하는지 이것으로 안다.
    public private(set) var blockRevision = 0
    private var blockCache: (revision: Int, blocks: [Block], starts: [Int])?

    private func invalidateBlocks() {
        blockRevision &+= 1
        blockCache = nil
    }

    /// 이 편집기 글의 블록. `BlockParser`로 나눈 것이고 글이 바뀔 때까지 다시 나누지 않는다.
    public var blocks: [Block] { blockGeometry().blocks }

    /// 블록 나누기와 함께 **레이아웃을 끝까지** 돌린다.
    ///
    /// 왜(실측): TextKit 1은 레이아웃을 뒤에서 이어 가고, 그동안 텍스트 뷰의 높이는 아직
    /// 자라는 중이다. 막 연 창에서 높이를 읽으면 같은 문서가 잴 때마다 다른 높이로 나와
    /// 스크롤 맞추기가 어긋났다. 이미 끝났으면 `ensureLayout`은 아무 일도 하지 않는다.
    private func blockGeometry() -> (blocks: [Block], starts: [Int]) {
        layout.ensureLayout(for: container)
        if let cache = blockCache, cache.revision == blockRevision {
            return (cache.blocks, cache.starts)
        }
        let blocks = BlockParser().parseBlocks(storage.string)
        var starts: [Int] = []
        starts.reserveCapacity(blocks.count)
        var offset = 0
        for block in blocks {
            starts.append(offset)
            offset += (block.sourceSlice as NSString).length
        }
        blockCache = (blockRevision, blocks, starts)
        return (blocks, starts)
    }

    /// 블록 `index`의 위쪽 끝(텍스트 뷰 좌표). 첫 블록은 0, 끝(`index == count`)은 글 높이다 —
    /// 위아래 여백을 첫 블록과 마지막 블록에 넣어야 문서 처음과 끝이 서로 맞는다.
    private func blockTop(_ index: Int, starts: [Int]) -> CGFloat {
        if index <= 0 { return 0 }
        if index >= starts.count { return textView.frame.height }
        let character = starts[index]
        guard character < storage.length else { return textView.frame.height }
        let glyph = layout.glyphIndexForCharacter(at: character)
        let line = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
        return line.minY + textView.textContainerOrigin.y
    }

    /// 지금 보고 있는 자리를 블록 좌표로. `3.4`는 네 번째 블록의 40% 지점이다.
    ///
    /// 기준 줄은 **스크롤한 만큼 화면 아래로 내려간다** — 맨 위에서는 화면 위쪽 끝, 맨
    /// 아래에서는 화면 아래쪽 끝이다. 화면 위쪽 끝만 쓰면 한쪽이 바닥에 닿아도 다른 쪽은
    /// 바닥에 닿지 못한다(두 글의 높이가 다르므로). 이렇게 하면 처음은 처음끼리, 끝은
    /// 끝끼리 맞고 그 사이는 끊김 없이 이어진다.
    public func scrollReferencePosition() -> Double {
        let geometry = blockGeometry()
        let count = geometry.starts.count
        guard count > 0 else { return 0 }
        let documentHeight = textView.frame.height
        let visible = clipView.bounds.height
        let maxOrigin = max(0, documentHeight - visible)
        guard maxOrigin > 0, documentHeight > 0 else { return 0 }
        let origin = min(max(clipView.bounds.origin.y, 0), maxOrigin)
        let reference = origin * documentHeight / maxOrigin

        // reference 이하에서 시작하는 마지막 블록을 이분 탐색으로 찾는다 — 블록마다
        // 레이아웃을 묻지 않는다(큰 문서에서 블록이 수천 개다).
        var lo = 0, hi = count - 1
        while lo < hi {
            let mid = (lo + hi + 1) / 2
            if blockTop(mid, starts: geometry.starts) <= reference { lo = mid } else { hi = mid - 1 }
        }
        let top = blockTop(lo, starts: geometry.starts)
        let bottom = blockTop(lo + 1, starts: geometry.starts)
        let fraction = bottom > top ? Double((reference - top) / (bottom - top)) : 0
        return Double(lo) + min(max(fraction, 0), 1)
    }

    /// 블록 좌표로 스크롤한다. 실제로 놓인 원점(클립 뷰의 y)을 돌려준다.
    @discardableResult
    public func scroll(toReferencePosition position: Double) -> CGFloat {
        let origin = originForReferencePosition(position)
        clipView.scroll(to: NSPoint(x: clipView.bounds.origin.x, y: origin))
        scrollView.reflectScrolledClipView(clipView)
        return clipView.bounds.origin.y
    }

    /// `scroll(toReferencePosition:)`이 놓을 원점. 옮기지 않고 재기만 한다.
    public func originForReferencePosition(_ position: Double) -> CGFloat {
        let geometry = blockGeometry()
        let count = geometry.starts.count
        let documentHeight = textView.frame.height
        let visible = clipView.bounds.height
        let maxOrigin = max(0, documentHeight - visible)
        guard count > 0, maxOrigin > 0, documentHeight > 0 else { return 0 }
        let clamped = min(max(position.isFinite ? position : 0, 0), Double(count))
        let index = min(Int(clamped), count - 1)
        let fraction = CGFloat(clamped - Double(index))
        let top = blockTop(index, starts: geometry.starts)
        let bottom = blockTop(index + 1, starts: geometry.starts)
        let reference = top + fraction * (bottom - top)
        // `scrollReferencePosition`의 역: reference = origin × 높이 / maxOrigin.
        return min(max(reference * maxOrigin / documentHeight, 0), maxOrigin)
    }

    // MARK: Styling

    /// 캐럿이 있는 줄(1부터). 줄 표에서 이분 탐색으로 찾는다 — 전에는 문서 처음부터 줄을
    /// 셌고, 캐럿을 한 칸 옮길 때마다 그 앞의 줄을 전부 다시 셌다.
    ///
    /// 끝에 줄바꿈이 없는 문서에서 캐럿이 맨 끝에 있으면 **마지막 줄**이다. 전에 세던
    /// 방식은 여기서 없는 줄(마지막 + 1)을 돌려줘, 그 줄의 마커가 캐럿이 있는데도 숨었다.
    ///
    /// **글을 고른 것은 펼치지 않는다** — 고르는 것은 보는 것이다: 고른 글은 꾸민 모습 그대로 보이고,
    /// 복사하면 보이는 글이 간다(사용자 — "뷰어모드에서는 그냥 실제 문자만 보이면서, 문자만 복사되게").
    /// 전에는 고른 자리의 **시작** 줄이 펼쳐져, 글을 끌어 고르는 동안 그 줄의 글자가 옆으로 밀렸다.
    func caretLine() -> Int? {
        guard !isRenderingForOutput else { return nil }
        let selection = textView.selectedRange()
        guard selection.length == 0, selection.location <= storage.length else { return nil }
        return Self.lineNumber(at: selection.location, in: currentLines())
    }

    /// 그림으로 그린 블록(표 · 다이어그램 · 수식 · 그림 · 넓은 코드)이 원문을 보일 기준 줄 — 고른 것의
    /// **움직이는 끝**(head)이 든 줄이다. 블록까지 표식처럼 접으면, 표 안의 글을 고르는 순간 그 표가
    /// 격자로 바뀌어 고르던 글이 눈앞에서 사라진다.
    func blockLine() -> Int? {
        guard !isRenderingForOutput else { return nil }
        let selection = textView.selectedRange()
        guard selection.length > 0 else { return caretLine() }
        let head = min(selectionHead ?? NSMaxRange(selection), storage.length)
        return Self.lineNumber(at: head, in: currentLines())
    }

    /// 고른 것의 움직이는 끝. AppKit은 어느 끝이 head인지 알려 주지 않으므로, 선택이 바뀔 때
    /// **고정된 끝**(앵커)이 그대로인 쪽을 보고 가린다. 끌어 고르기와 ⇧화살표가 모두 이 꼴이다.
    private func updateSelectionHead() {
        let new = textView.selectedRange()
        defer { lastSelection = new }
        guard new.length > 0 else {
            selectionHead = new.location
            return
        }
        if let old = lastSelection, old.length > 0 || old.location == new.location
            || old.location == NSMaxRange(new) {
            if old.location == new.location, NSMaxRange(old) != NSMaxRange(new) {
                selectionHead = NSMaxRange(new)
                return
            }
            if NSMaxRange(old) == NSMaxRange(new), old.location != new.location {
                selectionHead = new.location
                return
            }
            // 두 끝이 함께 움직였다(새 끌기 · ⌘A) — 지금 head가 아직 끝의 하나면 그대로 둔다.
            if let head = selectionHead, head == new.location || head == NSMaxRange(new) { return }
        }
        selectionHead = NSMaxRange(new)
    }

    /// `location`이 든 줄의 번호 — 규칙은 Core에 있다(`MarkdownSyntax.lineNumber`).
    static func lineNumber(at location: Int, in lines: [LineToken]) -> Int {
        MarkdownSyntax.lineNumber(at: location, in: lines)
    }

    /// 설정을 싣는다. 설정 화면의 각 항목이 여기서 실제 코드 경로로 이어진다.
    public func apply(_ preferences: EditorPreferences) {
        keepingEnd { applyNow(preferences) }
    }

    private func applyNow(_ preferences: EditorPreferences) {
        theme.bodyPointSize = preferences.bodyPointSize      // didSet이 스타일러에 넘긴다
        theme.lineSpacingScale = preferences.lineSpacing.scale
        theme.documentWidthMultiple = preferences.documentWidth.multipleOfBodySize
        theme.bodyFontFamily = preferences.bodyFontFamily
        theme.codeFontFamily = preferences.codeFontFamily
        theme.headingFont = preferences.headingFont
        theme.colorTheme = preferences.colorTheme
        styler.highlightsCode = preferences.highlightCode
        styler.alignsTables = preferences.alignTables
        styler.appliesSyntheticSlant = preferences.syntheticSlant
        imageStore.loadsRemote = preferences.loadsRemoteImages
        updateTextInsets()
        applyColors()
        restyleAll()
    }

    /// 글자 속성이 아닌 색 — 바탕, 캐럿, 고른 글의 바탕. 테마를 바꾸거나 내보내기를 시작·끝낼 때 싣는다.
    private func applyColors() {
        textView.backgroundColor = theme.background
        // 굴리다 끝을 넘어 튕길 때 보이는 자리도 같은 바탕이어야 한다.
        scrollView.backgroundColor = theme.background
        textView.insertionPointColor = theme.insertionPoint
        var selected = textView.selectedTextAttributes
        selected[.backgroundColor] = theme.selection ?? NSColor.selectedTextBackgroundColor
        textView.selectedTextAttributes = selected
    }

    /// 글을 가운데 두는 가로 여백을 다시 잰다. 창 크기가 바뀔 때도 불려야 한다.
    ///
    /// 머리(`headerView`)가 있으면 그 자리도 함께 정한다 — 머리의 폭이 글 칸을 따르고, 글은 머리의
    /// 높이만큼 내려간다. `layoutHeader`가 false면 머리를 다시 놓지 않고 지금 높이를 쓴다(머리의 크기
    /// 알림 안에서 부를 때 — 그 안에서 다시 놓으면 놓는 중에 또 놓는다).
    private func updateTextInsets(viewWidth: CGFloat? = nil, layoutHeader: Bool = true) {
        let width = viewWidth ?? bounds.width
        let insets = fitsTextToWindow ? theme.textInsets : theme.textInsets(forViewWidth: width)
        if let header = headerConstraints {
            // 코드 블록 상자와 같은 가장자리 — 글 칸보다 상자 여백만큼 바깥이다.
            let side = insets.width + container.lineFragmentPadding - textView.codeBlockPadding.left
            header.leading.constant = side
            header.trailing.constant = -side
            header.top.constant = insets.height
            if layoutHeader { textView.layoutSubtreeIfNeeded() }
        }
        textView.setInsets(insets, topAccessory: headerSpace)
        // 넓은 표 · 코드는 창 오른쪽에 기본 여백만 남기고 편다 — 넓은 창에서 글을 가운데 두느라 빈 자리를 쓴다.
        textView.wideRightMargin = theme.textInsets.width
    }

    // MARK: 머리 — 글과 함께 굴러가는 카드

    /// 글 위에 놓는 뷰 — 문서 창의 문서 메타데이터 카드(`FrontMatterCardView`).
    ///
    /// 텍스트 뷰 **안에** 넣어 글과 함께 굴러간다. 전에는 편집기 위에 따로 있어 굴려도 그 자리에
    /// 남았고, 항목이 많은 카드가 읽을 자리를 먹었다(실측: 항목 열두 개가 752pt 창의 310pt). 글은
    /// 머리의 높이만큼 내려간다(`DecoratedTextView.topAccessoryHeight`) — 문서의 글자는 그대로다.
    /// 숨긴 머리는 자리를 차지하지 않는다. 프린트·PDF에는 넣지 않는다(전과 같다).
    public var headerView: NSView? {
        didSet {
            guard headerView !== oldValue else { return }
            if let headerObserver { NotificationCenter.default.removeObserver(headerObserver) }
            headerObserver = nil
            oldValue?.removeFromSuperview()
            headerConstraints = nil
            if let headerView {
                headerView.translatesAutoresizingMaskIntoConstraints = false
                textView.addSubview(headerView)
                let constraints = (leading: headerView.leadingAnchor.constraint(equalTo: textView.leadingAnchor),
                                   trailing: headerView.trailingAnchor.constraint(equalTo: textView.trailingAnchor),
                                   top: headerView.topAnchor.constraint(equalTo: textView.topAnchor))
                NSLayoutConstraint.activate([constraints.leading, constraints.trailing, constraints.top])
                headerConstraints = constraints
                // 카드를 접고 펴면 높이가 바뀐다 — 글을 그만큼 올리고 내린다.
                headerView.postsFrameChangedNotifications = true
                headerObserver = NotificationCenter.default.addObserver(
                    forName: NSView.frameDidChangeNotification, object: headerView, queue: nil
                ) { [weak self] _ in
                    MainActor.assumeIsolated { self?.updateTextInsets(layoutHeader: false) }
                }
            }
            updateTextInsets()
        }
    }

    /// 머리의 내용이나 보이기가 바뀌었다(다른 문서를 실었다, 접었다). 머리를 다시 놓고 글을 맞춘다.
    public func headerDidChange() {
        updateTextInsets()
    }

    /// 머리와 글 사이.
    static let headerGap: CGFloat = 14

    /// 머리가 차지하는 높이 — 머리와 그 아래 틈. 숨었거나 내보내는 중이면 0이다.
    private var headerSpace: CGFloat {
        guard let headerView, !headerView.isHidden, !isRenderingForOutput else { return 0 }
        return ceil(headerView.frame.height) + Self.headerGap
    }

    private var headerConstraints: (leading: NSLayoutConstraint, trailing: NSLayoutConstraint,
                                    top: NSLayoutConstraint)?
    nonisolated(unsafe) private var headerObserver: NSObjectProtocol?
    /// 내보내기 전에 머리가 숨어 있었는가 — 끝나면 그대로 돌린다.
    private var headerWasHidden = false

    /// 창 크기가 바뀌면 여백을 다시 재고 다시 칠한다.
    ///
    /// `layout()`을 쓸 수 없다 — 이 타입에는 `layout`이라는 `NSLayoutManager`
    /// 프로퍼티가 이미 있어 이름이 충돌한다(컴파일러가 거절한다).
    ///
    /// 다시 칠해야 하는 이유: 그림 폭 맞춤과 표 열 맞추기가 **컨테이너 폭을 읽는다.**
    /// 여백만 바꾸고 칠하지 않으면 넓은 창에서 줄인 그림이 좁아진 글 폭을 넘는다.
    ///
    /// 창을 **끌어서** 바꾸는 동안에는 칠하지 않고 놓을 때 한 번 칠한다. 22만 자 문서에서
    /// 한 번 칠하는 데 0.16초라 끄는 동안 매 단계 칠하면 창이 초당 여섯 번밖에 못 움직였다
    /// (실측). 그동안 그림은 끌기 전의 폭으로 그려진다 — 놓으면 맞춰진다.
    public override func setFrameSize(_ newSize: NSSize) {
        // 따라 보기에서 끝을 보고 있었으면 놓인 뒤에도 끝에 둔다. 좁히면 줄이 더 감겨 글이 길어지고 끝이 밀려난다.
        if isFollowing, isShowingEnd { scheduleKeepingEnd() }
        super.setFrameSize(newSize)
        // 가로 여백이 바뀔 때만 다시 칠한다 — 그림과 표가 읽는 것은 글 넓이다. 머리 높이만 바뀐 것은
        // 글을 내릴 뿐이다.
        let before = textView.textContainerInset.width
        updateTextInsets(viewWidth: newSize.width)
        guard textView.textContainerInset.width != before else { return }
        if isLiveResizing {
            restyleAfterLiveResize = true
        } else {
            restyleAll()
        }
    }

    private var isLiveResizing = false
    private var restyleAfterLiveResize = false
    private var columnRestyleScheduled = false
    /// 크기가 바뀌기 전에 따라 보기가 끝을 보고 있었다 — 안의 뷰가 놓인 다음 차례에 끝으로 간다. (`layout()`을 덮어쓰지 않는 까닭:
    /// 레이아웃 관리자를 담은 속성 이름이 `layout`이다.)
    private var keepsEndAfterLayout = false

    private func scheduleKeepingEnd() {
        guard !keepsEndAfterLayout else { return }
        keepsEndAfterLayout = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.keepsEndAfterLayout = false
            self.layoutSubtreeIfNeeded()
            self.scrollToEnd()
        }
    }

    /// 글 칸의 폭이 바뀌었다(텍스트 뷰가 알린다). 여백이 그대로인 좁은 창에서는 위의 `setFrameSize`가 다시 칠하지 않는데,
    /// 코드 줄이 넘치는지와 표 열은 글 칸 폭으로 잰다 — 칠한 폭과 다르면 다시 칠한다. 레이아웃 도중이라 다음 차례에.
    private func textColumnDidChange() {
        guard stylerWidthsAreStale, !columnRestyleScheduled else { return }
        if isLiveResizing {
            restyleAfterLiveResize = true
            return
        }
        columnRestyleScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.columnRestyleScheduled = false
            guard self.stylerWidthsAreStale else { return }
            self.restyleAll()
        }
    }

    /// 칠한 폭(글 칸, 넓은 그림의 자리)이 지금 텍스트 뷰와 다른가.
    private var stylerWidthsAreStale: Bool {
        Double(textView.textColumnWidth) != styler.textColumnWidth
            || Double(textView.wideAreaWidth) != max(styler.textColumnWidth, styler.wideAreaWidth)
    }

    public override func viewWillStartLiveResize() {
        super.viewWillStartLiveResize()
        isLiveResizing = true
    }

    public override func viewDidEndLiveResize() {
        super.viewDidEndLiveResize()
        isLiveResizing = false
        if stylerWidthsAreStale { restyleAfterLiveResize = true }
        if restyleAfterLiveResize {
            restyleAfterLiveResize = false
            restyleAll()
        }
    }

    /// 스타일러가 센 코드 블록 범위를 그리는 쪽에 넘긴다. 배경은 글자의 성질이
    /// 아니라 블록의 성질이라 속성으로는 고르게 칠할 수 없다.
    private func syncCodeBlockBackgrounds() {
        textView.codeBlockColor = theme.codeBackground
        textView.codeBlockRanges = styler.codeBlockRanges
        textView.imagePlacements = styler.imagePlacements
        textView.taskBoxes = styler.taskBoxes
        textView.listBullets = styler.listBullets
        textView.listBulletColor = theme.text
        textView.thematicBreaks = styler.thematicBreaks
        textView.thematicBreakColor = theme.rule
        textView.quoteBars = styler.quoteBars
        textView.quoteBarColor = { [theme] alert in theme.quoteBarColor(for: alert) }
        textView.alertTitles = styler.alertTitles
        textView.inlineMathPlacements = styler.inlineMathPlacements
        // 상자가 옮겨졌을 수 있다 — 복사 단추를 마우스 자리로 다시 놓는다.
        if codeCopyButton?.isHidden == false, let point = codeCopyPoint { updateCodeCopyButton(at: point) }
        // 줄이 제목이 되는 등 캐럿 자리의 글꼴이 바뀌었을 수 있다.
        syncTypingFont()
    }

    // MARK: 캐럿의 글꼴

    /// 캐럿 자리의 글꼴을 입력 속성(`typingAttributes`)에 둔다 — 캐럿의 높이와 새로 친 글자의 글꼴이 이것을 따른다.
    ///
    /// 왜(사용자 — "커서 크기가 폰트사이즈에 비례하지 않고 다 동일해"): 이 텍스트 뷰는 일반 글(`isRichText = false`)이라
    /// 선택이 바뀌어도 입력 속성을 글에서 읽지 않는다. 그래서 입력 속성의 글꼴이 늘 시스템 기본 12pt였다(시험에서 봄: 27.75pt
    /// 제목 줄에서도 12pt). 글자가 있는 자리의 캐럿은 줄 높이를 따라 괜찮았지만(확인용 사본에서 잼: 제목 41px · 본문 25px),
    /// 문서 끝의 빈 줄에서는 글자 크기와 상관없이 12pt 크기(15px)였다. 한글을 조합하는 중에는 건드리지 않는다.
    func syncTypingFont() {
        let selection = textView.selectedRange()
        guard storage.editedMask.isEmpty, !textView.hasMarkedText(), selection.length == 0 else { return }
        let font = Self.typingFontIndex(caret: selection.location, in: storage.string as NSString)
            .flatMap { storage.attribute(.font, at: $0, effectiveRange: nil) as? NSFont } ?? theme.bodyFont
        guard (textView.typingAttributes[.font] as? NSFont) != font else { return }
        textView.typingAttributes[.font] = font
    }

    /// 입력 속성을 읽을 글자 — 캐럿 앞 글자, 줄의 처음이면 캐럿 자리의 글자(빈 줄이면 그 줄바꿈). 문서 끝의 빈 줄이면 nil
    /// (본문 글꼴을 쓴다).
    static func typingFontIndex(caret: Int, in text: NSString) -> Int? {
        guard text.length > 0, caret >= 0, caret <= text.length else { return nil }
        if caret > 0, text.character(at: caret - 1) != 0x0A { return caret - 1 }
        return caret < text.length ? caret : nil
    }

    // MARK: 코드 복사 단추

    public override func mouseMoved(with event: NSEvent) {
        updateCodeCopyButton(at: textView.convert(event.locationInWindow, from: nil))
    }

    public override func mouseExited(with event: NSEvent) {
        codeCopyPoint = nil
        hideCodeCopyButton()
    }

    @objc private func clipBoundsDidChange(_ note: Notification) {
        // 보이는 칸에 들어온 넓은 블록에 가로 보기를 놓는다.
        textView.updateWideViews()
        // 손으로 끝까지 굴렸으면 새 줄을 다 본 것이다.
        if !newLinesButton.isHidden, isShowingEnd { hideNewLines() }
        // 굴리는 동안 마우스는 그대로다 — 창에서 지금 마우스 자리를 다시 읽는다.
        guard codeCopyPoint != nil, let window else { return }
        updateCodeCopyButton(at: textView.convert(window.mouseLocationOutsideOfEventStream, from: nil))
    }

    func hideCodeCopyButton() {
        codeCopyButton?.isHidden = true
    }

    /// 점(텍스트 뷰 좌표)이 코드 블록 위면 그 블록의 오른쪽 위에 복사 단추를 놓고, 아니면 거둔다. 블록의 위가 굴려져
    /// 가려졌으면 보이는 칸의 맨 위에 놓는다 — 긴 블록을 읽다가도 바로 누를 수 있게(블록 안에서만).
    func updateCodeCopyButton(at point: NSPoint) {
        codeCopyPoint = point
        guard !isRenderingForOutput, !styler.codeView, textView.visibleRect.contains(point),
              let block = codeCopyBlock(at: point), let frame = textView.codeBlockFrame(block.range) else {
            return hideCodeCopyButton()
        }
        let button = codeCopyButton ?? {
            let made = CodeCopyButtonView(frame: .zero)
            made.onPress = { [weak self] block in self?.copyCode(of: block) }
            textView.addSubview(made)
            codeCopyButton = made
            return made
        }()
        if button.block != block {
            button.block = block
            if button.showsCopied { button.showCopied(false) }
        }
        let size = button.fittingSize
        let inset: CGFloat = 6
        let visible = textView.visibleRect
        var top = max(frame.minY + inset, visible.minY + inset)
        top = min(top, frame.maxY - size.height - inset)
        button.frame = NSRect(x: (frame.maxX - size.width - inset).rounded(), y: top.rounded(),
                              width: size.width, height: size.height)
        button.isHidden = false
    }

    /// 점 아래의 펜스 블록 — 회색 상자로 그린 것만(그림이 된 다이어그램 · 수식은 뺀다). 보이는 블록만 잰다.
    private func codeCopyBlock(at point: NSPoint) -> CodeBlockCopy.Block? {
        let drawn = textView.codeBlockRanges
        guard !drawn.isEmpty, let visible = textView.visibleCharacterRange(in: textView.visibleRect) else { return nil }
        let blocks = codeCopyBlocks()
        let ranges = blocks.map(\.range)
        for index in DecoratedTextView.ranges(ranges, touching: visible).indices {
            let block = blocks[index]
            guard !DecoratedTextView.ranges(drawn, touching: block.range).isEmpty,
                  let frame = textView.codeBlockFrame(block.range), frame.contains(point) else { continue }
            return block
        }
        return nil
    }

    func codeCopyBlocks() -> [CodeBlockCopy.Block] {
        if let cache = codeCopyBlocksCache, cache.revision == blockRevision { return cache.blocks }
        let blocks = CodeBlockCopy.blocks(in: currentLines(), text: storage.string as NSString)
        codeCopyBlocksCache = (blockRevision, blocks)
        return blocks
    }

    /// 그림으로 놓은 넓은 코드 블록(그림이 놓인 줄로). 시험이 쓴다.
    func codeRendering(at line: NSRange) -> CodeBlockRendering? {
        styler.codeRenderings[line]
    }

    /// 블록의 코드를 대지에 — 펜스와 언어 이름은 빼고.
    func copyCode(of block: CodeBlockCopy.Block) {
        let code = CodeBlockCopy.text(of: block, in: storage.string as NSString)
        codePasteboard.clearContents()
        codePasteboard.setString(code, forType: .string)
    }

    /// 지금 격자로 그린 표의 수. 테스트가 쓴다.
    var drawnTableCount: Int { styler.drawnTableCount }

    /// 문서 위치를 알려 준다. 그림의 상대 경로를 푸는 기준이다.
    public var documentURL: URL? {
        get { styler.documentURL }
        set {
            guard styler.documentURL != newValue else { return }
            styler.documentURL = newValue
            imageStore.forget()
            restyleAll()
        }
    }

    // MARK: 다이어그램·수식

    /// `deinit`에서 지워야 해서 격리 밖에 둔다. 쓰는 곳은 메인 스레드뿐이다.
    nonisolated(unsafe) private var diagramObserver: NSObjectProtocol?

    deinit {
        if let diagramObserver { NotificationCenter.default.removeObserver(diagramObserver) }
        if let headerObserver { NotificationCenter.default.removeObserver(headerObserver) }
    }

    /// 다이어그램·수식을 그릴 곳을 바꾼다. 앱은 `DiagramRenderer.shared`를 쓰고, 테스트가
    /// 저장소의 자원으로 만든 렌더러나 대역을 넣는다. nil이면 원문으로 둔다.
    func useDiagramRenderer(_ renderer: RenderedBlockImages?) {
        if let diagramObserver { NotificationCenter.default.removeObserver(diagramObserver) }
        diagramObserver = nil
        styler.renderedBlockImages = renderer
        if let renderer {
            // 그림은 나중에 도착한다. 이 문서에 블록이 있을 때만 다시 칠한다 — 다른 창의
            // 그림이 도착할 때마다 큰 문서를 칠하면 타이핑이 멈춘다.
            diagramObserver = NotificationCenter.default.addObserver(
                // 큐 없이 받는다 — 렌더러는 메인 액터에서 알리므로 그 자리에서 바로 칠한다.
                forName: DiagramRenderer.didRender, object: renderer, queue: nil
            ) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.hasDrawnMath else { return }
                    self.restyleAll()
                }
            }
        }
        restyleAll()
    }

    /// 화면이 다크·라이트로 바뀌면 그림을 그 외관으로 다시 받는다(Mermaid 테마, 수식 색).
    /// 다른 색은 시스템 의미색이라 저절로 바뀐다.
    public override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        guard hasDrawnMath else { return }
        restyleAll()
    }

    /// 이 문서에 그림으로 그릴 수식·다이어그램이 있는가 — 블록이나 글줄 안의 인라인 수식. 그림은
    /// 나중에 도착하므로, 있을 때만 다시 칠한다(다른 창의 그림이 도착할 때마다 큰 문서를 칠하면
    /// 타이핑이 멈춘다).
    var hasDrawnMath: Bool { !styler.renderedBlocks.isEmpty || styler.hasInlineMath }

    /// 아직 그리는 중인 그림의 수(블록 + 글줄 안의 수식). 테스트가 쓴다.
    var pendingDrawingCount: Int { styler.pendingRenderedBlockCount }

    /// 다이어그램·수식을 다크로 그릴지. 내보내는 동안은 흰 종이라 라이트다.
    private var isDarkAppearance: Bool {
        !isRenderingForOutput && effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
    }

    /// 아직 그리는 중인 다이어그램·수식이 있는가.
    var hasPendingDrawings: Bool { styler.pendingRenderedBlockCount > 0 }

    /// 그리는 중인 다이어그램·수식을 기다린다 — 프린트·PDF 직전에 부른다. 다크 화면에서는 라이트 그림을
    /// 아직 그린 적이 없을 수 있고, 그대로 찍으면 그 자리에 원문이 나간다. 그림이 도착하면 편집기가 다시
    /// 칠한다(`DiagramRenderer.didRender`). 시간 안에 오지 않으면 그대로 찍는다.
    func waitForPendingDrawings(timeout: TimeInterval = 8) {
        let deadline = Date().addingTimeInterval(timeout)
        while hasPendingDrawings, Date() < deadline {
            RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.05))
        }
    }

    /// 지금 그림으로 그려진 블록의 수. 테스트가 쓴다.
    var renderedImageCount: Int { styler.imagePlacements.count }
    /// 지금 글줄 안에 그려진 인라인 수식의 수. 테스트와 그림 찍는 도구(`make screenshots`)가 쓴다.
    var renderedInlineMathCount: Int { styler.inlineMathPlacements.count }

    private func restyleAll() {
        guard !isStyling else { return }
        if batchDepth > 0 {
            restyleAfterBatch = true
            return
        }
        isStyling = true
        fullRestyleCount += 1
        lastCaretLine = caretLine()
        lastBlockLine = blockLine()
        styler.isDarkAppearance = isDarkAppearance
        styler.contentWidth = max(120, Double(container.size.width) - 24)
        styler.textColumnWidth = Double(textView.textColumnWidth)
        styler.wideAreaWidth = Double(textView.wideAreaWidth)
        styler.style(storage, caretLine: lastCaretLine, blockLine: lastBlockLine, search: searchState,
                     lines: currentLines())
        syncCodeBlockBackgrounds()
        isStyling = false
    }

    /// 장식 확인을 다음 차례에 잡아 두었는가 — 레이아웃이 여러 번 끝나도 한 번만 본다.
    private var decorationCheckScheduled = false

    private func restyle(dirty range: NSRange) {
        guard !isStyling else { return }
        isStyling = true
        styler.isDarkAppearance = isDarkAppearance
        styler.style(storage, caretLine: caretLine(), blockLine: blockLine(), search: searchState,
                     dirtyRange: range, lines: currentLines())
        syncCodeBlockBackgrounds()
        isStyling = false
    }

    /// Re-style only the lines whose marker visibility can have flipped — 캐럿이 떠난 줄과 들어온 줄,
    /// 그리고 블록의 기준 줄(`blockLine`)이 바뀌었으면 그 두 줄. 스타일러가 블록에 닿은 범위를 블록 전체로
    /// 넓히므로(`extended`), 블록의 한 줄만 주어도 표 · 다이어그램이 통째로 다시 칠해진다.
    private func restyleSelectionTransition(fromCaret: Int?, fromBlock: Int?,
                                            toCaret: Int?, toBlock: Int?) {
        guard fromCaret != toCaret || fromBlock != toBlock else { return }
        let text = storage.string as NSString
        let lines = currentLines()
        var ranges: [NSRange] = []
        var seen = Set<Int>()
        for line in [fromCaret, toCaret, fromBlock, toBlock].compactMap({ $0 })
        where seen.insert(line).inserted {
            if let range = Self.rangeOfLine(line, in: lines, text: text) { ranges.append(range) }
        }
        guard !ranges.isEmpty else { return }
        isStyling = true
        for range in ranges {
            styler.style(storage, caretLine: toCaret, blockLine: toBlock, search: searchState,
                         dirtyRange: range, lines: lines)
            syncCodeBlockBackgrounds()
        }
        isStyling = false
    }

    /// 줄 번호의 범위(줄바꿈 포함). 없는 줄이면 nil.
    static func rangeOfLine(_ line: Int, in lines: [LineToken], text: NSString) -> NSRange? {
        guard line > 0, line <= lines.count, lines[line - 1].lineNumber == line else { return nil }
        return text.lineRange(for: NSRange(location: lines[line - 1].range.location, length: 0))
    }
}

// MARK: - Editing commands

extension MarkdownEditorView {

    /// 편집 규칙이 계산한 편집을 적용한다. **모든 규칙 편집이 이 길을 지난다** — 그래야
    /// 실행 취소에 하나씩 실리고, 문서가 바뀐 것을 창(저장 표시·목차)이 안다.
    ///
    /// `shouldChangeText` → 바꾸기 → `didChangeText`는 `NSTextView`가 타이핑에 쓰는 순서와
    /// 같다. 앞의 것이 실행 취소를 등록하고, 뒤의 것이 `textDidChange`를 불러 편집기 대리자에게
    /// 알린다. 그 알림은 선택 근처만 다시 칠하므로, 편집이 여러 줄에 걸치면 그 범위를 더 칠한다.
    @discardableResult
    func perform(_ edit: TextEdit, actionName: String? = nil) -> Bool {
        guard NSMaxRange(edit.range) <= storage.length,
              textView.shouldChangeText(in: edit.range, replacementString: edit.replacement)
        else { return false }
        if actionName != nil { textView.breakUndoCoalescing() }
        storage.replaceCharacters(in: edit.range, with: edit.replacement)
        let length = storage.length
        let selection = NSRange(location: min(edit.selection.location, length),
                                length: min(edit.selection.length, length - min(edit.selection.location, length)))
        textView.setSelectedRange(selection)
        textView.didChangeText()
        let start = min(edit.range.location, length)
        restyle(dirty: NSRange(location: start,
                               length: min((edit.replacement as NSString).length, length - start)))
        if let actionName {
            textView.undoManager?.setActionName(actionName)
            textView.breakUndoCoalescing()
        }
        textView.scrollRangeToVisible(selection)
        return true
    }

    /// 체크박스(`[ ]` · `[x]`)를 뒤집는다. `box`는 여는 대괄호의 위치다.
    @discardableResult
    func toggleTask(atBox box: Int) -> Bool {
        guard let edit = ListEditing.toggleTask(in: storage.string as NSString, box: box,
                                                selection: textView.selectedRange()) else { return false }
        return perform(edit, actionName: String(localized: "할 일 표시"))
    }

    /// 글자 위의 클릭. 보조 키 없는 클릭이 체크박스 위면 뒤집고, ⌘클릭이 링크 위면 연다.
    /// 나머지는 텍스트 뷰에 맡긴다(캐럿 놓기).
    func handleClick(at index: Int, modifiers: NSEvent.ModifierFlags) -> Bool {
        guard index < storage.length, !styler.codeView else { return false }
        let flags = modifiers.intersection([.command, .shift, .option, .control])
        if flags.isEmpty, let box = storage.attribute(.mdTaskBox, at: index, effectiveRange: nil) as? Int {
            return toggleTask(atBox: box)
        }
        guard flags == .command else { return false }
        if let jump = storage.attribute(.mdFootnoteJump, at: index, effectiveRange: nil) as? String {
            return followFootnote(jump)
        }
        if let url = storage.attribute(.mdLinkTarget, at: index, effectiveRange: nil) as? String {
            editorDelegate?.markdownEditor(self, didClickLink: url)
            return true
        }
        return false
    }

    /// 격자로 그린 표 위의 ⌘클릭 — 칸의 링크를 연다. 보조 키 없는 클릭은 텍스트 뷰에 맡긴다(캐럿이
    /// 표로 들어가 원문이 된다).
    func handleDrawingClick(at point: NSPoint, modifiers: NSEvent.ModifierFlags) -> Bool {
        guard modifiers.intersection([.command, .shift, .option, .control]) == .command,
              let url = tableLink(at: point) else { return false }
        editorDelegate?.markdownEditor(self, didClickLink: url)
        return true
    }

    /// 가로로 굴리는 보기(넓은 코드 블록 · 넓은 표)를 눌렀다. 점은 그림 좌표(굴린 만큼이 이미 들어 있다).
    /// - 코드: 누른 글자에 캐럿을 놓는다 — 블록이 원문(줄을 바꾼 글)이 되어 바로 고칠 수 있다.
    /// - 표: ⌘클릭은 칸의 링크를 연다. 그냥 클릭은 텍스트 뷰에 맡긴다(격자를 누를 때처럼 원문이 펼쳐진다).
    func handleWideClick(_ placement: MarkdownStyler.ImagePlacement, at point: NSPoint,
                         modifiers: NSEvent.ModifierFlags) -> Bool {
        if let rendering = styler.codeRenderings[placement.lineRange] {
            let index = min(rendering.documentIndex(at: point), storage.length)
            window?.makeFirstResponder(textView)
            textView.setSelectedRange(NSRange(location: index, length: 0))
            textView.scrollRangeToVisible(NSRange(location: index, length: 0))
            return true
        }
        let flags = modifiers.intersection([.command, .shift, .option, .control])
        if flags == .command,
           let table = styler.drawnTables.first(where: { $0.headerLine == placement.lineRange }),
           let url = table.grid.link(at: point) {
            editorDelegate?.markdownEditor(self, didClickLink: url)
            return true
        }
        return false
    }

    // MARK: 우클릭 메뉴

    /// 우클릭 메뉴(사용자 — "너무 많다, 필수적이고 마디에서 핵심적인 것만"). 시스템 메뉴는 항목이 열일곱(구분선
    /// 빼고, 실측)이었고 마디에서 쓸 데 없는 것이 섞였다 — 서체(서식 없는 마크다운에 글꼴 창), 맞춤법(꺼 두었다),
    /// 붙여넣고 스타일 일치, 자동 완성(연락처 · 암호), 서비스, 말하기, 대체, 찾아보기 · Google 검색 · 시스템 번역 ·
    /// 공유, 글쓰기 도구.
    ///
    /// 남긴 것: 링크 위면 **링크 열기 · 링크 주소 복사**(⌘클릭을 몰라도 연다), 늘 **잘라내기 · 복사 · 붙여넣기**,
    /// 그리고 창이 더한 것(`contextMenuExtras`). 빠진 것 가운데 쓸 만한 것은 메뉴 바에 그대로 있다(편집 ▸ 글쓰기
    /// 도구 · 받아쓰기 · 이모지). 단축키는 적지 않는다 — macOS의 우클릭 메뉴는 보통 적지 않는다.
    func contextMenu(at point: NSPoint) -> NSMenu {
        let menu = NSMenu(title: "")
        // 메뉴를 띄울 때 macOS가 끼워 넣는 것을 막는다 — 서비스, 그리고 글쓰기 도구(macOS 15.2 이상).
        menu.allowsContextMenuPlugIns = false
        if #available(macOS 15.2, *) { menu.automaticallyInsertsWritingToolsItems = false }

        if let url = link(at: point) {
            for (title, action) in [(String(localized: "링크 열기"), #selector(openContextLink(_:))),
                                    (String(localized: "링크 주소 복사"), #selector(copyContextLink(_:)))] {
                let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
                item.target = self
                item.representedObject = url
            }
            menu.addItem(.separator())
        }
        for (title, action) in [(String(localized: "잘라내기"), #selector(NSText.cut(_:))),
                                (String(localized: "복사"), #selector(NSText.copy(_:))),
                                (String(localized: "붙여넣기"), #selector(NSText.paste(_:)))] {
            menu.addItem(withTitle: title, action: action, keyEquivalent: "").target = textView
        }
        let extras = contextMenuExtras?(self) ?? []
        if !extras.isEmpty {
            menu.addItem(.separator())
            for item in extras { menu.addItem(item) }
        }
        return menu
    }

    // MARK: 서식 막대

    /// 고르기가 바뀌었다 — 고른 글이 있으면 잠깐 뒤에 막대를 띄우고(끄는 동안은 따라다니지 않는다), 없으면 바로 거둔다.
    private func scheduleFormatBar() {
        formatBarWork?.cancel()
        formatBarWork = nil
        guard textView.selectedRange().length > 0, !textView.hasMarkedText(), !isRenderingForOutput,
              textView.isEditable else {
            hideFormatBar()
            return
        }
        let work = DispatchWorkItem { [weak self] in self?.updateFormatBar() }
        formatBarWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + formatBarDelay, execute: work)
    }

    func hideFormatBar() {
        formatBarWork?.cancel()
        formatBarWork = nil
        formatBar?.isHidden = true
    }

    /// 막대를 고른 글의 **첫 줄 위**에 놓는다. 위에 자리가 없으면(보이는 칸의 맨 위) 마지막 줄 아래에. 가로는 고른 글의
    /// 첫 줄 가운데에 맞추되 보이는 칸을 넘지 않게.
    func updateFormatBar() {
        let selection = textView.selectedRange()
        guard selection.length > 0, !textView.hasMarkedText(), !isRenderingForOutput,
              let layout = textView.layoutManager, let container = textView.textContainer else {
            hideFormatBar()
            return
        }
        let bar = formatBar ?? {
            let made = FormatBarView(editor: self)
            textView.addSubview(made)
            formatBar = made
            return made
        }()
        let glyphs = layout.glyphRange(forCharacterRange: selection, actualCharacterRange: nil)
        guard glyphs.length > 0 else { return hideFormatBar() }
        layout.ensureLayout(forGlyphRange: glyphs)
        let origin = textView.textContainerOrigin
        func lineRect(at glyph: Int) -> NSRect {
            var line = NSRange()
            layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: &line)
            let part = NSIntersectionRange(line, glyphs)
            return layout.boundingRect(forGlyphRange: part.length > 0 ? part : line, in: container)
                .offsetBy(dx: origin.x, dy: origin.y)
        }
        let first = lineRect(at: glyphs.location)
        let size = bar.fittingSize
        let visible = textView.visibleRect
        let gap: CGFloat = 6
        var top = first.minY - size.height - gap
        if top < visible.minY + 2 {
            top = lineRect(at: NSMaxRange(glyphs) - 1).maxY + gap
        }
        var left = first.midX - size.width / 2
        left = min(max(left, visible.minX + 4), visible.maxX - size.width - 4)
        bar.frame = NSRect(x: left.rounded(), y: top.rounded(), width: size.width, height: size.height)
        bar.isHidden = false
    }

    /// 점(텍스트 뷰 좌표) 아래의 링크 주소 — 글의 링크든 격자로 그린 표 칸의 링크든. ⌘클릭이 여는 것과 같다.
    func link(at point: NSPoint) -> String? {
        guard !styler.codeView else { return nil }
        if let url = tableLink(at: point) { return url }
        guard let index = textView.characterIndex(under: point), index < storage.length else { return nil }
        return storage.attribute(.mdLinkTarget, at: index, effectiveRange: nil) as? String
    }

    @objc func openContextLink(_ sender: Any?) {
        guard let url = (sender as? NSMenuItem)?.representedObject as? String else { return }
        editorDelegate?.markdownEditor(self, didClickLink: url)
    }

    @objc func copyContextLink(_ sender: Any?) {
        guard let url = (sender as? NSMenuItem)?.representedObject as? String else { return }
        linkPasteboard.clearContents()
        linkPasteboard.setString(url, forType: .string)
    }

    /// 머리 행이 `headerLine`인 표의 격자. 테스트가 칸의 자리를 잴 때 쓴다.
    func drawnTableGrid(headerLine: NSRange) -> TableGrid? {
        styler.drawnTables.first { $0.headerLine == headerLine }?.grid
    }

    /// 점(텍스트 뷰 좌표) 아래, 격자로 그린 표 칸의 링크 주소.
    func tableLink(at point: NSPoint) -> String? {
        guard !styler.codeView else { return nil }
        for table in styler.drawnTables {
            guard let placement = textView.imagePlacements.first(where: { $0.lineRange == table.headerLine }),
                  let frame = textView.frame(of: placement), frame.contains(point) else { continue }
            return table.grid.link(at: NSPoint(x: point.x - frame.minX, y: point.y - frame.minY))
        }
        return nil
    }

    // MARK: 그림 넣기

    /// 대지의 그림을 문서에 넣는다 — 파일은 문서 옆 `<이름>.assets`로 복사하고(문서 폴더 안의
    /// 파일은 그 자리를 가리킨다), 그림 데이터는 PNG로 적는다. 그림마다 자기 줄 하나.
    ///
    /// 저장하지 않은 문서에는 넣지 않는다. 그림을 둘 폴더가 없고, 절대 경로로 적으면 문서를
    /// 옮기는 순간 깨진다. 그때는 먼저 저장하라고 알린다.
    ///
    /// - Returns: 대지에 그림이 없으면 false(평소의 붙여넣기·끌어놓기에 맡긴다).
    func insertImages(from pasteboard: NSPasteboard, replacing range: NSRange?, date: Date = Date()) -> Bool {
        let files = ImagePasteboard.imageFiles(in: pasteboard)
        let data = files.isEmpty ? ImagePasteboard.pngData(in: pasteboard) : nil
        guard !files.isEmpty || data != nil else { return false }
        // 저장하지 않은 문서는 그림을 잠시 두는 폴더에 넣고 절대 경로로 적는다 — 처음 저장할 때 창이 문서 옆으로 옮긴다
        // (사용자 — "이미지를 복붙하면 자동으로 링크 및 첨부되도록"). 전에는 먼저 저장하라고 알리고 넣지 않았다.
        guard documentURL != nil || imageStagingFolder != nil else {
            presentImageAlert(String(localized: "그림을 넣으려면 먼저 문서를 저장하세요"),
                              detail: String(localized: "그림은 문서 옆의 ‘문서 이름.assets’ 폴더에 복사됩니다."))
            return true
        }
        let importer = ImageImporter(documentURL: documentURL, stagingFolder: imageStagingFolder)
        var lines: [String] = []
        do {
            for file in files { lines.append(try importer.importFile(file)) }
            if let data { lines.append(try importer.importImage(png: data, date: date)) }
        } catch {
            AppLog.error(String(localized: "그림을 넣지 못했습니다"), detail: error.localizedDescription)
            presentImageAlert(String(localized: "그림을 넣지 못했습니다"), detail: error.localizedDescription)
            return true
        }
        let target = range ?? textView.selectedRange()
        let edit = ImageAttachment.insertion(lines, replacing: target, in: storage.string as NSString)
        perform(edit, actionName: String(localized: "그림 넣기"))
        AppLog.info(String(localized: "그림 \(lines.count)개를 넣었습니다"), detail: lines.joined(separator: "\n"))
        return true
    }

    private func presentImageAlert(_ message: String, detail: String) {
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = detail
        if let window { alert.beginSheetModal(for: window) } else { alert.runModal() }
    }

    // MARK: 각주

    /// 각주 참조 ⌘클릭 → 정의 줄의 글 앞, 정의의 라벨 ⌘클릭 → 그 각주의 첫 참조 뒤.
    /// 값은 스타일러가 단 `.mdFootnoteJump`다.
    @discardableResult
    func followFootnote(_ jump: String) -> Bool {
        let text = storage.string as NSString
        let lines = currentLines()
        let definitions = LinkDefinitions(scanning: text, lines: lines)
        let target: Int?
        if jump.hasPrefix("definition:") {
            let label = String(jump.dropFirst("definition:".count))
            target = definitions.footnoteDefinitionLocation(label).flatMap { location in
                lines.first { $0.range.location == location }?.contentRange.location
            }
        } else if jump.hasPrefix("reference:") {
            target = Self.firstFootnoteReference(String(jump.dropFirst("reference:".count)),
                                                 in: text, lines: lines, definitions: definitions)
        } else {
            target = nil
        }
        guard let target, target <= storage.length else { return false }
        let range = NSRange(location: target, length: 0)
        textView.setSelectedRange(range)
        textView.scrollRangeToVisible(range)
        return true
    }

    /// 각주 `label`을 가리키는 첫 참조의 끝. 문서 순서로 찾는다(코드 블록 안은 보지 않는다 —
    /// 줄 판정이 이미 가렸다).
    static func firstFootnoteReference(_ label: String, in text: NSString, lines: [LineToken],
                                       definitions: LinkDefinitions) -> Int? {
        let wanted = LinkDefinitions.normalize(label)
        let syntax = MarkdownSyntax()
        for line in lines where line.contentRange.length > 0 {
            switch line.kind {
            case .codeFence, .codeBody, .linkDefinition, .thematicBreak, .tableDelimiter,
                 .setextUnderline, .blank:
                continue
            default:
                break
            }
            for token in syntax.scanInline(in: text, range: line.contentRange, definitions: definitions) {
                if case let .footnoteReference(found) = token.kind, LinkDefinitions.normalize(found) == wanted {
                    return NSMaxRange(token.range)
                }
            }
        }
        return nil
    }

    // MARK: 줄 편집 (메뉴의 편집 ▸ 줄)

    @objc func moveLinesUpAction(_ sender: Any?) {
        runLineEdit(LineEditing.moveUp, name: String(localized: "줄 옮기기"))
    }

    @objc func moveLinesDownAction(_ sender: Any?) {
        runLineEdit(LineEditing.moveDown, name: String(localized: "줄 옮기기"))
    }

    @objc func duplicateLinesAction(_ sender: Any?) {
        runLineEdit(LineEditing.duplicate, name: String(localized: "줄 복제"))
    }

    @objc func deleteLinesAction(_ sender: Any?) {
        runLineEdit(LineEditing.delete, name: String(localized: "줄 지우기"))
    }

    // MARK: 서식 (메뉴의 서식)

    @objc func formatBoldAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.bold, in: $0, selection: $1) }, name: String(localized: "굵게"))
    }

    @objc func formatItalicAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.italic, in: $0, selection: $1) }, name: String(localized: "기울임"))
    }

    @objc func formatStrikethroughAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.strikethrough, in: $0, selection: $1) },
                    name: String(localized: "취소선"))
    }

    @objc func formatInlineCodeAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.code, in: $0, selection: $1) }, name: String(localized: "인라인 코드"))
    }

    /// 제목 단계는 메뉴 항목의 `tag`가 든다 — 0이 본문, 1~6이 제목.
    @objc func formatHeadingAction(_ sender: Any?) {
        let level = (sender as? NSMenuItem)?.tag ?? 0
        runLineEdit({ MarkdownFormatting.heading(level, in: $0, selection: $1) }, name: String(localized: "제목"))
    }

    @objc func formatLinkAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.link(in: $0, selection: $1) }, name: String(localized: "링크"))
    }

    @objc func formatBulletListAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.bullet, in: $0, selection: $1) }, name: String(localized: "글머리 목록"))
    }

    @objc func formatNumberedListAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.numbered, in: $0, selection: $1) }, name: String(localized: "번호 목록"))
    }

    @objc func formatTaskListAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.task, in: $0, selection: $1) }, name: String(localized: "할 일 목록"))
    }

    @objc func formatQuoteAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.toggle(.quote, in: $0, selection: $1) }, name: String(localized: "인용"))
    }

    @objc func formatCodeBlockAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.codeBlock(in: $0, selection: $1) }, name: String(localized: "코드 블록"))
    }

    @objc func formatTableAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.table(in: $0, selection: $1, columnTitle: { String(localized: "열 \($0)") }) },
                    name: String(localized: "표"))
    }

    @objc func formatRuleAction(_ sender: Any?) {
        runLineEdit({ MarkdownFormatting.rule(in: $0, selection: $1) }, name: String(localized: "구분선"))
    }

    private func runLineEdit(_ rule: (NSString, NSRange) -> TextEdit?, name: String) {
        // 따라 보기(`isFollowing`)에서는 고칠 수 없다 — `perform`도 거절하지만 말없이 지나가므로 여기서 알린다.
        guard textView.isEditable, !textView.hasMarkedText(),
              let edit = rule(storage.string as NSString, textView.selectedRange()) else {
            NSSound.beep()
            return
        }
        perform(edit, actionName: name)
    }
}

// MARK: - Text storage delegate

extension MarkdownEditorView: @preconcurrency NSTextStorageDelegate {

    /// 글자가 바뀌면 줄 표와 블록 표를 낡은 것으로 표시한다. 저장소가 바뀌는 **그 자리에서**
    /// 불리므로 어느 알림보다 먼저다. 스타일러가 속성만 바꾸는 편집은 건드리지 않는다.
    public func textStorage(_ textStorage: NSTextStorage,
                            didProcessEditing editedMask: NSTextStorageEditActions,
                            range editedRange: NSRange, changeInLength delta: Int) {
        if editedMask.contains(.editedCharacters) {
            textDidEdit(range: editedRange, changeInLength: delta)
        }
    }
}

// MARK: - Text view delegate

extension MarkdownEditorView: NSTextViewDelegate {

    public func textDidChange(_ notification: Notification) {
        let edited = textView.selectedRange()
        // Widen by one character each way so a marker completed by this
        // keystroke (`**bold**`) is inside the restyled window.
        let dirty = NSRange(location: max(0, edited.location - 1),
                            length: min(storage.length - max(0, edited.location - 1), edited.length + 2))
        restyle(dirty: dirty)
        // 편집 중에 미뤄 둔 캐럿 줄 바뀜 — 이제 저장소가 편집을 다 처리했다.
        flushPendingCaretTransition()
        if searchState.ranges.isEmpty == false {
            // Matches moved; recompute rather than leave stale highlights.
            scheduleSearchRefresh()
        }
        editorDelegate?.markdownEditorDidChangeText(self)
    }

    public func undoManager(for view: NSTextView) -> UndoManager? {
        undoManagerOverride ?? view.window?.undoManager
    }

    public func textViewDidChangeSelection(_ notification: Notification) {
        updateSelectionHead()
        let new = caretLine()
        let newBlock = blockLine()
        if storage.editedMask.isEmpty {
            restyleSelectionTransition(fromCaret: lastCaretLine, fromBlock: lastBlockLine,
                                       toCaret: new, toBlock: newBlock)
        } else {
            // 글자 편집이 **아직 처리되는 중**이다 — 텍스트 뷰는 붙여넣기 · Enter의 선택 변경을 저장소가 편집을 다 처리하기
            // 전에 알린다(실측: 이 자리의 `editedMask`가 3). 그 안에서 바꾼 속성은 저장소에 남지만 레이아웃 관리자에게 가지
            // 않아, 편집한 글자 밖의 줄은 옛 레이아웃으로 남는다. 캐럿이 나가 표가 격자로 바뀌면 머리 행이 옛 한 줄
            // 높이인 채로 격자 그림이 그 줄에 눌려 원문 위에 겹쳐 그려졌다(사용자가 본 '여러 글자가 겹쳐 보이는' 것).
            // 그래서 편집이 끝난 뒤(`textDidChange`)로 미룬다. 그 알림이 오지 않는 편집에 대비해 다음 차례에도 한 번 본다.
            if pendingCaretTransition == nil {
                pendingCaretTransition = PendingCaretTransition(caret: lastCaretLine,
                                                                block: lastBlockLine)
                DispatchQueue.main.async { [weak self] in self?.flushPendingCaretTransition() }
            }
        }
        lastCaretLine = new
        lastBlockLine = newBlock
        // 같은 줄 안에서 옮겨도 글꼴은 바뀔 수 있다(제목의 `#` 앞 · 굵은 글자 둘레). 편집 중이면 `textDidChange`가 본다.
        syncTypingFont()
        scheduleFormatBar()
    }

    /// 편집 중에 와서 미뤄 둔 캐럿 줄 바뀜을 칠한다. 떠난 줄은 그때의 줄 번호, 들어간 줄은 지금 캐럿의 줄이다.
    private func flushPendingCaretTransition() {
        guard let pending = pendingCaretTransition else { return }
        pendingCaretTransition = nil
        restyleSelectionTransition(fromCaret: pending.caret, fromBlock: pending.block,
                                   toCaret: caretLine(), toBlock: blockLine())
    }

    /// 다른 곳(검색 칸 등)으로 캐럿이 가면 서식 막대를 거둔다.
    public func textDidEndEditing(_ notification: Notification) {
        hideFormatBar()
    }

    /// Enter · Tab · ⇧Tab을 목록 규칙에 먼저 묻는다(`ListEditing`). 한글을 조합하는 중에는
    /// 묻지 않는다 — 그 Enter는 조합을 끝내는 키다.
    public func textView(_ textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        guard !textView.hasMarkedText() else { return false }
        let text = storage.string as NSString
        let selection = textView.selectedRange()
        switch commandSelector {
        case #selector(NSResponder.insertNewline(_:)):
            guard let edit = ListEditing.newline(in: text, selection: selection, lines: currentLines())
            else { return false }
            return perform(edit)
        case #selector(NSResponder.insertTab(_:)), #selector(NSResponder.insertBacktab(_:)):
            let outdent = commandSelector == #selector(NSResponder.insertBacktab(_:))
            let result = ListEditing.indentation(in: text, selection: selection, lines: currentLines(),
                                                 outdent: outdent)
            guard result.handled else { return false }
            if let edit = result.edit {
                perform(edit, actionName: outdent ? String(localized: "내어쓰기") : String(localized: "들여쓰기"))
            }
            return true
        default:
            return false
        }
    }

    public func textView(_ textView: NSTextView, clickedOnLink link: Any, at charIndex: Int) -> Bool {
        if let url = link as? String {
            editorDelegate?.markdownEditor(self, didClickLink: url)
            return true
        }
        return false
    }

    private func scheduleSearchRefresh() {
        guard !pendingRestyle else { return }
        pendingRestyle = true
        let delay = DocumentSearch.debounce(forDocumentLength: storage.length)
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            self.pendingRestyle = false
            let text = self.storage.string as NSString
            self.searchState.ranges = DocumentSearch.matches(in: text, query: self.currentQuery)
            if let index = self.searchState.currentIndex, index >= self.searchState.ranges.count {
                self.searchState.currentIndex = self.searchState.ranges.isEmpty ? nil : 0
            }
            self.restyleAll()
        }
    }
}

// MARK: - Glyph hiding

extension MarkdownEditorView: @preconcurrency NSLayoutManagerDelegate {

    /// Where "the markers disappear" happens.
    ///
    /// A character carrying `.mdHiddenMarker` is reported as a CONTROL
    /// character, and the companion callback below gives control characters
    /// zero advancement — so the marker occupies no width while staying in the
    /// document. The obvious-looking alternative, handing back the `.null`
    /// glyph property, measurably corrupts the character-to-glyph mapping for
    /// the rest of the run: with `.null` on the `# ` of a heading, the text
    /// after the first word stopped being drawn at all.
    public func layoutManager(_ layoutManager: NSLayoutManager,
                              shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
                              properties props: UnsafePointer<NSLayoutManager.GlyphProperty>,
                              characterIndexes charIndexes: UnsafePointer<Int>,
                              font aFont: NSFont,
                              forGlyphRange glyphRange: NSRange) -> Int {
        let count = glyphRange.length
        var adjusted = [NSLayoutManager.GlyphProperty](repeating: [], count: count)
        var changed = false

        for i in 0 ..< count {
            adjusted[i] = props[i]
            let charIndex = charIndexes[i]
            guard charIndex < storage.length else { continue }
            if storage.attribute(.mdHiddenMarker, at: charIndex, effectiveRange: nil) != nil {
                adjusted[i].insert(.controlCharacter)
                changed = true
            }
        }

        guard changed else { return 0 }
        layoutManager.setGlyphs(glyphs, properties: &adjusted, characterIndexes: charIndexes,
                                font: aFont, forGlyphRange: glyphRange)
        return count
    }

    /// 레이아웃이 한 차례 끝나면 그려 둔 장식(코드 블록 바탕·인용 막대)이 옮겨 갔는지 본다
    /// (`DecoratedTextView.revalidateDecorations`).
    ///
    /// 왜(실측, 앱에서 문서를 열고 3~5초 뒤 찍은 창, Solarized·GitHub 다크): 코드 블록 바탕이 블록 자리가
    /// 아니라 그보다 450pt 위, 제목 위의 빈 줄에 띠로 남아 있었다(15초 뒤에는 없었다). 끊어 놓기
    /// (`allowsNonContiguousLayout`)는 아직 놓지 않은 구간을 어림으로 두고 먼저 그린다. 어림 자리에 그린
    /// 바탕은 글자가 아니라 레이아웃 관리자가 모르는 그림이라, 자리가 고쳐진 뒤에도 옛 자리를 다시 그려
    /// 주지 않는다. 기본 테마의 코드 바탕은 아주 옅어 눈에 띄지 않았다.
    /// 그 자리에서 레이아웃을 묻지 않고 다음 차례로 미룬다 — 레이아웃 알림 안에서 레이아웃을 물으면 다시
    /// 레이아웃이 돈다.
    public func layoutManager(_ layoutManager: NSLayoutManager, didCompleteLayoutFor textContainer: NSTextContainer?,
                              atEnd layoutFinishedFlag: Bool) {
        guard !decorationCheckScheduled else { return }
        decorationCheckScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.decorationCheckScheduled = false
            self.textView.revalidateDecorations()
        }
    }

    public func layoutManager(_ layoutManager: NSLayoutManager,
                              shouldUse action: NSLayoutManager.ControlCharacterAction,
                              forControlCharacterAt charIndex: Int) -> NSLayoutManager.ControlCharacterAction {
        if charIndex < storage.length,
           storage.attribute(.mdHiddenMarker, at: charIndex, effectiveRange: nil) != nil {
            return .zeroAdvancement
        }
        return action
    }

    /// 그림으로 그린 인라인 수식의 **가운데서는 줄을 바꾸지 않는다.**
    ///
    /// 수식 자리는 투명한 글자 몇 개이고 그 안에 공백이 있을 수 있다(`$a + b$`). 거기서 줄이 바뀌면
    /// 그림을 놓을 자리가 두 줄로 나뉘어, 그림이 앞 줄에만 그려지고 뒤 줄에는 빈 자리가 남는다.
    /// 여는 `$` 앞에서는 바꿀 수 있다 — 수식 전체가 다음 줄로 내려간다.
    public func layoutManager(_ layoutManager: NSLayoutManager,
                              shouldBreakLineByWordBeforeCharacterAt charIndex: Int) -> Bool {
        !Self.isInsideInlineMath(charIndex, ranges: styler.inlineMathPlacements.map(\.range))
    }

    /// `charIndex`가 수식 자리의 **첫 글자 뒤**에 있는가. `ranges`는 위치 순이라 이분 탐색한다 —
    /// 줄을 바꿀 수 있는 자리마다 불리므로 수식이 많은 문서에서 훑으면 레이아웃이 느려진다.
    nonisolated static func isInsideInlineMath(_ charIndex: Int, ranges: [NSRange]) -> Bool {
        guard !ranges.isEmpty else { return false }
        var lo = 0, hi = ranges.count - 1
        while lo < hi {
            let mid = (lo + hi + 1) / 2
            if ranges[mid].location <= charIndex { lo = mid } else { hi = mid - 1 }
        }
        let range = ranges[lo]
        return charIndex > range.location && charIndex < NSMaxRange(range)
    }
}
