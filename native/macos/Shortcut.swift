import AppKit
import ApplicationServices
import Carbon.HIToolbox

enum ShortcutSpec: Equatable, Hashable {
    case dictation
    case chord(keyCode: UInt32, modifiers: UInt32, label: String)

    var label: String {
        switch self {
        case .dictation: "🎤 F5"
        case .chord(_, _, let label): label
        }
    }

    private static let modifierOrder: [(name: String, carbon: UInt32, symbol: String)] = [
        ("Control", UInt32(controlKey), "⌃"), ("Option", UInt32(optionKey), "⌥"),
        ("Shift", UInt32(shiftKey), "⇧"), ("Command", UInt32(cmdKey), "⌘"),
    ]

    private static let keys: [String: Int] = [
        "A": kVK_ANSI_A, "B": kVK_ANSI_B, "C": kVK_ANSI_C, "D": kVK_ANSI_D, "E": kVK_ANSI_E,
        "F": kVK_ANSI_F, "G": kVK_ANSI_G, "H": kVK_ANSI_H, "I": kVK_ANSI_I, "J": kVK_ANSI_J,
        "K": kVK_ANSI_K, "L": kVK_ANSI_L, "M": kVK_ANSI_M, "N": kVK_ANSI_N, "O": kVK_ANSI_O,
        "P": kVK_ANSI_P, "Q": kVK_ANSI_Q, "R": kVK_ANSI_R, "S": kVK_ANSI_S, "T": kVK_ANSI_T,
        "U": kVK_ANSI_U, "V": kVK_ANSI_V, "W": kVK_ANSI_W, "X": kVK_ANSI_X, "Y": kVK_ANSI_Y, "Z": kVK_ANSI_Z,
        "0": kVK_ANSI_0, "1": kVK_ANSI_1, "2": kVK_ANSI_2, "3": kVK_ANSI_3, "4": kVK_ANSI_4,
        "5": kVK_ANSI_5, "6": kVK_ANSI_6, "7": kVK_ANSI_7, "8": kVK_ANSI_8, "9": kVK_ANSI_9,
        "F1": kVK_F1, "F2": kVK_F2, "F3": kVK_F3, "F4": kVK_F4, "F5": kVK_F5,
        "F6": kVK_F6, "F7": kVK_F7, "F8": kVK_F8, "F9": kVK_F9, "F10": kVK_F10,
        "F11": kVK_F11, "F12": kVK_F12, "F13": kVK_F13, "F14": kVK_F14, "F15": kVK_F15,
        "F16": kVK_F16, "F17": kVK_F17, "F18": kVK_F18, "F19": kVK_F19, "F20": kVK_F20,
        "Space": kVK_Space, "Return": kVK_Return, "Tab": kVK_Tab,
        "Backspace": kVK_Delete, "Delete": kVK_ForwardDelete,
        "Up": kVK_UpArrow, "Down": kVK_DownArrow, "Left": kVK_LeftArrow, "Right": kVK_RightArrow,
        "Home": kVK_Home, "End": kVK_End, "PageUp": kVK_PageUp, "PageDown": kVK_PageDown,
        "Minus": kVK_ANSI_Minus, "Equal": kVK_ANSI_Equal,
        "BracketLeft": kVK_ANSI_LeftBracket, "BracketRight": kVK_ANSI_RightBracket,
        "Backslash": kVK_ANSI_Backslash, "Semicolon": kVK_ANSI_Semicolon,
        "Quote": kVK_ANSI_Quote, "Backquote": kVK_ANSI_Grave,
        "Comma": kVK_ANSI_Comma, "Period": kVK_ANSI_Period, "Slash": kVK_ANSI_Slash,
    ]

    private static let glyphs: [String: String] = [
        "Return": "↩", "Tab": "⇥", "Backspace": "⌫", "Delete": "⌦",
        "Up": "↑", "Down": "↓", "Left": "←", "Right": "→",
        "Home": "↖", "End": "↘", "PageUp": "⇞", "PageDown": "⇟",
        "Minus": "-", "Equal": "=", "BracketLeft": "[", "BracketRight": "]",
        "Backslash": "\\", "Semicolon": ";", "Quote": "'", "Backquote": "`",
        "Comma": ",", "Period": ".", "Slash": "/",
    ]

    static func parse(_ raw: String) -> ShortcutSpec? {
        if raw == "Dictation" { return .dictation }
        let parts = raw.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
        guard let keyName = parts.last, let code = keys[keyName] else { return nil }
        var orderIndex = 0
        var carbon: UInt32 = 0
        var label = ""
        var hasPrimary = false
        for part in parts.dropLast() {
            guard let found = modifierOrder[orderIndex...].firstIndex(where: { $0.name == part }) else { return nil }
            let mod = modifierOrder[found]
            carbon |= mod.carbon
            label += mod.symbol
            if part != "Shift" { hasPrimary = true }
            orderIndex = found + 1
        }
        let functionKey = keyName.count >= 2 && keyName.hasPrefix("F")
        guard functionKey || hasPrimary else { return nil }
        return .chord(keyCode: UInt32(code), modifiers: carbon, label: label + (glyphs[keyName] ?? keyName))
    }
}

enum ShortcutRole: String, Equatable {
    case toggle, dictation
}

struct ShortcutBinding: Equatable {
    let spec: ShortcutSpec
    let role: ShortcutRole
}

enum TapDecision: Equatable {
    case passThrough
    case swallow(trigger: Bool)
}

// Dual-backend global shortcut manager:
// - Standard chords and F1-F20 use Carbon RegisterEventHotKey (no event tap, no Accessibility prompt).
// - Apple's Dictation key (F5 microphone, virtual keycode 176 / 0xB0) uses a minimal active CGEventTap
//   only when configured and AXIsProcessTrusted() is already true, swallowing both keyDown and keyUp.
@MainActor final class InputShortcut {
    private static let signature: OSType = 0x44534849
    private static let dictationKeyCode: Int64 = 176
    private static let trustNotification = NSNotification.Name("com.apple.accessibility.api")

    private let trigger: @MainActor (ShortcutRole) -> Void
    private let onChange: @MainActor () -> Void
    private var bindings: [ShortcutBinding] = []
    private var hotKeys: [UInt32: (ref: EventHotKeyRef, role: ShortcutRole)] = [:]
    private var registeredChordLabels = Set<String>()
    private var handler: EventHandlerRef?
    private var nextHotKeyId: UInt32 = 1
    private var dictationKeyRole: ShortcutRole?
    private var tap: CFMachPort?
    private var tapSource: CFRunLoopSource?
    private var trustObserver: NSObjectProtocol?
    private(set) var activeLabels: [String] = []

    init(_ trigger: @escaping @MainActor (ShortcutRole) -> Void, onChange: @escaping @MainActor () -> Void = {}) {
        self.trigger = trigger
        self.onChange = onChange
    }

    static func resolveBindings(toggle rawToggle: [String], dictation rawDictation: [String]) -> [ShortcutBinding] {
        var seen = Set<ShortcutSpec>()
        var result: [ShortcutBinding] = []
        for raw in rawToggle {
            if let spec = ShortcutSpec.parse(raw), seen.insert(spec).inserted {
                result.append(ShortcutBinding(spec: spec, role: .toggle))
            }
        }
        for raw in rawDictation {
            if let spec = ShortcutSpec.parse(raw), seen.insert(spec).inserted {
                result.append(ShortcutBinding(spec: spec, role: .dictation))
            }
        }
        return result
    }

    static func classifyDictationEvent(type: CGEventType, keyCode: Int64, flags: CGEventFlags, autorepeat: Int64) -> TapDecision {
        guard (type == .keyDown || type == .keyUp), keyCode == dictationKeyCode else { return .passThrough }
        // Ignore macOS's automatic maskSecondaryFn flag and unrelated lock/numpad flags.
        guard flags.intersection([.maskCommand, .maskControl, .maskAlternate, .maskShift]).isEmpty else { return .passThrough }
        return .swallow(trigger: type == .keyDown && autorepeat == 0)
    }

    func update(toggle rawToggle: [String], dictation rawDictation: [String]) {
        let next = Self.resolveBindings(toggle: rawToggle, dictation: rawDictation)
        guard next != bindings else { refreshPermissions(); return }
        bindings = next
        unregisterChords()
        registeredChordLabels.removeAll()
        let chords = bindings.compactMap { binding -> (UInt32, UInt32, String, ShortcutRole)? in
            guard case .chord(let keyCode, let modifiers, let label) = binding.spec else { return nil }
            return (keyCode, modifiers, label, binding.role)
        }
        if !chords.isEmpty && ensureHandler() {
            let target = GetApplicationEventTarget()
            for (keyCode, modifiers, label, role) in chords {
                let id = nextHotKeyId
                nextHotKeyId &+= 1
                var ref: EventHotKeyRef?
                if RegisterEventHotKey(keyCode, modifiers,
                    EventHotKeyID(signature: Self.signature, id: id), target, 0, &ref) == noErr, let ref {
                    hotKeys[id] = (ref, role)
                    registeredChordLabels.insert(label)
                }
            }
        }
        dictationKeyRole = bindings.first(where: { $0.spec == .dictation })?.role
        if dictationKeyRole != nil { installTrustObserver() } else { removeTrustObserver() }
        syncTap(notify: true)
    }

    func refreshPermissions() {
        syncTap(notify: true)
    }

    private func syncTap(notify: Bool) {
        if dictationKeyRole != nil && AXIsProcessTrusted() {
            installTap()
        } else {
            uninstallTap()
        }
        let next = bindings.compactMap { binding -> String? in
            switch binding.spec {
            case .dictation: tap != nil ? binding.spec.label : nil
            case .chord(_, _, let label): registeredChordLabels.contains(label) ? label : nil
            }
        }
        if next != activeLabels {
            activeLabels = next
            if notify { onChange() }
        }
    }

    private func ensureHandler() -> Bool {
        if handler != nil { return true }
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        return InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var key = EventHotKeyID()
            guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                    nil, MemoryLayout<EventHotKeyID>.size, nil, &key) == noErr,
                  key.signature == InputShortcut.signature else { return OSStatus(eventNotHandledErr) }
            let shortcut = Unmanaged<InputShortcut>.fromOpaque(context).takeUnretainedValue()
            return MainActor.assumeIsolated {
                guard let entry = shortcut.hotKeys[key.id] else { return OSStatus(eventNotHandledErr) }
                shortcut.trigger(entry.role)
                return noErr
            }
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), &handler) == noErr
    }

    private func unregisterChords() {
        for entry in hotKeys.values { UnregisterEventHotKey(entry.ref) }
        hotKeys.removeAll()
        if let handler {
            RemoveEventHandler(handler)
            self.handler = nil
        }
    }

    private func installTrustObserver() {
        guard trustObserver == nil else { return }
        trustObserver = DistributedNotificationCenter.default().addObserver(
            forName: Self.trustNotification, object: nil, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.refreshPermissions() }
        }
    }

    private func removeTrustObserver() {
        guard let trustObserver else { return }
        DistributedNotificationCenter.default().removeObserver(trustObserver)
        self.trustObserver = nil
    }

    private func handleTapDisabled() {
        if AXIsProcessTrusted(), let tap { CGEvent.tapEnable(tap: tap, enable: true) }
        else { refreshPermissions() }
    }

    private func installTap() {
        guard tap == nil else { return }
        let mask = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue)
        let callback: CGEventTapCallBack = { _, type, event, userInfo in
            guard let userInfo else { return Unmanaged.passUnretained(event) }
            let owner = Unmanaged<InputShortcut>.fromOpaque(userInfo).takeUnretainedValue()
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                DispatchQueue.main.async { MainActor.assumeIsolated { owner.handleTapDisabled() } }
                return Unmanaged.passUnretained(event)
            }
            switch InputShortcut.classifyDictationEvent(
                type: type,
                keyCode: event.getIntegerValueField(.keyboardEventKeycode),
                flags: event.flags,
                autorepeat: event.getIntegerValueField(.keyboardEventAutorepeat)
            ) {
            case .passThrough:
                return Unmanaged.passUnretained(event)
            case .swallow(let trigger):
                if trigger {
                    DispatchQueue.main.async {
                        MainActor.assumeIsolated {
                            if let role = owner.dictationKeyRole { owner.trigger(role) }
                        }
                    }
                }
                return nil
            }
        }
        guard let port = CGEvent.tapCreate(
            tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
            eventsOfInterest: CGEventMask(mask), callback: callback,
            userInfo: Unmanaged.passUnretained(self).toOpaque()
        ) else { return }
        guard let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0) else {
            CFMachPortInvalidate(port)
            return
        }
        tap = port
        tapSource = source
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: port, enable: true)
    }

    private func uninstallTap() {
        if let source = tapSource {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes)
            tapSource = nil
        }
        if let port = tap {
            CGEvent.tapEnable(tap: port, enable: false)
            CFMachPortInvalidate(port)
            tap = nil
        }
    }
}
