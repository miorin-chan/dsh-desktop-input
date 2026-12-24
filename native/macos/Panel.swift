import AppKit
import WebKit

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}

// The accessory has no app menu. Keep editing shortcuts within the two windows.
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
    case ("w", false): event.window?.close(); return true
    default: return false
    }
    return NSApp.sendAction(action, to: nil, from: nil)
}

final class ReceiverWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
    override func cancelOperation(_ sender: Any?) { close() }
    override func performKeyEquivalent(with event: NSEvent) -> Bool { super.performKeyEquivalent(with: event) || edit(event) }
}

final class InputPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override func performKeyEquivalent(with event: NSEvent) -> Bool { super.performKeyEquivalent(with: event) || edit(event) }
}

@MainActor final class DesktopInput: NSObject, NSWindowDelegate, NSTextViewDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    let target = ReceiverWindow(contentRect: NSMakeRect(0, 0, 872, 110), styleMask: [.borderless, .closable], backing: .buffered, defer: false)
    let panel = InputPanel(contentRect: NSMakeRect(0, 0, 872, 50), styleMask: [.borderless, .closable], backing: .buffered, defer: false)
    private let field = ReceiverView(frame: NSMakeRect(0, 0, 872, 110))
    var receiver: NSTextView { field.text }
    let web: WKWebView
    let pipe = HostPipe()
    private let mic = Microphone()
    private var token: Int?
    private var capturing = false
    private var confirmation: NSAlert?
    private var item: NSStatusItem?
    private var inserting = false
    private var hasDraft = false
    private(set) var generation = 0
    private(set) var destination: NSRange?
    private var active = false
    private var ready = false
    private var menuCommand = ""
    let test: Exercise?

    init(script: String, test: Exercise? = nil) {
        self.test = test
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let scripts = config.userContentController
        if let test { scripts.addUserScript(WKUserScript(source: test.setup, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        scripts.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web = WKWebView(frame: panel.contentView!.bounds, configuration: config)
        super.init()
        prepare(target, content: field)
        prepare(panel, content: web)
        web.underPageBackgroundColor = .clear
        target.delegate = self
        panel.delegate = self
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.initialFirstResponder = web
        field.close.target = self
        field.close.action = #selector(hide)
        receiver.delegate = self
        scripts.addScriptMessageHandler(self, contentWorld: .page, name: "input")
        web.navigationDelegate = self
        web.loadHTMLString("""
        <!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"></head><body></body></html>
        """, baseURL: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        !ready && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { mic.cancel(); fail("Editor unavailable") }
    func signal(_ type: String, _ value: Any = false) {
        web.callAsyncJavaScript("window.desktopInput.signal(type,value)", arguments: ["type": type, "value": value], in: nil, in: .page, completionHandler: nil)
    }
    // The destination is always this one test field. Track the caret locally and
    // pass only a revision to WebKit so a delayed insertion cannot follow a move.
    private func trackSelection(force: Bool = false) {
        guard active, !inserting else { return }
        let range = receiver.hasMarkedText() ? nil : receiver.selectedRange()
        guard force || range != destination else { return }
        generation += 1
        destination = range
        signal("binding", range == nil ? 0 : generation)
    }
    func textDidChange(_ notification: Notification) { trackSelection(force: true) }
    func textViewDidChangeSelection(_ notification: Notification) { trackSelection() }
    func windowDidBecomeKey(_ notification: Notification) { trackSelection() }
    func textView(_ textView: NSTextView, doCommandBy command: Selector) -> Bool {
        guard textView === receiver, command == #selector(NSResponder.insertNewline(_:)),
              active, hasDraft, !receiver.hasMarkedText() else { return false }
        if let event = NSApp.currentEvent, event.type == .keyDown {
            guard event.modifierFlags.intersection([.shift, .command, .control, .option]).isEmpty else { return false }
            if event.isARepeat { return true }
        }
        trackSelection()
        focus()
        signal("submit", generation)
        return true
    }
    @discardableResult func commit(_ text: String, generation expected: Int) -> Bool {
        guard active, !inserting, generation == expected, let range = destination,
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        guard !receiver.hasMarkedText(), receiver.selectedRange() == range else { trackSelection(); return false }
        let count = (receiver.string as NSString).length
        inserting = true
        defer { inserting = false; trackSelection(force: true) }
        receiver.breakUndoCoalescing()
        receiver.insertText(text, replacementRange: range)
        receiver.breakUndoCoalescing()
        let inserted = NSRange(location: range.location, length: text.utf16.count)
        let result = receiver.string as NSString
        guard result.length == count - range.length + inserted.length, result.substring(with: inserted) == text else { return false }
        let caret = NSRange(location: NSMaxRange(inserted), length: 0)
        receiver.setSelectedRange(caret)
        receiver.scrollRangeToVisible(caret)
        revealTarget()
        return true
    }
    private func revealTarget() {
        guard test == nil, !target.isVisible else { return }
        if let screen = panel.screen?.visibleFrame, panel.frame.minY - 12 - target.frame.height < screen.minY {
            panel.setFrameOrigin(NSPoint(x: panel.frame.minX, y: screen.minY + target.frame.height + 12))
        }
        target.setFrameTopLeftPoint(NSPoint(x: panel.frame.minX, y: panel.frame.minY - 12))
        panel.addChildWindow(target, ordered: .below)
        target.orderFront(nil)
    }
    func position(in screen: NSRect) {
        let width = min(872, screen.width - 32)
        panel.setContentSize(NSSize(width: width, height: panel.frame.height))
        target.setContentSize(NSSize(width: width, height: target.frame.height))
        let x = screen.midX - width / 2
        let bottom = min(screen.maxY - panel.frame.height, screen.midY + (target.frame.height + 12 - panel.frame.height) / 2)
        panel.setFrameOrigin(NSPoint(x: x, y: bottom))
        target.setFrameTopLeftPoint(NSPoint(x: x, y: bottom - 12))
    }
    private func resize(_ height: CGFloat) {
        let next = min(640, max(50, height.rounded(.up)))
        guard next != panel.frame.height else { return }
        var frame = panel.frame
        frame.size.height = next
        let screen = panel.screen?.visibleFrame ?? NSScreen.main?.visibleFrame
        if let screen { frame.origin.y = max(screen.minY, min(frame.minY, screen.maxY - next)) }
        panel.setFrame(frame, display: true)
        panel.invalidateShadow()
        target.setFrameTopLeftPoint(NSPoint(x: frame.minX, y: frame.minY - 12))
    }
    private func focus() {
        if test == nil { panel.makeKeyAndOrderFront(nil); panel.makeFirstResponder(web) }
        signal("focus")
    }
    @objc func open() {
        guard !active else { focus(); return }
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main {
            position(in: screen.visibleFrame)
        }
        active = true
        if test == nil { NSApp.activate(ignoringOtherApps: true) }
        let range = receiver.selectedRange()
        if range.length > 0 && !receiver.hasMarkedText() {
            receiver.setSelectedRange(NSRange(location: NSMaxRange(range), length: 0))
        }
        trackSelection(force: true)
        focus()
        if !receiver.string.isEmpty { revealTarget() }
    }
    @objc private func hide() { panel.close() }
    func windowWillClose(_ notification: Notification) {
        active = false
        discard()
        pipe.clear()
        destination = nil
        signal("hide")
        if target.parent === panel { panel.removeChildWindow(target) }
        panel.orderOut(nil)
        target.orderOut(nil)
    }
    func windowDidResignKey(_ notification: Notification) {
        if notification.object as? NSWindow === panel && active && capturing {
            discard()
            signal("blur")
        }
    }
    private func discard() {
        token = nil
        capturing = false
        if let confirmation { panel.endSheet(confirmation.window, returnCode: .alertSecondButtonReturn) }
        confirmation = nil
        mic.cancel()
    }
    private func start(_ id: Int, _ params: [String: Any], _ reply: @escaping HostPipe.Reply) {
        guard panel.isKeyWindow, token == nil, let duration = params["duration"] as? Double,
              (1...120).contains(duration) else { reply(nil, "cancelled"); return }
        token = id
        if let cloud = params["cloud"] as? String, !cloud.isEmpty {
            let alert = NSAlert()
            confirmation = alert
            alert.messageText = cloud
            alert.informativeText = params["detail"] as? String ?? ""
            alert.addButton(withTitle: params["start"] as? String ?? "")
            alert.addButton(withTitle: params["cancel"] as? String ?? "")
            alert.beginSheetModal(for: panel) { [self] result in
                guard token == id else { reply(nil, "cancelled"); return }
                confirmation = nil
                guard result == .alertFirstButtonReturn else { discard(); reply(nil, "cancelled"); return }
                record(id, duration, reply)
            }
        } else {
            record(id, duration, reply)
        }
    }
    private func record(_ id: Int, _ duration: Double, _ reply: @escaping HostPipe.Reply) {
        Task { [self] in
            do {
                guard token == id, active else { throw MicError.cancelled }
                try await mic.start(duration: duration, allowed: { self.panel.isKeyWindow && self.token == id }, level: { [weak self] value in
                    self?.signal("level", ["token": id, "level": value])
                }, interrupted: { [weak self] in
                    self?.discard()
                    self?.signal("interrupted", ["token": id])
                })
                guard token == id, active, panel.isKeyWindow else { throw MicError.cancelled }
                capturing = true
                reply(true, nil)
            } catch {
                if token == id { discard() }
                reply(nil, (error as? MicError)?.rawValue ?? "unavailable")
            }
        }
    }
    @objc private func choose(_ sender: NSMenuItem) { menuCommand = sender.representedObject as? String ?? "" }
    private func menu(_ params: [String: Any]) -> String {
        menuCommand = ""
        let menu = NSMenu()
        menu.autoenablesItems = false
        let empty = params["empty"] as? Bool == true
        for key in ["paste", empty ? "sample" : "merge", "target", "ready", "close"] {
            if key == "ready" || key == "close" { menu.addItem(.separator()) }
            let entry = menu.addItem(withTitle: params[key] as? String ?? "", action: #selector(choose(_:)), keyEquivalent: "")
            entry.representedObject = key
            entry.target = self
            entry.isEnabled = key != "ready"
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 8, y: web.bounds.maxY - 6), in: web)
        if menuCommand == "paste" { NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: nil) }
        if menuCommand == "target" { revealTarget(); target.makeKeyAndOrderFront(nil); target.makeFirstResponder(receiver) }
        if menuCommand == "close" { hide() }
        return menuCommand
    }
    private func loaded(_ params: [String: Any]) {
        ready = true
        panel.title = params["title"] as? String ?? "DSH"
        target.title = params["receiver"] as? String ?? "DSH"
        field.label.stringValue = target.title
        receiver.setAccessibilityLabel(target.title)
        field.close.setAccessibilityLabel(params["close"] as? String)
        if let test { Task { await test.run(self) }; return }
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        guard let icon = status.button else { fail("Menu bar unavailable") }
        icon.image = NSImage(systemSymbolName: "keyboard", accessibilityDescription: panel.title)
        icon.toolTip = panel.title
        icon.target = self
        icon.action = #selector(open)
        item = status
        FileHandle.standardOutput.write(Data("READY\n".utf8))
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.webView === web,
              let data = message.body as? [String: Any], let id = data["id"] as? Int,
              let method = data["method"] as? String, let params = data["params"] as? [String: Any] else { reply(nil, "invalid"); return }
        let key = params["token"] as? Int
        switch method {
        case "ready" where !ready: loaded(params)
        case "size": if let height = params["height"] as? Double { resize(height) }
        case "discard": if key == token { discard() }
        case "cancel": pipe.cancel(id)
        case "draft": hasDraft = params["present"] as? Bool == true
        case _ where !active: reply(nil, "cancelled"); return
        case "close": hide()
        case "drag": if let event = NSApp.currentEvent, event.type == .leftMouseDown { panel.performDrag(with: event) }
        case "insert":
            guard let generation = params["generation"] as? Int, let text = params["text"] as? String else { reply(false, nil); return }
            reply(commit(text, generation: generation), nil)
            return
        case "copy" where test == nil:
            if let text = params["text"] as? String { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string) }
        case "menu" where test == nil: reply(menu(params), nil); return
        case _ where test != nil: test?.handle(method, params, reply); return
        case "start": if let key { start(key, params, reply); return }
        case "stop":
            guard token != nil, token == key else { reply(nil, "cancelled"); return }
            token = nil
            capturing = false
            do { reply(try mic.stop().base64EncodedString(), nil) } catch { reply(nil, "empty") }
            return
        case "catalog", "transcribe", "plan", "polish": pipe.request(id: id, method: method, params: params, reply: reply); return
        default: reply(nil, "invalid"); return
        }
        reply(true, nil)
    }
}
