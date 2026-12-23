import AppKit

// Default DSH theme pairs (input-major, border-l2, selector, label and button-info).
// The standalone process follows macOS appearance and has no browser CSS cascade.
private func color(_ light: Int, _ dark: Int) -> NSColor {
    NSColor(name: nil) { appearance in
        let rgb = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
        return NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                       blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}

enum Ink {
    static let card = color(0xffffff, 0x2c2c2e)
    static let primary = color(0x0f1115, 0xf9fafb)
    static let secondary = color(0x61666b, 0xcfd3d6)
    static let caption = color(0xadb2b8, 0x81858c)
    static let selector = color(0xf5f6f7, 0x353638)
    static let blue = color(0x4176e6, 0x7aaaff)
    static let hover = color(0x7aaaff, 0x4176e6)
}

// Keep AppKit hit testing, focus, tracking and accessibility for every command.
final class ToolButton: NSButton {
    enum Style { case add, primary, tool, menu, destination }
    private let style: Style
    private var tracking: NSTrackingArea?
    private var hovered = false { didSet { needsDisplay = true } }
    private let symbol: String
    private var caption = ""
    private let labelFont = NSFont.systemFont(ofSize: 13, weight: .medium)
    private var compact = false

    init(_ style: Style, symbol name: String) {
        self.style = style
        symbol = name
        super.init(frame: .zero)
        isBordered = false
        setButtonType(.momentaryChange)
        focusRingType = .exterior
    }

    required init?(coder: NSCoder) { fatalError() }

    func label(_ text: String, help: String? = nil) {
        setAccessibilityLabel(text)
        toolTip = help ?? text
        caption = style == .primary || style == .add ? "" : text
        invalidateIntrinsicContentSize()
        needsDisplay = true
    }

    override var intrinsicContentSize: NSSize {
        let text = caption.isEmpty || compact ? 0 : ceil((caption as NSString).size(withAttributes: [.font: labelFont]).width)
        let width = text == 0 ? 32 : text + (style == .destination ? 32 : style == .menu ? 52 : 36)
        return NSSize(width: width, height: 32)
    }

    func collapse(_ value: Bool) {
        guard compact != value else { return }
        compact = value
        invalidateIntrinsicContentSize()
        needsDisplay = true
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let tracking { removeTrackingArea(tracking) }
        let area = NSTrackingArea(rect: .zero, options: [.activeAlways, .inVisibleRect, .mouseEnteredAndExited], owner: self)
        addTrackingArea(area)
        tracking = area
    }
    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }
    override func resetCursorRects() { if isEnabled { addCursorRect(bounds, cursor: .pointingHand) } }

    override func draw(_ dirtyRect: NSRect) {
        let active = isEnabled && (hovered || isHighlighted)
        let opacity: CGFloat = isEnabled ? 1 : (style == .primary ? 0.4 : 0.5)
        let fg = style == .primary ? NSColor.white : (style == .add ? Ink.primary : Ink.secondary).withAlphaComponent(opacity)
        let fill: NSColor
        switch style {
        case .primary: fill = active ? Ink.hover : Ink.blue
        case .add: fill = active ? Ink.primary.withAlphaComponent(0.10) : Ink.selector
        default: fill = active ? Ink.primary.withAlphaComponent(0.07) : .clear
        }
        fill.withAlphaComponent(fill.alphaComponent * opacity).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 16, yRadius: 16).fill()
        let iconOnly = compact || caption.isEmpty
        func place(_ name: String, at x: CGFloat, size: CGFloat, weight: NSFont.Weight) {
            let config = NSImage.SymbolConfiguration(pointSize: size, weight: weight).applying(.init(paletteColors: [fg]))
            guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(config) else { return }
            let origin = NSPoint(x: x - image.size.width / 2, y: bounds.midY - image.size.height / 2)
            image.draw(in: NSRect(origin: origin, size: image.size))
        }
        if iconOnly || style != .destination {
            place(symbol, at: iconOnly ? bounds.midX : 15, size: style == .primary ? 16 : style == .add ? 14 : 13,
                  weight: style == .primary ? .bold : .medium)
        }
        if !iconOnly {
            let attrs: [NSAttributedString.Key: Any] = [.font: labelFont, .foregroundColor: fg]
            let height = (caption as NSString).size(withAttributes: attrs).height
            (caption as NSString).draw(at: NSPoint(x: style == .destination ? 8 : 28, y: bounds.midY - height / 2), withAttributes: attrs)
            if style == .menu || style == .destination {
                place("chevron.down", at: bounds.maxX - 12, size: 9, weight: .semibold)
            }
        }
    }
}

final class Composer: NSView {
    private let editor: NSTextView
    private let scroll = NSScrollView()
    private let placeholder = NSTextField(labelWithString: "")
    private let bar: NSStackView
    private let tools: [ToolButton]
    private let height: NSLayoutConstraint
    private let limit: CGFloat
    private let notice: NSTextField?
    override var mouseDownCanMoveWindow: Bool { true }

    init(window: NSWindow, editor: NSTextView, prompt: String, left: [ToolButton], right: [ToolButton], notice: NSTextField? = nil) {
        self.editor = editor
        self.notice = notice
        self.tools = left + right
        limit = notice == nil ? 96 : 336
        let spacer = NSView()
        bar = NSStackView(views: left + [spacer] + right)
        height = scroll.heightAnchor.constraint(equalToConstant: 36)
        super.init(frame: window.contentView!.bounds)
        window.contentView = self
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = true
        window.isMovableByWindowBackground = true
        window.isReleasedWhenClosed = false
        window.initialFirstResponder = editor
        bar.orientation = .horizontal
        bar.alignment = .centerY
        bar.spacing = 8
        bar.detachesHiddenViews = true
        for button in tools { button.setContentHuggingPriority(.required, for: .horizontal) }
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.scrollerStyle = .overlay
        scroll.frame = NSMakeRect(0, 0, bounds.width - 18, 36)
        editor.frame = NSRect(origin: .zero, size: scroll.contentSize)
        editor.drawsBackground = false
        editor.isVerticallyResizable = true
        editor.autoresizingMask = [.width]
        editor.textContainer?.widthTracksTextView = true
        editor.textContainer?.lineFragmentPadding = 0
        editor.textContainerInset = NSSize(width: 0, height: 4)
        editor.isRichText = false
        editor.allowsUndo = true
        editor.isAutomaticTextReplacementEnabled = false
        editor.isAutomaticSpellingCorrectionEnabled = false
        editor.font = .systemFont(ofSize: 14)
        editor.textColor = Ink.primary
        editor.insertionPointColor = Ink.blue
        let paragraph = NSMutableParagraphStyle()
        paragraph.minimumLineHeight = 24
        paragraph.maximumLineHeight = 24
        editor.defaultParagraphStyle = paragraph
        editor.textStorage?.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: editor.string.utf16.count))
        scroll.documentView = editor
        placeholder.stringValue = prompt
        placeholder.font = editor.font
        placeholder.textColor = Ink.caption
        placeholder.isEditable = false
        for view in [scroll, bar, placeholder] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        if let notice {
            notice.font = .systemFont(ofSize: 12)
            notice.textColor = Ink.secondary
            notice.translatesAutoresizingMaskIntoConstraints = false
            addSubview(notice)
            NSLayoutConstraint.activate([
                notice.leadingAnchor.constraint(equalTo: scroll.leadingAnchor),
                notice.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -14),
                notice.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 4),
            ])
        }
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            scroll.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
            scroll.topAnchor.constraint(equalTo: topAnchor, constant: 8), height,
            placeholder.leadingAnchor.constraint(equalTo: scroll.leadingAnchor),
            placeholder.topAnchor.constraint(equalTo: scroll.topAnchor, constant: 11),
            bar.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            bar.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            bar.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            bar.heightAnchor.constraint(equalToConstant: 32),
        ])
        refresh()
    }

    required init?(coder: NSCoder) { fatalError() }
    override func hitTest(_ point: NSPoint) -> NSView? {
        let child = super.hitTest(point)
        return child === placeholder ? editor : child
    }

    func refresh() {
        guard let window, let container = editor.textContainer, let layout = editor.layoutManager else { return }
        placeholder.isHidden = !editor.string.isEmpty
        let visible = tools.filter { !$0.isHidden }
        for tool in visible { tool.collapse(false) }
        for tool in visible {
            if visible.reduce(CGFloat(0), { $0 + $1.intrinsicContentSize.width + 8 }) <= bounds.width - 16 { break }
            tool.collapse(true)
        }
        layoutSubtreeIfNeeded()
        layout.ensureLayout(for: container)
        let used = max(layout.usedRect(for: container).maxY, layout.extraLineFragmentRect.maxY)
        height.constant = min(limit, max(36, ceil(used) + 8))
        var extra: CGFloat = 0
        if let notice, !notice.isHidden {
            notice.preferredMaxLayoutWidth = bounds.width - 28
            extra = ceil(notice.intrinsicContentSize.height) + 4
        }
        let newHeight = 8 + height.constant + extra + 16 + 32 + 8
        if newHeight != bounds.height {
            var frame = window.frame
            // The receiver sits below the draft. Grow each away from the gap.
            if notice == nil { frame.origin.y = frame.maxY - newHeight }
            frame.size.height = newHeight
            if let screen = window.screen?.visibleFrame {
                frame.origin.y = max(screen.minY, min(frame.minY, screen.maxY - newHeight))
            }
            window.setFrame(frame, display: true)
            window.invalidateShadow()
        }
        layoutSubtreeIfNeeded()
    }

    override func draw(_ dirtyRect: NSRect) {
        let outline = NSBezierPath(roundedRect: bounds, xRadius: 28, yRadius: 28)
        Ink.card.setFill()
        outline.fill()
        outline.addClip()
        outline.lineWidth = 2
        let dark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        (dark ? NSColor.white.withAlphaComponent(0.12) : NSColor.black.withAlphaComponent(0.10)).setStroke()
        outline.stroke()
    }
}
