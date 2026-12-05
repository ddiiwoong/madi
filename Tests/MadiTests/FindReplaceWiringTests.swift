import AppKit
import XCTest

/// 찾아 바꾸기의 **배선** — 메뉴 · 단축키, 막대 열고 닫기, 편집기의 바꾸기가 실행 취소 한 번인지,
/// 고칠 수 없는 문서에서 꺼지는지. 규칙 자체는 `DocumentReplaceTests`가 본다.
///
/// 창은 화면 밖에 만들고 설정은 디스크에 쓰지 않는다(`DocumentWindowControllerTests`와 같다).
@MainActor
final class FindReplaceWiringTests: XCTestCase {

    private var controllers: [DocumentWindowController] = []
    private var documents: [MarkdownDocument] = []
    private var savedMainMenu: NSMenu?

    override func setUp() async throws {
        let app = NSApplication.shared
        savedMainMenu = app.mainMenu
        app.mainMenu = AppMenu.mainMenu()
    }

    override func tearDown() async throws {
        for controller in controllers {
            controller.document?.removeWindowController(controller)
            controller.window?.orderOut(nil)
        }
        controllers = []
        documents = []
        NSApplication.shared.mainMenu = savedMainMenu
    }

    private func open(_ markdown: String) -> (MarkdownDocument, DocumentWindowController) {
        let store = PreferenceStore(defaults: MemoryDefaults())
        store.save(.standard)
        let document = MarkdownDocument()
        document.markdown = markdown
        let controller = DocumentWindowController(preferences: store, autosavesFrame: false)
        document.addWindowController(controller)
        controller.window?.setFrameOrigin(NSPoint(x: -20000, y: 0))
        controller.window?.orderBack(nil)
        controller.load(markdown: markdown)
        controllers.append(controller)
        documents.append(document)
        return (document, controller)
    }

    /// 이벤트로 묶지 않는 실행 취소 관리자 — 시험은 한 차례 안에서 도므로 직접 묶는다
    /// (`DocumentWindowControllerTests.testFormatCommandsEditTheSourceAndUndoInOneStep`와 같다).
    private func manualUndo(for editor: MarkdownEditorView) -> UndoManager {
        let undo = UndoManager()
        undo.groupsByEvent = false
        editor.undoManagerOverride = undo
        return undo
    }

    private func find(_ item: NSMenuItem?) throws -> NSMenuItem { try XCTUnwrap(item) }

    private func menuItem(withAction action: Selector) -> NSMenuItem? {
        func walk(_ menu: NSMenu) -> NSMenuItem? {
            for item in menu.items {
                if item.action == action { return item }
                if let submenu = item.submenu, let found = walk(submenu) { return found }
            }
            return nil
        }
        return NSApplication.shared.mainMenu.flatMap(walk)
    }

    // MARK: 메뉴와 단축키

    /// 편집 ▸ 찾기 묶음에 `찾아 바꾸기…`가 있고 단축키가 ⌥⌘F다.
    func testEditMenuHasFindAndReplaceOnOptionCommandF() throws {
        let item = try find(menuItem(withAction: #selector(DocumentWindowController.showFindReplaceAction(_:))))
        XCTAssertEqual(item.title, "찾아 바꾸기…")
        XCTAssertEqual(item.keyEquivalent, "f")
        XCTAssertEqual(item.keyEquivalentModifierMask, [.command, .option])
        // 찾기 명령들 바로 뒤에 온다.
        let parent = try XCTUnwrap(item.menu)
        let titles = parent.items.map(\.title)
        let replace = try XCTUnwrap(titles.firstIndex(of: "찾아 바꾸기…"))
        let previous = try XCTUnwrap(titles.firstIndex(of: "이전 찾기"))
        XCTAssertEqual(replace, previous + 1)
    }

    /// ⌥⌘F는 다른 명령이 쓰지 않는다 — 메뉴 바 전체에서 같은 단축키가 하나뿐인지 센다.
    func testOptionCommandFIsNotTakenTwice() throws {
        var hits: [String] = []
        func walk(_ menu: NSMenu) {
            for item in menu.items {
                if item.keyEquivalent.lowercased() == "f",
                   item.keyEquivalentModifierMask == [.command, .option] {
                    hits.append(item.title)
                }
                if let submenu = item.submenu { walk(submenu) }
            }
        }
        walk(try XCTUnwrap(NSApplication.shared.mainMenu))
        XCTAssertEqual(hits, ["찾아 바꾸기…"])
    }

    // MARK: 막대 열고 닫기

    func testBarOpensOnTheMenuCommandAndClosesOnEscape() throws {
        let (_, controller) = open("ab ab\n")
        XCTAssertFalse(controller.isShowingReplaceBar, "쓸 때만 보인다")
        controller.showFindReplaceAction(nil)
        XCTAssertTrue(controller.isShowingReplaceBar)
        // ⎋ — 막대의 바꿀 말 칸에서 누른 것과 같다.
        _ = controller.replaceBar.control(controller.replaceBar.replaceField,
                                          textView: NSTextView(),
                                          doCommandBy: #selector(NSResponder.cancelOperation(_:)))
        XCTAssertFalse(controller.isShowingReplaceBar)
    }

    /// 도구 막대에는 칸을 더하지 않는다 — 좁은 창에서 서식 묶음이 먼저 밀려 들어간다.
    func testToolbarItemsAreUnchanged() throws {
        let (_, controller) = open("본문\n")
        let toolbar = try XCTUnwrap(controller.window?.toolbar)
        let identifiers = controller.toolbarDefaultItemIdentifiers(toolbar).map(\.rawValue)
        XCTAssertFalse(identifiers.contains { $0.contains("replace") })
        XCTAssertEqual(identifiers.filter { !$0.hasPrefix("NSToolbar") },
                       ["sidebar", "heading", "format", "blocks", "matches", "search", "view", "burger"])
    }

    /// 아이콘은 도구 막대 · 서식 막대와 같은 10pt다.
    func testBarIconKeepsTheTenPointRule() {
        XCTAssertEqual(ReplaceBarView.symbolPointSize, 10)
        XCTAssertEqual(ReplaceBarView.symbolPointSize, DocumentWindowController.toolbarSymbolPointSize)
        XCTAssertEqual(ReplaceBarView.symbolPointSize, FormatBarView.symbolPointSize)
    }

    /// 몇 곳을 바꿨는지 알리는 글칸이 도구 막대의 일치 개수와 같은 결이다(11pt · 보조 색).
    func testCountLabelMatchesTheFindCountStyle() throws {
        let (_, controller) = open("ab ab\n")
        XCTAssertEqual(controller.replaceBar.countLabel.font, controller.matchLabel.font)
        XCTAssertEqual(controller.replaceBar.countLabel.textColor, controller.matchLabel.textColor)
    }

    // MARK: 바꾸기

    func testReplaceOneReplacesTheCurrentMatchAndMovesToTheNext() throws {
        let (_, controller) = open("ab ab ab\n")
        let editor = controller.editor
        controller.startSearch("ab")
        XCTAssertEqual(editor.currentSearchMatch, 0)

        controller.showFindReplaceAction(nil)
        controller.replaceBar.replaceField.stringValue = "XY"
        controller.replaceCurrentMatch()

        XCTAssertEqual(editor.markdown, "XY ab ab\n")
        XCTAssertEqual(editor.searchMatchCount, 2, "남은 두 곳")
        XCTAssertEqual(editor.currentSearchMatch, 0, "캐럿 뒤의 첫 일치가 지금 찾은 곳")
        XCTAssertEqual(controller.replaceBar.countLabel.stringValue, "1곳 바꿈")
    }

    func testReplaceAllReportsTheCountLikeTheFindField() throws {
        let (_, controller) = open("ab ab ab\n")
        let editor = controller.editor
        controller.startSearch("ab")
        controller.showFindReplaceAction(nil)
        controller.replaceBar.replaceField.stringValue = "X"
        controller.replaceAllMatches()

        XCTAssertEqual(editor.markdown, "X X X\n")
        XCTAssertEqual(controller.replaceBar.countLabel.stringValue, "3곳 바꿈")
        XCTAssertEqual(editor.searchMatchCount, 0)
        XCTAssertEqual(controller.matchLabel.stringValue, "일치 없음")
    }

    func testEmptyReplacementDeletesTheMatches() throws {
        let (_, controller) = open("큰글 큰글\n")
        controller.startSearch("큰")
        controller.showFindReplaceAction(nil)
        controller.replaceBar.replaceField.stringValue = ""
        controller.replaceAllMatches()
        XCTAssertEqual(controller.editor.markdown, "글 글\n")
    }

    func testNothingToReplaceIsSaidNotSilent() throws {
        let (_, controller) = open("ab\n")
        controller.startSearch("zz")
        controller.showFindReplaceAction(nil)
        controller.replaceBar.replaceField.stringValue = "X"
        controller.replaceAllMatches()
        XCTAssertEqual(controller.editor.markdown, "ab\n")
        XCTAssertEqual(controller.replaceBar.countLabel.stringValue, "바꿀 곳이 없습니다")
    }

    // MARK: 실행 취소

    /// `바꾸기` 한 번 = 실행 취소 한 번.
    func testReplaceOneUndoesInOneStep() throws {
        let (_, controller) = open("ab ab\n")
        let editor = controller.editor
        let undo = manualUndo(for: editor)
        editor.applySearch(query: "ab")
        let editsBefore = editor.blockRevision
        undo.beginUndoGrouping()
        XCTAssertTrue(editor.replaceCurrentMatch(with: "XY"))
        undo.endUndoGrouping()
        XCTAssertEqual(editor.blockRevision - editsBefore, 1, "글자 편집 하나")
        XCTAssertEqual(editor.markdown, "XY ab\n")
        XCTAssertEqual(undo.undoActionName, "바꾸기")
        undo.undo()
        XCTAssertEqual(editor.markdown, "ab ab\n")
        XCTAssertFalse(undo.canUndo, "한 번으로 다 돌아간다")
    }

    /// `모두 바꾸기` = 전체가 실행 취소 **한 번**. 곳마다 따로 남지 않는다.
    func testReplaceAllUndoesInOneStep() throws {
        let (_, controller) = open("ab ab ab ab ab\n")
        let editor = controller.editor
        let undo = manualUndo(for: editor)
        editor.applySearch(query: "ab")
        // 글자 편집이 몇 번 일어났는지 — 저장소가 글자가 바뀔 때마다 올린다(`blockRevision`). 실행 취소는
        // `NSTextView`가 글자 편집마다 하나씩 등록하므로, **편집이 하나**라는 것이 곧 실행 취소도 하나라는 것이다.
        // 이 시험의 `beginUndoGrouping`이 여러 등록을 한 묶음으로 싸 버리므로 `canUndo`만으로는 쪼개짐을 못 본다.
        let editsBefore = editor.blockRevision
        undo.beginUndoGrouping()
        XCTAssertEqual(editor.replaceAllMatches(with: "XYZ"), 5)
        undo.endUndoGrouping()
        XCTAssertEqual(editor.blockRevision - editsBefore, 1, "다섯 곳이 글자 편집 **하나**다")
        XCTAssertEqual(editor.markdown, "XYZ XYZ XYZ XYZ XYZ\n")
        XCTAssertEqual(undo.undoActionName, "모두 바꾸기")
        undo.undo()
        XCTAssertEqual(editor.markdown, "ab ab ab ab ab\n", "다섯 곳이 한 번에 돌아온다")
        XCTAssertFalse(undo.canUndo)
    }

    /// 큰 문서에서 모두 바꾸기가 **곳마다** 다시 칠하지 않는다 — 일치 수와 상관없이 전체 패스는 한 번이다.
    func testReplaceAllRestylesOnceRegardlessOfMatchCount() throws {
        let many = String(repeating: "ab 사이 글 ", count: 200) + "\n"
        let (_, controller) = open(many)
        let editor = controller.editor
        // 실행 취소를 단언하지 않는 시험은 이벤트로 묶는 기본 관리자를 쓴다 — 묶지 않는 관리자
        // (`manualUndo`)는 묶음 없이 등록하면 그 자리에서 예외를 던진다(실측).
        editor.undoManagerOverride = UndoManager()
        editor.applySearch(query: "ab")
        XCTAssertEqual(editor.searchMatchCount, 200, "시험의 전제 — 일치가 200곳이다")
        let restylesBefore = editor.fullRestyleCount
        let editsBefore = editor.blockRevision
        XCTAssertEqual(editor.replaceAllMatches(with: "X"), 200)
        XCTAssertEqual(editor.blockRevision - editsBefore, 1, "글자 편집은 200번이 아니라 한 번이다")
        XCTAssertEqual(editor.fullRestyleCount - restylesBefore, 1,
                       "찾기 표시 한 번 — 곳마다 칠하면 200이 넘는다")
    }

    // MARK: 고칠 수 없는 문서

    /// 따라 보기(⌥⌘L)는 고칠 수 없게 한다 — 바꾸기 칸과 단추가 꺼지고, 편집기도 바꾸기를 거절한다.
    func testFollowModeTurnsReplaceOff() throws {
        let (_, controller) = open("ab ab\n")
        let editor = controller.editor
        controller.startSearch("ab")
        controller.showFindReplaceAction(nil)
        XCTAssertTrue(controller.replaceBar.replaceButton.isEnabled)

        controller.setFollowing(true)
        XCTAssertFalse(editor.canReplace)
        XCTAssertFalse(controller.replaceBar.replaceButton.isEnabled)
        XCTAssertFalse(controller.replaceBar.replaceAllButton.isEnabled)
        XCTAssertFalse(controller.replaceBar.replaceField.isEnabled)
        XCTAssertEqual(controller.replaceBar.countLabel.stringValue, "지금은 문서를 고칠 수 없습니다")

        controller.replaceBar.replaceField.stringValue = "X"
        controller.replaceCurrentMatch()
        controller.replaceAllMatches()
        XCTAssertEqual(editor.markdown, "ab ab\n", "따라 보기에서는 글이 바뀌지 않는다")
        XCTAssertFalse(editor.replaceCurrentMatch(with: "X"))
        XCTAssertEqual(editor.replaceAllMatches(with: "X"), 0)

        controller.setFollowing(false)
        XCTAssertTrue(controller.replaceBar.replaceButton.isEnabled)
        XCTAssertEqual(controller.replaceBar.countLabel.stringValue, "")
    }

    /// 찾고 있지 않으면 바꿀 것이 없다.
    func testReplaceWithoutASearchDoesNothing() throws {
        let (_, controller) = open("ab ab\n")
        let editor = controller.editor
        XCTAssertNil(editor.currentSearchMatch)
        XCTAssertFalse(editor.replaceCurrentMatch(with: "X"))
        XCTAssertEqual(editor.replaceAllMatches(with: "X"), 0)
        XCTAssertEqual(editor.markdown, "ab ab\n")
    }

    /// 찾은 뒤 글이 바뀌면 낡은 범위로 바꾸지 않는다.
    func testStaleMatchIsNotReplaced() throws {
        let (_, controller) = open("ab 뒤\n")
        let editor = controller.editor
        // 실행 취소를 단언하지 않는 시험은 이벤트로 묶는 기본 관리자를 쓴다 — 묶지 않는 관리자
        // (`manualUndo`)는 묶음 없이 등록하면 그 자리에서 예외를 던진다(실측).
        editor.undoManagerOverride = UndoManager()
        editor.applySearch(query: "ab")
        XCTAssertEqual(editor.searchMatchCount, 1)
        // 찾은 자리의 글자를 지운다 — 찾기 다시 세기는 디바운스로 미뤄져 범위가 낡은 채 남는다.
        editor.markdown = "cd 뒤\n"
        XCTAssertFalse(editor.replaceCurrentMatch(with: "X"))
        XCTAssertEqual(editor.markdown, "cd 뒤\n")
    }

    // MARK: 숨긴 표식 둘레 — 찾은 글자와 바뀐 글자가 같다

    /// 라이브 프리뷰가 `**`를 폭 0으로 그려도 글자는 문서에 남아 있다. 바꾸기는 그 **원문** 위에서 돈다.
    func testReplaceAroundHiddenMarkersEditsTheSource() throws {
        let (_, controller) = open("앞 **굵게** 과 **굵게** 뒤\n")
        let editor = controller.editor
        // 실행 취소를 단언하지 않는 시험은 이벤트로 묶는 기본 관리자를 쓴다 — 묶지 않는 관리자
        // (`manualUndo`)는 묶음 없이 등록하면 그 자리에서 예외를 던진다(실측).
        editor.undoManagerOverride = UndoManager()
        editor.applySearch(query: "굵게")
        XCTAssertEqual(editor.searchMatchCount, 2)
        XCTAssertEqual(editor.replaceAllMatches(with: "진하게"), 2)
        XCTAssertEqual(editor.markdown, "앞 **진하게** 과 **진하게** 뒤\n", "표식은 그대로, 안쪽 글자만")
    }

    func testMarkersThemselvesCanBeReplaced() throws {
        let (_, controller) = open("**굵게** 뒤\n")
        let editor = controller.editor
        // 실행 취소를 단언하지 않는 시험은 이벤트로 묶는 기본 관리자를 쓴다 — 묶지 않는 관리자
        // (`manualUndo`)는 묶음 없이 등록하면 그 자리에서 예외를 던진다(실측).
        editor.undoManagerOverride = UndoManager()
        editor.applySearch(query: "**")
        XCTAssertEqual(editor.replaceAllMatches(with: "_"), 2)
        XCTAssertEqual(editor.markdown, "_굵게_ 뒤\n")
    }
}
