import AppKit
import AVFoundation
import WebKit

// Only the command-line self-test uses this fixture. It cannot reach the Host,
// microphone, clipboard or a model. Render and drive the production WebKit view.
@MainActor final class Exercise {
    let setup = "window.inputLocale='zh';window.addEventListener('error',e=>window.lastError=e.message)"
    private var token = 0
    private let transcript = "打开 D S H 的 A P I。"
    private var automatic = false
    private var denied = false
    private var delayPolish = false
    private var delayed: HostPipe.Reply?
    private var pending: HostPipe.Reply?
    private let output = ProcessInfo.processInfo.environment["DSH_INPUT_TEST_OUTPUT"]
    private weak var ui: DesktopInput?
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
            "providers": [["id": "sample", "location": "host-local", "preparation": ["phase": "ready"]]],
            "maxDurationSeconds": 120, "maxAudioBytes": 4194304]], nil)
        case "start":
            token = data["token"] as! Int
            if denied { reply(nil, "permission") } else { reply(true, nil) }
        case "stop": reply(Data(repeating: 0, count: 64).base64EncodedString(), nil)
        case "menu": reply("merge", nil)
        case "plan": reply(["revision": 1, "model": "spaced-acronyms", "automatic": automatic], nil)
        case "transcribe": pending = reply
        case "polish":
            let text = data["text"] as! String
            guard text == transcript || text == "D S H" else { fail("Unexpected context sent to refinement") }
            if delayPolish { delayed = reply; return }
            reply(["status": "polished", "text": text.replacingOccurrences(of: "D S H", with: "DSH").replacingOccurrences(of: "A P I", with: "API")], nil)
        default: fail("Unexpected test operation")
        }
    }
    private func recognize() {
        guard let pending else { fail("No recognition request") }
        self.pending = nil
        pending(["ok": true, "value": ["text": transcript]], nil)
    }
    private func js(_ code: String) async throws -> Any? { try await ui!.web.evaluateJavaScript(code) }
    private func expect(_ condition: String) async throws {
        for _ in 0..<80 {
            if try await js("Boolean(\(condition))") as? Bool == true { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        let diagnostics = try await js("JSON.stringify([area.value,document.body.innerText,window.lastError,Array.from(document.querySelectorAll('button'), b=>b.dataset.voiceAction)])")
        fail("Editor condition failed: \(condition) in \(diagnostics as? String ?? "unknown")")
    }
    private func act(_ code: String) async throws {
        _ = try await js("{\(code)}; void 0")
        try await Task.sleep(for: .milliseconds(35))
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
    func run(_ input: DesktopInput) async {
        ui = input
        do {
            try checkMeter()
            input.open()
            try await act("""
            window.q = s => document.querySelector(s)
            window.area = q('textarea')
            window.set = text => { area.value = text; area.dispatchEvent(new Event('input',{bubbles:true})); area.focus() }
            window.click = name => q(`[data-voice-action="${name}"],[data-action="${name}"]`).click()
            window.enter = opts => area.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,cancelable:true,...opts}))
            window.dictate = () => area.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyD',metaKey:true,shiftKey:true,bubbles:true,cancelable:true}))
            """)
            try await expect("q('[data-action=insert]').disabled && q('[data-voice-action=start]')")
            try await expect("document.activeElement === area && innerHeight === 50")
            try await snapshot("idle")
            try await act("set('Test'); enter({shiftKey:true}); enter({repeat:true}); enter({isComposing:true})")
            guard input.destination != nil else { fail("IME, Shift or repeat committed") }
            try await act("set(''); dictate()")
            try await expect("document.querySelectorAll('.wave line').length === 80")
            try await expect("innerHeight === 102 && q('.wave').getBoundingClientRect().width >= innerWidth - 150")
            try await expect("q('.wave line:last-child').getAttribute('y1')==='19'")
            try await snapshot("quiet")
            let clock = ContinuousClock.now
            for i in 0..<(output == nil ? 3 : 80) {
                // Meter samples only. No audio is generated or played.
                let level = [0.007, 0.041, 0.09, 0.048, 0.065, 0.12, 0.18, 0.14, 0.07, 0.01, 0.002][i % 11]
                    * [0.04, 0.37, 1.1, 0.12, 0, 0.45, 0.71, 0.96, 0.16, 0.52][i / 8]
                input.signal("level", ["token": token, "level": level])
                try await Task.sleep(until: clock.advanced(by: .milliseconds(50 * (i + 1))), clock: .continuous)
                try await frame(String(format: "meter-%02d", i))
            }
            try await expect("[...document.querySelectorAll('.wave line')].some(bar=>Number(bar.getAttribute('y1')) < 19)")
            try await snapshot("recording")
            try await act("enter({})")
            try await expect("q('[data-voice-activity=transcribing]')")
            try await expect("!document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,repeat:true}))")
            try await snapshot("transcribing")
            recognize()
            try await expect("area.value === '打开 D S H 的 A P I。' && q('[data-voice-action=refine]')")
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
            input.commit("duplicate", generation: firstGeneration)
            guard input.receiver.string == "打开 DSH 的 API。", input.destination != nil else { fail("Old confirmation consumed a new target") }
            try await act("set('下一句。')")
            try await expect("!q('[data-action=insert]').disabled && !q('[data-action=bind]')")
            try await act("enter({}); enter({})")
            try await expect("area.value === '' && document.activeElement === area")
            guard input.receiver.string == "打开 DSH 的 API。下一句。", input.destination != nil else { fail("Continuous input duplicated or lost text") }
            try await act("set('留稿')")
            let original = input.receiver.selectedRange()
            let beforeMove = input.generation
            input.receiver.setSelectedRange(NSRange(location: 0, length: 0))
            input.receiver.setSelectedRange(original)
            guard !input.commit("stale", generation: beforeMove) else { fail("Accepted stale insertion") }
            try await expect("area.value === '留稿'")
            input.receiver.string = "前🌱原文后"
            input.receiver.setSelectedRange(NSRange(location: 3, length: 2))
            try await expect("!q('[data-action=bind]') && q('[data-action=insert]').dataset.generation === '\(input.generation)'")
            guard input.textView(input.receiver, doCommandBy: #selector(NSResponder.insertNewline(_:))) else { fail("Return in receiver") }
            try await expect("area.value === ''")
            guard input.receiver.string == "前🌱留稿后" else { fail("Wrong insertion") }
            input.receiver.setSelectedRange(NSRange(location: 3, length: 0))
            try await act("set('中间')")
            try await act("enter({})")
            guard input.receiver.string == "前🌱中间留稿后" else { fail("Did not follow the caret") }
            try await act("set('📝 请打开 D S H 的 A P I 文档，再检查 U R L。'); area.setSelectionRange(3,area.value.indexOf('，'))")
            try await expect("q('[data-voice-action=selection]')")
            try await act("click('more')")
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
            guard input.panel.frame.height >= 400, !input.panel.frame.intersects(input.target.frame) else { fail("Long draft layout") }
            try await act("set('短句')")
            try await expect("innerHeight === 50 && area.scrollHeight === area.clientHeight")
            try await act("set('测'.repeat(Math.floor(area.clientWidth/14) - 1))")
            try await expect("innerHeight === 50")
            try await act("area.select()")
            try await expect("q('[data-voice-action=selection]') && innerHeight >= 102 && area.scrollHeight === area.clientHeight")
            try await act("set('前D S H后'); area.setSelectionRange(1,6)")
            try await expect("q('[data-voice-action=selection]')")
            try await act("click('selection')")
            try await expect("area.value === '前DSH后' && q('[data-voice-edit]')")
            try await act("click('done'); set('')")
            denied = true
            try await act("click('start')")
            try await expect("document.body.innerText.includes('请允许使用麦克风')")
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
            recognize()
            try await expect("q('[data-voice-action=keep]')")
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
            recognize()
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
            input.receiver.setSelectedRange(NSRange(location: 0, length: 0))
            // The hidden test panel was never ordered back on screen, so a second
            // NSWindow.close() can skip its delegate. Exercise the delegate directly.
            input.windowWillClose(Notification(name: NSWindow.willCloseNotification, object: input.panel))
            input.open()
            try await expect("area.value === '保留草稿' && !q('[data-action=insert]').disabled")
            input.receiver.setSelectedRange(NSRange(location: 0, length: 1))
            input.windowWillClose(Notification(name: NSWindow.willCloseNotification, object: input.panel))
            input.open()
            try await expect("!q('[data-action=bind]') && !q('[data-action=insert]').disabled")
            guard input.destination == NSRange(location: 1, length: 0) else { fail("Reopened with destructive selection") }
            print("PASS")
            exit(0)
        } catch { fail("Editor self-test: \(error)") }
    }
}
