import AppKit
import WebKit

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}

// The accessory has no app menu. Keep editing shortcuts inside the panel.
@MainActor private func edit(_ event: NSEvent, in window: NSWindow) -> Bool {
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
    case ("w", false): window.close(); return true
    default: return false
    }
    return NSApp.sendAction(action, to: nil, from: nil)
        || (window.firstResponder?.tryToPerform(action, with: nil) ?? false)
}

final class InputPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        edit(event, in: self) || super.performKeyEquivalent(with: event)
    }
}

enum TriggerRole: String {
    case menu, toggle, dictation
}

@MainActor final class DesktopInput: NSObject, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    let panel = InputPanel(contentRect: NSMakeRect(0, 0, 872, 50), styleMask: [.borderless, .closable, .nonactivatingPanel], backing: .buffered, defer: false)
    let web: WKWebView
    let pipe = HostPipe()
    private let mic = Microphone()
    private var token: Int?
    private var capturing = false
    private var confirmation: NSAlert?
    private var item: NSStatusItem?
    private var shortcut: InputShortcut?
    private(set) var generation = 0
    private(set) var beeps = 0
    private var destination: Destination?
    // Stays off until the Host sends the setting, which is on by default.
    private var compatInsert = false
    private var returningFocus = false
    private var pendingWarning: DeliveryProblem?
    private(set) var active = false
    private var ready = false
    private var menuCommand = ""
    let test: Exercise?

    init(script: String, test: Exercise? = nil) {
        self.test = test
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let scripts = config.userContentController
        if let data = try? JSONSerialization.data(withJSONObject: Locale.preferredLanguages),
           let json = String(data: data, encoding: .utf8) {
            scripts.addUserScript(WKUserScript(source: "window.systemLanguages=\(json)", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        if let test { scripts.addUserScript(WKUserScript(source: test.setup, injectionTime: .atDocumentStart, forMainFrameOnly: true)) }
        scripts.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        web = WKWebView(frame: panel.contentView!.bounds, configuration: config)
        super.init()
        // WebKit registers undo steps over XPC outside NSEvent dispatch; wake NSApp once so NSUndoManager closes the group.
        NotificationCenter.default.addObserver(self, selector: #selector(undoGroupOpened(_:)),
            name: .NSUndoManagerDidOpenUndoGroup, object: nil)
        pipe.onEvent = { [weak self] event, value in self?.handleEvent(event, value) }
        prepare(panel, content: web)
        panel.makeFirstResponder(web)
        web.underPageBackgroundColor = .clear
        panel.delegate = self
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.initialFirstResponder = web
        panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
        panel.level = .floating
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
    func beep() {
        if test != nil { beeps += 1 }
        else { NSSound.beep() }
    }
    private func handleEvent(_ event: String, _ value: Any) {
        switch event {
        case "locale": signal("locale", (value as? String) ?? NSNull())
        case "autoDictate": if let enabled = value as? Bool { signal("autoDictate", enabled) }
        case "compatInsert":
            guard let enabled = value as? Bool else { return }
            compatInsert = enabled
            // Turning the setting off also withdraws a target captured under it.
            if !enabled, destination?.route == .window {
                destination = nil
                publish(.hidden)
            }
        case "shortcuts":
            if let dict = value as? [String: Any],
               let toggle = dict["toggle"] as? [String],
               let dictation = dict["dictation"] as? [String] {
                shortcut?.update(toggle: toggle, dictation: dictation)
                refreshCapabilities()
            }
        default: break
        }
    }
    private func applyTitle(_ title: String) {
        let resolved = title.isEmpty ? "DSH" : title
        panel.title = resolved
        if let icon = item?.button {
            icon.image?.accessibilityDescription = resolved
            let active = shortcut?.activeLabels ?? []
            icon.toolTip = active.isEmpty ? resolved : "\(resolved) · \(active.joined(separator: " / "))"
        }
    }
    private func publish(_ problem: DeliveryProblem? = nil) {
        signal("binding", ["generation": destination == nil ? 0 : generation,
                           "name": destination?.name ?? "", "problem": problem?.rawValue ?? "",
                           "compatible": destination?.route == .window] as [String: Any])
    }
    private func capture() throws -> Destination {
        if let test { return try test.capture(compat: compatInsert) }
        return try Destination.capture(compat: compatInsert)
    }
    @discardableResult func commit(_ text: String, generation expected: Int) async -> Destination.Outcome? {
        guard active, generation == expected, let target = destination,
              test != nil || panel.isKeyWindow, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        destination = nil
        if target.route != .inPlace {
            returningFocus = true
            panel.orderOut(nil)
        }
        defer { returningFocus = false }
        do {
            try await target.insert(text)
            return generation == expected ? target.outcome : nil
        } catch {
            if generation == expected {
                let problem = error as? DeliveryProblem ?? .uncertain
                if returningFocus, NSWorkspace.shared.frontmostApplication?.processIdentifier != target.pid {
                    if problem == .uncertain { pendingWarning = problem }
                    hide()
                    return nil
                }
                publish(problem)
                if returningFocus {
                    panel.makeKeyAndOrderFront(nil)
                    panel.makeFirstResponder(web)
                    signal("focus")
                }
            }
            return nil
        }
    }
    private func position(in screen: NSRect) {
        let width = min(872, screen.width - 32)
        panel.setContentSize(NSSize(width: width, height: panel.frame.height))
        let bottom = min(screen.maxY - panel.frame.height, screen.minY + screen.height * 0.22)
        panel.setFrameOrigin(NSPoint(x: screen.midX - width / 2, y: bottom))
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
    }
    @objc func toggleMenu() { trigger(.menu) }
    func trigger(_ role: TriggerRole) {
        guard !returningFocus else { return }
        if active {
            if confirmation != nil || (token != nil && !capturing) {
                if role == .menu { hide() } else { beep() }
                return
            }
            if test != nil || panel.isKeyWindow {
                switch role {
                case .menu: hide()
                case .toggle: signal("shortcut", "toggle")
                case .dictation: signal("shortcut", "dictation")
                }
                return
            }
        }
        open(role: role)
    }
    @objc func open() { open(role: .menu) }
    func open(role: TriggerRole) {
        guard !returningFocus else { return }
        if active {
            if test == nil && panel.isKeyWindow { hide(); return }
            hide()
        }
        if role == .dictation && pendingWarning == nil {
            let captured: Destination
            do { captured = try capture() } catch {
                beep()
                return
            }
            generation += 1
            active = true
            destination = captured
            publish()
            if let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main {
                position(in: screen.visibleFrame)
            }
            if test == nil {
                panel.makeKeyAndOrderFront(nil)
                panel.makeFirstResponder(web)
            }
            signal("open", ["canDictate": true, "forceDictate": true])
            return
        }
        generation += 1
        active = true
        var canAutoDictate = true
        do {
            if let warning = pendingWarning {
                pendingWarning = nil
                throw warning
            }
            destination = try capture()
            publish()
        } catch {
            destination = nil
            let problem = error as? DeliveryProblem ?? .unsupported
            canAutoDictate = [.unsupported, .hidden, .permission].contains(problem)
            publish(problem)
        }
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(NSEvent.mouseLocation) }) ?? NSScreen.main {
            position(in: screen.visibleFrame)
        }
        if test == nil {
            panel.makeKeyAndOrderFront(nil)
            panel.makeFirstResponder(web)
        }
        signal("open", ["canDictate": canAutoDictate, "forceDictate": false])
    }
    @objc func hide() {
        guard active else { return }
        active = false
        destination = nil
        discard()
        pipe.clear()
        signal("hide")
        panel.orderOut(nil)
    }
    func windowWillClose(_ notification: Notification) { hide() }
    func windowDidResignKey(_ notification: Notification) {
        guard active, !returningFocus, confirmation == nil, token == nil || capturing else { return }
        let revision = generation
        DispatchQueue.main.async { [weak self] in
            guard let self, self.active, self.generation == revision, !self.panel.isKeyWindow else { return }
            self.hide()
        }
    }
    @objc private func undoGroupOpened(_ notification: Notification) {
        guard let manager = web.undoManager, notification.object as AnyObject? === manager, manager.groupingLevel == 1,
              let wake = NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [],
                  timestamp: 0, windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0) else { return }
        NSApp.postEvent(wake, atStart: false)
    }
    @objc private func refreshCapabilities(_ sender: Any? = nil) {
        guard let shortcut else { return }
        let accessibility = AXIsProcessTrusted()
        let labels = shortcut.activeLabels
        shortcut.refreshPermissions(accessibility: accessibility)
        if labels != shortcut.activeLabels { applyTitle(panel.title) }
        pipe.report(Capabilities(accessibility: accessibility, microphone: Microphone.access, shortcuts: shortcut.availability))
    }
    @objc private func changedApp(_ notification: Notification) {
        refreshCapabilities()
        guard active, let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.processIdentifier != getpid(), let destination, app.processIdentifier != destination.pid else { return }
        hide()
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
        for key in (empty ? ["paste", "sample", "copy", "ready", "close"] : ["paste", "copy", "ready", "close"]) {
            if key == "ready" || key == "close" { menu.addItem(.separator()) }
            let entry = menu.addItem(withTitle: params[key] as? String ?? "", action: #selector(choose(_:)), keyEquivalent: "")
            entry.representedObject = key
            entry.target = self
            entry.isEnabled = key != "ready" && !(key == "copy" && empty)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 8, y: web.bounds.maxY - 6), in: web)
        if menuCommand == "paste" { NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: nil) }
        if menuCommand == "close" { hide() }
        return menuCommand
    }
    private func loaded(_ params: [String: Any]) {
        ready = true
        applyTitle(params["title"] as? String ?? "DSH")
        if let test { Task { await test.run(self) }; return }
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        guard let icon = status.button else { fail("Menu bar unavailable") }
        icon.image = NSImage(systemSymbolName: "keyboard", accessibilityDescription: panel.title)
        shortcut = InputShortcut({ [weak self] role in
            self?.trigger(role == .dictation ? .dictation : .toggle)
        }, onTapDisabled: { [weak self] in self?.refreshCapabilities() })
        item = status
        applyTitle(panel.title)
        icon.target = self
        icon.action = #selector(toggleMenu)
        // The Host sends the configured shortcuts only after the ready packet.
        refreshCapabilities()
        mic.onPermissionChange = { [weak self] in self?.refreshCapabilities() }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(changedApp(_:)),
            name: NSWorkspace.didActivateApplicationNotification, object: nil)
        DistributedNotificationCenter.default().addObserver(self, selector: #selector(refreshCapabilities(_:)),
            name: Notification.Name("com.apple.accessibility.api"), object: nil)
        // External microphone permission changes have no dedicated AVFoundation notification.
        Timer.scheduledTimer(timeInterval: 30, target: self, selector: #selector(refreshCapabilities(_:)),
                             userInfo: nil, repeats: true).tolerance = 5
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
        case "title": if let title = params["title"] as? String { applyTitle(title) }
        case _ where !active: reply(nil, "cancelled"); return
        case "close": hide()
        case "beep": beep()
        case "drag": if let event = NSApp.currentEvent, event.type == .leftMouseDown { panel.performDrag(with: event) }
        case "insert":
            guard let generation = params["generation"] as? Int, let text = params["text"] as? String else { reply(NSNull(), nil); return }
            Task { @MainActor in
                let outcome = await commit(text, generation: generation)
                reply(outcome?.rawValue ?? NSNull(), nil)
                if outcome != nil { hide() }
            }
            return
        case "permission" where test == nil && !AXIsProcessTrusted():
            hide()
            let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(options)
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
                NSWorkspace.shared.open(url)
            }
        case "copy" where test == nil:
            if let text = params["text"] as? String { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string) }
        case "menu" where test == nil: reply(menu(params), nil); return
        case "glossary", "glossaryVersion":
            guard params.isEmpty else { reply(nil, "invalid"); return }
            if let test { test.handle(method, params, reply) }
            else { pipe.request(id: id, method: method, params: params, reply: reply) }
            return
        case _ where test != nil: test?.handle(method, params, reply); return
        case "start": if let key { start(key, params, reply); return }
        case "stop":
            guard token != nil, token == key else { reply(nil, "cancelled"); return }
            token = nil
            capturing = false
            do { reply(try mic.stop().base64EncodedString(), nil) } catch { reply(nil, "empty") }
            return
        case "catalog", "transcribe", "plan", "polish", "postProcess": pipe.request(id: id, method: method, params: params, reply: reply); return
        default: reply(nil, "invalid"); return
        }
        reply(true, nil)
    }
}
