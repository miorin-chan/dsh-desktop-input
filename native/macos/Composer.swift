import AppKit
import WebKit

// Both windows are independent of the chat renderer. Only the small test destination
// uses AppKit controls. The composer itself mounts the shared React editor controls.
@MainActor func prepare(_ window: NSWindow, content: NSView) {
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = true
    window.isMovableByWindowBackground = true
    window.isReleasedWhenClosed = false
    let root = NSView(frame: window.contentView!.bounds)
    window.contentView = root
    root.wantsLayer = true
    root.layer?.cornerRadius = 28
    root.layer?.cornerCurve = .continuous
    root.layer?.masksToBounds = true
    root.layer?.borderWidth = content is WKWebView ? 0 : 1
    root.layer?.borderColor = NSColor.gray.withAlphaComponent(0.2).cgColor
    content.frame = root.bounds
    content.autoresizingMask = [.width, .height]
    root.addSubview(content)
}

final class ReceiverView: NSView {
    let text = NSTextView(frame: .zero)
    let bind = NSButton()
    let close = NSButton()
    let label = NSTextField(labelWithString: "")
    override var mouseDownCanMoveWindow: Bool { true }

    override init(frame: NSRect) {
        super.init(frame: frame)
        let scroll = NSScrollView(frame: bounds.insetBy(dx: 14, dy: 12))
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        text.frame = NSRect(origin: .zero, size: scroll.contentSize)
        text.drawsBackground = false
        text.isVerticallyResizable = true
        text.autoresizingMask = [.width]
        text.textContainer?.widthTracksTextView = true
        text.textContainer?.lineFragmentPadding = 0
        text.isRichText = false
        text.allowsUndo = true
        text.isAutomaticTextReplacementEnabled = false
        text.isAutomaticSpellingCorrectionEnabled = false
        text.font = .systemFont(ofSize: 14)
        text.string = "[ … ]"
        text.setSelectedRange(NSRange(location: 2, length: 1))
        scroll.documentView = text
        label.font = .systemFont(ofSize: 12)
        label.textColor = .secondaryLabelColor
        label.lineBreakMode = .byTruncatingTail
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        bind.font = .systemFont(ofSize: 13, weight: .medium)
        bind.image = NSImage(systemSymbolName: "scope", accessibilityDescription: nil)
        bind.imagePosition = .imageLeading
        bind.isBordered = false
        bind.contentTintColor = .labelColor
        close.isBordered = false
        close.image = NSImage(systemSymbolName: "xmark", accessibilityDescription: nil)
        close.imagePosition = .imageOnly
        let bar = NSStackView(views: [label, NSView(), bind, close])
        bar.spacing = 12
        for view in [scroll, bar] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: topAnchor, constant: 16),
            scroll.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 16),
            scroll.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -16),
            scroll.bottomAnchor.constraint(equalTo: bar.topAnchor, constant: -8),
            bar.leadingAnchor.constraint(equalTo: scroll.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: scroll.trailingAnchor),
            bar.heightAnchor.constraint(equalToConstant: 30),
            bar.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            close.widthAnchor.constraint(equalToConstant: 28),
            close.heightAnchor.constraint(equalToConstant: 28),
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    override func draw(_ rect: NSRect) {
        let dark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        (dark ? NSColor(srgbRed: 44/255, green: 44/255, blue: 46/255, alpha: 1) : .white).setFill()
        bounds.fill()
    }
}

@MainActor final class HostPipe {
    typealias Reply = @MainActor (Any?, String?) -> Void
    private var pending: [Int: Reply] = [:]
    private let output = DispatchQueue(label: "desktop-input.out")
    private func write(_ object: [String: Any]) {
        guard var data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]) else { return }
        data.append(10)
        let packet = data
        output.async { FileHandle.standardOutput.write(packet) }
    }
    func request(id: Int, method: String, params: [String: Any], reply: @escaping Reply) {
        guard pending.count < 16, pending[id] == nil else { reply(nil, "unavailable"); return }
        pending[id] = reply
        write(["id": id, "method": method, "params": params])
    }
    func receive(_ data: Data) {
        guard let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = result["id"] as? Int, let reply = pending.removeValue(forKey: id) else { return }
        reply(result["value"], result["error"] as? Bool == true ? "unavailable" : nil)
    }
    func cancel(_ id: Int) {
        guard let callback = pending.removeValue(forKey: id) else { return }
        write(["id": id, "method": "cancel"])
        callback(nil, "cancelled")
    }
    func clear() { for id in Array(pending.keys) { cancel(id) } }
    func watch() {
        DispatchQueue.global().async {
            while let line = readLine() {
                let packet = Data(line.utf8)
                DispatchQueue.main.async { self.receive(packet) }
            }
            Darwin._exit(0)
        }
    }
}
