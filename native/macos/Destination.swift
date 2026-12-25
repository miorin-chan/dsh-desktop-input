import AppKit
import ApplicationServices
import Carbon.HIToolbox

enum DeliveryProblem: String, Error {
    // `hidden` is an app that publishes no controls while compatibility mode is off.
    case permission, unsupported, hidden, protected, changed, uncertain, manual
}

// The WebKit page receives only a short display name and a single-use revision.
// Element references, ranges and window identity never cross the native boundary.
@MainActor struct Destination {
    // Only the first two routes confirm the editor and read back the result.
    enum Route { case inPlace, refocus, window }
    // What a finished insertion can claim about the text.
    enum Outcome: String { case inserted, posted }

    let name: String
    let pid: pid_t
    let route: Route
    let insert: @MainActor (String) async throws -> Void
    var outcome: Outcome { route == .window ? .posted : .inserted }

    static func capture(compat: Bool) throws -> Destination {
        guard AXIsProcessTrusted() else { throw DeliveryProblem.permission }
        guard let app = NSWorkspace.shared.frontmostApplication,
              app.processIdentifier != getpid(), !app.isTerminated else { throw DeliveryProblem.unsupported }
        guard allowed(app.bundleIdentifier), !IsSecureEventInputEnabled() else { throw DeliveryProblem.protected }
        let name = app.localizedName ?? "macOS"
        let engine = EditorEngine(app)
        let target: TextSelection
        do { target = try TextSelection.capture(app, engine: engine) }
        catch DeliveryProblem.unsupported {
            // DSH and Electron do publish their controls, sometimes later than the capture waits.
            guard engine == .native, let window = WindowTarget(app) else { throw DeliveryProblem.unsupported }
            let category = app.bundleURL.flatMap(Bundle.init(url:))?.object(forInfoDictionaryKey: "LSApplicationCategoryType")
            guard !WindowTarget.mayHostTerminal(category: category as? String) else { throw DeliveryProblem.protected }
            guard compat else { throw DeliveryProblem.hidden }
            return Destination(name: name, pid: app.processIdentifier, route: .window) { text in
                try await window.input(text, into: app)
            }
        }
        return Destination(name: name, pid: app.processIdentifier, route: target.method == .unicode ? .refocus : .inPlace) { text in
            guard AXIsProcessTrusted() else { throw DeliveryProblem.permission }
            guard !app.isTerminated, NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
            guard !IsSecureEventInputEnabled() else { throw DeliveryProblem.protected }
            switch target.method {
            case .selection:
                guard try TextSelection(app, engine: engine) == target, NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
                try target.replace(text)
            case .unicode:
                try await target.awaitFocus(in: app, engine: engine)
                try await target.input(text, into: app)
            }
        }
    }

    static func allowed(_ identifier: String?) -> Bool {
        guard let id = identifier?.lowercased(), !id.isEmpty else { return false }
        let blocked = ["com.apple.terminal", "com.googlecode.iterm2", "com.mitchellh.ghostty", "net.kovidgoyal.kitty",
                       "org.alacritty", "com.github.wez.wezterm", "dev.warp.warp", "co.zeit.hyper", "com.termius", "dev.herdr",
                       "com.apple.screensharing", "com.microsoft.rdc", "com.teamviewer", "com.anydesk", "com.realvnc",
                       "com.apple.loginwindow", "com.apple.securityagent", "com.apple.passwords", "com.1password"]
        return !blocked.contains { id.hasPrefix($0) }
    }
}

private extension AXUIElement {
    func read(_ name: String) -> CFTypeRef? {
        var raw: CFTypeRef?
        guard AXUIElementCopyAttributeValue(self, name as CFString, &raw) == .success else { return nil }
        return raw
    }
    func element(_ name: String) -> AXUIElement? {
        guard let raw = read(name), CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        return (raw as! AXUIElement)
    }
    func settable(_ name: String) -> Bool {
        var writable = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(self, name as CFString, &writable) == .success && writable.boolValue
    }
    var classes: [String] { read("AXDOMClassList") as? [String] ?? [] }
    // An element without children is empty; one that cannot be queried is nil.
    var children: [AXUIElement]? {
        var raw: CFTypeRef?
        switch AXUIElementCopyAttributeValue(self, kAXChildrenAttribute as CFString, &raw) {
        case .success: return raw as? [AXUIElement]
        case .noValue, .attributeUnsupported: return []
        default: return nil
        }
    }

    // WebKit and Chromium expose DOM attributes on web editors (including
    // integrated terminals). Detect web nodes and reject terminal widgets
    // without reading any text or accessible labels.
    func inspectWeb() throws -> Bool {
        var web = false
        var node: AXUIElement? = self
        for _ in 0..<10 {
            guard let current = node else { break }
            let domClasses = current.read("AXDOMClassList") as? [String]
            let domId = current.read("AXDOMIdentifier") as? String
            let role = current.read(kAXRoleAttribute) as? String
            if domClasses != nil || domId != nil || role == "AXWebArea" { web = true }
            if ((domClasses ?? []) + [domId ?? ""]).contains(where: { name in
                let lower = name.lowercased()
                return lower.contains("xterm") || lower.contains("terminal") || lower.contains("term-input")
            }) { throw DeliveryProblem.protected }
            if role == "AXWebArea" { break }
            node = current.element(kAXParentAttribute)
        }
        return web
    }
    func hasAncestor(_ target: AXUIElement, from start: AXUIElement? = nil) -> Bool {
        var node = start ?? element(kAXParentAttribute)
        for _ in 0..<24 {
            guard let current = node else { return false }
            if CFEqual(current, target) { return true }
            node = current.element(kAXParentAttribute)
        }
        return false
    }
    func belongs(to window: AXUIElement, owner: AXUIElement?) -> Bool {
        hasAncestor(window, from: owner ?? element(kAXParentAttribute)) || (owner != nil && hasAncestor(window))
    }
    var selection: NSRange? {
        guard let raw = read(kAXSelectedTextRangeAttribute), CFGetTypeID(raw) == AXValueGetTypeID() else { return nil }
        var range = CFRange()
        guard AXValueGetValue(raw as! AXValue, .cfRange, &range), range.location >= 0, range.length >= 0,
              range.location < Int.max - range.length else { return nil }
        return NSRange(location: range.location, length: range.length)
    }
}

private enum EditorEngine {
    case native, dsh, electron

    @MainActor init(_ app: NSRunningApplication) {
        if app.bundleIdentifier == "com.deepseek.dsh" { self = .dsh }
        else if app.bundleIdentifier == "com.google.antigravity" || app.bundleURL.map({
            FileManager.default.fileExists(atPath: $0.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path)
        }) == true { self = .electron }
        else { self = .native }
    }
}

enum InputMethod: Equatable {
    case selection, unicode

    static func dshEditor(role: String, classes: [String], parent: [String]) throws -> Self {
        // Only the composer and note editor. In particular, never type into xterm's helper textarea.
        let composer = classes.contains { name in
            name.hasSuffix("_input") && parent.contains(String(name.dropLast(6)) + "_grow")
        }
        guard role == kAXTextAreaRole, composer || classes.contains("dsh-an-input"),
              !classes.contains(where: { $0.lowercased().contains("terminal") || $0.contains("xterm") })
        else { throw DeliveryProblem.unsupported }
        return .unicode
    }

    static func externalEditor(web: Bool = false, selectedText: Bool, value: Bool,
                               editable: Bool? = nil, readOnly: Bool? = nil) throws -> Self {
        guard editable != false, readOnly != true else { throw DeliveryProblem.unsupported }
        if selectedText && !web { return .selection }
        guard editable == true || value || selectedText else { throw DeliveryProblem.unsupported }
        return .unicode
    }
}

// Chromium and WebKit contenteditable acknowledge AXSelectedText writes without
// applying them, and Qt omits writable AXSelectedText. Construct one text event
// pair for the original process; reject leading control characters that
// NSTextInputContext turns into commands.
struct TextEvents {
    let down: CGEvent
    let up: CGEvent

    // Without a readable selection, a line break could reach a chat's Send action unnoticed.
    init(singleLine text: String) throws {
        guard !text.unicodeScalars.contains(where: { $0.value < 32 || CharacterSet.newlines.contains($0) }) else { throw DeliveryProblem.manual }
        try self.init(text)
    }

    init(_ text: String) throws {
        guard let first = text.unicodeScalars.first, first.value >= 32, text.utf16.count <= 32767,
              !text.unicodeScalars.contains(where: { ($0.value < 32 && $0 != "\n" && $0 != "\t") || $0.value == 127 || (0xF700...0xF8FF).contains($0.value) }),
              let down = CGEvent(keyboardEventSource: nil, virtualKey: 0xff, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: 0xff, keyDown: false) else { throw DeliveryProblem.manual }
        let units = Array(text.utf16)
        for event in [down, up] {
            event.flags = []
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        var actual = 0
        var encoded = [UInt16](repeating: 0, count: units.count)
        down.keyboardGetUnicodeString(maxStringLength: units.count, actualStringLength: &actual, unicodeString: &encoded)
        guard actual == units.count, encoded == units else { throw DeliveryProblem.manual }
        self.down = down
        self.up = up
    }
}

// Some apps never publish their controls, leaving a window with only its title bar.
// This opt-in target can confirm only that window: not the field, the caret or the result.
@MainActor struct WindowTarget {
    private let window: AXUIElement

    init?(_ app: NSRunningApplication) {
        guard let window = Self.focusedWindow(of: Self.client(app)) else { return nil }
        self.window = window
    }

    // A terminal cannot be recognized without controls, and code editors often embed one.
    static func mayHostTerminal(category: String?) -> Bool { category == "public.app-category.developer-tools" }

    // True only when the window answers and holds nothing beyond its title bar and empty containers.
    // A failed query or any other control leaves the decision to the regular checks.
    static func hidesControls(_ window: AXUIElement) -> Bool {
        let titleBar = [kAXCloseButtonSubrole, kAXMinimizeButtonSubrole, kAXZoomButtonSubrole,
                        kAXFullScreenButtonSubrole, kAXToolbarButtonSubrole]
        let title = window.element(kAXTitleUIElementAttribute)
        var pending = [window]
        for _ in 0..<32 {
            guard let node = pending.popLast() else { return true }
            guard let children = node.children else { return false }
            for child in children {
                if let title, CFEqual(child, title) { continue }
                AXUIElementSetMessagingTimeout(child, 0.15)
                if let subrole = child.read(kAXSubroleAttribute) as? String, titleBar.contains(subrole) { continue }
                guard let role = child.read(kAXRoleAttribute) as? String,
                      [kAXGroupRole, kAXUnknownRole].contains(role) else { return false }
                pending.append(child)
            }
        }
        return false
    }

    private static func client(_ app: NSRunningApplication) -> AXUIElement {
        let client = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(client, 0.35)
        return client
    }
    private static func focusedWindow(of client: AXUIElement) -> AXUIElement? {
        if let focused = client.element(kAXFocusedUIElementAttribute) {
            guard let role = focused.read(kAXRoleAttribute) as? String,
                  [kAXWindowRole, kAXApplicationRole, kAXGroupRole, kAXUnknownRole].contains(role) else { return nil }
        }
        guard let window = client.element(kAXFocusedWindowAttribute) else { return nil }
        AXUIElementSetMessagingTimeout(window, 0.35)
        return hidesControls(window) ? window : nil
    }

    func input(_ text: String, into app: NSRunningApplication) async throws {
        let events = try TextEvents(singleLine: text)
        let client = Self.client(app)
        // Toolkits restore their focused widget after the window becomes key. Wait for a
        // steady window because the widget itself cannot be observed.
        let deadline = ContinuousClock.now + .milliseconds(600)
        var steady = 0
        repeat {
            guard !app.isTerminated, NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
            let focused = client.element(kAXFocusedWindowAttribute).map { CFEqual($0, window) } ?? false
            steady = focused ? steady + 1 : 0
            if steady == 5 { break }
            try await Task.sleep(for: .milliseconds(20))
        } while ContinuousClock.now < deadline
        guard steady == 5 else { throw DeliveryProblem.changed }
        guard AXIsProcessTrusted() else { throw DeliveryProblem.permission }
        // An app that has published its controls since capture must pass the regular checks instead.
        guard let current = Self.focusedWindow(of: client), CFEqual(current, window),
              NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
        guard !IsSecureEventInputEnabled() else { throw DeliveryProblem.protected }
        events.down.postToPid(app.processIdentifier)
        events.up.postToPid(app.processIdentifier)
    }
}

private struct TextSelection: Equatable {
    let method: InputMethod
    let web: Bool
    let field: AXUIElement
    let window: AXUIElement
    let owner: AXUIElement?
    let document: Int?
    let title: Int?
    let range: NSRange
    let count: Int?
    let line: Int?

    @MainActor static func capture(_ app: NSRunningApplication, engine: EditorEngine) throws -> Self {
        do { return try Self(app, engine: engine) }
        catch DeliveryProblem.unsupported where engine != .dsh {
            // Chromium, WebKit and Qt can defer publishing the focused editor
            // until an accessibility client queries the tree. Qt 5 activates
            // QCocoaAccessibility only when QNSView handles accessibilityAttributeValue:.
            let client = AXUIElementCreateApplication(app.processIdentifier)
            AXUIElementSetMessagingTimeout(client, 0.15)
            _ = AXUIElementSetAttributeValue(client, "AXManualAccessibility" as CFString, kCFBooleanTrue)
            let window = client.element(kAXFocusedWindowAttribute)
                ?? (client.read(kAXWindowsAttribute) as? [AXUIElement])?.first
            var children: [AXUIElement] = []
            if let window {
                AXUIElementSetMessagingTimeout(window, 0.15)
                children = window.read(kAXChildrenAttribute) as? [AXUIElement] ?? []
            }
            var probedChildren = false
            let deadline = ContinuousClock.now + .milliseconds(engine == .electron ? 240 : 180)
            repeat {
                Thread.sleep(forTimeInterval: 0.03)
                guard NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
                do { return try Self(app, engine: engine) }
                catch DeliveryProblem.unsupported {
                    if !probedChildren {
                        probedChildren = true
                        for child in children.prefix(4) {
                            AXUIElementSetMessagingTimeout(child, 0.15)
                            _ = child.read(kAXChildrenAttribute)
                        }
                    }
                    continue
                }
            } while ContinuousClock.now < deadline
            throw DeliveryProblem.unsupported
        }
    }

    private func matchesFocus(of current: Self) -> Bool {
        if current == self { return true }
        // Block-editable web views (such as Typora on WKWebView) can refocus an
        // outer textbox container when the window regains key status while keeping
        // the original editable block's selection intact.
        guard web, current.web, current.method == method, CFEqual(current.window, window),
              current.document == document, current.title == title,
              field.hasAncestor(current.field) else { return false }
        return field.selection == range
            && (field.read(kAXNumberOfCharactersAttribute) as? Int) == count
            && (field.read(kAXInsertionPointLineNumberAttribute) as? Int) == line
    }

    private func hasFocus(in client: AXUIElement) -> Bool {
        if field.read(kAXFocusedAttribute) as? Bool == true { return true }
        guard web, let active = client.element(kAXFocusedUIElementAttribute),
              active.read(kAXFocusedAttribute) as? Bool == true else { return false }
        return CFEqual(active, field) || field.hasAncestor(active) || active.hasAncestor(field)
    }

    @MainActor func awaitFocus(in app: NSRunningApplication, engine: EditorEngine) async throws {
        // Web and Qt views can briefly expose an unfocused state while focus returns.
        let deadline = ContinuousClock.now + .milliseconds(450)
        repeat {
            guard !app.isTerminated, NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
            do {
                let current = try Self(app, engine: engine)
                if current.field.read(kAXFocusedAttribute) as? Bool == true {
                    guard matchesFocus(of: current) else { throw DeliveryProblem.changed }
                    return
                }
            } catch DeliveryProblem.unsupported {}
            try await Task.sleep(for: .milliseconds(20))
        } while ContinuousClock.now < deadline
        throw DeliveryProblem.changed
    }

    @MainActor init(_ app: NSRunningApplication, engine: EditorEngine) throws {
        let client = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(client, 0.35)
        guard let field = client.element(kAXFocusedUIElementAttribute),
              let window = client.element(kAXFocusedWindowAttribute) else { throw DeliveryProblem.unsupported }
        AXUIElementSetMessagingTimeout(field, 0.35)
        AXUIElementSetMessagingTimeout(window, 0.35)
        let owner = field.element(kAXWindowAttribute)
        guard field.belongs(to: window, owner: owner) else { throw DeliveryProblem.unsupported }
        var pid: pid_t = 0
        guard AXUIElementGetPid(field, &pid) == .success, pid == app.processIdentifier,
              let role = field.read(kAXRoleAttribute) as? String else { throw DeliveryProblem.unsupported }
        let textRole = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role)
        let editable = field.read("AXEditable") as? Bool
        let subrole = field.read(kAXSubroleAttribute) as? String ?? ""
        guard !["secure", "password", "terminal"].contains(where: { subrole.lowercased().contains($0) }),
              field.read("AXProtectedContent") as? Bool != true else { throw DeliveryProblem.protected }
        let web: Bool
        switch engine {
        case .dsh:
            web = true
            guard textRole else { throw DeliveryProblem.unsupported }
        case .electron, .native:
            web = try field.inspectWeb() || engine == .electron
            guard textRole || (web && (role == kAXGroupRole || role == "AXWebArea") && editable == true) else {
                throw DeliveryProblem.unsupported
            }
        }
        guard field.read(kAXEnabledAttribute) as? Bool != false, let range = field.selection else { throw DeliveryProblem.unsupported }
        if let ranges = field.read(kAXSelectedTextRangesAttribute) as? [AXValue], ranges.count > 1 {
            throw DeliveryProblem.unsupported
        }
        switch engine {
        case .dsh:
            guard field.settable(kAXSelectedTextAttribute) else { throw DeliveryProblem.unsupported }
            method = try .dshEditor(role: role, classes: field.classes, parent: field.element(kAXParentAttribute)?.classes ?? [])
        case .electron, .native:
            method = try .externalEditor(web: web, selectedText: field.settable(kAXSelectedTextAttribute),
                                         value: field.settable(kAXValueAttribute),
                                         editable: editable, readOnly: field.read("AXReadOnly") as? Bool)
        }
        self.web = web
        self.field = field
        self.window = window
        self.owner = owner
        self.document = (window.read(kAXDocumentAttribute) as? String)?.hashValue
        self.title = (window.read(kAXTitleAttribute) as? String)?.hashValue
        self.range = range
        self.count = field.read(kAXNumberOfCharactersAttribute) as? Int
        self.line = field.read(kAXInsertionPointLineNumberAttribute) as? Int
    }

    @MainActor func input(_ text: String, into app: NSRunningApplication) async throws {
        let events = try TextEvents(text)
        guard AXIsProcessTrusted(), !IsSecureEventInputEnabled() else { throw DeliveryProblem.protected }
        let client = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(client, 0.35)
        guard hasFocus(in: client), field.selection == range,
              NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
        events.down.postToPid(app.processIdentifier)
        events.up.postToPid(app.processIdentifier)

        // Chromium and WebKit update their accessibility trees asynchronously
        // (WebCore debounces SelectedTextRange by 100 ms, and live Markdown
        // editors like Typora can replace the edited block DOM node in place).
        var span = CFRange(location: range.location, length: text.utf16.count)
        guard let parameter = AXValueCreate(.cfRange, &span) else { throw DeliveryProblem.uncertain }
        let deadline = ContinuousClock.now + .milliseconds(1000)
        repeat {
            try await Task.sleep(for: .milliseconds(25))
            guard NSWorkspace.shared.frontmostApplication == app else { break }
            var targets: [AXUIElement] = hasFocus(in: client) ? [field] : []
            if web, let active = client.element(kAXFocusedUIElementAttribute),
               active.read(kAXFocusedAttribute) as? Bool == true,
               !targets.contains(where: { CFEqual($0, active) }),
               active.belongs(to: window, owner: active.element(kAXWindowAttribute)),
               (try? active.inspectWeb()) == true {
                targets.append(active)
            }
            for target in targets {
                guard let caret = target.selection, caret.length == 0,
                      caret.location - range.location == span.length else { continue }
                var result: CFTypeRef?
                if AXUIElementCopyParameterizedAttributeValue(target, kAXStringForRangeParameterizedAttribute as CFString,
                    parameter, &result) == .success, result as? String == text { return }
            }
        } while ContinuousClock.now < deadline
        throw DeliveryProblem.uncertain
    }

    func replace(_ text: String) throws {
        // Only replace the selected span. Never set AXValue, paste or post a Return key.
        guard field.selection == range else { throw DeliveryProblem.changed }
        let result = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, text as CFString)
        guard result == .success else {
            throw result == .attributeUnsupported ? DeliveryProblem.unsupported : DeliveryProblem.uncertain
        }
        let length = text.utf16.count
        guard let after = field.selection, after.length == 0, after.location >= range.location,
              after.location - range.location == length else { throw DeliveryProblem.uncertain }
        if let count, let actual = field.read(kAXNumberOfCharactersAttribute) as? Int,
           actual - count != length - range.length { throw DeliveryProblem.uncertain }
    }
}
