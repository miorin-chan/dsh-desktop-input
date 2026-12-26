import AppKit
import WebKit

@MainActor func prepare(_ window: NSWindow, content: WKWebView) {
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = true
    window.isMovableByWindowBackground = true
    window.isReleasedWhenClosed = false
    let root = NSView(frame: window.contentView!.bounds)
    window.contentView = root
    root.wantsLayer = true
    root.layer?.cornerRadius = 28
    root.layer?.cornerCurve = .continuous
    root.layer?.masksToBounds = true
    content.frame = root.bounds
    content.autoresizingMask = [.width, .height]
    root.addSubview(content)
}

struct Capabilities: Equatable {
    let accessibility: Bool
    let microphone: MicrophoneAccess
    let shortcuts: ShortcutAvailability

    func packet(since previous: Self?) -> [String: Any]? {
        guard self != previous else { return nil }
        let values: [String: Any] = ["accessibility": accessibility, "microphone": microphone.rawValue,
                                     "shortcuts": shortcuts.rawValue]
        if previous == nil {
            return ["type": "ready", "protocol": 1, "backend": "appkit", "capabilities": values]
        }
        return ["type": "capabilities", "capabilities": values]
    }
}

@MainActor final class HostPipe {
    typealias Reply = @MainActor (Any?, String?) -> Void
    var onEvent: (@MainActor (String, Any) -> Void)?
    private var pending: [Int: Reply] = [:]
    private var reported: Capabilities?
    private let output = DispatchQueue(label: "desktop-input.out")
    private func write(_ object: [String: Any]) {
        guard var data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]) else { return }
        data.append(10)
        let packet = data
        output.async { FileHandle.standardOutput.write(packet) }
    }
    func report(_ capabilities: Capabilities) {
        guard let packet = capabilities.packet(since: reported) else { return }
        reported = capabilities
        write(packet)
    }
    func request(id: Int, method: String, params: [String: Any], reply: @escaping Reply) {
        guard pending.count < 16, pending[id] == nil else { reply(nil, "unavailable"); return }
        pending[id] = reply
        write(["id": id, "method": method, "params": params])
    }
    func receive(_ data: Data) {
        guard let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        if let event = result["event"] as? String {
            onEvent?(event, result["value"] ?? NSNull())
            return
        }
        guard let id = result["id"] as? Int, let reply = pending.removeValue(forKey: id) else { return }
        reply(result["value"], result["error"] as? Bool == true ? "unavailable" : nil)
    }
    func cancel(_ id: Int) {
        guard let callback = pending.removeValue(forKey: id) else { return }
        write(["id": id, "method": "cancel"])
        callback(nil, "cancelled")
    }
    func clear() { for id in Array(pending.keys) { cancel(id) } }
    func watch() {
        DispatchQueue.global().async {
            while let line = readLine() {
                let packet = Data(line.utf8)
                DispatchQueue.main.async { self.receive(packet) }
            }
            Darwin._exit(0)
        }
    }
}
