import AppKit

/// 기본 편집기의 텍스트 뷰. 그리기는 `DecoratedTextView`가 하고, 여기서는 편집기에 먼저
/// 묻는 것 세 가지를 받는다 — **글자 위의 클릭**(체크박스 누르기, ⌘클릭으로 링크 열기와 각주
/// 오가기), **그림 넣기**(붙여넣기·끌어놓기), **우클릭 메뉴**.
///
/// 판단은 편집기(`MarkdownEditorView`)가 한다. 여기는 클릭이 어느 글자 위인지만 잰다.
/// 블록 편집기의 텍스트 뷰는 이것을 물려받지 않는다(그쪽은 자기 클릭 규칙이 있다).
public final class MarkdownTextView: DecoratedTextView {

    /// 클릭한 글자의 위치와 보조 키를 받는다. true를 돌려주면 클릭을 먹는다 — 캐럿이
    /// 옮겨 가지 않는다.
    var clickHandler: ((_ characterIndex: Int, _ modifiers: NSEvent.ModifierFlags) -> Bool)?

    /// 대지에 그림이 있으면 받는다(붙여넣기·끌어놓기). 범위가 nil이면 지금 선택을 바꾼다.
    /// true를 돌려주면 처리한 것이다 — 평소의 붙여넣기(파일 이름이나 경로를 글로)를 하지 않는다.
    var imageInsertHandler: ((_ pasteboard: NSPasteboard, _ range: NSRange?) -> Bool)?

    /// 대지에 서식 있는 글(HTML · RTF)이 있으면 받는다. true를 돌려주면 마크다운으로 옮겨 넣은 것이다 —
    /// 평소의 붙여넣기(글만)를 하지 않는다. 그림보다 **뒤에** 묻는다: 글이 있는 HTML은 그림이 아니다
    /// (`ImagePasteboard.leadingImageType`)이므로 둘이 부딪치지 않는다.
    var richPasteHandler: ((_ pasteboard: NSPasteboard) -> Bool)?

    /// 복사 · 잘라내기가 둘 것을 대지에 쓴다(보이는 글과 그 서식의 HTML). true면 썼다 — 평소의 복사
    /// (마크다운 원문)를 하지 않는다.
    var visibleCopyHandler: ((_ pasteboard: NSPasteboard) -> Bool)?

    /// 붙여넣기가 그림을 찾는 대지. 시험이 바꾼다 — 사용자의 대지를 덮지 않고 `⌘V`와 같은 길(`paste(_:)`)을 지나게.
    var pastePasteboard: NSPasteboard = .general

    /// 복사 · 잘라내기가 쓰는 대지. 시험이 바꾼다 — `⌘C`와 같은 길(`copy(_:)`)을 지나게.
    var copyPasteboard: NSPasteboard = .general

    public override func paste(_ sender: Any?) {
        if let imageInsertHandler, ImagePasteboard.holdsImages(pastePasteboard),
           imageInsertHandler(pastePasteboard, nil) {
            return
        }
        if let richPasteHandler, richPasteHandler(pastePasteboard) { return }
        super.paste(sender)
    }

    /// ⌥⇧⌘V — 서식 없이 붙여넣기. `isRichText`가 꺼져 있어 평소의 붙여넣기도 글만 넣지만, 이 길은
    /// **서식 옮기기를 건너뛴다**. 그래서 마크다운 표식이 전혀 생기지 않는다.
    public override func pasteAsPlainText(_ sender: Any?) {
        if let imageInsertHandler, ImagePasteboard.holdsImages(pastePasteboard),
           imageInsertHandler(pastePasteboard, nil) {
            return
        }
        super.pasteAsPlainText(sender)
    }

    public override func copy(_ sender: Any?) {
        if let visibleCopyHandler, visibleCopyHandler(copyPasteboard) { return }
        super.copy(sender)
    }

    public override func cut(_ sender: Any?) {
        guard let visibleCopyHandler, visibleCopyHandler(copyPasteboard) else {
            super.cut(sender)
            return
        }
        guard isEditable else { return }
        // 고른 것을 지운다 — 텍스트 뷰의 한 길을 지나 실행 취소에 실린다.
        let selection = selectedRange()
        guard selection.length > 0, shouldChangeText(in: selection, replacementString: "") else { return }
        textStorage?.replaceCharacters(in: selection, with: "")
        didChangeText()
    }

    /// 대지에 **그림만** 있어도(화면 캡처, 다른 앱의 '이미지 복사') 붙여넣기를 켠다. 글만 받는 텍스트 뷰는 대지에 글이
    /// 없으면 붙여넣기를 끈다 — 메뉴의 `붙여넣기`가 흐려지고 `⌘V`도 메뉴를 거치므로 `paste(_:)`가 아예 불리지 않았다
    /// (앱에서 봄: 그림만 있는 클립보드에서 우클릭 메뉴의 붙여넣기가 꺼져 있었다).
    public override func validateUserInterfaceItem(_ item: any NSValidatedUserInterfaceItem) -> Bool {
        if item.action == #selector(paste(_:)), canPasteImage { return true }
        return super.validateUserInterfaceItem(item)
    }

    public override func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        if menuItem.action == #selector(paste(_:)), canPasteImage { return true }
        return super.validateMenuItem(menuItem)
    }

    /// 붙여넣기가 그림을 넣을 수 있는가 — 고칠 수 있고, 받는 쪽이 있고, 대지에 넣을 그림이 있다.
    private var canPasteImage: Bool {
        isEditable && imageInsertHandler != nil && ImagePasteboard.holdsImages(pastePasteboard)
    }

    /// 파일과 그림 데이터도 끌어놓을 수 있게 한다. 글만 받는 텍스트 뷰는 이것들을 받지 않는다.
    public override var acceptableDragTypes: [NSPasteboard.PasteboardType] {
        var types = super.acceptableDragTypes
        for type in [NSPasteboard.PasteboardType.fileURL, .png, .tiff] where !types.contains(type) {
            types.append(type)
        }
        return types
    }

    public override func dragOperation(for dragInfo: NSDraggingInfo,
                                       type: NSPasteboard.PasteboardType) -> NSDragOperation {
        if isEditable, imageInsertHandler != nil, isForeign(dragInfo),
           ImagePasteboard.holdsImages(dragInfo.draggingPasteboard) {
            return .copy
        }
        return super.dragOperation(for: dragInfo, type: type)
    }

    public override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if isEditable, let imageInsertHandler, isForeign(sender),
           ImagePasteboard.holdsImages(sender.draggingPasteboard) {
            let index = characterIndexForInsertion(at: convert(sender.draggingLocation, from: nil))
            if imageInsertHandler(sender.draggingPasteboard, NSRange(location: index, length: 0)) {
                return true
            }
        }
        return super.performDragOperation(sender)
    }

    /// 이 뷰 안에서 글을 끌어 옮기는 것은 그림 넣기가 아니다.
    private func isForeign(_ info: NSDraggingInfo) -> Bool {
        (info.draggingSource as AnyObject?) !== self
    }

    /// 우클릭 메뉴를 편집기에 묻는다. 점은 뷰 좌표다. nil을 돌려주면(또는 없으면) 시스템 메뉴를 쓴다.
    var contextMenuProvider: ((_ point: NSPoint) -> NSMenu?)?

    public override func menu(for event: NSEvent) -> NSMenu? {
        if let contextMenuProvider, let menu = contextMenuProvider(convert(event.locationInWindow, from: nil)) {
            return menu
        }
        return super.menu(for: event)
    }

    /// 글자가 아니라 **그린 것** 위의 클릭 — 격자로 그린 표의 칸 링크. 점(뷰 좌표)과 보조 키를 받는다.
    /// 격자 아래의 원문 글자는 숨어 폭이 0이라 `clickHandler`에 닿지 않는다. true면 클릭을 먹는다.
    var drawingClickHandler: ((_ point: NSPoint, _ modifiers: NSEvent.ModifierFlags) -> Bool)?

    public override func mouseDown(with event: NSEvent) {
        let stamp = ClickStamp(number: event.eventNumber, time: event.timestamp)
        if stamp == lastHandledClick { return }
        let point = convert(event.locationInWindow, from: nil)
        let modifiers = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if event.clickCount == 1, !hasMarkedText(), let drawingClickHandler, drawingClickHandler(point, modifiers) {
            lastHandledClick = stamp
            return
        }
        if event.clickCount == 1, !hasMarkedText(), let clickHandler,
           let index = characterIndex(under: point), clickHandler(index, modifiers) {
            lastHandledClick = stamp
            return
        }
        super.mouseDown(with: event)
    }

    /// 마지막으로 먹은 클릭. **같은 누르기가 두 번 오면** 두 번째는 버린다 — 뒤에 있던 창을 누르는
    /// 길에서 같은 이벤트(번호·시각이 같다)가 `mouseDown`에 두 번 닿는 것을 실측했다. 체크박스는
    /// 누를 때마다 뒤집히므로, 두 번 받으면 아무 일도 없었던 것처럼 보이고 문서만 '편집됨'이 된다.
    private struct ClickStamp: Equatable {
        let number: Int
        let time: TimeInterval
    }

    private var lastHandledClick: ClickStamp?

    /// 점이 **글자 위에** 있을 때 그 글자의 위치. 줄 끝 너머의 빈 자리나 숨은 마커(폭 0)는
    /// 아무 글자도 아니다 — `characterIndexForInsertion`은 가장 가까운 글자를 돌려주므로
    /// 줄 끝 오른쪽을 눌러도 마지막 글자의 링크가 열리게 된다.
    func characterIndex(under point: NSPoint) -> Int? {
        guard let layoutManager, let textContainer, let storage = textStorage, storage.length > 0 else {
            return nil
        }
        let origin = textContainerOrigin
        let local = NSPoint(x: point.x - origin.x, y: point.y - origin.y)
        let glyph = layoutManager.glyphIndex(for: local, in: textContainer,
                                             fractionOfDistanceThroughGlyph: nil)
        guard glyph < layoutManager.numberOfGlyphs else { return nil }
        let box = layoutManager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1),
                                             in: textContainer)
        guard box.width > 0, box.contains(local) else { return nil }
        let index = layoutManager.characterIndexForGlyph(at: glyph)
        return index < storage.length ? index : nil
    }
}
