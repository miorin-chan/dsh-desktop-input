import AppKit
import AVFoundation
import os
import WebKit

// Only the command-line self-test uses this fixture. It cannot reach the Host,
// microphone, clipboard or a model. Render and drive the production WebKit view.
@MainActor final class Exercise {
    let setup = "window.inputLocale='zh';window.inputAutoDictate=false;window.addEventListener('error',e=>window.lastError=e.message)"
    private var delivered: [String] = []
    private var captureError: DeliveryProblem?
    private var insertionError: DeliveryProblem?
    private var route = Destination.Route.inPlace
    private var hidden = false
    private var catalogReady = true
    func capture(compat: Bool) throws -> Destination {
        if let captureError { throw captureError }
        if hidden && !compat { throw DeliveryProblem.hidden }
        return Destination(name: hidden ? "Canvas With a Long App Name" : "TextEdit", pid: 0, route: hidden ? .window : route) { [self] text in
            if let insertionError { throw insertionError }
            delivered.append(text)
        }
    }
    private var token = 0
    private let transcript = "打开 D S H 的 A P I。"
    private var transcriptOverride: String?
    private var postProcess: Any = NSNull()
    private var automatic = false
    private var denied = false
    private var delayPolish = false
    private var delayed: HostPipe.Reply?
    private var pending: HostPipe.Reply?
    private let output = ProcessInfo.processInfo.environment["DSH_INPUT_TEST_OUTPUT"]
    private weak var ui: DesktopInput?
    private let stage = OSAllocatedUnfairLock(initialState: "waiting for WebKit ready")
    private func mark(_ next: String) { stage.withLock { $0 = next } }
    init() {
        let stage = self.stage
        let seconds = ProcessInfo.processInfo.environment["CI"] == nil ? 45 : 90
        DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(seconds)) {
            fail("Self-test timed out (\(seconds)s) while \(stage.withLock { $0 })")
        }
    }
    // Drive the same PCM accumulator as AVCaptureSession without opening a device.
    private func checkMeter() throws {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true),
              let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16001) else { fail("PCM fixture") }
        silence.frameLength = silence.frameCapacity
        memset(silence.int16ChannelData![0], 0, 32002)
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 16000), presentationTimeStamp: .zero, decodeTimeStamp: .invalid)
        var buffer: CMSampleBuffer?
        guard CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil,
            refcon: nil, formatDescription: format.formatDescription, sampleCount: 16001, sampleTimingEntryCount: 1,
            sampleTimingArray: &timing, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &buffer) == noErr,
            let buffer, CMSampleBufferSetDataBufferFromAudioBufferList(buffer, blockBufferAllocator: nil,
                blockBufferMemoryAllocator: nil, flags: 0, bufferList: silence.audioBufferList) == noErr else { fail("PCM sample") }
        var pcm = MicPCM(seconds: 1)
        var levels = [Double]()
        try pcm.append(buffer) { levels.append($0) }
        let bytes = try pcm.wav()
        guard pcm.full, bytes.count == 32044, bytes.prefix(4) == Data("RIFF".utf8),
              levels == Array(repeating: 0.0, count: 20) else { fail("WAV limit or RMS cadence") }
    }
    func handle(_ method: String, _ data: [String: Any], _ reply: @escaping HostPipe.Reply) {
        switch method {
        case "catalog": reply(["ok": true, "value": ["selection": ["providerId": "sample", "language": "auto"],
            "providers": [["id": "sample", "location": "host-local", "preparation": ["phase": catalogReady ? "ready" : "unconfigured"]]],
            "maxDurationSeconds": 120, "maxAudioBytes": 4194304]], nil)
        case "start":
            token = data["token"] as! Int
            if denied { reply(nil, "permission") } else { reply(true, nil) }
        case "stop": reply(Data(repeating: 0, count: 64).base64EncodedString(), nil)
        case "menu": reply("", nil)
        case "plan": reply(["revision": 1, "model": "spaced-acronyms", "automatic": automatic], nil)
        case "postProcess": reply(postProcess, nil)
        case "glossary":
            reply(["version": "v1", "baseEnabled": true, "rules": [
                ["from": "米奥林", "to": "Miorin", "source": "global"],
                ["from": "五亿全书", "to": "5e全书", "source": "global"],
                ["from": "jujutsu", "to": "Jujutsu", "source": "base"],
            ]], nil)
        case "glossaryVersion": reply("v1", nil)
        case "transcribe": pending = reply
        case "polish":
            let text = data["text"] as! String
            let selected = "请打开 D S H 的 A P I 文档"
            guard text == transcript || text == "D S H" || text == selected else { fail("Unexpected context sent to refinement") }
            if delayPolish { delayed = reply; return }
            let polished = text.replacingOccurrences(of: "D S H", with: "DSH").replacingOccurrences(of: "A P I", with: "API")
            var outcome: [String: Any] = ["status": "polished", "text": polished]
            if text == selected {
                outcome["trace"] = [
                    "original": text,
                    "output": polished,
                    "aborted": false,
                    "steps": [[
                        "nodeId": "acronyms",
                        "morphismId": "spaced-acronyms",
                        "status": "applied",
                        "before": text,
                        "after": polished,
                        "patches": [
                            ["start": 4, "end": 9, "to": "DSH"],
                            ["start": 12, "end": 17, "to": "API"],
                        ],
                        "meta": [] as [Any],
                        "durationMs": 1,
                    ]],
                ]
            }
            reply(outcome, nil)
        default: fail("Unexpected test operation")
        }
    }
    private func recognize() async throws {
        mark("recognize")
        for _ in 0..<80 {
            if let pending {
                self.pending = nil
                let next = transcriptOverride ?? transcript
                transcriptOverride = nil
                pending(["ok": true, "value": ["text": next]], nil)
                return
            }
            try await Task.sleep(for: .milliseconds(20))
        }
        fail("No recognition request")
    }
    private func js(_ code: String) async throws -> Any? {
        mark("js: \(code.replacingOccurrences(of: "\n", with: " ").prefix(100))")
        return try await ui!.web.evaluateJavaScript(code)
    }
    private func expect(_ condition: String) async throws {
        for _ in 0..<80 {
            if try await js("Boolean(\(condition))") as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        let diagnostics = try await js("JSON.stringify([innerHeight,area.clientWidth,area.clientHeight,area.scrollHeight,window.lastError,Array.from(document.querySelectorAll('button'), b=>b.dataset.voiceAction)])")
        fail("Editor condition failed: \(condition) in \(diagnostics as? String ?? "unknown")")
    }
    private func expectTitle(_ expected: String) async throws {
        guard let ui else { fail("No UI") }
        for _ in 0..<80 {
            if ui.panel.title == expected { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        fail("Expected panel title \(expected), got \(ui.panel.title)")
    }
    private func expectDelivered(_ expected: [String]) async throws {
        for _ in 0..<80 {
            if delivered == expected { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        fail("Expected delivered \(expected), got \(delivered)")
    }
    private func act(_ code: String) async throws {
        _ = try await js("{\(code)}; void 0")
        try await Task.sleep(for: .milliseconds(35))
    }
    private func editShortcut(_ key: String, shift: Bool = false) async throws {
        mark("editShortcut \(shift ? "Shift+" : "")Command+\(key)")
        guard let ui else { fail("No UI") }
        if key == "z" {
            for _ in 0..<80 {
                let ready = (shift ? ui.web.undoManager?.canRedo : ui.web.undoManager?.canUndo) == true
                    && ui.web.undoManager?.groupingLevel == 0
                if ready { break }
                try await Task.sleep(for: .milliseconds(20))
            }
        }
        guard let event = NSEvent.keyEvent(
            with: .keyDown, location: .zero, modifierFlags: shift ? [.command, .shift] : [.command],
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: ui.panel.windowNumber,
            context: nil, characters: key, charactersIgnoringModifiers: key, isARepeat: false, keyCode: 6
        ), ui.panel.performKeyEquivalent(with: event) else {
            fail("Edit shortcut \(shift ? "Shift+" : "")Command+\(key) was not handled")
        }
    }
    private func frame(_ name: String) async throws {
        guard let ui, let output else { return }
        let image = try await ui.web.takeSnapshot(configuration: nil)
        guard let bitmap = image.tiffRepresentation.flatMap(NSBitmapImageRep.init(data:)),
              let png = bitmap.representation(using: .png, properties: [:]) else { fail("Snapshot failed") }
        try png.write(to: URL(fileURLWithPath: output).appendingPathComponent(name + ".png"))
    }
    private func snapshot(_ name: String) async throws {
        guard let ui, output != nil else { return }
        for theme in ["light", "dark"] {
            ui.web.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
            try await Task.sleep(for: .milliseconds(120))
            try await expect("!q('[data-voice-review]') || getComputedStyle(q('[data-voice-review]')).color === getComputedStyle(area).color")
            try await frame("voice-\(name)-\(theme)")
        }
    }
    private func checkDSHInput() throws {
        let method = try InputMethod.dshEditor(role: kAXTextAreaRole, classes: ["hash_input"], parent: ["hash_grow"])
        guard method == .unicode else { fail("Composer did not use text events") }
        for classes in [["other_input"], ["hash_input", "xterm-helper-textarea"], []] {
            do {
                _ = try InputMethod.dshEditor(role: kAXTextAreaRole, classes: classes, parent: ["hash_grow"])
                fail("Unrelated DSH control accepted")
            } catch DeliveryProblem.unsupported {}
        }
        guard try InputMethod.externalEditor(selectedText: true, value: false) == .selection,
              try InputMethod.externalEditor(web: true, selectedText: true, value: true) == .unicode,
              try InputMethod.externalEditor(selectedText: false, value: true) == .unicode,
              try InputMethod.externalEditor(web: true, selectedText: false, value: false, editable: true) == .unicode
        else { fail("Unexpected external input method") }
        for (web, selectedText, value, editable, readOnly) in [
            (false, false, false, nil as Bool?, nil as Bool?),
            (true, false, false, nil, nil),
            (false, true, true, false, nil),
            (true, true, true, nil, true),
        ] {
            do {
                _ = try InputMethod.externalEditor(web: web, selectedText: selectedText, value: value, editable: editable, readOnly: readOnly)
                fail("Read-only or non-editable control accepted")
            } catch DeliveryProblem.unsupported {}
        }
        let text = "中文📝\n" + String(repeating: "段落", count: 100)
        let events = try TextEvents(text)
        for event in [events.down, events.up] {
            guard event.flags.isEmpty, event.getIntegerValueField(.keyboardEventKeycode) == 0xff else { fail("Unexpected shortcut") }
        }
        for invalid in ["\r", "\n段落", "\t段落", "a\u{7f}", String(repeating: "📝", count: 16384)] {
            do { _ = try TextEvents(invalid); fail("Unsafe text event accepted") } catch DeliveryProblem.manual {}
        }
    }
    // AppKit answers accessibility queries about its own windows without permission,
    // so the check runs on real window trees instead of a model of them.
    private func checkWindowTarget() throws {
        _ = try TextEvents(singleLine: "中文📝 one line")
        for invalid in ["第一行\n第二行", "行尾\n", "a\tb", "a\u{85}b", "a\u{2028}b", "a\u{2029}b"] {
            do { _ = try TextEvents(singleLine: invalid); fail("Line break accepted for a window-only target") } catch DeliveryProblem.manual {}
        }
        func group(_ content: NSView? = nil) -> NSView {
            let view = NSView(frame: NSRect(x: 0, y: 0, width: 200, height: 100))
            view.setAccessibilityElement(true)
            view.setAccessibilityRole(.group)
            if let content {
                view.addSubview(content)
                view.setAccessibilityChildren([content])
            }
            return view
        }
        let titled: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        let button = { NSButton(title: "Send", target: nil, action: nil) }
        for (name, style, content, hides) in [
            ("canvas", titled, NSView(), true),
            ("borderless canvas", [.borderless], NSView(), true),
            ("empty group", titled, group(), true),
            ("text field", titled, NSTextField(string: ""), false),
            ("button", titled, button(), false),
            ("label", titled, NSTextField(labelWithString: "Chat"), false),
            ("nested button", titled, group(group(button())), false),
        ] as [(String, NSWindow.StyleMask, NSView, Bool)] {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 200, height: 100), styleMask: style, backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.alphaValue = 0
            window.title = "Self-test \(name)"
            let root = NSView(frame: NSRect(x: 0, y: 0, width: 200, height: 100))
            root.addSubview(content)
            window.contentView = root
            window.orderFrontRegardless()
            defer { window.close() }
            var raw: CFTypeRef?
            AXUIElementCopyAttributeValue(AXUIElementCreateApplication(getpid()), kAXWindowsAttribute as CFString, &raw)
            guard let element = (raw as? [AXUIElement])?.first(where: {
                var title: CFTypeRef?
                return AXUIElementCopyAttributeValue($0, kAXTitleAttribute as CFString, &title) == .success && title as? String == window.title
            }) else { fail("No accessibility window for \(name)") }
            guard WindowTarget.hidesControls(element) == hides else { fail("Unexpected window-only decision for \(name)") }
        }
        // An unanswered query is not evidence of hidden controls.
        guard !WindowTarget.hidesControls(AXUIElementCreateApplication(-1)) else { fail("Unreachable window accepted") }
        guard WindowTarget.mayHostTerminal(category: "public.app-category.developer-tools"),
              !WindowTarget.mayHostTerminal(category: "public.app-category.social-networking"),
              !WindowTarget.mayHostTerminal(category: nil) else { fail("Window-only category") }
    }
    private func checkShortcuts() throws {
        for raw in ["Dictation", "Control+Option+Space", "Option+Space", "F5", "F13", "Shift+Command+Return", "Control+Slash"] {
            guard ShortcutSpec.parse(raw) != nil else { fail("Rejected valid shortcut: \(raw)") }
        }
        for raw in ["", "F", "Space", "Shift+A", "Option+Control+Space", "F21"] {
            guard ShortcutSpec.parse(raw) == nil else { fail("Accepted invalid shortcut: \(raw)") }
        }
        guard ShortcutSpec.parse("Control+F")?.label == "⌃F",
              ShortcutSpec.parse("Control+Option+Space")?.label == "⌃⌥Space",
              ShortcutSpec.parse("Shift+Command+Return")?.label == "⇧⌘↩"
        else { fail("Unexpected shortcut label") }
        guard InputShortcut.classifyDictationEvent(type: .keyDown, keyCode: 176, flags: .maskSecondaryFn, autorepeat: 0) == .swallow(trigger: true),
              InputShortcut.classifyDictationEvent(type: .keyDown, keyCode: 176, flags: .maskSecondaryFn, autorepeat: 1) == .swallow(trigger: false),
              InputShortcut.classifyDictationEvent(type: .keyUp, keyCode: 176, flags: .maskSecondaryFn, autorepeat: 0) == .swallow(trigger: false),
              InputShortcut.classifyDictationEvent(type: .keyDown, keyCode: 176, flags: [.maskSecondaryFn, .maskAlphaShift], autorepeat: 0) == .swallow(trigger: true),
              InputShortcut.classifyDictationEvent(type: .keyDown, keyCode: 176, flags: .maskCommand, autorepeat: 0) == .passThrough,
              InputShortcut.classifyDictationEvent(type: .keyDown, keyCode: 96, flags: [], autorepeat: 0) == .passThrough,
              InputShortcut.classifyDictationEvent(type: .keyDown, keyCode: 49, flags: [], autorepeat: 0) == .passThrough
        else { fail("Dictation tap classification failed") }
        let resolved = InputShortcut.resolveBindings(toggle: ["Option+Space", "Dictation"], dictation: ["Dictation", "F13", "Option+Space"])
        guard resolved.count == 3,
              resolved[0].spec == ShortcutSpec.parse("Option+Space"), resolved[0].role == .toggle,
              resolved[1].spec == .dictation, resolved[1].role == .toggle,
              resolved[2].spec == ShortcutSpec.parse("F13"), resolved[2].role == .dictation
        else { fail("Shortcut role deduplication failed") }
    }
    static func checkCapabilities() throws {
        func unexpectedProbe() -> Bool { fail("Microphone probed before authorization") }
        guard MicrophoneAccess.resolve(.notDetermined, connected: unexpectedProbe()) == .prompt,
              MicrophoneAccess.resolve(.denied, connected: unexpectedProbe()) == .denied,
              MicrophoneAccess.resolve(.restricted, connected: unexpectedProbe()) == .unavailable,
              MicrophoneAccess.resolve(.authorized, connected: false) == .unavailable,
              MicrophoneAccess.resolve(.authorized, connected: true) == .granted
        else { fail("Unexpected microphone capability") }

        // No Carbon chords or AX permission. Labels stay empty throughout, but availability changes.
        let shortcuts = InputShortcut({ _ in fail("Unexpected shortcut") }, onTapDisabled: { fail("Unexpected tap") })
        guard shortcuts.availability == .off else { fail("Shortcut registered before configuration") }
        shortcuts.update(toggle: [], dictation: ["Dictation"])
        shortcuts.refreshPermissions(accessibility: false)
        guard shortcuts.availability == .limited, shortcuts.activeLabels.isEmpty,
              ShortcutAvailability(configured: 2, active: 1) == .limited,
              ShortcutAvailability(configured: 2, active: 2) == .available
        else { fail("Unexpected shortcut capability") }
        shortcuts.update(toggle: [], dictation: [])
        shortcuts.refreshPermissions(accessibility: false)
        guard shortcuts.availability == .off else { fail("Shortcut remained after removal") }

        let initial = Capabilities(accessibility: false, microphone: .prompt, shortcuts: .off)
        let configured = Capabilities(accessibility: false, microphone: .prompt, shortcuts: .limited)
        let trusted = Capabilities(accessibility: true, microphone: .prompt, shortcuts: .limited)
        let denied = Capabilities(accessibility: true, microphone: .denied, shortcuts: .limited)
        guard let ready = initial.packet(since: nil), initial.packet(since: initial) == nil,
              let update = configured.packet(since: initial), trusted.packet(since: configured) != nil,
              denied.packet(since: trusted) != nil, denied.packet(since: denied) == nil,
              try JSONSerialization.data(withJSONObject: ready, options: .sortedKeys) == Data(
                #"{"backend":"appkit","capabilities":{"accessibility":false,"microphone":"prompt","shortcuts":"off"},"protocol":1,"type":"ready"}"#.utf8),
              try JSONSerialization.data(withJSONObject: update, options: .sortedKeys) == Data(
                #"{"capabilities":{"accessibility":false,"microphone":"prompt","shortcuts":"limited"},"type":"capabilities"}"#.utf8)
        else { fail("Unexpected helper handshake or capability update") }
    }
    func run(_ input: DesktopInput) async {
        ui = input
        do {
            mark("checkMeter")
            try checkMeter()
            mark("checkDSHInput")
            try checkDSHInput()
            mark("checkWindowTarget")
            try checkWindowTarget()
            mark("checkShortcuts")
            try checkShortcuts()
            mark("checkCapabilities")
            try Self.checkCapabilities()
            mark("open")
            input.open()
            try await act("""
            window.q = s => document.querySelector(s)
            window.area = q('textarea')
            window.set = text => { area.value = text; area.dispatchEvent(new Event('input',{bubbles:true})); area.focus() }
            window.click = name => q(`[data-voice-action="${name}"],[data-action="${name}"]`).click()
            window.key = (type,opts,target = area) => target.dispatchEvent(new KeyboardEvent(type, {key:'Enter',bubbles:true,cancelable:true,...opts}))
            window.enter = (opts,target = area) => { key('keydown',opts,target); key('keyup',opts,target) }
            window.esc = (opts = {}, target = area) => target.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',code:'Escape',bubbles:true,cancelable:true,...opts}))
            window.typeText = text => { area.focus(); document.execCommand('insertText', false, text) }
            window.dictate = () => area.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyD',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}))
            """)
            try await expect("q('[data-action=insert]').disabled && q('[data-voice-action=start]')")
            try await expect("document.activeElement === area && innerHeight === 50")
            try await expect("document.documentElement.lang === 'zh'")
            try await expectTitle("DSH 桌面输入")
            try await act("set('保留草稿')")
            input.signal("locale", "en")
            try await expect("document.documentElement.lang === 'en' && area.placeholder === 'Type or paste text' && q('[data-voice-action=start]').getAttribute('aria-label') === 'Start dictation' && area.value === '保留草稿'")
            try await expectTitle("DSH Desktop Input")
            input.signal("locale", "ja")
            try await expect("document.documentElement.lang === 'ja' && q('[data-voice-action=start]').getAttribute('aria-label') === '音声入力を開始'")
            try await expectTitle("DSH デスクトップ入力")
            input.signal("locale", "it")
            try await expect("document.documentElement.lang === 'en'")
            try await expectTitle("DSH Desktop Input")
            try await act("window.systemLanguages = ['fr-FR', 'en-US']")
            input.signal("locale", NSNull())
            try await expect("document.documentElement.lang === 'fr'")
            try await expectTitle("Saisie de bureau DSH")
            input.signal("locale", "zh")
            try await expect("document.documentElement.lang === 'zh'")
            try await expectTitle("DSH 桌面输入")
            try await act("set('')")
            try await snapshot("idle")
            try await act("set('Test'); enter({shiftKey:true}); enter({repeat:true}); enter({isComposing:true})")
            guard delivered.isEmpty else { fail("IME, Shift or repeat committed") }
            try await act("set(''); dictate()")
            try await expect("document.querySelectorAll('.wave line').length === 80")
            try await expect("innerHeight === 50 && q('.wave').getBoundingClientRect().width >= innerWidth - 150 && !q('.elapsed') && q('.editor').getBoundingClientRect().height <= 1")
            try await expect("q('.wave line:last-child').getAttribute('y1')==='19'")
            try await snapshot("quiet")
            let clock = ContinuousClock.now
            for i in 0..<(output == nil ? 3 : 80) {
                // Reduced motion can sample just the first level of the 150 ms smoke test.
                // Start above the noise floor. Keep the full envelope for snapshots.
                let level = output == nil ? 0.09 : [0.007, 0.041, 0.09, 0.048, 0.065, 0.12, 0.18, 0.14, 0.07, 0.01, 0.002][i % 11]
                    * [0.04, 0.37, 1.1, 0.12, 0, 0.45, 0.71, 0.96, 0.16, 0.52][i / 8]
                input.signal("level", ["token": token, "level": level])
                try await Task.sleep(until: clock.advanced(by: .milliseconds(50 * (i + 1))), clock: .continuous)
                try await frame(String(format: "meter-%02d", i))
            }
            try await expect("[...document.querySelectorAll('.wave line')].some(bar=>Number(bar.getAttribute('y1')) < 19)")
            try await snapshot("recording")
            try await act("enter({})")
            try await expect("q('[data-voice-activity=transcribing]') && innerHeight === 50")
            try await expect("!document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,repeat:true}))")
            try await snapshot("transcribing")
            try await recognize()
            try await expect("area.value === '打开 D S H 的 A P I。' && q('[data-voice-action=refine]') && document.activeElement === area && innerHeight === 50")
            try await snapshot("transcript")
            try await act("click('refine')")
            try await expect("area.value === '打开 DSH 的 API。' && q('[data-voice-edit]')")
            try await snapshot("review")
            try await act("click('undo')")
            try await expect("area.value === '打开 D S H 的 A P I。'")
            try await act("click('redo'); click('done')")
            try await expect("area.value === '打开 DSH 的 API。'")
            let firstGeneration = input.generation
            try await act("enter({})")
            try await expect("area.value === '' && document.activeElement === area && innerHeight === 50")
            input.open()
            guard await input.commit("duplicate", generation: firstGeneration) == nil, delivered == ["打开 DSH 的 API。"] else { fail("Duplicate delivery") }
            try await act("set('下一句。')")
            try await expect("!q('[data-action=insert]').disabled && q('.destination').textContent === 'TextEdit'")
            try await act("key('keydown',{}); key('keydown',{repeat:true})")
            guard delivered.count == 1 else { fail("Released focus before Return keyup") }
            try await act("key('keyup',{}); enter({})")
            try await expect("area.value === ''")
            guard delivered == ["打开 DSH 的 API。", "下一句。"] else { fail("Lost or duplicated text") }
            input.open()
            insertionError = .changed
            try await act("set('留稿')")
            try await act("enter({})")
            try await expect("area.value === '留稿' && q('[data-problem=changed]') && q('[data-action=insert]').disabled")
            insertionError = nil
            input.open()
            try await expect("area.value === '留稿' && !q('[data-action=insert]').disabled")
            try await act("set('📝 请打开 D S H 的 A P I 文档，再检查 U R L。'); area.setSelectionRange(3,area.value.indexOf('，'))")
            try await expect("q('[data-voice-action=selection]')")
            try await act("click('selection')")
            try await expect("area.value === '📝 请打开 DSH 的 API 文档，再检查 U R L。' && q('[data-voice-edit]')")
            try await expect("document.querySelectorAll('[data-voice-edit]').length === 2")
            try await snapshot("edits")
            try await act("q('[data-voice-edit]').click()")
            try await expect("area.value === '📝 请打开 D S H 的 API 文档，再检查 U R L。'")
            try await snapshot("undo")
            try await act("q('[data-voice-edit]').click()")
            try await expect("area.value === '📝 请打开 DSH 的 API 文档，再检查 U R L。'")
            try await act("click('done'); set('First line\\n'.repeat(30))")
            try await expect("window.innerHeight >= 400 && area.scrollHeight > area.clientHeight")
            guard input.panel.frame.height >= 400 else { fail("Long draft layout") }
            try await act("set('短句')")
            try await expect("innerHeight === 50 && area.scrollHeight === area.clientHeight")
            // Measure the last character that fits before the selection controls narrow the editor.
            try await act("""
            const height = area.clientHeight
            area.value = '测'
            while (area.scrollHeight <= height && area.value.length < 200) area.value += '测'
            if (area.scrollHeight <= height) throw Error('Could not measure the first line break')
            set(area.value.slice(0, -1))
            """)
            try await expect("innerHeight === 50")
            try await act("area.select()")
            try await expect("q('[data-voice-action=selection]') && innerHeight >= 102 && area.scrollHeight === area.clientHeight")
            try await act("set('前D S H后'); area.setSelectionRange(1,6)")
            try await expect("q('[data-voice-action=selection]')")
            try await act("click('selection')")
            try await expect("area.value === '前DSH后' && q('[data-voice-edit]')")
            try await act("click('done'); set('测'.repeat(55) + '\\n第二行')")
            // Wait for the native resize triggered by the two-line draft before taking a baseline.
            try await expect("area.value.includes('\\n') && area.clientHeight >= 52 && innerHeight === q('main').offsetHeight")
            try await act("window.beforeRecord = { width: area.clientWidth, scrollHeight: area.scrollHeight, height: innerHeight, left: area.getBoundingClientRect().left, top: area.getBoundingClientRect().top }")
            try await act("click('start')")
            try await expect("q('.wave') && area.clientWidth === beforeRecord.width && area.scrollHeight === beforeRecord.scrollHeight && innerHeight === beforeRecord.height && area.getBoundingClientRect().left === beforeRecord.left && area.getBoundingClientRect().top === beforeRecord.top && !q('.elapsed')")
            try await snapshot("recording-draft")
            try await act("click('cancel')")
            try await expect("document.activeElement === area && area.clientWidth === beforeRecord.width && innerHeight === beforeRecord.height")
            try await act("set('已有短句')")
            try await expect("innerHeight === 50")
            try await act("click('start')")
            try await expect("q('.wave') && innerHeight === 102 && area.getBoundingClientRect().height >= 36")
            try await act("click('cancel')")
            try await expect("innerHeight === 50 && area.value === '已有短句'")
            try await act("set('')")
            denied = true
            try await act("click('start')")
            try await expect("document.body.innerText.includes('请允许使用麦克风') && innerHeight === 50")
            denied = false
            try await act("click('retry')")
            try await expect("q('.wave')")
            input.signal("interrupted", ["token": token])
            try await expect("document.body.innerText.includes('录音中断')")
            try await act("click('cancel')")
            automatic = true
            delayPolish = true
            try await act("click('start')")
            try await expect("q('.wave')")
            try await act("click('stop')")
            try await expect("q('[data-voice-activity=transcribing]')")
            try await recognize()
            try await expect("q('[data-voice-action=keep]') && innerHeight === 50")
            try await snapshot("refining")
            try await act("click('keep')")
            delayed?(["status":"polished", "text":"late"], nil)
            try await expect("area.value === '打开 D S H 的 A P I。'")
            delayPolish = false
            try await act("set(''); click('start')")
            try await expect("q('.wave')")
            try await act("click('stop')")
            try await expect("q('[data-voice-activity=transcribing]')")
            try await act("set('保留手改')")
            try await recognize()
            try await expect("area.value === '保留手改' && q('[data-voice-action=insert]')")
            try await snapshot("conflict")
            try await act("click('cancel'); set('保留草稿')")
            try await act("click('start')")
            try await expect("q('.wave')")
            input.signal("blur")
            try await expect("!q('.wave') && q('[data-voice-action=start]')")
            input.panel.close()
            input.open()
            try await expect("area.value === '保留草稿' && !q('[data-action=insert]').disabled")
            for problem in [DeliveryProblem.permission, .unsupported, .protected, .manual] {
                captureError = problem
                input.open()
                try await expect("q('[data-problem=\(problem.rawValue)]') && q('[data-action=insert]').disabled")
                try await act("enter({})")
                try await expect("area.value === '保留草稿'")
            }
            captureError = nil
            insertionError = .uncertain
            input.open()
            try await expect("!q('[data-action=insert]').disabled")
            try await act("enter({})")
            try await expect("q('[data-problem=uncertain]') && area.value === '保留草稿'")
            // The fixture PID never owns the foreground. A warning after focus
            // returns elsewhere must survive until the next explicit opening.
            route = .refocus
            input.open()
            try await expect("!q('[data-action=insert]').disabled")
            try await act("enter({})")
            try await expect("!area.readOnly")
            input.open()
            try await expect("q('[data-problem=uncertain]') && area.value === '保留草稿' && q('[data-action=insert]').disabled")
            input.open()
            try await expect("!q('[data-action=insert]').disabled")
            // Auto-dictation on open: starts on an empty ready panel, skips kept drafts,
            // unready speech providers, protected targets, and when disabled.
            insertionError = nil
            route = .inPlace
            captureError = nil
            catalogReady = true
            input.panel.close()
            try await act("set('')")
            input.signal("autoDictate", true)
            try await Task.sleep(for: .milliseconds(30))
            input.open()
            try await expect("q('.wave') && innerHeight === 50")
            try await act("click('cancel')")
            try await expect("!q('.wave') && document.activeElement === area")
            try await act("set('保留草稿')")
            input.panel.close()
            input.open()
            try await Task.sleep(for: .milliseconds(80))
            try await expect("!q('.wave') && area.value === '保留草稿' && q('[data-voice-action=start]')")
            try await act("set('')")
            catalogReady = false
            input.panel.close()
            input.open()
            try await Task.sleep(for: .milliseconds(80))
            try await expect("!q('.wave') && !q('[data-voice-activity]') && document.activeElement === area")
            catalogReady = true
            captureError = .protected
            input.panel.close()
            input.open()
            try await Task.sleep(for: .milliseconds(80))
            try await expect("!q('.wave') && q('[data-problem=protected]')")
            captureError = nil
            input.signal("autoDictate", false)
            try await Task.sleep(for: .milliseconds(30))
            input.panel.close()
            input.open()
            try await Task.sleep(for: .milliseconds(80))
            try await expect("!q('.wave') && q('[data-voice-action=start]')")
            guard delivered.count == 2 else { fail("Unexpected prior deliveries: \(delivered)") }
            // Dictation key: beeps without opening on unfocused/protected target; when focused,
            // records regardless of autoDictate, stops into draft, appends another segment, commits on Enter.
            delivered.removeAll()
            automatic = false
            input.hide()
            try await act("set('')")
            let beforeBeeps = input.beeps
            let beforeGen = input.generation
            captureError = .unsupported
            input.trigger(.dictation)
            guard input.generation == beforeGen, input.beeps == beforeBeeps + 1 else {
                fail("Dictation opened unfocused (gen \(beforeGen)->\(input.generation), beeps \(beforeBeeps)->\(input.beeps))")
            }
            captureError = .protected
            input.trigger(.dictation)
            guard input.generation == beforeGen, input.beeps == beforeBeeps + 2 else {
                fail("Dictation opened protected (gen \(beforeGen)->\(input.generation), beeps \(beforeBeeps)->\(input.beeps))")
            }
            captureError = nil
            input.trigger(.dictation)
            try await expect("q('.wave') && innerHeight === 50")
            input.trigger(.dictation)
            try await expect("q('[data-voice-activity=transcribing]')")
            try await recognize()
            try await expect("area.value === '打开 D S H 的 A P I。' && !q('.wave')")
            input.trigger(.dictation)
            try await expect("q('.wave')")
            input.trigger(.dictation)
            try await expect("q('[data-voice-activity=transcribing]')")
            try await recognize()
            try await expect("area.value === '打开 D S H 的 A P I。打开 D S H 的 A P I。' && !q('.wave')")
            try await act("enter({})")
            try await expect("area.value === ''")
            guard delivered == ["打开 D S H 的 A P I。打开 D S H 的 A P I。"] else { fail("Dictation multi-segment commit failed: \(delivered)") }
            // Toggle key with autoDictate = false: opens unfocused with problem, closes when empty,
            // beeps on unfocused non-empty draft, commits typed draft when focused.
            delivered.removeAll()
            captureError = .unsupported
            input.trigger(.toggle)
            try await expect("q('[data-problem=unsupported]')")
            let toggleGen1 = input.generation
            input.trigger(.toggle)
            try await Task.sleep(for: .milliseconds(80))
            // Second toggle on empty unfocused panel closes it cleanly so next toggle increments generation.
            input.trigger(.toggle)
            try await expect("q('[data-problem=unsupported]')")
            guard input.generation == toggleGen1 + 1 else { fail("Toggle did not close empty unfocused panel") }
            try await act("set('保留未聚焦')")
            let beepUnfocused = input.beeps
            input.trigger(.toggle)
            try await Task.sleep(for: .milliseconds(80))
            guard input.beeps == beepUnfocused + 1 else { fail("Toggle did not beep on unfocused non-empty draft") }
            try await expect("area.value === '保留未聚焦'")
            captureError = nil
            input.hide()
            try await act("set('直接上屏')")
            input.trigger(.toggle)
            try await expect("!q('[data-action=insert]').disabled && !q('.wave')")
            input.trigger(.toggle)
            try await expectDelivered(["直接上屏"])
            try await expect("area.value === ''")
            // Toggle key with autoDictate = true and automatic refinement: records, stops and auto-commits refined text.
            delivered.removeAll()
            automatic = true
            input.signal("autoDictate", true)
            try await Task.sleep(for: .milliseconds(30))
            input.trigger(.toggle)
            try await expect("q('.wave') && innerHeight === 50")
            input.trigger(.toggle)
            try await expect("q('[data-voice-activity=transcribing]')")
            try await recognize()
            try await expectDelivered(["打开 DSH 的 API。"])
            try await expect("area.value === '' && !q('[data-voice-activity]')")
            // Cross-key handoff: toggle arms auto-close while transcribing; dictation disarms it so panel stays open.
            delivered.removeAll()
            automatic = false
            input.trigger(.toggle)
            try await expect("q('.wave')")
            input.trigger(.toggle)
            try await expect("q('[data-voice-activity=transcribing]')")
            input.trigger(.dictation)
            try await Task.sleep(for: .milliseconds(30))
            try await recognize()
            try await expect("area.value === '打开 D S H 的 A P I。'")
            try await Task.sleep(for: .milliseconds(80))
            guard delivered.isEmpty else { fail("Dictation did not disarm toggle auto-close") }
            input.hide()
            // Escape clears non-empty drafts as one undoable WebKit delete edit before closing on empty.
            input.signal("autoDictate", false)
            try await Task.sleep(for: .milliseconds(30))
            try await act("set('')")
            input.open()
            guard input.active else { fail("Panel did not open for Escape tests") }
            try await act("typeText('第一行\\n'); typeText('第二行')")
            try await expect("area.value === '第一行\\n第二行' && innerHeight > 50 && !q('[data-action=insert]').disabled")
            try await act("esc({ isComposing: true }); esc({ altKey: true }); esc({ metaKey: true })")
            guard input.active else { fail("Guarded Escape closed panel") }
            try await expect("area.value === '第一行\\n第二行'")
            try await act("esc()")
            guard input.active else { fail("First Escape on non-empty draft closed panel") }
            try await expect("area.value === '' && innerHeight === 50 && q('[data-action=insert]').disabled && document.activeElement === area")
            try await act("esc({ repeat: true })")
            guard input.active else { fail("Repeated Escape closed panel right after clear") }
            try await editShortcut("z")
            try await expect("area.value === '第一行\\n第二行' && innerHeight > 50 && !q('[data-action=insert]').disabled")
            try await editShortcut("z", shift: true)
            try await expect("area.value === '' && innerHeight === 50")
            try await editShortcut("z")
            try await expect("area.value === '第一行\\n第二行' && innerHeight > 50")
            try await act("area.blur(); esc({}, document.body)")
            guard input.active else { fail("Escape from blurred document body closed panel") }
            try await expect("area.value === '' && document.activeElement === area")
            try await act("esc()")
            guard !input.active else { fail("Escape on empty draft did not close panel") }
            input.open()
            try await act("typeText('  \\n')")
            try await expect("area.value === '  \\n'")
            try await act("esc()")
            guard input.active else { fail("Escape on whitespace draft closed panel") }
            try await expect("area.value === ''")
            try await editShortcut("z")
            try await expect("area.value === '  \\n'")
            try await act("esc()")
            guard input.active else { fail("Second clear on whitespace draft closed panel") }
            try await act("esc()")
            guard !input.active else { fail("Escape on empty draft after whitespace clear did not close panel") }
            input.open()
            try await act("typeText('打开 D S H 的 A P I。')")
            try await expect("q('[data-voice-action=glossary]')?.getAttribute('aria-label')?.endsWith('· 2')")
            try await act("q('[data-voice-action=glossary]').click()")
            try await expect("area.value === '打开 DSH 的 API。' && q('[data-voice-review]')")
            try await act("esc()")
            guard input.active else { fail("Escape exiting review closed panel") }
            try await expect("!q('[data-voice-review]') && area.value === '打开 DSH 的 API。'")
            try await act("esc()")
            guard input.active else { fail("Escape clearing reviewed draft closed panel") }
            try await expect("area.value === '' && !q('[data-voice-action=compare]')")
            try await editShortcut("z")
            try await expect("area.value === '打开 DSH 的 API。'")
            try await act("esc()")
            guard input.active else { fail("Escape clearing restored draft closed panel") }
            try await act("esc()")
            guard !input.active else { fail("Final Escape on empty draft did not close panel") }
            // Opening by mouse applies preselected casing immediately inside the shared overlay.
            delivered.removeAll()
            input.open()
            try await act("set('jujutsu')")
            try await expect("q('[data-voice-action=glossary]')?.getAttribute('aria-label')?.endsWith('· 1')")
            try await act("q('[data-voice-action=glossary]').dispatchEvent(new MouseEvent('click', {bubbles:true,cancelable:true,detail:1}))")
            try await expect("area.value === 'Jujutsu' && q('[data-voice-review] [data-voice-edit][aria-pressed=true]')")
            try await snapshot("term-single")
            try await act("q('[data-voice-review] [data-voice-edit]').click()")
            try await expect("area.value === 'jujutsu' && q('[data-voice-review] [data-voice-edit][aria-pressed=false]')")
            try await act("q('[data-voice-action=done]').click()")
            try await expect("!q('[data-voice-review]') && area.value === 'jujutsu'")
            // Optional aliases stay untouched until toggled in place; the batch is one WebKit edit.
            try await act("set('介绍米奥林和五亿全书。')")
            try await expect("q('[data-voice-action=glossary]')?.getAttribute('aria-label')?.endsWith('· 2')")
            try await act("q('[data-voice-action=glossary]').click()")
            try await expect("document.querySelectorAll('[data-voice-review] [data-voice-edit][aria-pressed=false]').length === 2 && area.value === '介绍米奥林和五亿全书。'")
            try await act("q('[data-voice-review] [data-voice-edit]').focus()")
            try await act("enter({}, document.activeElement)")
            guard input.active && delivered.isEmpty else { fail("Enter on a term sent a draft to the destination") }
            try await expect("area.value === '介绍Miorin和五亿全书。'")
            try await snapshot("terms")
            try await act("q('[data-voice-review] [data-voice-edit][aria-pressed=false]').click()")
            try await expect("area.value === '介绍Miorin和5e全书。'")
            try await act("esc({}, document.activeElement)")
            try await expect("!q('[data-voice-review]') && area.value === '介绍Miorin和5e全书。'")
            try await act("set('段落\\n'.repeat(36) + 'jujutsu')")
            try await expect("q('[data-voice-action=glossary]')?.getAttribute('aria-label')?.endsWith('· 1')")
            try await act("q('[data-voice-action=glossary]').click()")
            try await expect("q('[data-voice-review]') && area.value.endsWith('Jujutsu')")
            try await act("esc({},document.activeElement)")
            try await expect("!q('[data-voice-review]') && document.activeElement === area && area.value.endsWith('Jujutsu') && area.clientHeight >= 300")
            input.hide()
            // Hidden controls: explained until insertion is allowed, blocks line breaks, then clears the posted draft
            // without a notice while Command+Z still restores it.
            func configure(_ enabled: Bool) { input.pipe.receive(Data("{\"event\":\"compatInsert\",\"value\":\(enabled)}".utf8)) }
            delivered.removeAll()
            hidden = true
            try await act("set('')")
            input.trigger(.toggle)
            try await expect("q('[data-problem=hidden]')")
            try await snapshot("hidden")
            input.hide()
            configure(true)
            input.trigger(.toggle)
            try await expect("!q('[data-problem]') && q('.destination').textContent === 'Canvas With a Long App Name · 未确认输入框'")
            try await act("set('第一行\\n第二行')")
            try await expect("q('[data-notice=multiline]') && q('[data-action=insert]').disabled")
            let beepMultiline = input.beeps
            input.trigger(.toggle)
            try await Task.sleep(for: .milliseconds(80))
            guard input.beeps == beepMultiline + 1, input.active, delivered.isEmpty else { fail("Multiline draft left the panel") }
            try await act("set('在吗')")
            try await expect("!q('[data-notice]') && !q('[data-action=insert]').disabled")
            // The long app name is cut, never the note after it.
            try await expect("q('.destination bdi').scrollWidth > q('.destination bdi').clientWidth && q('.destination span').getBoundingClientRect().right <= q('.destination').getBoundingClientRect().right")
            try await snapshot("unconfirmed")
            input.trigger(.toggle)
            try await expectDelivered(["在吗"])
            try await expect("area.value === '' && !area.readOnly && !q('.note')")
            guard !input.active else { fail("Window-only insertion kept the panel open") }
            input.trigger(.toggle)
            try await expect("area.value === '' && !q('.note') && q('main').className === 'compact' && innerHeight === 50")
            try await snapshot("unconfirmed-posted")
            try await editShortcut("z")
            try await expect("area.value === '在吗' && !q('.note') && !q('[data-action=insert]').disabled")
            try await act("enter({})")
            try await expectDelivered(["在吗", "在吗"])
            try await expect("area.value === '' && !area.readOnly")
            delivered.removeAll()
            input.trigger(.dictation)
            try await expect("q('.wave')")
            input.trigger(.dictation)
            try await expect("q('[data-voice-activity=transcribing]')")
            try await recognize()
            try await expect("area.value === '打开 D S H 的 A P I。' && !q('.note')")
            input.trigger(.toggle)
            try await expectDelivered(["打开 D S H 的 A P I。"])
            try await expect("area.value === '' && !area.readOnly && !q('.note')")
            postProcess = ["smartOmitPeriod": true, "sentenceSeparator": "newline"]
            transcriptOverride = "第一句。第二句。"
            input.trigger(.dictation)
            try await expect("q('.wave')")
            input.trigger(.dictation)
            try await expect("q('[data-voice-activity=transcribing]')")
            try await recognize()
            try await expect("area.value === '第一句。第二句。' && !q('.note')")
            input.trigger(.toggle)
            try await expectDelivered(["打开 D S H 的 A P I。", "第一句。第二句。"])
            try await expect("area.value === '' && !area.readOnly && !q('.note')")
            postProcess = NSNull()
            // Turning the setting off withdraws an open target. Other apps then insert as before.
            try await act("set('撤回')")
            input.trigger(.toggle)
            try await expect("!q('[data-action=insert]').disabled")
            configure(false)
            try await expect("q('[data-problem=hidden]') && q('[data-action=insert]').disabled")
            input.hide()
            hidden = false
            try await act("set('普通应用')")
            input.trigger(.toggle)
            try await expect("!q('[data-action=insert]').disabled && q('.destination').textContent === 'TextEdit'")
            delivered.removeAll()
            input.trigger(.toggle)
            try await expectDelivered(["普通应用"])
            try await expect("area.value === ''")
            guard !["com.apple.Terminal", "com.github.wez.wezterm", "dev.herdr.app", "com.microsoft.rdc.macos"].contains(where: Destination.allowed),
                  ["com.apple.TextEdit", "com.tencent.xinWeChat"].allSatisfy(Destination.allowed) else { fail("Target safety") }
            print("PASS")
            exit(0)
        } catch { fail("Editor self-test: \(error)") }
    }
}
