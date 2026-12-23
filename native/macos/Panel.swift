import AppKit
import JavaScriptCore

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
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        super.performKeyEquivalent(with: event) || edit(event)
    }
}

final class InputPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ sender: Any?) { close() }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        super.performKeyEquivalent(with: event) || edit(event)
    }
}

// Let the input method interpret Return first. Only an unmodified, unconsumed
// newline command from the draft can insert into the receiver.
final class DraftView: NSTextView {
    var confirm: (() -> Void)?
    private enum ReturnAction { case confirm, newline, ignore }
    private var returnAction = ReturnAction.ignore

    override func keyDown(with event: NSEvent) {
        let modifiers = event.modifierFlags.intersection([.command, .option, .control, .shift])
        if hasMarkedText() || event.isARepeat { returnAction = .ignore }
        else if !modifiers.isEmpty { returnAction = .newline }
        else if event.keyCode == 36 || event.keyCode == 76 { returnAction = .confirm }
        defer { returnAction = .ignore }
        super.keyDown(with: event)
    }

    override func insertNewline(_ sender: Any?) {
        guard !hasMarkedText() else { return }
        switch returnAction {
        case .ignore: return
        case .newline: super.insertNewline(sender)
        case .confirm: confirm?()
        }
    }
}

struct Labels: Decodable {
    let more, paste, close, target, placeholder: String
    let title, receiver, select, draft, sample, merge, insert, changes, review: String
    let ready, inserted, stale, unchanged: String
}

struct Review: Decodable {
    struct Change: Decodable { let index: Int; let title: String }
    struct Replacement: Decodable { let start, length: Int; let text: String }
    let edits: [Change]
    let replacement: Replacement?
}

// Only data crosses the in-process JavaScriptCore boundary. The script has no
// view, window handle, callback into AppKit or access to the receiver.
@MainActor final class Rules {
    private let api: JSValue
    init(script: String) {
        guard let context = JSContext() else { fail("Cannot start JavaScriptCore") }
        context.exceptionHandler = { _, _ in fail("Input rules failed") }
        context.evaluateScript(script)
        guard let api = context.objectForKeyedSubscript("desktopInput"), api.isObject else { fail("Missing input rules") }
        self.api = api
    }

    func read<T: Decodable>(_ method: String, _ args: [Any]) -> T {
        guard let value = api.invokeMethod(method, withArguments: args)?.toDictionary(),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let result = try? JSONDecoder().decode(T.self, from: data) else { fail("Invalid input rules result") }
        return result
    }
}

@MainActor final class DesktopInput: NSObject, NSWindowDelegate, NSTextViewDelegate {
    let rules: Rules
    let labels: Labels
    let receiver = NSTextView(frame: .zero)
    let draft = DraftView(frame: .zero)
    let target = ReceiverWindow(contentRect: NSMakeRect(0, 0, 560, 100), styleMask: [.borderless, .closable], backing: .buffered, defer: false)
    let panel = InputPanel(contentRect: NSMakeRect(0, 0, 560, 100), styleMask: [.borderless, .closable], backing: .buffered, defer: false)
    let merge = ToolButton(.tool, symbol: "arrow.right.and.line.vertical.and.arrow.left")
    let changes = ToolButton(.menu, symbol: "arrow.uturn.backward")
    let insert = ToolButton(.primary, symbol: "arrow.up")
    let location = ToolButton(.destination, symbol: "rectangle.and.pencil.and.ellipsis")
    let status = NSTextField(wrappingLabelWithString: "")
    private var composer: Composer { panel.contentView as! Composer }
    private var field: Composer { target.contentView as! Composer }
    private var item: NSStatusItem?
    private var applying = false
    private var firstOpen = true
    private(set) var destination: NSRange?

    init(script: String, languages: [String] = Locale.preferredLanguages) {
        rules = Rules(script: script)
        labels = rules.read("localize", [languages])
        super.init()
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        target.title = labels.receiver
        panel.title = labels.title
        receiver.string = "[ … ]"
        receiver.setSelectedRange(NSRange(location: 2, length: 1))
        draft.string = labels.sample
        draft.setAccessibilityLabel(labels.draft)
        receiver.setAccessibilityLabel(labels.receiver)
        draft.confirm = { [weak self] in self?.commit() }
        let bind = ToolButton(.tool, symbol: "scope")
        let close = ToolButton(.add, symbol: "xmark")
        let more = ToolButton(.add, symbol: "plus")
        more.label(labels.more)
        bind.label(labels.select)
        close.label(labels.close)
        merge.label(labels.merge)
        insert.label(labels.insert, help: "\(labels.insert) · \(labels.ready)")
        location.label(labels.target, help: labels.receiver)
        for (button, action) in [(more, #selector(menu(_:))), (location, #selector(menu(_:))),
                                 (changes, #selector(menu(_:))), (bind, #selector(bindTarget)),
                                 (merge, #selector(joinAcronyms)), (insert, #selector(commit)), (close, #selector(hide))] {
            button.target = self
            button.action = action
        }
        more.menu = NSMenu()
        more.menu?.addItem(withTitle: labels.paste, action: #selector(pasteDraft), keyEquivalent: "v").target = self
        more.menu?.addItem(withTitle: labels.ready, action: nil, keyEquivalent: "").isEnabled = false
        more.menu?.addItem(.separator())
        more.menu?.addItem(withTitle: labels.close, action: #selector(hide), keyEquivalent: "w").target = self
        location.menu = NSMenu()
        location.menu?.addItem(withTitle: labels.select, action: #selector(bindTarget), keyEquivalent: "").target = self
        changes.menu = NSMenu()
        changes.isHidden = true
        status.isHidden = true
        _ = Composer(window: target, editor: receiver, prompt: labels.target, left: [bind], right: [close])
        _ = Composer(window: panel, editor: draft, prompt: labels.placeholder, left: [more, merge, changes],
                     right: [location, insert], notice: status)
        target.delegate = self
        panel.delegate = self
        draft.delegate = self
        receiver.delegate = self
        sync()
    }

    @objc private func menu(_ button: ToolButton) {
        button.menu?.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.maxY + 4), in: button)
    }

    @objc private func pasteDraft() {
        panel.makeFirstResponder(draft)
        draft.pasteAsPlainText(nil)
    }

    @objc private func hide() { panel.close() }

    private func notify(_ message: String = "") {
        status.stringValue = message
        status.isHidden = message.isEmpty
        location.label(destination == nil ? labels.select : labels.target, help: labels.receiver)
        composer.refresh()
    }

    func start() {
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        guard let icon = status.button else { fail("Menu bar unavailable") }
        icon.image = NSImage(systemSymbolName: "keyboard", accessibilityDescription: labels.title)
        icon.toolTip = labels.title
        icon.target = self
        icon.action = #selector(open)
        item = status
        FileHandle.standardOutput.write(Data("READY\n".utf8))
    }

    func position(in screen: NSRect) {
        let x = screen.midX - panel.frame.width / 2
        let gap: CGFloat = 12
        let bottom = min(screen.maxY - panel.frame.height, screen.midY + (target.frame.height + gap - panel.frame.height) / 2)
        panel.setFrameOrigin(NSPoint(x: x, y: bottom))
        target.setFrameTopLeftPoint(NSPoint(x: x, y: bottom - gap))
    }

    @objc func open() {
        if !target.isVisible, let screen = (target.screen ?? NSScreen.main)?.visibleFrame { position(in: screen) }
        NSApp.activate(ignoringOtherApps: true)
        target.makeKeyAndOrderFront(nil)
        focusDraft()
    }

    func windowWillClose(_ notification: Notification) {
        invalidate()
        panel.orderOut(nil)
        target.orderOut(nil)
    }

    func windowDidResize(_ notification: Notification) {
        guard panel.frame.intersects(target.frame), let screen = panel.screen?.visibleFrame,
              target.screen == panel.screen else { return }
        position(in: screen)
    }

    // Reopening the panel never silently authorizes a new insertion.
    func focusDraft() {
        if firstOpen { selectPosition() }
        if target.isVisible { panel.makeKeyAndOrderFront(nil) }
        panel.makeFirstResponder(draft)
    }

    @objc func bindTarget() {
        selectPosition()
        focusDraft()
    }

    private func selectPosition() {
        firstOpen = false
        guard !receiver.hasMarkedText() else { invalidate(); return }
        destination = receiver.selectedRange()
        notify()
        update()
    }

    private func invalidate() {
        guard destination != nil else { return }
        destination = nil
        notify(labels.stale)
        update()
    }

    func textDidChange(_ notification: Notification) {
        if notification.object as? NSTextView === receiver { invalidate(); field.refresh() }
        else if !applying { sync() }
    }

    func textViewDidChangeSelection(_ notification: Notification) {
        if notification.object as? NSTextView === receiver { invalidate() }
        else if !applying { update() }
    }

    private func update() {
        let available = !draft.hasMarkedText() && !draft.string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        merge.isEnabled = available
        changes.isEnabled = available
        insert.isEnabled = available && destination != nil
    }

    private func sync() {
        if destination != nil && !status.isHidden { notify() }
        if draft.hasMarkedText() { update(); composer.refresh(); return }
        show(rules.read("sync", [draft.string]))
    }

    @objc func joinAcronyms() {
        guard !draft.hasMarkedText(), merge.isEnabled else { return }
        let selection = draft.selectedRange()
        let range = selection.length > 0 ? selection : NSRange(location: 0, length: draft.string.utf16.count)
        let result: Review = rules.read("merge", [draft.string, range.location, range.length])
        if destination != nil { notify(result.replacement == nil ? labels.unchanged : "") }
        show(result)
    }

    @objc func toggle(_ sender: NSMenuItem) {
        guard !draft.hasMarkedText(), sender.menu === changes.menu else { return }
        show(rules.read("toggle", [draft.string, sender.tag]))
    }

    private func show(_ review: Review) {
        if let edit = review.replacement {
            applying = true
            draft.insertText(edit.text, replacementRange: NSRange(location: edit.start, length: edit.length))
            let range = NSRange(location: edit.start, length: edit.text.utf16.count)
            draft.setSelectedRange(range)
            draft.scrollRangeToVisible(range)
            panel.makeFirstResponder(draft)
            applying = false
        }
        changes.menu?.removeAllItems()
        changes.label("\(labels.changes) \(review.edits.count)", help: labels.review)
        for edit in review.edits {
            let item = NSMenuItem(title: edit.title, action: #selector(toggle(_:)), keyEquivalent: "")
            item.target = self
            item.tag = edit.index
            changes.menu?.addItem(item)
        }
        changes.isHidden = review.edits.isEmpty
        composer.refresh()
        update()
    }

    @objc func commit() {
        update()
        guard insert.isEnabled, let range = destination else { return }
        guard receiver.selectedRange() == range, !receiver.hasMarkedText() else { invalidate(); return }
        destination = nil
        receiver.insertText(draft.string, replacementRange: range)
        notify(labels.inserted)
        update()
        if target.isVisible { target.makeKeyAndOrderFront(nil); target.makeFirstResponder(receiver) }
    }
}
