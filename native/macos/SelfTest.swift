import AppKit

extension DesktopInput {
    private func pressReturn(_ flags: NSEvent.ModifierFlags = [], repeating: Bool = false) {
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: flags,
                                    timestamp: 0, windowNumber: panel.windowNumber, context: nil,
                                    characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: repeating, keyCode: 36)!
        draft.keyDown(with: event)
    }

    func exercise() {
        guard panel.canBecomeKey, target.canBecomeKey, !panel.styleMask.contains(.titled)
        else { fail("Floating window chrome or focus") }
        receiver.string = "前🌱原文后"
        receiver.setSelectedRange(NSRange(location: 3, length: 2))
        focusDraft()
        draft.string = "Test"
        draft.setSelectedRange(NSRange(location: 4, length: 0))
        pressReturn(.shift)
        guard draft.string == "Test\n", destination != nil else { fail("Shift+Return failed") }
        pressReturn(repeating: true)
        guard draft.string == "Test\n", destination != nil else { fail("Repeated Return escaped") }
        draft.insertNewline(nil)
        guard destination != nil else { fail("Unsolicited newline committed") }
        draft.string = "🌿打开 D S H 的 A P I。\n后 A P I"
        draft.setSelectedRange((draft.string as NSString).range(of: "打开 D S H 的 A P I。"))
        merge.performClick(nil)
        guard draft.string == "🌿打开 DSH 的 API。\n后 A P I", changes.menu?.numberOfItems == 2 else { fail("Selection failed") }
        draft.insertText("项目", replacementRange: (draft.string as NSString).range(of: "DSH"))
        guard changes.menu?.numberOfItems == 1, !changes.isHidden else { fail("Lost manual edits") }
        changes.menu?.performActionForItem(at: 0)
        guard draft.string == "🌿打开 项目 的 A P I。\n后 A P I" else { fail("Review failed") }
        changes.menu?.performActionForItem(at: 0)
        guard draft.string == "🌿打开 项目 的 API。\n后 A P I" else { fail("Redo failed") }

        draft.setSelectedRange(NSRange(location: 0, length: 0))
        draft.setMarkedText("pin", selectedRange: NSRange(location: 3, length: 0), replacementRange: draft.selectedRange())
        guard draft.hasMarkedText() else { fail("No marked text") }
        draft.insertNewline(nil)
        commit()
        guard receiver.string == "前🌱原文后", destination != nil else { fail("Marked text escaped") }
        draft.insertText("拼", replacementRange: draft.markedRange())
        pressReturn()
        let expected = "前🌱拼🌿打开 项目 的 API。\n后 A P I后"
        guard receiver.string == expected, !insert.isEnabled else { fail("Wrong selected range or output") }
        commit()
        guard receiver.string == expected else { fail("Duplicate insertion") }
        bindTarget()
        let original = receiver.selectedRange()
        receiver.setSelectedRange(NSRange(location: 0, length: 0))
        receiver.setSelectedRange(original)
        guard !insert.isEnabled, destination == nil else { fail("Stale position") }
        focusDraft()
        pressReturn()
        guard receiver.string == expected else { fail("Stale insertion") }
        bindTarget()
        let kept = draft.string
        panel.close()
        focusDraft()
        guard destination == nil, draft.string == kept else { fail("Close failed") }
        receiver.setSelectedRange(NSRange(location: 0, length: 0))
        bindTarget()
        insert.performClick(nil)
        guard receiver.string == kept + expected else { fail("Rebinding failed") }

        guard let screen = NSScreen.main?.visibleFrame else { fail("Missing screen") }
        position(in: screen)
        location.menu?.performActionForItem(at: 0)
        draft.insertText("", replacementRange: NSRange(location: 0, length: draft.string.utf16.count))
        guard !insert.isEnabled, panel.frame.height == 100, status.isHidden else { fail("Empty draft did not collapse") }
        let lines = Array(repeating: "First line\nSecond line", count: 12).joined(separator: "\n")
        draft.insertText(lines, replacementRange: draft.selectedRange())
        guard panel.frame.height == 400, insert.isEnabled else { fail("Long draft did not reach the scroll limit") }
        insert.performClick(nil)
        guard receiver.string.contains(lines), !status.isHidden, target.frame.height > 100,
              !panel.frame.intersects(target.frame) else { fail("Long insertion obscured the receiver") }
        let small = NSRect(x: screen.minX, y: screen.minY, width: 600, height: 700)
        position(in: small)
        guard small.contains(panel.frame), small.contains(target.frame), panel.frame.minY >= target.frame.maxY + 12
        else { fail("Stacked windows do not fit a short display") }
    }
}
