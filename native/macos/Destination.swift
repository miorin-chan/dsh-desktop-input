import AppKit
import ApplicationServices
import Carbon.HIToolbox

enum DeliveryProblem: String, Error {
    case permission, unsupported, protected, changed, uncertain, manual
}

// The WebKit page receives only a short display name and a single-use revision.
// Element references, ranges and window identity never cross the native boundary.
@MainActor struct Destination {
    let name: String
    let pid: pid_t
    let returnFocus: Bool
    let insert: @MainActor (String) async throws -> Void

    static func capture() throws -> Destination {
        guard AXIsProcessTrusted() else { throw DeliveryProblem.permission }
        guard let app = NSWorkspace.shared.frontmostApplication,
              app.processIdentifier != getpid(), !app.isTerminated else { throw DeliveryProblem.unsupported }
        guard allowed(app.bundleIdentifier), !IsSecureEventInputEnabled() else { throw DeliveryProblem.protected }
        let engine = EditorEngine(app)
        let target = try TextSelection.capture(app, engine: engine)
        return Destination(name: app.localizedName ?? "macOS", pid: app.processIdentifier, returnFocus: target.method == .unicode) { text in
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
                       "org.alacritty", "org.wezfurlong.wezterm", "dev.warp.warp", "co.zeit.hyper", "com.termius",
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

    // Electron IDEs expose a real textarea inside an integrated terminal. Check
    // the surrounding widget too, without reading any text or accessible labels.
    func rejectTerminal() throws {
        var node: AXUIElement? = self
        for _ in 0..<10 {
            guard let current = node else { break }
            let identifiers = current.classes + [current.read("AXDOMIdentifier") as? String ?? ""]
            if identifiers.contains(where: { name in
                let lower = name.lowercased()
                return lower.contains("xterm") || lower.contains("terminal") || lower.contains("term-input")
            }) { throw DeliveryProblem.protected }
            if current.read(kAXRoleAttribute) as? String == "AXWebArea" { break }
            node = current.element(kAXParentAttribute)
        }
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
}

// Chromium acknowledges AXSelectedText writes without applying them. Construct one
// text event pair for the original process, with no hardware key or modifiers.
struct TextEvents {
    let down: CGEvent
    let up: CGEvent

    init(_ text: String) throws {
        guard !text.isEmpty, text.utf16.count <= 32767,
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

private struct TextSelection: Equatable {
    let method: InputMethod
    let field: AXUIElement
    let window: AXUIElement
    let document: Int?
    let title: Int?
    let range: NSRange
    let count: Int?

    @MainActor static func capture(_ app: NSRunningApplication, engine: EditorEngine) throws -> Self {
        do { return try Self(app, engine: engine) }
        catch DeliveryProblem.unsupported where engine == .electron {
            // Chromium can defer publishing the focused web editor until an
            // accessibility client requests the tree. Do this before taking focus.
            let client = AXUIElementCreateApplication(app.processIdentifier)
            AXUIElementSetMessagingTimeout(client, 0.15)
            guard AXUIElementSetAttributeValue(client, "AXManualAccessibility" as CFString, kCFBooleanTrue) == .success
            else { throw DeliveryProblem.unsupported }
            let deadline = ContinuousClock.now + .milliseconds(240)
            repeat {
                Thread.sleep(forTimeInterval: 0.03)
                guard NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
                do { return try Self(app, engine: engine) } catch DeliveryProblem.unsupported { continue }
            } while ContinuousClock.now < deadline
            throw DeliveryProblem.unsupported
        }
    }

    @MainActor func awaitFocus(in app: NSRunningApplication, engine: EditorEngine) async throws {
        // Electron can briefly expose the window or web area before its editor.
        let deadline = ContinuousClock.now + .milliseconds(450)
        repeat {
            guard !app.isTerminated, NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
            do {
                let current = try Self(app, engine: engine)
                guard current == self else { throw DeliveryProblem.changed }
                if field.read(kAXFocusedAttribute) as? Bool == true { return }
            } catch DeliveryProblem.unsupported {}
            try await Task.sleep(for: .milliseconds(20))
        } while ContinuousClock.now < deadline
        throw DeliveryProblem.changed
    }

    @MainActor init(_ app: NSRunningApplication, engine: EditorEngine) throws {
        let client = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(client, 0.35)
        guard let field = client.element(kAXFocusedUIElementAttribute),
              let window = client.element(kAXFocusedWindowAttribute),
              let owner = field.element(kAXWindowAttribute), CFEqual(owner, window) else { throw DeliveryProblem.unsupported }
        AXUIElementSetMessagingTimeout(field, 0.35)
        AXUIElementSetMessagingTimeout(window, 0.35)
        var pid: pid_t = 0
        guard AXUIElementGetPid(field, &pid) == .success, pid == app.processIdentifier,
              let role = field.read(kAXRoleAttribute) as? String else { throw DeliveryProblem.unsupported }
        let textRole = [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(role)
        let editable = field.read("AXEditable") as? Bool
        guard textRole || (engine == .electron && role == kAXGroupRole && editable == true) else { throw DeliveryProblem.unsupported }
        let subrole = field.read(kAXSubroleAttribute) as? String ?? ""
        guard !["secure", "password", "terminal"].contains(where: { subrole.lowercased().contains($0) }),
              field.read("AXProtectedContent") as? Bool != true else { throw DeliveryProblem.protected }
        guard field.read(kAXEnabledAttribute) as? Bool != false, let range = field.selection else { throw DeliveryProblem.unsupported }
        if let ranges = field.read(kAXSelectedTextRangesAttribute) as? [AXValue], ranges.count > 1 {
            throw DeliveryProblem.unsupported
        }
        switch engine {
        case .electron:
            try field.rejectTerminal()
            guard editable != false, field.read("AXReadOnly") as? Bool != true,
                  editable == true || field.settable(kAXValueAttribute) || field.settable(kAXSelectedTextAttribute)
            else { throw DeliveryProblem.unsupported }
            method = .unicode
        case .dsh:
            guard field.settable(kAXSelectedTextAttribute) else { throw DeliveryProblem.unsupported }
            method = try .dshEditor(role: role, classes: field.classes, parent: field.element(kAXParentAttribute)?.classes ?? [])
        case .native:
            guard field.settable(kAXSelectedTextAttribute) else { throw DeliveryProblem.unsupported }
            method = .selection
        }
        self.field = field
        self.window = window
        self.document = (window.read(kAXDocumentAttribute) as? String)?.hashValue
        self.title = (window.read(kAXTitleAttribute) as? String)?.hashValue
        self.range = range
        self.count = field.read(kAXNumberOfCharactersAttribute) as? Int
    }

    @MainActor func input(_ text: String, into app: NSRunningApplication) async throws {
        let events = try TextEvents(text)
        guard AXIsProcessTrusted(), !IsSecureEventInputEnabled() else { throw DeliveryProblem.protected }
        guard field.read(kAXFocusedAttribute) as? Bool == true, field.selection == range,
              NSWorkspace.shared.frontmostApplication == app else { throw DeliveryProblem.changed }
        events.down.postToPid(app.processIdentifier)
        events.up.postToPid(app.processIdentifier)

        // Chromium updates its accessibility tree asynchronously. Only read the
        // inserted span, including when an empty editor's placeholder newline disappears.
        var span = CFRange(location: range.location, length: text.utf16.count)
        guard let parameter = AXValueCreate(.cfRange, &span) else { throw DeliveryProblem.uncertain }
        let deadline = ContinuousClock.now + .milliseconds(800)
        repeat {
            try await Task.sleep(for: .milliseconds(25))
            guard NSWorkspace.shared.frontmostApplication == app, field.read(kAXFocusedAttribute) as? Bool == true else { break }
            guard let caret = field.selection, caret.length == 0, caret.location - range.location == span.length else { continue }
            var result: CFTypeRef?
            if AXUIElementCopyParameterizedAttributeValue(field, kAXStringForRangeParameterizedAttribute as CFString,
                parameter, &result) == .success, result as? String == text { return }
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

// Register exactly one chord. No event tap or global keyboard monitor is needed.
@MainActor final class InputShortcut {
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private let show: @MainActor () -> Void
    init(_ show: @escaping @MainActor () -> Void) { self.show = show }
    func register() -> Bool {
        let target = GetApplicationEventTarget()
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let result = InstallEventHandler(target, { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var key = EventHotKeyID()
            guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                    nil, MemoryLayout<EventHotKeyID>.size, nil, &key) == noErr,
                  key.signature == 0x44534849, key.id == 1 else { return OSStatus(eventNotHandledErr) }
            let shortcut = Unmanaged<InputShortcut>.fromOpaque(context).takeUnretainedValue()
            MainActor.assumeIsolated { shortcut.show() }
            return noErr
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), &handler)
        guard result == noErr else { return false }
        return RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey),
                                   EventHotKeyID(signature: 0x44534849, id: 1), target, 0, &hotKey) == noErr
    }
}
