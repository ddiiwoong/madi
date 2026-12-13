import AppKit
import XCTest

/// 문서 창(`DocumentWindowController`) — 전에는 앱을 띄워 눈으로만 확인하던 것들.
///
/// 창은 화면 밖에 만든다. 설정은 디스크에 쓰지 않는 저장소(`MemoryDefaults`)이고 창 자리도
/// 저장하지 않는다 — 켜 두면 테스트 프로세스의 설정 파일에 창 자리가 써진다.
@MainActor
final class DocumentWindowControllerTests: XCTestCase {

    private var controllers: [DocumentWindowController] = []
    /// 문서를 쥐고 있는다. 창 컨트롤러의 `document`는 **잡지 않는 참조**라, 문서가 먼저 풀리면
    /// 매달린 포인터가 된다(실측: 정리하다 죽었다). 앱에서는 문서 컨트롤러가 쥔다.
    private var documents: [MarkdownDocument] = []
    private var savedMainMenu: NSMenu?

    override func setUp() async throws {
        // 체크 표시는 앱 메뉴에 단다. 테스트 프로세스에는 메뉴가 없으므로 앱의 것을 세운다.
        // 앱을 띄우지 않는 테스트라 `NSApp`은 누가 `shared`를 부르기 전까지 nil이다.
        let app = NSApplication.shared
        savedMainMenu = app.mainMenu
        app.mainMenu = AppMenu.mainMenu()
    }

    override func tearDown() async throws {
        for controller in controllers {
            if let session = controller.sideBySide {
                controller.window?.attachedSheet.map { controller.window?.endSheet($0) }
                session.document.updateChangeCount(.changeCleared)
                controller.closeSideBySide()
            }
        }
        for controller in controllers {
            controller.document?.removeWindowController(controller)
            controller.window?.orderOut(nil)
        }
        controllers = []
        documents = []
        NSApplication.shared.mainMenu = savedMainMenu
    }

    private func open(_ markdown: String, preferences: EditorPreferences = .standard,
                      store given: PreferenceStore? = nil)
        -> (MarkdownDocument, DocumentWindowController) {
        let store = given ?? PreferenceStore(defaults: MemoryDefaults())
        store.save(preferences)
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

    private func registerBundledFonts() {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let fonts = root.appendingPathComponent("Sources/Madi/Resources/Fonts")
        XCTAssertTrue(BundledFonts.register(from: fonts).isEmpty)
    }

    private func font(of needle: String, in editor: MarkdownEditorView) -> NSFont? {
        let storage = editor.textView.textStorage!
        let range = (storage.string as NSString).range(of: needle)
        guard range.location != NSNotFound else { return nil }
        return storage.attribute(.font, at: range.location, effectiveRange: nil) as? NSFont
    }

    /// 도구 막대의 칸이 눌려 있는가. 묶음은 사이드바(`목차 · 폴더 · 최근`)와 보기(`원본 보기 · 나란히 번역`) 둘이다.
    private func isPressed(_ label: String, in controller: DocumentWindowController) -> Bool? {
        for group in [controller.sidebarGroup, controller.viewGroup].compactMap({ $0 }) {
            if let index = group.subitems.firstIndex(where: { $0.label == label }) { return group.isSelected(at: index) }
        }
        return nil
    }

    /// 칸을 누른다 — AppKit이 하듯 그 칸의 눌림을 뒤집고 묶음의 action을 보낸다.
    private func press(_ label: String, in controller: DocumentWindowController) {
        for group in [controller.sidebarGroup, controller.viewGroup].compactMap({ $0 }) {
            guard let index = group.subitems.firstIndex(where: { $0.label == label }) else { continue }
            group.setSelected(!group.isSelected(at: index), at: index)
            guard let action = group.action else { return XCTFail("\(label) 묶음에 action이 없다") }
            XCTAssertTrue(NSApp.sendAction(action, to: group.target, from: group))
            return
        }
        XCTFail("\(label) 칸이 없다")
    }

    /// 사이드바 토글은 상태를 다음 순회에서 싣는다(접히는 움직임이 끝난 뒤의 상태를 읽는다).
    private func settle() async {
        // 메인 큐에 걸린 일(`DispatchQueue.main.async`)이 돌 때까지 기다린다.
        await withCheckedContinuation { continuation in
            DispatchQueue.main.async { continuation.resume() }
        }
        try? await Task.sleep(nanoseconds: 50_000_000)
    }

    private func menuItem(for action: Selector, in menu: NSMenu? = NSApp.mainMenu) -> NSMenuItem? {
        for item in menu?.items ?? [] {
            if item.action == action { return item }
            if let found = menuItem(for: action, in: item.submenu) { return found }
        }
        return nil
    }

    // MARK: 도구 막대 토글

    /// 목차·폴더·최근은 순간 단추가 아니라 **토글**이다 — 눌린 칸이 곧 열린 사이드바 탭이다. 단축키·메뉴로 열어도
    /// 칸이 따라온다.
    func testSidebarTogglesShowWhichPanelIsOpen() async {
        let (_, controller) = open("# 제목\n\n본문\n")
        XCTAssertEqual(isPressed("목차", in: controller), false, "처음에는 사이드바가 닫혀 있다")

        controller.showOutlineAction(nil)
        await settle()
        XCTAssertEqual(isPressed("목차", in: controller), true)
        XCTAssertEqual(isPressed("최근", in: controller), false)

        controller.showRecentAction(nil)
        await settle()
        XCTAssertEqual(isPressed("목차", in: controller), false, "다른 탭으로 바꾸면 앞의 칸이 풀린다")
        XCTAssertEqual(isPressed("최근", in: controller), true)

        controller.showRecentAction(nil)
        await settle()
        XCTAssertEqual(isPressed("최근", in: controller), false, "같은 칸을 다시 누르면 닫힌다")
    }

    /// 칸을 **눌러서**: 목차를 누르면 열리고, 폴더를 누르면 폴더 탭으로 바뀌며(한 칸만 눌린다), 눌린 칸을 다시
    /// 누르면 닫힌다.
    func testPressingSidebarSegmentsOpensSwitchesAndCloses() async {
        let (_, controller) = open("# 제목\n\n본문\n")
        press("목차", in: controller)
        await settle()
        XCTAssertEqual(controller.openSidebarTab, 0)
        XCTAssertEqual(["목차", "폴더", "최근"].map { isPressed($0, in: controller) }, [true, false, false])

        press("폴더", in: controller)
        await settle()
        XCTAssertEqual(controller.openSidebarTab, 1)
        XCTAssertEqual(["목차", "폴더", "최근"].map { isPressed($0, in: controller) }, [false, true, false],
                       "두 칸이 함께 눌리지 않는다")

        press("폴더", in: controller)
        await settle()
        XCTAssertNil(controller.openSidebarTab, "닫혔다")
        XCTAssertEqual(["목차", "폴더", "최근"].map { isPressed($0, in: controller) }, [false, false, false])
    }

    /// 보기 묶음의 원본 보기 칸을 누르면 원본 보기가 켜지고 꺼진다.
    func testPressingTheSourceSegmentTogglesCodeView() {
        let (_, controller) = open("**굵게**\n")
        press("원본 보기", in: controller)
        XCTAssertTrue(controller.editor.isCodeView)
        XCTAssertEqual(isPressed("원본 보기", in: controller), true)
        XCTAssertEqual(isPressed("나란히 번역", in: controller), false, "다른 칸은 그대로")
        press("원본 보기", in: controller)
        XCTAssertFalse(controller.editor.isCodeView)
        XCTAssertEqual(isPressed("원본 보기", in: controller), false)
    }

    // MARK: 원본 보기 — 세 곳이 같은 상태

    func testCodeViewIsShownOnEverySurface() {
        let (_, controller) = open("**굵게**\n")
        let toggle = #selector(DocumentWindowController.toggleCodeViewAction(_:))
        guard let item = menuItem(for: toggle) else { return XCTFail("원본 보기 메뉴 항목이 없다") }

        controller.toggleCodeViewAction(nil)
        XCTAssertTrue(controller.editor.isCodeView)
        XCTAssertEqual(isPressed("원본 보기", in: controller), true, "도구 막대")
        XCTAssertEqual(item.state, .on, "메뉴 체크")
        XCTAssertEqual(controller.window?.subtitle, "원본 보기", "창 부제")

        controller.toggleCodeViewAction(nil)
        XCTAssertFalse(controller.editor.isCodeView)
        XCTAssertEqual(isPressed("원본 보기", in: controller), false)
        XCTAssertEqual(item.state, .off)
        XCTAssertEqual(controller.window?.subtitle, "")
    }

    /// 도구 막대는 시스템 분할 단추 두 덩이다 — 사이드바(목차 · 폴더 · 최근) | 찾기 | 보기(원본 보기 · 나란히
    /// 번역), 그리고 맨 오른쪽 버거 메뉴. 직접 만든 단추(`NSButton`)를 끼워 넣은 칸이 없다(그렇게 하면 칸마다 따로
    /// 테두리가 생겨 제각각이었다). 사이드바 칸은 사이드바 탭과 같은 이름·차례다. '열기'는 없다. 처음에는 아이콘만
    /// 보인다.
    func testToolbarIsTwoSystemGroups() throws {
        let (_, controller) = open("본문\n")
        let toolbar = try XCTUnwrap(controller.window?.toolbar)
        XCTAssertEqual(toolbar.displayMode, .iconOnly, "macOS 앱의 기본 모양")
        let flexible = NSToolbarItem.Identifier.flexibleSpace.rawValue
        XCTAssertEqual(toolbar.items.map(\.itemIdentifier.rawValue), [
            "sidebar", flexible, "heading", "format", "blocks", flexible, "matches", "search", "view", "burger",
        ])
        let sidebar = try XCTUnwrap(controller.sidebarGroup)
        let view = try XCTUnwrap(controller.viewGroup)
        XCTAssertEqual(sidebar.subitems.map(\.label), ["목차", "폴더", "최근"])
        XCTAssertEqual(view.subitems.map(\.label), ["원본 보기", "나란히 번역"])
        XCTAssertEqual(sidebar.selectionMode, .selectAny, "사이드바가 닫히면 눌린 칸이 없어야 한다")
        for group in [sidebar, view] {
            XCTAssertNil(group.view, "시스템이 그리는 분할 단추다")
            XCTAssertTrue(group.subitems.allSatisfy { $0.image != nil && $0.view == nil && !($0.toolTip ?? "").isEmpty })
        }
        // 사이드바 칸의 이름은 사이드바 탭의 이름과 같다.
        let tabs = try XCTUnwrap(controller.window?.contentView.map(Self.views)?.compactMap { $0 as? NSTabView }
            .first { $0.tabViewItems.count == 3 })
        XCTAssertEqual(tabs.tabViewItems.map(\.label), sidebar.subitems.map(\.label))
        XCTAssertFalse(toolbar.items.contains { $0.view is NSButton }, "직접 만든 단추가 없다")
    }

    private static func views(_ view: NSView) -> [NSView] {
        [view] + view.subviews.flatMap(views)
    }

    /// 도구 막대를 우클릭해 '아이콘과 텍스트'로 바꾸면 기억해, 다음 창도 그렇게 연다. 기본(아이콘만)으로 돌리면
    /// 적어 둔 값을 지운다 — 기본을 적어 두면 기본이 바뀌어도 따라오지 않는다(실측: 이름을 보이던 판의 값이 남았다).
    func testToolbarDisplayModeIsRemembered() throws {
        let store = PreferenceStore(defaults: MemoryDefaults())
        let (_, first) = open("본문\n", store: store)
        XCTAssertNil(store.toolbarDisplayMode, "창을 여는 것만으로는 적지 않는다")
        let toolbar = try XCTUnwrap(first.window?.toolbar)
        toolbar.displayMode = .iconAndLabel
        XCTAssertEqual(store.toolbarDisplayMode, "iconAndLabel")
        let (_, second) = open("본문\n", store: store)
        XCTAssertEqual(second.window?.toolbar?.displayMode, .iconAndLabel)
        if #available(macOS 15.0, *) { XCTAssertTrue(toolbar.allowsDisplayModeCustomization) }
        // 이름이 같은 도구 막대는 한 프로세스 안에서 보이기를 함께 쓴다 — 기본으로 돌려 다음 시험에 남기지 않는다.
        toolbar.displayMode = .iconOnly
        XCTAssertNil(store.toolbarDisplayMode)
    }

    // MARK: 버거 메뉴 — 메뉴 바와 같은 내용

    /// 버거 메뉴를 연다 — AppKit이 메뉴를 보이기 직전에 하듯 `menuNeedsUpdate`를 부른다.
    private func openBurger(of controller: DocumentWindowController) throws -> NSMenu {
        let menu = try XCTUnwrap(controller.burgerItem?.menu)
        try XCTUnwrap(menu.delegate).menuNeedsUpdate?(menu)
        return menu
    }

    /// 두 메뉴가 같은가 — 항목마다 이름 · 동작 · 대상 · 단축키 · 숨김 · 체크 · 딸린 값, 하위 메뉴는 끝까지.
    /// 같은 **객체**는 아니어야 한다(메뉴 바에서 항목을 빼 오면 메뉴 바가 비게 된다).
    private func assertSameMenu(_ copy: NSMenu, _ source: NSMenu, path: String,
                                file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertFalse(copy === source, "\(path): 메뉴 바의 메뉴를 그대로 옮겨 왔다", file: file, line: line)
        XCTAssertEqual(copy.items.count, source.items.count, "\(path): 항목 수", file: file, line: line)
        for (mine, theirs) in zip(copy.items, source.items) {
            assertSameItem(mine, theirs, path: "\(path) › \(theirs.isSeparatorItem ? "—" : theirs.title)",
                           file: file, line: line)
        }
    }

    /// 두 항목이 같은가 — `assertSameMenu`의 한 칸. `checksAction`을 끄는 것은 버거 메뉴 **맨 위**의 하위 메뉴
    /// 항목뿐이다: 끌어내림 단추가 맨 위의 동작 없는 항목에 자기 동작(`_popUpItemAction:`)을 단다(실측).
    private func assertSameItem(_ mine: NSMenuItem, _ theirs: NSMenuItem, path here: String, checksAction: Bool = true,
                                file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertFalse(mine === theirs, "\(here): 같은 항목 객체", file: file, line: line)
        XCTAssertEqual(mine.isSeparatorItem, theirs.isSeparatorItem, here, file: file, line: line)
        XCTAssertEqual(mine.title, theirs.title, here, file: file, line: line)
        if checksAction { XCTAssertEqual(mine.action, theirs.action, here, file: file, line: line) }
        XCTAssertTrue(mine.target === theirs.target, "\(here): 대상", file: file, line: line)
        XCTAssertEqual(mine.keyEquivalent, theirs.keyEquivalent, here, file: file, line: line)
        XCTAssertEqual(mine.keyEquivalentModifierMask, theirs.keyEquivalentModifierMask, here, file: file, line: line)
        XCTAssertEqual(mine.isHidden, theirs.isHidden, here, file: file, line: line)
        XCTAssertEqual(mine.state, theirs.state, "\(here): 체크", file: file, line: line)
        XCTAssertEqual(mine.representedObject as? String, theirs.representedObject as? String, here,
                       file: file, line: line)
        XCTAssertEqual(mine.submenu == nil, theirs.submenu == nil, "\(here): 하위 메뉴", file: file, line: line)
        if let mineSub = mine.submenu, let theirSub = theirs.submenu {
            assertSameMenu(mineSub, theirSub, path: here, file: file, line: line)
        }
    }

    /// 버거 메뉴는 위에서부터 **주요 명령**(사용자 — "주요 메뉴는 최상위로"), **모든 메뉴**(메뉴 바의 메뉴를 같은
    /// 이름·차례의 하위 메뉴로 — "메뉴 바와 내용이 동일했으면"), 설정(`⌘,`)이다. 주요 명령도 메뉴 바의 같은 항목을
    /// 복사한 것이라 이름 · 단축키 · 체크가 같다. 도구 막대에 단추가 있는 명령은 주요 명령에 넣지 않는다.
    func testBurgerMenuIsMainCommandsThenTheMenuBarThenSettings() throws {
        let (_, controller) = open("본문\n")
        let item = try XCTUnwrap(controller.burgerItem)
        XCTAssertNotNil(item.image)
        XCTAssertFalse(item.showsIndicator, "아이콘이 이미 메뉴다 — 펼침 화살표를 달지 않는다")
        XCTAssertFalse((item.toolTip ?? "").isEmpty)

        let main = try XCTUnwrap(NSApp.mainMenu)
        let menu = try openBurger(of: controller)
        let menus = main.items.dropFirst().compactMap(\.submenu)
        XCTAssertEqual(menus.map(\.title), ["파일", "편집", "서식", "보기", "도구", "윈도우"],
                       "시험의 전제 — 메뉴 바의 메뉴")
        // 맨 앞은 빈 항목이다 — 끌어내림 단추가 첫 항목을 단추 몫으로 쓰고 보이지 않는다(실측: '파일'이 빠졌다).
        let placeholder = try XCTUnwrap(menu.items.first)
        // 동작은 보지 않는다 — 끌어내림 단추가 동작 없는 항목에 자기 동작(`_popUpItemAction:`)을 단다(실측).
        XCTAssertEqual(placeholder.title, "")
        XCTAssertNil(placeholder.submenu)
        XCTAssertTrue(placeholder.isHidden, "펼침(») 메뉴에서는 같은 메뉴가 하위 메뉴로 나와 빈 줄로 보인다")
        XCTAssertTrue(controller.burgerItem?.menuFormRepresentation?.submenu === menu, "시험의 전제 — 펼침 메뉴도 이 메뉴")

        let shown = Array(menu.items.dropFirst())
        let header = try XCTUnwrap(shown.firstIndex { $0.isSectionHeader }, "'모든 메뉴' 머리가 없다")
        XCTAssertEqual(shown[header].title, "모든 메뉴")

        // 주요 명령 — 맨 위에 바로.
        let picks = Array(shown[..<header])
        XCTAssertEqual(picks.map { $0.isSeparatorItem ? "—" : $0.title }, [
            "새로 만들기", "문서 열기…", "빠른 열기…", "—",
            "저장", "다른 이름으로 저장…", "—",
            "PDF 내보내기…", "이미지 포함 내보내기…", "프린트하기…", "—",
            "테마", "글꼴…", "—",
            "Apple 번역", "번역 언어 선택…", "—",
            "명령 팔레트…", "—",
        ])
        let menuBarParents = menus.flatMap(\.items).filter { $0.submenu != nil }
        for pick in picks where !pick.isSeparatorItem {
            if pick.submenu != nil {
                let source = try XCTUnwrap(menuBarParents.first { $0.title == pick.title }, "\(pick.title): 메뉴 바에 없다")
                assertSameItem(pick, source, path: "맨 위 › \(pick.title)", checksAction: false)
            } else {
                let action = try XCTUnwrap(pick.action, "\(pick.title): 동작이 없다")
                let source = try XCTUnwrap(AppMenu.item(for: action, in: main), "\(pick.title): 메뉴 바에 없다")
                assertSameItem(pick, source, path: "맨 위 › \(pick.title)")
            }
        }

        // 모든 메뉴 — 메뉴 바 그대로, 그리고 설정.
        let rest = Array(shown[(header + 1)...])
        XCTAssertEqual(rest.map { $0.isSeparatorItem ? "—" : $0.title }, menus.map(\.title) + ["—", "설정…"])
        for (mine, theirs) in zip(rest, menus) {
            let sub = try XCTUnwrap(mine.submenu, "\(theirs.title)에 하위 메뉴가 없다")
            assertSameMenu(sub, theirs, path: theirs.title)
        }
        let settings = try XCTUnwrap(menu.items.last)
        XCTAssertEqual(settings.action, #selector(DocumentWindowController.showSettings(_:)))
        XCTAssertEqual(settings.keyEquivalent, ",")
        XCTAssertNil(settings.target, "메뉴 바처럼 응답자 연쇄로 간다")
        // 메뉴 바는 그대로다.
        XCTAssertEqual(main.items.count, 7)
        XCTAssertTrue(main.items.allSatisfy { $0.submenu?.supermenu === main })
    }

    /// 버거 메뉴는 **열 때의** 메뉴 바를 싣는다 — 원본 보기 · 테마의 체크가 메뉴 바와 같다.
    func testBurgerMenuFollowsTheMenuBarState() throws {
        let (_, controller) = open("본문\n")
        controller.toggleCodeViewAction(nil)
        let themes = #selector(DocumentWindowController.chooseColorThemeAction(_:))
        let paper = try XCTUnwrap(menuItem(for: themes).flatMap { $0.menu?.items }?
            .first { ($0.representedObject as? String) == EditorPreferences.ColorTheme.paper.rawValue })
        controller.chooseColorThemeAction(paper)

        let menu = try openBurger(of: controller)
        let codeView = try XCTUnwrap(menuItem(for: #selector(DocumentWindowController.toggleCodeViewAction(_:)),
                                              in: menu))
        XCTAssertEqual(codeView.state, .on, "원본 보기 체크")
        let checked = try XCTUnwrap(menuItem(for: themes, in: menu)?.menu?.items.filter { $0.state == .on })
        XCTAssertEqual(checked.map { $0.representedObject as? String }, [EditorPreferences.ColorTheme.paper.rawValue])

        controller.toggleCodeViewAction(nil)
        let reopened = try openBurger(of: controller)
        XCTAssertEqual(menuItem(for: #selector(DocumentWindowController.toggleCodeViewAction(_:)), in: reopened)?.state,
                       .off, "다시 열면 지금 상태")
        XCTAssertEqual(reopened.items.count, menu.items.count, "열 때마다 새로 채운다 — 쌓이지 않는다")
    }

    /// 단축키는 메뉴 바만 받는다. 버거 메뉴는 단축키를 묻는 물음에 늘 "없다"고 답하고, 닫히면 비운다 — 같은 키가
    /// 두 메뉴에 걸리지 않게.
    func testBurgerMenuLeavesShortcutsToTheMenuBar() async throws {
        let (_, controller) = open("본문\n")
        let menu = try XCTUnwrap(controller.burgerItem?.menu)
        XCTAssertEqual(menu.numberOfItems, 0, "열기 전에는 비어 있다")
        let delegate = try XCTUnwrap(menu.delegate)
        _ = try openBurger(of: controller)
        let event = try XCTUnwrap(NSEvent.keyEvent(
            with: .keyDown, location: .zero, modifierFlags: .command, timestamp: 0, windowNumber: 0,
            context: nil, characters: "s", charactersIgnoringModifiers: "s", isARepeat: false, keyCode: 1))
        var target: AnyObject?
        var action: Selector?
        XCTAssertEqual(delegate.menuHasKeyEquivalent?(menu, for: event, target: &target, action: &action), false)

        delegate.menuDidClose?(menu)
        await settle()
        XCTAssertEqual(menu.numberOfItems, 0, "닫으면 비운다")
    }

    // MARK: 서식 메뉴

    /// 메뉴 바의 서식 — 편집 다음. 항목은 대상 없이 응답자 연쇄로 편집기에 닿고(검색 칸에 캐럿이 있으면 회색),
    /// 단축키는 널리 쓰는 것이다. 제목 ▸은 본문 · 제목 1~6이고 `tag`가 단계다.
    func testFormatMenuSitsAfterEditWithCommonShortcuts() throws {
        let main = try XCTUnwrap(NSApp.mainMenu)
        let titles = main.items.dropFirst().compactMap(\.submenu?.title)
        XCTAssertEqual(Array(titles.prefix(3)), ["파일", "편집", "서식"])
        let format = try XCTUnwrap(main.items.first { $0.submenu?.title == "서식" }?.submenu)
        let entries = format.items.filter { !$0.isSeparatorItem }
        XCTAssertEqual(entries.map(\.title), ["제목", "굵게", "기울임", "취소선", "인라인 코드", "링크",
                                              "글머리 목록", "번호 목록", "할 일 목록", "인용", "코드 블록", "표", "구분선"])
        func shortcut(_ item: NSMenuItem) -> String {
            var s = ""
            if item.keyEquivalentModifierMask.contains(.control) { s += "⌃" }
            if item.keyEquivalentModifierMask.contains(.option) { s += "⌥" }
            if item.keyEquivalentModifierMask.contains(.shift) { s += "⇧" }
            if item.keyEquivalentModifierMask.contains(.command), !item.keyEquivalent.isEmpty { s += "⌘" }
            return s + item.keyEquivalent.uppercased()
        }
        XCTAssertEqual(entries.dropFirst().map(shortcut),
                       ["⌘B", "⌘I", "⇧⌘X", "⇧⌘C", "⌘K", "⇧⌘8", "⇧⌘7", "⇧⌘9", "⌥⌘Q", "⌥⌘C", "", ""])
        // 하위 메뉴를 단 항목(제목 ▸)은 AppKit이 그 하위 메뉴를 대상으로 단다 — 명령 항목만 본다.
        XCTAssertTrue(entries.filter { $0.submenu == nil }.allSatisfy { $0.target == nil }, "응답자 연쇄로 편집기에 간다")

        let headings = try XCTUnwrap(entries.first?.submenu)
        XCTAssertEqual(headings.items.map(\.title), ["본문", "제목 1", "제목 2", "제목 3", "제목 4", "제목 5", "제목 6"])
        XCTAssertEqual(headings.items.map(\.tag), Array(0...6))
        XCTAssertEqual(headings.items.map(shortcut), ["⌥⌘0", "⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6"])

        // 같은 단축키가 메뉴 바의 다른 곳에 없다.
        var seen: [String: String] = [:]
        func walk(_ menu: NSMenu) {
            for item in menu.items where !item.keyEquivalent.isEmpty && !item.isHidden {
                let key = shortcut(item)
                XCTAssertNil(seen[key], "\(key)가 \(seen[key] ?? "")과 \(item.title)에 겹친다")
                seen[key] = item.title
            }
            for item in menu.items { if let sub = item.submenu { walk(sub) } }
        }
        walk(main)
    }

    /// 메뉴의 서식이 편집기에서 원문을 고치고, 실행 취소 한 번에 되돌아간다.
    func testFormatCommandsEditTheSourceAndUndoInOneStep() throws {
        let (_, controller) = open("제목\n\n본문 글\n")
        let editor = controller.editor
        // 앱에서는 메뉴를 고를 때마다 이벤트가 따로라 실행 취소 묶음도 따로다. 시험은 한 차례 안에서 돌아 이벤트 묶음이
        // 둘을 한데 싸므로, 이벤트로 묶지 않는 관리자를 주고 직접 묶는다.
        let undo = UndoManager()
        undo.groupsByEvent = false
        editor.undoManagerOverride = undo
        XCTAssertTrue(editor.textView.undoManager === undo, "시험의 전제 — 편집기가 이 관리자를 쓴다")
        func step(_ body: () -> Void) {
            undo.beginUndoGrouping()
            body()
            undo.endUndoGrouping()
        }
        editor.textView.setSelectedRange((editor.markdown as NSString).range(of: "글"))
        step { editor.formatBoldAction(nil) }
        XCTAssertEqual(editor.markdown, "제목\n\n본문 **글**\n")

        editor.textView.setSelectedRange(NSRange(location: 0, length: 0))
        let item = NSMenuItem(title: "제목 2", action: nil, keyEquivalent: "")
        item.tag = 2
        step { editor.formatHeadingAction(item) }
        XCTAssertEqual(editor.markdown, "## 제목\n\n본문 **글**\n")

        XCTAssertEqual(undo.undoActionName, "제목")
        undo.undo()
        XCTAssertEqual(editor.markdown, "제목\n\n본문 **글**\n", "제목 한 단계만 되돌린다")
    }

    // MARK: 도구 막대의 서식 단추

    /// 도구 막대 가운데에 서식 셋 — 제목 ▾(본문 · 제목 1~6), 글자 꾸밈 묶음(굵게 · 기울임 · 취소선 · 인라인 코드 · 링크,
    /// 눌린 채 남지 않는다), 블록 ▾(목록 셋 · 인용 · 코드 블록 · 표 · 구분선). 마우스를 올리면 이름과 단축키.
    func testToolbarHasFormatButtons() throws {
        let (_, controller) = open("본문\n")
        let heading = try XCTUnwrap(controller.headingItem)
        XCTAssertEqual(heading.menu.items.filter { !$0.isHidden }.map(\.title),
                       ["본문", "제목 1", "제목 2", "제목 3", "제목 4", "제목 5", "제목 6"])
        XCTAssertTrue(heading.menu.items.first?.isHidden ?? false, "끌어내림 단추가 첫 항목을 쓴다 — 숨긴 빈 항목")
        let group = try XCTUnwrap(controller.formatGroup)
        XCTAssertEqual(group.selectionMode, .momentary, "누르면 한 번 — 눌린 채 남지 않는다")
        XCTAssertEqual(group.subitems.map(\.label), ["굵게", "기울임", "취소선", "인라인 코드", "링크"])
        XCTAssertEqual(group.subitems.map { $0.toolTip ?? "" },
                       ["굵게 (⌘B)", "기울임 (⌘I)", "취소선 (⇧⌘X)", "인라인 코드 (⇧⌘C)", "링크 (⌘K)"])
        XCTAssertTrue(group.subitems.allSatisfy { $0.image != nil })
        let blocks = try XCTUnwrap(controller.blocksItem)
        XCTAssertEqual(blocks.menu.items.filter { !$0.isHidden }.map { $0.isSeparatorItem ? "—" : $0.title },
                       ["글머리 목록", "번호 목록", "할 일 목록", "인용", "—", "코드 블록", "표", "구분선"])
    }

    /// 새 창(960pt)에서는 도구 막대의 칸이 모두 보인다. 창을 좁히면 서식 칸이 먼저 펼침(») 메뉴로 가고, 사이드바 · 검색 ·
    /// 보기 · 버거는 남는다(우선순위). 서식 단추를 넣고 860pt였을 때는 제목 ▾ · 블록 ▾가 빠졌고, 그보다 좁으면 보기 ·
    /// 버거가 먼저 빠졌다(실측).
    func testToolbarFitsAtTheDefaultWidthAndDropsFormatFirst() throws {
        let (_, controller) = open("본문\n")
        let window = try XCTUnwrap(controller.window)
        let toolbar = try XCTUnwrap(window.toolbar)
        let flexible = NSToolbarItem.Identifier.flexibleSpace.rawValue
        func visible(at width: CGFloat) -> [String] {
            var frame = window.frame
            frame.size.width = width
            window.setFrame(frame, display: true)
            window.layoutIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
            return toolbar.visibleItems?.map(\.itemIdentifier.rawValue).filter { $0 != flexible } ?? []
        }
        XCTAssertEqual(window.frame.width, 960, "새 창의 폭")
        XCTAssertEqual(visible(at: 960),
                       ["sidebar", "heading", "format", "blocks", "matches", "search", "view", "burger"])
        let narrow = visible(at: 700)
        XCTAssertEqual(narrow.filter { ["sidebar", "search", "view", "burger"].contains($0) },
                       ["sidebar", "search", "view", "burger"], "좁혀도 남는다")
        XCTAssertFalse(narrow.contains("heading"), "서식 칸이 먼저 펼침 메뉴로")
    }

    /// 도구 막대의 아이콘은 모두 같은 작은 크기(13pt)로 그린다(사용자 — "아이콘 크기들을 조금 줄여 줘"). 칸마다 크기를
    /// 따로 두지 않는다 — 하나만 크면 그 칸만 튀어 보인다.
    func testToolbarIconsShareTheSmallerSymbolSize() throws {
        let (_, controller) = open("본문\n")
        let toolbar = try XCTUnwrap(controller.window?.toolbar)
        let expected = NSImage.SymbolConfiguration(pointSize: DocumentWindowController.toolbarSymbolPointSize,
                                                   weight: .regular)
        var images: [(String, NSImage?)] = []
        for item in toolbar.items {
            if let group = item as? NSToolbarItemGroup {
                images += group.subitems.map { ($0.label, $0.image) }
            } else if item is NSMenuToolbarItem {
                images.append((item.label, item.image))
            }
        }
        XCTAssertEqual(images.count, 3 + 5 + 2 + 2 + 1, "시험의 전제 — 사이드바 · 서식 · 보기 · 제목 · 블록 · 버거")
        for (label, image) in images {
            let configuration = try XCTUnwrap(image?.symbolConfiguration, "\(label)에 크기가 없다")
            XCTAssertTrue(configuration.isEqual(expected), "\(label)의 크기가 다르다: \(configuration)")
        }
    }

    /// 도구 막대의 서식은 **캐럿이 있는 편집기**를 고친다. 캐럿이 검색 칸에 있으면 원문 편집기로 돌아가서 한다.
    func testToolbarFormatGoesToTheFocusedEditor() throws {
        let (_, controller) = open("제목\n\n본문 글\n")
        let window = try XCTUnwrap(controller.window)
        let editor = controller.editor
        window.makeFirstResponder(editor.textView)
        editor.textView.setSelectedRange((editor.markdown as NSString).range(of: "글"))
        let group = try XCTUnwrap(controller.formatGroup)
        group.selectedIndex = 0                                         // 굵게
        controller.formatGroupClicked(group)
        XCTAssertEqual(editor.markdown, "제목\n\n본문 **글**\n")

        // 블록 ▾ 의 글머리 목록 — 캐럿 줄에.
        let blocks = try XCTUnwrap(controller.blocksItem)
        let bullet = try XCTUnwrap(blocks.menu.items.first { $0.title == "글머리 목록" })
        controller.toolbarFormatAction(bullet)
        XCTAssertEqual(editor.markdown, "제목\n\n- 본문 **글**\n")

        // 캐럿이 검색 칸에 있어도 원문 편집기로 — 제목 ▾ 의 제목 1.
        window.makeFirstResponder(nil)
        editor.textView.setSelectedRange(NSRange(location: 0, length: 0))
        let heading = try XCTUnwrap(controller.headingItem?.menu.items.first { $0.title == "제목 1" })
        controller.toolbarFormatAction(heading)
        XCTAssertEqual(editor.markdown, "# 제목\n\n- 본문 **글**\n")
        XCTAssertTrue(window.firstResponder === editor.textView, "편집기로 돌아온다")
    }

    // MARK: 우클릭 메뉴의 번역

    /// 원문 편집기에서 글을 고르고 우클릭하면 맨 끝에 '선택한 글 번역'(⌘⇧T와 같은 동작, 이 창으로). 고른 글이
    /// 없으면 없다. 나란히 보기의 번역본 칸에는 없다 — 창의 번역은 원문의 선택을 읽는다.
    func testContextMenuTranslatesTheSelectionOnlyInTheSourceEditor() throws {
        let (_, controller, session) = openSideBySide("# 제목\n\n본문 문장\n")
        let editor = controller.editor
        let translate = #selector(DocumentWindowController.translateAction(_:))

        editor.textView.setSelectedRange(NSRange(location: 0, length: 0))
        XCTAssertFalse(editor.contextMenu(at: .zero).items.contains { $0.action == translate }, "고른 글이 없다")

        editor.textView.setSelectedRange((editor.markdown as NSString).range(of: "본문"))
        let item = try XCTUnwrap(editor.contextMenu(at: .zero).items.last)
        XCTAssertEqual(item.title, "선택한 글 번역")
        XCTAssertEqual(item.action, translate)
        XCTAssertTrue(item.target === controller)

        let pane = session.pane.editor
        pane.textView.setSelectedRange(NSRange(location: 0, length: 3))
        XCTAssertFalse(pane.contextMenu(at: .zero).items.contains { $0.action == translate }, "번역본 칸")
    }

    /// 메뉴 바에 없는 주요 명령은 건너뛰고, 그 자리의 구분선이 겹치지 않는다. 도구 메뉴를 뺀 메뉴 바(번역 둘이 없다)로
    /// 잰다 — 앱의 메뉴 바는 건드리지 않게 복사본에서 뺀다.
    func testBurgerSkipsCommandsMissingFromTheMenuBar() throws {
        let main = try XCTUnwrap(NSApp.mainMenu?.copy() as? NSMenu)
        let tools = try XCTUnwrap(main.items.firstIndex { $0.submenu?.title == "도구" })
        main.removeItem(at: tools)
        let translate = #selector(DocumentWindowController.translateAction(_:))
        XCTAssertNil(AppMenu.item(for: translate, in: main), "시험의 전제 — 번역이 메뉴 바에 없다")

        let items = AppMenu.burgerItems(mirroring: main)
        XCTAssertFalse(items.contains { $0.action == translate })
        XCTAssertFalse(items.first?.isSeparatorItem ?? true, "맨 앞이 구분선")
        for (above, below) in zip(items, items.dropFirst()) {
            XCTAssertFalse(above.isSeparatorItem && below.isSeparatorItem, "구분선 둘이 붙었다(\(below.title) 앞)")
        }
        XCTAssertTrue(items.contains { $0.action == #selector(DocumentWindowController.showCommandPaletteAction(_:)) },
                      "빠진 것 다음의 주요 명령은 그대로")
    }

    /// 체크 표시를 `validateMenuItem`으로 달면 안 된다. 한 번 그렇게 했다가 **이 객체로 오는 모든
    /// 항목**을 떠맡아, 응답하지 않는 저장·다른 이름으로 저장·닫기를 비활성으로 만들었다.
    func testControllerDoesNotTakeOverMenuValidation() {
        let (_, controller) = open("본문\n")
        XCTAssertFalse((controller as AnyObject) is NSMenuItemValidation)
        // 메뉴 바의 저장·닫기는 대상을 비워 응답자 연쇄(문서·창)가 받게 둔다.
        for action in [#selector(NSDocument.save(_:)), #selector(NSWindow.performClose(_:))] {
            guard let item = menuItem(for: action) else { return XCTFail("\(action) 항목이 없다") }
            XCTAssertNil(item.target, "\(action)은 응답자 연쇄로 가야 한다")
        }
    }

    // MARK: 새 창의 초기 보기

    /// 설정 '새 창을 마크다운 원본 보기로 열기'가 새 창에 닿는다. 전에는 저장만 되고 아무 데도
    /// 닿지 않던 설정이었다.
    /// 테스트의 창은 자리를 저장하지 않는다 — 저장하면 테스트 프로세스의 설정 파일에 써진다.
    func testTestWindowsDoNotAutosaveTheirFrame() {
        let (_, controller) = open("본문\n")
        XCTAssertEqual(controller.window?.frameAutosaveName, "")
    }

    func testNewWindowOpensInCodeViewWhenSetSo() {
        var preferences = EditorPreferences.standard
        preferences.openInCodeView = true
        let (_, controller) = open("본문\n", preferences: preferences)
        XCTAssertTrue(controller.editor.isCodeView)
        XCTAssertEqual(isPressed("원본 보기", in: controller), true)

        let (_, plain) = open("본문\n")
        XCTAssertFalse(plain.editor.isCodeView)
    }

    // MARK: 문서

    /// front matter는 편집기에 싣지 않고 **원문 블록 그대로** 들고 있다가 저장할 문서에 다시 붙인다.
    /// 다시 직렬화하면 따옴표·순서·주석이 바뀐다.
    func testFrontMatterIsKeptVerbatimThroughEdits() {
        let front = "---\ntitle: \"마디\"   # 주석도 그대로\ntags: [a, b]\n---\n"
        let (document, controller) = open(front + "본문\n")
        XCTAssertEqual(controller.editor.markdown, "본문\n", "편집기에는 본문만")

        let tv = controller.editor.textView
        tv.setSelectedRange(NSRange(location: 2, length: 0))
        tv.insertText("이", replacementRange: tv.selectedRange())

        XCTAssertEqual(document.markdown, front + "본문이\n")
        XCTAssertTrue(document.isDocumentEdited, "고치면 문서가 바뀐 것으로 표시된다")
    }

    /// 디스크에서 다시 읽힌 문서(다른 앱이 고침, 되돌리기)가 창에 실린다.
    func testDocumentReloadReachesTheEditor() {
        let (document, controller) = open("처음\n")
        document.markdown = "다른 앱이 고친 글\n"
        XCTAssertEqual(controller.editor.markdown, "다른 앱이 고친 글\n")
    }

    // MARK: 글자 크기

    /// ⌘= · ⌘- · ⌘0이 **설정의 글자 크기**를 바꾸고 편집기가 그 크기로 다시 칠한다.
    func testTextSizeCommandsChangeTheEditor() throws {
        let (_, controller) = open("본문\n")
        func size() -> CGFloat? {
            (controller.editor.textView.textStorage?.attribute(.font, at: 0, effectiveRange: nil) as? NSFont)?.pointSize
        }
        let standard = try XCTUnwrap(size())
        XCTAssertEqual(Double(standard), EditorPreferences.standard.bodyPointSize, accuracy: 0.01)

        controller.makeTextLargerAction(nil)
        controller.makeTextLargerAction(nil)
        XCTAssertEqual(try XCTUnwrap(size()), standard + 2, accuracy: 0.01)
        controller.makeTextSmallerAction(nil)
        XCTAssertEqual(try XCTUnwrap(size()), standard + 1, accuracy: 0.01)
        controller.makeTextStandardSizeAction(nil)
        XCTAssertEqual(try XCTUnwrap(size()), standard, accuracy: 0.01)
    }

    func testTextSizeCommandsAreInTheViewMenuWithTheirShortcuts() throws {
        let larger = try XCTUnwrap(menuItem(for: #selector(DocumentWindowController.makeTextLargerAction(_:))))
        XCTAssertEqual(larger.keyEquivalent, "=")
        XCTAssertEqual(menuItem(for: #selector(DocumentWindowController.makeTextSmallerAction(_:)))?.keyEquivalent, "-")
        XCTAssertEqual(menuItem(for: #selector(DocumentWindowController.makeTextStandardSizeAction(_:)))?
            .keyEquivalent, "0")
        let hiddenPlus = larger.menu?.items.first {
            $0.action == larger.action && $0.keyEquivalent == "+"
        }
        XCTAssertNotNil(hiddenPlus, "⌘+도 받는다")
        XCTAssertEqual(hiddenPlus?.isHidden, true)
        XCTAssertEqual(hiddenPlus?.allowsKeyEquivalentWhenHidden, true)
    }

    // MARK: 테마

    /// 보기 ▸ 테마에 다섯 테마가 견본과 함께 있고, `글꼴…` 바로 앞이다. 고르면 저장되고, 창이 그 색으로
    /// 칠하고, 그 항목에만 체크가 붙는다.
    func testThemeMenuChoosesAndChecksTheTheme() throws {
        let fonts = try XCTUnwrap(menuItem(for: #selector(DocumentWindowController.showFontSettings(_:))))
        let menu = try XCTUnwrap(fonts.menu)
        let index = try XCTUnwrap(menu.items.firstIndex(of: fonts))
        let themeItem = menu.items[index - 1]
        let themes = try XCTUnwrap(themeItem.submenu, "글꼴… 앞이 테마 하위 메뉴다")
        XCTAssertEqual(themes.items.compactMap { $0.representedObject as? String },
                       EditorPreferences.ColorTheme.allCases.map(\.rawValue))
        XCTAssertTrue(themes.items.allSatisfy { $0.image != nil }, "견본이 붙어 있다")

        let store = PreferenceStore(defaults: MemoryDefaults())
        let (_, controller) = open("본문\n", store: store)
        let paper = try XCTUnwrap(themes.items.first { ($0.representedObject as? String) == "paper" })
        controller.chooseColorThemeAction(paper)
        XCTAssertEqual(store.current.colorTheme, .paper)
        XCTAssertTrue(controller.editor.textView.backgroundColor === ThemePalette.palette(for: .paper).background)
        XCTAssertEqual(themes.items.filter { $0.state == .on }.map { $0.representedObject as? String }, ["paper"])
    }

    // MARK: 문서 메타데이터 카드

    /// 카드는 편집기의 텍스트 뷰 안에 있어 글과 함께 굴러간다. 글은 카드 아래에서 시작하고, 저장하는
    /// 글은 그대로다.
    func testFrontMatterCardScrollsWithTheText() throws {
        let source = "---\ntitle: 제목\ntags: [a, b]\n---\n# 본문 제목\n\n본문\n"
        let (document, controller) = open(source)
        let editor = controller.editor
        let card = try XCTUnwrap(editor.textView.subviews.compactMap { $0 as? FrontMatterCardView }.first,
                                 "카드가 텍스트 뷰 안에 없다")
        XCTAssertFalse(card.isHidden)
        XCTAssertGreaterThan(card.frame.height, 40)
        XCTAssertGreaterThan(editor.textView.textContainerOrigin.y, card.frame.maxY, "글이 카드 아래에서 시작한다")
        XCTAssertEqual(editor.markdown, "# 본문 제목\n\n본문\n", "편집기에는 본문만 있다")
        XCTAssertEqual(document.markdown, source)

        // front matter가 없는 글을 실으면 카드가 숨고 자리도 사라진다.
        controller.load(markdown: "본문만\n")
        XCTAssertTrue(card.isHidden)
        XCTAssertEqual(editor.textView.topAccessoryHeight, 0)
    }

    /// 목록 값이 길고 많아도(Notion 내보내기의 `links:` — 링크 180개, 600자 넘는 주소) 카드는 글 칸 안에 들어간다.
    /// 앱에서 처음 본 것 둘: (1) 칩을 한 줄로 늘어놓아 카드가 수만 pt를 요구했고, 카드의 양옆이 글 칸의 여백을 따라
    /// 텍스트 뷰 폭에서 정해지므로 창이 넓어질수록 더 넓어져 **창이 끝없이 넓어졌다**(960 → 324,914pt). (2) 글이 긴
    /// 문서는 열자마자 카드가 화면 위로 밀려났다(이 시험에서 104 · 176pt) — 글을 넣은 직후 캐럿이 글 끝에 있는 채로
    /// 칠했고, 칠하며 놓는 동안 AppKit이 그 끝을 보이게 하려고 굴렸다.
    func testLongFrontMatterListsStayInsideTheWindow() throws {
        let links = (1 ... 180).map { "  - \"https://example.com/\(String(repeating: "segment-", count: $0 % 7 == 0 ? 80 : 6))\($0)\"" }
        let source = "---\ntitle: \"CH6 & CH7\"\nid: \"\(String(repeating: "x", count: 300))\"\nlinks:\n"
            + links.joined(separator: "\n") + "\n---\n# 본문\n\n"
            + String(repeating: "- 긴 문서의 한 줄입니다. **굵게**와 `코드`가 섞여 있습니다.\n", count: 4000)
        let (_, controller) = open(source)
        let window = try XCTUnwrap(controller.window)
        let before = window.frame.width
        for _ in 0 ..< 5 {
            window.layoutIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
        let card = try card(in: controller)
        XCTAssertEqual(window.frame.width, before, accuracy: 1, "창이 넓어지지 않는다")
        XCTAssertLessThanOrEqual(card.frame.maxX, controller.editor.textView.bounds.width + 0.5, "카드가 글 칸 안에 있다")
        XCTAssertLessThan(card.frame.height, 420, "많은 목록은 몇 개만 보이고 나머지는 접힌다")
        XCTAssertTrue(card.visibleText.contains("외 172개"), "접힌 수를 알린다")
        XCTAssertFalse(card.visibleText.contains("segment-9"), "아홉째부터는 접혀 있다")

        // `외 172개`를 누르면 모두 펴지고 `접기`가 된다. 펴도 창은 넓어지지 않는다.
        let more = try XCTUnwrap(buttons(in: card).first { $0.title == "외 172개" })
        more.performClick(nil)
        window.layoutIfNeeded()
        XCTAssertEqual(more.title, "접기")
        XCTAssertTrue(card.visibleText.contains("segment-180") || card.visibleText.contains("180\""),
                      "마지막 항목까지 보인다")
        XCTAssertEqual(window.frame.width, before, accuracy: 1)
        more.performClick(nil)
        XCTAssertEqual(more.title, "외 172개")
        XCTAssertEqual(controller.editor.clipView.bounds.origin.y, 0, accuracy: 0.5, "연 문서는 맨 위(카드)부터 보인다")

        // 앱에서는 창이 탭 묶음에 들어가며 크기가 바뀌고, 글이 첫 응답자가 된다.
        window.setFrame(NSRect(x: -20000, y: 0, width: 960, height: 784), display: true)
        window.makeFirstResponder(controller.editor.textView)
        for _ in 0 ..< 5 {
            window.layoutIfNeeded()
            RunLoop.current.run(until: Date().addingTimeInterval(0.02))
        }
        XCTAssertEqual(controller.editor.clipView.bounds.origin.y, 0, accuracy: 0.5, "크기가 바뀌어도 맨 위에 있다")
    }

    /// 저장하지 않은 문서에 그림을 붙여 넣고 처음 저장하면 그 그림이 문서 옆으로 가고, 문서의 글도 상대 경로가 된다.
    /// 편집기도 새 자리로 그림을 푼다 — 전에는 저장한 뒤에도 편집기가 문서 자리를 몰라 상대 경로 그림을 못 풀었다.
    func testFirstSaveMovesPastedImagesNextToTheDocument() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("madi-save-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        // 임시 폴더는 문서 폴더 밖이다(앱에서는 Application Support) — 안이면 복사하지 않고 그 자리를 가리킨다.
        let folder = root.appendingPathComponent("문서", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let staging = root.appendingPathComponent("staging", isDirectory: true)
        let (document, controller) = open("# 새 글\n\n")
        controller.editor.imageStagingFolder = staging
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8,
                                                    samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                                    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        let board = NSPasteboard(name: NSPasteboard.Name("madi-test-\(UUID().uuidString)"))
        defer { board.releaseGlobally() }
        board.clearContents()
        board.setData(try XCTUnwrap(bitmap.representation(using: .png, properties: [:])), forType: .png)
        XCTAssertTrue(controller.editor.insertImages(from: board, replacing: nil))
        XCTAssertTrue(document.markdown.contains(ImageAttachment.encodedPath(staging.path)), "먼저 임시 폴더를 가리킨다")

        let saved = folder.appendingPathComponent("글.md")
        document.fileURL = saved
        RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        XCTAssertEqual(controller.editor.documentURL, saved)
        XCTAssertTrue(document.markdown.contains("](글.assets/image-"), document.markdown)
        XCTAssertFalse(document.markdown.contains(staging.path))
        let copied = try FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("글.assets").path)
        XCTAssertEqual(copied.count, 1)
        XCTAssertTrue(document.isDocumentEdited, "고친 글은 자동 저장이 다시 쓴다")
    }

    /// 시험 과정은 문서를 자동 저장하지 않는다 — 켜 두면 고친 이름 없는 문서가 사용자의 `~/Library/Autosave
    /// Information`에 `저장하지 않은 xctest 문서 N.md`로 쌓였다(106개). 앱은 그대로 자동 저장한다(기본값이 켜짐).
    func testTestsNeverAutosaveIntoTheUsersLibrary() throws {
        XCTAssertFalse(MarkdownDocument.autosavingEnabled, "시험 번들의 첫 코드(MadiTestsSetup)가 끈다")
        let (document, controller) = open("# 제목\n\n본문\n")
        document.editorDidChange(markdown: "# 제목\n\n고친 본문\n")
        XCTAssertTrue(document.isDocumentEdited)
        let finished = expectation(description: "자동 저장이 끝났다")
        document.autosave(withImplicitCancellability: false) { error in
            XCTAssertNil(error)
            finished.fulfill()
        }
        wait(for: [finished], timeout: 5)
        XCTAssertNil(document.autosavedContentsFileURL, "어디에도 쓰지 않았다")
        XCTAssertTrue(document.isDocumentEdited, "고친 표시는 그대로")
        controller.editor.markdown = controller.editor.markdown
    }

    private func card(in controller: DocumentWindowController) throws -> FrontMatterCardView {
        try XCTUnwrap(controller.editor.textView.subviews.compactMap { $0 as? FrontMatterCardView }.first)
    }

    private func buttons(in view: NSView) -> [NSButton] {
        view.subviews.compactMap { $0 as? NSButton } + view.subviews.flatMap { buttons(in: $0) }
    }

    private func disclosure(of card: FrontMatterCardView) throws -> NSButton {
        func buttons(_ view: NSView) -> [NSButton] {
            view.subviews.compactMap { $0 as? NSButton } + view.subviews.flatMap(buttons)
        }
        return try XCTUnwrap(buttons(card).first { $0.bezelStyle == .disclosure })
    }

    /// 카드를 접으면 기억한다 — 다음에 여는 문서의 카드도 접힌 채 열리고, 글은 접힌 카드 아래에서
    /// 시작한다. 펴면 다시 펴진 채 열린다.
    func testCollapsedCardIsRemembered() throws {
        let source = "---\ntitle: 제목\nauthor: 이름\ndate: 2026-11-07\n---\n본문\n"
        let store = PreferenceStore(defaults: MemoryDefaults())
        let (_, first) = open(source, store: store)
        let firstCard = try card(in: first)
        XCTAssertFalse(firstCard.isCollapsed, "처음에는 펴져 있다")
        let expanded = first.editor.textView.topAccessoryHeight

        try disclosure(of: firstCard).performClick(nil)
        XCTAssertTrue(firstCard.isCollapsed)
        XCTAssertTrue(store.collapsesFrontMatter)
        XCTAssertLessThan(first.editor.textView.topAccessoryHeight, expanded, "접은 만큼 글이 올라온다")

        let (_, second) = open(source, store: store)
        let reopened = try card(in: second)
        XCTAssertTrue(reopened.isCollapsed, "다음 문서도 접힌 채 연다")
        XCTAssertEqual(second.editor.textView.topAccessoryHeight, first.editor.textView.topAccessoryHeight,
                       accuracy: 0.5)

        try disclosure(of: reopened).performClick(nil)
        XCTAssertFalse(store.collapsesFrontMatter)
        let (_, third) = open(source, store: store)
        XCTAssertFalse(try card(in: third).isCollapsed)
    }

    /// 나란히 보기의 번역본 칸도 기억한 접힘으로 열고, 거기서 접고 편 것도 기억한다.
    func testTranslationPaneCardFollowsTheRememberedState() throws {
        let store = PreferenceStore(defaults: MemoryDefaults())
        store.collapsesFrontMatter = true
        let (_, controller) = open("---\ntitle: 제목\n---\n# 제목\n\n본문\n", store: store)
        controller.openSideBySide(composed: "---\ntitle: Title\n---\n# Title\n\nBody\n",
                                  direction: TranslationDirection(source: "ko", target: "en"),
                                  sourceBody: controller.editor.markdown)
        let pane = try XCTUnwrap(controller.sideBySide?.pane)
        XCTAssertTrue(pane.isCardCollapsed)

        func buttons(_ view: NSView) -> [NSButton] {
            view.subviews.compactMap { $0 as? NSButton } + view.subviews.flatMap(buttons)
        }
        let card = try XCTUnwrap(pane.editor.textView.subviews.compactMap { $0 as? FrontMatterCardView }.first)
        try XCTUnwrap(buttons(card).first { $0.bezelStyle == .disclosure }).performClick(nil)
        XCTAssertFalse(pane.isCardCollapsed)
        XCTAssertFalse(store.collapsesFrontMatter)
    }

    /// 접힘은 화면 상태라 `기본값으로`가 되돌리지 않는다.
    func testCollapsedCardSurvivesReset() {
        let store = PreferenceStore(defaults: MemoryDefaults())
        XCTAssertFalse(store.collapsesFrontMatter)
        store.collapsesFrontMatter = true
        store.reset()
        XCTAssertTrue(store.collapsesFrontMatter)
    }

    // MARK: 글꼴

    /// 보기 ▸ 글꼴…은 글자 크기 명령 바로 앞에 있다.
    func testFontSettingsCommandIsInTheViewMenu() throws {
        let fonts = try XCTUnwrap(menuItem(for: #selector(DocumentWindowController.showFontSettings(_:))))
        let larger = try XCTUnwrap(menuItem(for: #selector(DocumentWindowController.makeTextLargerAction(_:))))
        XCTAssertTrue(fonts.menu === larger.menu, "같은 메뉴(보기)에 있다")
        let items = try XCTUnwrap(fonts.menu?.items)
        XCTAssertEqual(items.firstIndex(of: fonts).map { $0 + 1 }, items.firstIndex(of: larger))
    }

    /// 다른 탭을 보고 있었어도 글꼴…은 설정 창을 **글꼴 탭으로** 연다.
    func testFontSettingsOpensTheFontTab() throws {
        let (_, controller) = open("본문\n")
        let languageDomain = "madi.tests.font-settings"
        let languageDefaults = MemoryDefaults(name: languageDomain)
        controller.makeSettingsPanel = { store in
            let panel = SettingsPanel(store: store, languageDefaults: languageDefaults, languageDomain: languageDomain,
                                      secrets: MemorySecretStore(), llmDefaults: languageDefaults,
                                      openURL: { _ in XCTFail("브라우저를 열지 않는다") })
            panel.window?.setFrameOrigin(NSPoint(x: -20000, y: 0))
            return panel
        }
        defer { controller.settingsPanel?.close() }

        controller.showSettings(nil)
        let panel = try XCTUnwrap(controller.settingsPanel)
        panel.selectTab("print")
        controller.showFontSettings(nil)
        XCTAssertTrue(controller.settingsPanel === panel, "같은 창을 다시 쓴다")
        XCTAssertEqual(panel.selectedTab, SettingsPanel.fontTab)
    }

    // MARK: 나란히 보기 — 한 창 안의 좌우

    private let english = TranslationDirection(source: "ko", target: "en")

    /// 번역은 Apple 번역이 하므로(macOS 26 + 언어 팩) 테스트는 번역이 끝난 자리에서 연다.
    private func openSideBySide(_ source: String = "# 제목\n\n본문\n",
                                translation: String = "# Title\n\nBody\n")
        -> (MarkdownDocument, DocumentWindowController, SideBySideTranslation) {
        let (document, controller) = open(source)
        controller.openSideBySide(composed: translation, direction: english,
                                  sourceBody: controller.editor.markdown)
        guard let session = controller.sideBySide else {
            XCTFail("나란히 보기가 열리지 않았다")
            fatalError()
        }
        return (document, controller, session)
    }

    func testSideBySideOpensInTheSameWindow() throws {
        let (_, controller, session) = openSideBySide()
        XCTAssertTrue(session.pane.window === controller.window, "번역본은 같은 창의 오른쪽 칸이다")
        XCTAssertEqual(controller.contentSplit.arrangedSubviews.count, 2)
        XCTAssertTrue(controller.contentSplit.arrangedSubviews.last === session.pane)
        XCTAssertTrue(session.document.windowControllers.isEmpty, "번역본 문서에는 창이 없다")
        XCTAssertTrue(NSDocumentController.shared.documents.contains { $0 === session.document },
                      "문서 관리자가 안다 — 앱을 끝낼 때 저장 안 한 번역본을 묻는다")
        XCTAssertEqual(session.pane.editor.markdown, "# Title\n\nBody\n")
        XCTAssertEqual(isPressed("나란히 번역", in: controller), true)

        controller.window?.layoutIfNeeded()
        let left = try XCTUnwrap(controller.contentSplit.arrangedSubviews.first).frame.width
        let right = session.pane.frame.width
        XCTAssertEqual(left, right, accuracy: 4, "반씩 나눈다")
    }

    /// 영어 번역본은 기본 Pretendard 대신 macOS 시스템 글꼴로 그린다 — 원문은 Pretendard 그대로다.
    func testEnglishTranslationPaneUsesSystemBodyFont() throws {
        registerBundledFonts()
        let (_, controller, session) = openSideBySide("# 제목\n\nMadi 본문\n")
        let source = try XCTUnwrap(font(of: "Madi", in: controller.editor))
        let translation = try XCTUnwrap(font(of: "Body", in: session.pane.editor))
        XCTAssertEqual(source.familyName, "Pretendard")
        XCTAssertEqual(translation.fontName, NSFont.systemFont(ofSize: translation.pointSize).fontName)
        // 시스템 글꼴은 진짜 기울임꼴이 있다 — 억지로 기울이지 않는다.
        let storage = session.pane.editor.textView.textStorage!
        let body = (storage.string as NSString).range(of: "Body")
        XCTAssertNil(storage.attribute(.obliqueness, at: body.location, effectiveRange: nil))
    }

    /// 사람이 고른 글꼴은 영어 번역본에서도 이긴다 — 설정을 바꿔도 되돌아가지 않는다.
    func testChosenBodyFontWinsInEnglishTranslationPane() throws {
        registerBundledFonts()
        let store = PreferenceStore(defaults: MemoryDefaults())
        let (_, controller) = open("# 제목\n\n본문\n", store: store)
        controller.openSideBySide(composed: "# Title\n\nBody\n", direction: english,
                                  sourceBody: controller.editor.markdown)
        var chosen = EditorPreferences.standard
        chosen.bodyFontFamily = "Helvetica"
        store.save(chosen)
        NotificationCenter.default.post(name: PreferenceStore.didChange, object: nil)
        let session = try XCTUnwrap(controller.sideBySide)
        let translation = try XCTUnwrap(font(of: "Body", in: session.pane.editor))
        XCTAssertEqual(translation.familyName, "Helvetica")
    }

    /// 다시 번역으로 방향이 한국어 → 영어로 바뀌면 그 칸의 글꼴도 바뀐다.
    func testChangingTranslationDirectionUpdatesThePanesFont() throws {
        registerBundledFonts()
        let (_, controller) = open("# Title\n\nBody\n")
        let korean = TranslationDirection(source: "en", target: "ko")
        controller.openSideBySide(composed: "# 제목\n\nMadi 본문\n", direction: korean,
                                  sourceBody: controller.editor.markdown)
        let session = try XCTUnwrap(controller.sideBySide)
        XCTAssertEqual(try XCTUnwrap(font(of: "Madi", in: session.pane.editor)).familyName, "Pretendard")

        controller.finishRetranslation("# Title\n\nMadi body\n", direction: english,
                                       sourceBody: controller.editor.markdown)
        let translation = try XCTUnwrap(font(of: "Madi", in: session.pane.editor))
        XCTAssertEqual(translation.fontName, NSFont.systemFont(ofSize: translation.pointSize).fontName)
    }

    /// 영어 → 한국어 번역본은 Pretendard 그대로다.
    func testKoreanTranslationPaneKeepsBundledBodyFont() throws {
        registerBundledFonts()
        let (_, controller) = open("# Title\n\nBody\n")
        let direction = TranslationDirection(source: "en", target: "ko")
        controller.openSideBySide(composed: "# 제목\n\nMadi 본문\n", direction: direction,
                                  sourceBody: controller.editor.markdown)
        let session = try XCTUnwrap(controller.sideBySide)
        let translation = try XCTUnwrap(font(of: "Madi", in: session.pane.editor))
        XCTAssertEqual(translation.familyName, "Pretendard")
    }

    func testTranslationFrontMatterGoesToItsCardNotTheEditor() {
        let front = "---\ntitle: Title\n---\n"
        let (_, _, session) = openSideBySide(translation: front + "Body\n")
        XCTAssertEqual(session.pane.editor.markdown, "Body\n", "편집기에는 본문만 — 원문 칸과 같다")
        XCTAssertEqual(session.pane.composedMarkdown, front + "Body\n", "저장할 글은 블록째")
    }

    func testEditingTheTranslationDoesNotMarkTheSourceEdited() throws {
        let (document, controller, session) = openSideBySide()
        document.updateChangeCount(.changeCleared)
        let tv = session.pane.editor.textView
        XCTAssertTrue(tv.undoManager === session.document.undoManager, "번역본은 자기 실행 취소 관리자를 쓴다")
        XCTAssertFalse(tv.undoManager === controller.editor.textView.undoManager)

        tv.setSelectedRange(NSRange(location: (session.pane.editor.markdown as NSString).length, length: 0))
        tv.insertText("More", replacementRange: tv.selectedRange())
        XCTAssertTrue(session.document.isDocumentEdited)
        XCTAssertEqual(session.document.markdown, "# Title\n\nBody\nMore", "번역본 문서가 고친 글을 든다")
        XCTAssertFalse(document.isDocumentEdited, "원문은 '편집됨'이 되지 않는다")
        XCTAssertTrue(session.pane.statusText.contains(String(localized: "편집됨")))
    }

    /// `⌘S`는 초점을 따른다 — 번역본 칸 안이면 번역본, 원문이면 원문.
    func testSaveFollowsTheFocus() {
        let (_, controller, session) = openSideBySide()
        func firstSaver(from responder: NSResponder) -> NSResponder? {
            var current: NSResponder? = responder
            while let item = current {
                if item.responds(to: #selector(NSDocument.save(_:))) { return item }
                current = item.nextResponder
            }
            return nil
        }
        XCTAssertTrue(firstSaver(from: session.pane.editor.textView) === session.pane,
                      "번역본 칸 안에서는 칸이 먼저 받는다")
        XCTAssertFalse(firstSaver(from: controller.editor.textView) === session.pane,
                       "원문 쪽에서는 칸을 지나지 않는다 — 원문 문서가 저장된다")
    }

    func testSourceChangesRaiseTheBandAndRetranslationClearsIt() throws {
        let (_, controller, session) = openSideBySide()
        XCTAssertTrue(session.pane.band.isHidden)
        let tv = controller.editor.textView
        tv.setSelectedRange(NSRange(location: (controller.editor.markdown as NSString).length, length: 0))
        tv.insertText("더", replacementRange: tv.selectedRange())
        XCTAssertFalse(session.pane.band.isHidden, "원문이 번역한 뒤에 바뀌었다")

        controller.finishRetranslation("# Title\n\nBody more\n", direction: english,
                                       sourceBody: controller.editor.markdown)
        XCTAssertEqual(session.pane.editor.markdown, "# Title\n\nBody more\n")
        XCTAssertTrue(session.pane.band.isHidden, "다시 번역하면 띠가 사라진다")
        XCTAssertFalse(session.translationWasEdited)

        try XCTUnwrap(session.document.undoManager).undo()
        XCTAssertEqual(session.pane.editor.markdown, "# Title\n\nBody\n", "다시 번역도 ⌘Z로 돌아간다")
    }

    func testClosingAnUnchangedTranslationRestoresTheWindow() throws {
        let (_, controller) = open("본문\n")
        let before = try XCTUnwrap(controller.window?.frame)
        controller.openSideBySide(composed: "Body\n", direction: english, sourceBody: "본문\n")
        let session = try XCTUnwrap(controller.sideBySide)
        XCTAssertGreaterThanOrEqual(controller.window?.frame.width ?? 0, before.width, "좁으면 넓힌다")

        session.document.updateChangeCount(.changeCleared)        // 저장한 것과 같다
        controller.closeSideBySide()
        XCTAssertNil(controller.sideBySide)
        XCTAssertNil(session.pane.superview)
        XCTAssertEqual(controller.contentSplit.arrangedSubviews.count, 1)
        XCTAssertFalse(NSDocumentController.shared.documents.contains { $0 === session.document },
                       "번역본 문서를 닫는다")
        XCTAssertEqual(controller.window?.frame, before, "넓힌 창을 원래대로")
        XCTAssertEqual(isPressed("나란히 번역", in: controller), false)
    }

    func testClosingAnEditedTranslationAsksFirst() throws {
        let (_, controller, session) = openSideBySide()
        XCTAssertTrue(session.document.isDocumentEdited, "막 번역한 것은 아직 저장하지 않았다")
        controller.closeSideBySide()
        XCTAssertNotNil(controller.window?.attachedSheet, "저장할지 원문 창에 묻는다")
        XCTAssertNotNil(controller.sideBySide, "답하기 전에는 닫지 않는다")
        XCTAssertTrue(session.pane.superview != nil)
    }

    func testClosingTheWindowKeepsAnUnsavedTranslation() throws {
        let (_, controller, session) = openSideBySide()
        var kept: [MarkdownDocument] = []
        controller.keepUnsavedTranslation = { kept.append($0) }
        controller.window?.close()
        XCTAssertTrue(kept.first === session.document, "저장 안 한 번역본은 버리지 않고 자기 창으로")
        XCTAssertNil(controller.sideBySide)
        kept.first?.updateChangeCount(.changeCleared)
        kept.first?.close()
    }
}
