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
            input.receiver.string = "前🌱原文后"
            input.receiver.setSelectedRange(NSRange(location: 3, length: 2))
            input.open()
            try await act("""
            window.q = s => document.querySelector(s)
            window.area = q('textarea')
            window.set = text => { area.value = text; area.dispatchEvent(new Event('input',{bubbles:true})); area.focus() }
            window.click = name => q(`[data-voice-action="${name}"],[data-action="${name}"]`).click()
            window.enter = opts => area.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true,cancelable:true,...opts}))
            """)
            try await expect("q('[data-action=insert]').disabled && q('[data-voice-action=start]')")
            try await snapshot("idle")
            try await act("set('Test'); enter({shiftKey:true}); enter({repeat:true}); enter({isComposing:true})")
            guard input.destination != nil else { fail("IME, Shift or repeat committed") }
            try await act("set(''); click('start')")
            try await expect("document.querySelectorAll('.wave line').length === 80")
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
            try await act("click('stop')")
            try await expect("q('[data-voice-activity=transcribing]')")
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
            try await act("enter({})")
            input.commit("duplicate", generation: 1)
            guard input.receiver.string == "前🌱打开 DSH 的 API。后", input.destination == nil else { fail("Wrong insertion") }
            try await act("click('bind')")
            input.commit("stale", generation: 1)
            guard input.destination != nil, input.receiver.string == "前🌱打开 DSH 的 API。后" else { fail("Old confirmation consumed a new target") }
            let original = input.receiver.selectedRange()
            input.receiver.setSelectedRange(NSRange(location: 0, length: 0))
            input.receiver.setSelectedRange(original)
            try await expect("q('[data-action=insert]').disabled")
            guard input.destination == nil else { fail("Reused a stale selection") }
            try await act("click('bind'); set('📝 请打开 D S H 的 A P I 文档，再检查 U R L。'); area.setSelectionRange(3,area.value.indexOf('，'))")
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
            try await expect("area.value === '保留草稿' && q('[data-action=insert]').disabled")
            print("PASS")
            exit(0)
        } catch { fail("Editor self-test: \(error)") }
    }
}
