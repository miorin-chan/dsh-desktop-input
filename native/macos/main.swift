import AppKit
import WebKit

private func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}

// This accessory has no application menu. Forward standard editing shortcuts only
// inside its two windows, through the current first responder.
@MainActor private func edit(_ event: NSEvent) -> Bool {
    let modifiers = event.modifierFlags.intersection([.command, .control, .option, .shift])
    guard modifiers == .command || modifiers == [.command, .shift] else { return false }
    let action: Selector
    switch (event.charactersIgnoringModifiers?.lowercased(), modifiers.contains(.shift)) {
    case ("a", false): action = #selector(NSText.selectAll(_:))
    case ("c", false): action = #selector(NSText.copy(_:))
    case ("v", false): action = #selector(NSText.paste(_:))
    case ("x", false): action = #selector(NSText.cut(_:))
    case ("z", false): action = Selector(("undo:"))
    case ("z", true): action = Selector(("redo:"))
    case ("w", false): action = #selector(NSWindow.performClose(_:))
    default: return false
    }
    return NSApp.sendAction(action, to: nil, from: nil)
}

private final class ReceiverWindow: NSWindow {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        super.performKeyEquivalent(with: event) || edit(event)
    }
}

private final class InputPanel: NSPanel {
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        super.performKeyEquivalent(with: event) || edit(event)
    }
}

@MainActor private final class DesktopInput: NSObject, WKNavigationDelegate, WKScriptMessageHandler,
    NSWindowDelegate, NSTextViewDelegate {
    let selfTest: Bool
    let script: String
    let receiver = NSTextView(frame: .zero)
    let target = ReceiverWindow(contentRect: NSMakeRect(0, 0, 560, 168), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    let panel = InputPanel(contentRect: NSMakeRect(0, 0, 560, 192), styleMask: [.titled, .closable], backing: .buffered, defer: false)
    let web: WKWebView
    var item: NSStatusItem?
    var destination: (id: String, range: NSRange)?

    init(script: String, selfTest: Bool) {
        self.script = script
        self.selfTest = selfTest
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: panel.contentView!.bounds, configuration: config)
        super.init()
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        for window in [target, panel] as [NSWindow] {
            window.delegate = self
            window.isReleasedWhenClosed = false
        }
        panel.contentView = web
        web.configuration.userContentController.add(self, name: "commit")
        web.navigationDelegate = self
        web.loadHTMLString("""
          <!doctype html><meta charset=utf-8>
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
          <body></body>
          """, baseURL: nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) {
            if self.item == nil { fail("WebKit timeout") }
        }
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.absoluteString == "about:blank" && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail("WebKit stopped") }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard item == nil else { fail("Unexpected navigation") }
        webView.callAsyncJavaScript(script + "\n;return window.desktopInput.start(languages)",
                                    arguments: ["languages": Locale.preferredLanguages], in: nil, in: .page) { result in
            guard case .success(let value) = result, let labels = value as? [String: String],
                  let title = labels["title"], let field = labels["receiver"], let select = labels["select"] else {
                fail("Could not initialize the input panel")
            }
            self.prepare(title: title, field: field, select: select)
        }
    }

    func prepare(title: String, field: String, select: String) {
        target.title = field
        panel.title = title
        let scroll = NSScrollView(frame: NSMakeRect(16, 56, 528, 96))
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        receiver.frame = NSRect(origin: .zero, size: scroll.contentSize)
        receiver.isVerticallyResizable = true
        receiver.textContainer?.widthTracksTextView = true
        receiver.textContainerInset = NSSize(width: 6, height: 8)
        receiver.font = .systemFont(ofSize: 16)
        receiver.isRichText = false
        receiver.allowsUndo = true
        receiver.isAutomaticTextReplacementEnabled = false
        receiver.isAutomaticSpellingCorrectionEnabled = false
        receiver.string = selfTest ? "前🌱原文后" : "[ … ]"
        receiver.setSelectedRange(selfTest ? NSRange(location: 3, length: 2) : NSRange(location: 2, length: 1))
        receiver.delegate = self
        scroll.documentView = receiver
        target.contentView!.addSubview(scroll)
        let button = NSButton(title: select, target: self, action: #selector(bindTarget))
        button.sizeToFit()
        button.setFrameOrigin(NSPoint(x: 12, y: 12))
        target.contentView!.addSubview(button)
        if selfTest { bindTarget(); return }

        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        guard let icon = status.button else { fail("Menu bar unavailable") }
        icon.image = NSImage(systemSymbolName: "keyboard", accessibilityDescription: title)
        icon.toolTip = title
        icon.target = self
        icon.action = #selector(open)
        item = status
        FileHandle.standardOutput.write(Data("READY\n".utf8))
    }

    @objc func open() {
        if !target.isVisible {
            target.center()
            panel.setFrameOrigin(NSPoint(x: target.frame.minX, y: target.frame.maxY + 12))
        }
        NSApp.activate(ignoringOtherApps: true)
        target.makeKeyAndOrderFront(nil)
        bindTarget()
    }

    func windowWillClose(_ notification: Notification) {
        destination = nil
        panel.orderOut(nil)
        target.orderOut(nil)
    }
    func textDidChange(_ notification: Notification) { invalidate() }
    func textViewDidChangeSelection(_ notification: Notification) { invalidate() }

    func invalidate() {
        guard let old = destination else { return }
        destination = nil
        web.callAsyncJavaScript("window.desktopInput.invalidate(id)", arguments: ["id": old.id],
                                in: nil, in: .page, completionHandler: nil)
    }

    func capture() -> String {
        let id = UUID().uuidString
        destination = (id, receiver.selectedRange())
        return id
    }

    @objc func bindTarget() {
        if !selfTest {
            panel.makeKeyAndOrderFront(nil)
            panel.makeFirstResponder(web)
        }
        web.callAsyncJavaScript("""
            window.desktopInput.bind({ id, commit: text => window.webkit.messageHandlers.commit.postMessage({id, text}) })
            if (test) await window.desktopInput.exercise()
            """, arguments: ["id": capture(), "test": selfTest], in: nil, in: .page) { result in
                if case .failure = result { fail("Could not bind or exercise the input panel") }
        }
    }

    // The only destination is this process's own NSTextView. A stale message must
    // never consume a newer binding, even if the selected ranges are identical.
    func deliver(_ text: String, to id: String) -> Bool {
        guard let current = destination, current.id == id else { return false }
        destination = nil
        guard receiver.selectedRange() == current.range, !receiver.hasMarkedText(), !text.isEmpty else { return false }
        receiver.insertText(text, replacementRange: current.range)
        return true
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: String],
              let text = body["text"], let id = body["id"] else { return }
        let accepted = deliver(text, to: id)
        if selfTest { verify(text: text, id: id, accepted: accepted) }
        web.callAsyncJavaScript("window.desktopInput.result(accepted)", arguments: ["accepted": accepted],
                                in: nil, in: .page, completionHandler: nil)
        if accepted { target.makeKeyAndOrderFront(nil); target.makeFirstResponder(receiver) }
    }

    func verify(text: String, id: String, accepted: Bool) -> Never {
        let expected = "前🌱🌿打开 项目 的 A P I。\n后后"
        guard accepted, receiver.string == expected else { fail("Wrong selected range or output") }
        guard !deliver(text, to: id), receiver.string == expected else { fail("Duplicate insertion") }
        let next = capture()
        guard !deliver(text, to: id), destination?.id == next, receiver.string == expected else { fail("Late confirmation") }
        let original = receiver.selectedRange()
        receiver.setSelectedRange(NSRange(location: 0, length: 0))
        receiver.setSelectedRange(original)
        guard !deliver(text, to: next), receiver.string == expected else { fail("Stale position") }
        FileHandle.standardOutput.write(Data("PASS\n".utf8))
        exit(0)
    }
}

let arguments = CommandLine.arguments
let selfTest = arguments.count == 3 && arguments[2] == "--self-test"
guard (arguments.count == 2 || selfTest), arguments[1].hasPrefix("/") else { fail("Expected absolute panel path") }
if !selfTest {
    // Begin before loading WebKit so unloading the Host during startup leaves no orphan.
    DispatchQueue.global().async {
        var byte: UInt8 = 0
        while true {
            let count = Darwin.read(STDIN_FILENO, &byte, 1)
            if count == 0 || (count < 0 && errno != EINTR) { Darwin._exit(0) }
        }
    }
}
guard let script = try? String(contentsOfFile: arguments[1], encoding: .utf8) else { fail("Cannot read panel script") }
let app = NSApplication.shared
app.setActivationPolicy(selfTest ? .prohibited : .accessory)
private let helper = DesktopInput(script: script, selfTest: selfTest)
app.run()
