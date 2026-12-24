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
        ("Control", UInt32(controlKey), "⌃"),
        ("Option", UInt32(optionKey), "⌥"),
        ("Shift", UInt32(shiftKey), "⇧"),
        ("Command", UInt32(cmdKey), "⌘"),
    ]

    private static let keys: [String: (code: Int, label: String, functionKey: Bool)] = [
        "A": (kVK_ANSI_A, "A", false), "B": (kVK_ANSI_B, "B", false), "C": (kVK_ANSI_C, "C", false),
        "D": (kVK_ANSI_D, "D", false), "E": (kVK_ANSI_E, "E", false), "F": (kVK_ANSI_F, "F", false),
        "G": (kVK_ANSI_G, "G", false), "H": (kVK_ANSI_H, "H", false), "I": (kVK_ANSI_I, "I", false),
        "J": (kVK_ANSI_J, "J", false), "K": (kVK_ANSI_K, "K", false), "L": (kVK_ANSI_L, "L", false),
        "M": (kVK_ANSI_M, "M", false), "N": (kVK_ANSI_N, "N", false), "O": (kVK_ANSI_O, "O", false),
        "P": (kVK_ANSI_P, "P", false), "Q": (kVK_ANSI_Q, "Q", false), "R": (kVK_ANSI_R, "R", false),
        "S": (kVK_ANSI_S, "S", false), "T": (kVK_ANSI_T, "T", false), "U": (kVK_ANSI_U, "U", false),
        "V": (kVK_ANSI_V, "V", false), "W": (kVK_ANSI_W, "W", false), "X": (kVK_ANSI_X, "X", false),
        "Y": (kVK_ANSI_Y, "Y", false), "Z": (kVK_ANSI_Z, "Z", false),
        "0": (kVK_ANSI_0, "0", false), "1": (kVK_ANSI_1, "1", false), "2": (kVK_ANSI_2, "2", false),
        "3": (kVK_ANSI_3, "3", false), "4": (kVK_ANSI_4, "4", false), "5": (kVK_ANSI_5, "5", false),
        "6": (kVK_ANSI_6, "6", false), "7": (kVK_ANSI_7, "7", false), "8": (kVK_ANSI_8, "8", false),
        "9": (kVK_ANSI_9, "9", false),
        "F1": (kVK_F1, "F1", true), "F2": (kVK_F2, "F2", true), "F3": (kVK_F3, "F3", true),
        "F4": (kVK_F4, "F4", true), "F5": (kVK_F5, "F5", true), "F6": (kVK_F6, "F6", true),
        "F7": (kVK_F7, "F7", true), "F8": (kVK_F8, "F8", true), "F9": (kVK_F9, "F9", true),
        "F10": (kVK_F10, "F10", true), "F11": (kVK_F11, "F11", true), "F12": (kVK_F12, "F12", true),
        "F13": (kVK_F13, "F13", true), "F14": (kVK_F14, "F14", true), "F15": (kVK_F15, "F15", true),
        "F16": (kVK_F16, "F16", true), "F17": (kVK_F17, "F17", true), "F18": (kVK_F18, "F18", true),
        "F19": (kVK_F19, "F19", true), "F20": (kVK_F20, "F20", true),
        "Space": (kVK_Space, "Space", false), "Return": (kVK_Return, "↩", false),
        "Tab": (kVK_Tab, "⇥", false), "Backspace": (kVK_Delete, "⌫", false),
        "Delete": (kVK_ForwardDelete, "⌦", false),
        "Up": (kVK_UpArrow, "↑", false), "Down": (kVK_DownArrow, "↓", false),
        "Left": (kVK_LeftArrow, "←", false), "Right": (kVK_RightArrow, "→", false),
        "Home": (kVK_Home, "↖", false), "End": (kVK_End, "↘", false),
        "PageUp": (kVK_PageUp, "⇞", false), "PageDown": (kVK_PageDown, "⇟", false),
        "Minus": (kVK_ANSI_Minus, "-", false), "Equal": (kVK_ANSI_Equal, "=", false),
        "BracketLeft": (kVK_ANSI_LeftBracket, "[", false), "BracketRight": (kVK_ANSI_RightBracket, "]", false),
        "Backslash": (kVK_ANSI_Backslash, "\\", false), "Semicolon": (kVK_ANSI_Semicolon, ";", false),
        "Quote": (kVK_ANSI_Quote, "'", false), "Backquote": (kVK_ANSI_Grave, "`", false),
        "Comma": (kVK_ANSI_Comma, ",", false), "Period": (kVK_ANSI_Period, ".", false),
        "Slash": (kVK_ANSI_Slash, "/", false),
    ]

    static func parse(_ raw: String) -> ShortcutSpec? {
        if raw == "Dictation" { return .dictation }
        let parts = raw.split(separator: "+", omittingEmptySubsequences: false).map(String.init)
        guard let keyName = parts.last, let entry = keys[keyName] else { return nil }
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
        guard entry.functionKey || hasPrimary else { return nil }
        return .chord(keyCode: UInt32(entry.code), modifiers: carbon, label: label + entry.label)
    }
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

    private let show: @MainActor () -> Void
    private let live: Bool
    private var specs: [ShortcutSpec] = []
    private var hotKeys: [UInt32: EventHotKeyRef] = [:]
    private var handler: EventHandlerRef?
    private var nextHotKeyId: UInt32 = 1
    private var tap: CFMachPort?
    private var tapSource: CFRunLoopSource?
    private var trustObserver: NSObjectProtocol?
    private(set) var activeLabels: [String] = []
    var onStatusChange: (@MainActor () -> Void)?

    init(live: Bool = true, _ show: @escaping @MainActor () -> Void) {
        self.live = live
        self.show = show
    }

    static func classifyDictationEvent(type: CGEventType, keyCode: Int64, flags: CGEventFlags, autorepeat: Int64) -> TapDecision {
        guard (type == .keyDown || type == .keyUp), keyCode == dictationKeyCode else { return .passThrough }
        // Ignore macOS's automatic maskSecondaryFn flag and unrelated lock/numpad flags.
        guard flags.intersection([.maskCommand, .maskControl, .maskAlternate, .maskShift]).isEmpty else { return .passThrough }
        return .swallow(trigger: type == .keyDown && autorepeat == 0)
    }

    func update(_ rawList: [String]) {
        var seen = Set<ShortcutSpec>()
        specs = rawList.compactMap(ShortcutSpec.parse).filter { seen.insert($0).inserted }
        apply()
    }

    func refreshPermissions() {
        let wantsDictation = live && specs.contains(.dictation)
        let trusted = AXIsProcessTrusted()
        if wantsDictation && trusted && tap == nil {
            installTap()
            updateActiveLabels(notify: true)
        } else if (!wantsDictation || !trusted) && tap != nil {
            uninstallTap()
            updateActiveLabels(notify: true)
        }
    }

    func unregisterAll() {
        specs = []
        unregisterChords()
        uninstallTap()
        removeTrustObserver()
        updateActiveLabels(notify: false)
    }

    private var registeredChordLabels = Set<String>()

    private func apply() {
        unregisterChords()
        registeredChordLabels.removeAll()
        let chords = specs.compactMap { spec -> (UInt32, UInt32, String)? in
            guard case .chord(let keyCode, let modifiers, let label) = spec else { return nil }
            return (keyCode, modifiers, label)
        }
        if live && !chords.isEmpty && ensureHandler() {
            let target = GetApplicationEventTarget()
            for (keyCode, modifiers, label) in chords {
                let id = nextHotKeyId
                nextHotKeyId &+= 1
                var ref: EventHotKeyRef?
                let status = RegisterEventHotKey(keyCode, modifiers,
                    EventHotKeyID(signature: Self.signature, id: id), target, 0, &ref)
                if status == noErr, let ref {
                    hotKeys[id] = ref
                    registeredChordLabels.insert(label)
                }
            }
        }
        if live && specs.contains(.dictation) {
            installTrustObserver()
            if AXIsProcessTrusted() {
                if tap == nil { installTap() }
            } else {
                uninstallTap()
            }
        } else {
            uninstallTap()
            removeTrustObserver()
        }
        updateActiveLabels(notify: false)
    }

    private func updateActiveLabels(notify: Bool) {
        let next = specs.compactMap { spec -> String? in
            switch spec {
            case .dictation: return tap != nil ? spec.label : nil
            case .chord(_, _, let label): return registeredChordLabels.contains(label) ? label : nil
            }
        }
        if next != activeLabels {
            activeLabels = next
            if notify { onStatusChange?() }
        }
    }

    private func ensureHandler() -> Bool {
        if handler != nil { return true }
        var event = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let result = InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var key = EventHotKeyID()
            guard GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                    nil, MemoryLayout<EventHotKeyID>.size, nil, &key) == noErr,
                  key.signature == InputShortcut.signature else { return OSStatus(eventNotHandledErr) }
            let shortcut = Unmanaged<InputShortcut>.fromOpaque(context).takeUnretainedValue()
            return MainActor.assumeIsolated {
                guard shortcut.hotKeys[key.id] != nil else { return OSStatus(eventNotHandledErr) }
                shortcut.show()
                return noErr
            }
        }, 1, &event, Unmanaged.passUnretained(self).toOpaque(), &handler)
        return result == noErr
    }

    private func unregisterChords() {
        for ref in hotKeys.values { UnregisterEventHotKey(ref) }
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
        if AXIsProcessTrusted(), let tap {
            CGEvent.tapEnable(tap: tap, enable: true)
        } else {
            refreshPermissions()
        }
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
            let decision = InputShortcut.classifyDictationEvent(
                type: type,
                keyCode: event.getIntegerValueField(.keyboardEventKeycode),
                flags: event.flags,
                autorepeat: event.getIntegerValueField(.keyboardEventAutorepeat)
            )
            switch decision {
            case .passThrough:
                return Unmanaged.passUnretained(event)
            case .swallow(let trigger):
                if trigger {
                    DispatchQueue.main.async { MainActor.assumeIsolated { owner.show() } }
                }
                return nil
            }
        }
        guard let port = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: CGEventMask(mask),
            callback: callback,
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
