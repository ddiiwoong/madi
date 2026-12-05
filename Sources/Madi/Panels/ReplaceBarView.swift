import AppKit

/// 찾아 바꾸기(`⌥⌘F`)의 막대 — 도구 막대 **아래**, 문서 위에 한 줄로 뜬다.
///
/// 찾을 말 칸은 도구 막대에 그대로 둔다(`⌘F`의 그 칸). 바꿀 말 칸과 단추 둘만 여기 둔 까닭: 도구 막대에
/// 칸을 더하면 좁은 창에서 서식 묶음과 일치 개수가 먼저 펼침(») 메뉴로 밀려 들어간다(지금도 960pt가
/// 다 펼쳐지는 폭이다). 그리고 바꾸기는 찾기와 달리 **열어 둔 동안만** 쓰는 것이라, 쓸 때만 보이는 자리가 맞다.
///
/// 개수를 알리는 방식은 도구 막대의 일치 개수 글칸과 같은 결이다 — 11pt 보조 색의 작은 글칸
/// (`DocumentWindowControllerTests`가 둘의 글꼴 · 색이 같은지 본다). 창을 가로막는 알림창은 띄우지 않는다.
@MainActor
final class ReplaceBarView: NSView {

    /// 아이콘 크기(pt). 도구 막대 · 서식 막대와 같다(`DocumentWindowController.toolbarSymbolPointSize`).
    static let symbolPointSize: CGFloat = 10

    var onReplace: (() -> Void)?
    var onReplaceAll: (() -> Void)?
    /// ⎋ — 막대를 닫는다.
    var onClose: (() -> Void)?

    let replaceField = NSTextField(string: "")
    let replaceButton = NSButton(title: String(localized: "바꾸기"), target: nil, action: nil)
    let replaceAllButton = NSButton(title: String(localized: "모두 바꾸기"), target: nil, action: nil)
    /// 몇 곳을 바꿨는지, 또는 못 바꾸는 까닭. 비어 있으면 아무 글자도 없다.
    let countLabel = NSTextField(labelWithString: "")

    init() {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false

        replaceField.placeholderString = String(localized: "바꿀 말")
        replaceField.font = .systemFont(ofSize: 12)
        replaceField.controlSize = .small
        replaceField.bezelStyle = .roundedBezel
        replaceField.delegate = self
        replaceField.setContentHuggingPriority(.defaultLow, for: .horizontal)

        for button in [replaceButton, replaceAllButton] {
            button.bezelStyle = .rounded
            button.controlSize = .small
            button.font = .systemFont(ofSize: 11)
            button.target = self
            button.setContentCompressionResistancePriority(.required, for: .horizontal)
            button.setContentHuggingPriority(.required, for: .horizontal)
        }
        replaceButton.action = #selector(replaceOne(_:))
        replaceAllButton.action = #selector(replaceAll(_:))
        replaceButton.toolTip = String(localized: "지금 찾은 곳을 바꾸고 다음으로")
        replaceAllButton.toolTip = String(localized: "찾은 곳 모두를 바꿉니다 (⌘Z로 한 번에 되돌립니다)")

        countLabel.font = .systemFont(ofSize: 11)
        countLabel.textColor = .secondaryLabelColor
        countLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let symbol = NSImage(systemSymbolName: "arrow.left.arrow.right",
                             accessibilityDescription: String(localized: "찾아 바꾸기")) ?? NSImage()
        let icon = NSImageView(image: symbol.withSymbolConfiguration(
            NSImage.SymbolConfiguration(pointSize: Self.symbolPointSize, weight: .regular)) ?? symbol)
        icon.contentTintColor = .secondaryLabelColor
        icon.setContentHuggingPriority(.required, for: .horizontal)

        let row = NSStackView(views: [icon, replaceField, replaceButton, replaceAllButton, countLabel])
        row.orientation = .horizontal
        row.alignment = .centerY
        row.spacing = 8
        row.translatesAutoresizingMaskIntoConstraints = false
        addSubview(row)
        NSLayoutConstraint.activate([
            row.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            row.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            row.topAnchor.constraint(equalTo: topAnchor, constant: 5),
            row.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -5),
            // 바꿀 말 칸이 단추에 밀려 사라지지 않게. 넓은 창에서는 남는 자리를 받아 늘어난다.
            replaceField.widthAnchor.constraint(greaterThanOrEqualTo: widthAnchor, multiplier: 0.2),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not supported") }

    /// 바꿀 말.
    var replacement: String { replaceField.stringValue }

    /// 바꾸기를 쓸 수 있게 할지. 끄면 칸과 단추가 모두 회색이다(따라 보기 · 읽기 전용).
    func setEnabled(_ enabled: Bool) {
        replaceField.isEnabled = enabled
        replaceButton.isEnabled = enabled
        replaceAllButton.isEnabled = enabled
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        bounds.fill()
        NSColor.separatorColor.setStroke()
        let line = NSBezierPath()
        line.move(to: NSPoint(x: bounds.minX, y: bounds.minY + 0.5))
        line.line(to: NSPoint(x: bounds.maxX, y: bounds.minY + 0.5))
        line.lineWidth = 1
        line.stroke()
    }

    @objc private func replaceOne(_ sender: Any?) { onReplace?() }
    @objc private func replaceAll(_ sender: Any?) { onReplaceAll?() }
}

extension ReplaceBarView: NSTextFieldDelegate {

    /// ⏎는 바꾸기 한 번, ⎋는 막대 닫기 — 찾기 칸의 ⏎ · ⎋와 같은 손놀림이다.
    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        switch commandSelector {
        case #selector(NSResponder.insertNewline(_:)):
            guard replaceButton.isEnabled else { return true }
            onReplace?()
            return true
        case #selector(NSResponder.cancelOperation(_:)):
            onClose?()
            return true
        default:
            return false
        }
    }
}
