import AVFoundation

enum MicError: String, Error {
    case permission, deviceMissing, unavailable, empty, cancelled, interrupted
}

enum MicrophoneAccess: String {
    case prompt, granted, denied, unavailable

    static func resolve(_ status: AVAuthorizationStatus, connected: @autoclosure () -> Bool) -> Self {
        switch status {
        case .notDetermined: .prompt
        case .authorized: connected() ? .granted : .unavailable
        case .denied: .denied
        case .restricted: .unavailable
        @unknown default: .unavailable
        }
    }
}

@MainActor final class Microphone {
    var onPermissionChange: (@MainActor () -> Void)?
    private static var hasUsageDescription: Bool {
        Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") != nil
    }
    static var access: MicrophoneAccess {
        guard hasUsageDescription else { return .unavailable }
        return .resolve(AVCaptureDevice.authorizationStatus(for: .audio),
                        connected: AVCaptureDevice.default(for: .audio)?.isConnected == true)
    }

    private var current: MicCapture?
    private var permission: CheckedContinuation<Bool, Never>?
    private var ready = false

    func start(duration: Double, allowed canRecord: @MainActor () -> Bool, level: @escaping @MainActor (Double) -> Void,
               interrupted: @escaping @MainActor () -> Void) async throws {
        guard !Task.isCancelled else { throw MicError.cancelled }
        guard current == nil else { throw MicError.unavailable }
        let capture = MicCapture(duration: duration)
        current = capture
        do {
            let allowed = await authorize(capture)
            guard current === capture, !Task.isCancelled else { throw MicError.cancelled }
            guard allowed else { throw MicError.permission }
            guard canRecord() else { throw MicError.cancelled }
            try await capture.open(level: { [weak self] source, rms in
                guard self?.current === source else { return }
                level(rms)
            }, interrupted: { [weak self] source in
                guard let self, current === source else { return }
                guard ready else { source.interruptedDuringStart = true; return }
                cancel()
                interrupted()
            })
            guard current === capture, !Task.isCancelled else { throw MicError.cancelled }
            guard !capture.interruptedDuringStart else { throw MicError.interrupted }
            ready = true
        } catch {
            guard current === capture else { throw MicError.cancelled }
            cancel()
            throw error
        }
    }

    private func authorize(_ capture: MicCapture) async -> Bool {
        // Never access a microphone from a build missing its usage string.
        guard Self.hasUsageDescription else { return false }
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: return true
        case .notDetermined:
            return await withCheckedContinuation { continuation in
                permission = continuation
                AVCaptureDevice.requestAccess(for: .audio) { @Sendable [weak self, weak capture] allowed in
                    Task { @MainActor in
                        self?.onPermissionChange?()
                        guard let self, let capture, self.current === capture else { return }
                        self.permission?.resume(returning: allowed)
                        self.permission = nil
                    }
                }
            }
        default: return false
        }
    }

    func stop() throws -> Data {
        guard let capture = current, ready else { cancel(); throw MicError.cancelled }
        current = nil
        ready = false
        return try capture.finish()
    }

    func cancel() {
        permission?.resume(returning: false)
        permission = nil
        current?.discard()
        current = nil
        ready = false
    }
}

// Session configuration, delegate calls, notifications and teardown share this serial queue.
// A new session cannot start until the previous session has released its device.
private final class MicCapture: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    @MainActor var interruptedDuringStart = false
    private static let queue = DispatchQueue(label: "dev.miorin.dsh-desktop-input.audio", qos: .userInitiated)
    private var session: AVCaptureSession?
    private var observers: [NSObjectProtocol] = []
    private var pcm: MicPCM
    private let duration: Double
    init(duration: Double) {
        self.duration = duration
        self.pcm = MicPCM(seconds: duration)
        super.init()
    }
    private var failed = false
    private var onLevel: (@MainActor (MicCapture, Double) -> Void)?
    private var onInterrupt: (@MainActor (MicCapture) -> Void)?

    @MainActor func open(level: @escaping @MainActor (MicCapture, Double) -> Void,
                         interrupted: @escaping @MainActor (MicCapture) -> Void) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            Self.queue.async {
                self.onLevel = level
                self.onInterrupt = interrupted
                do {
                    try self.configure()
                    continuation.resume()
                } catch {
                    self.close()
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    private func configure() throws {
        guard let device = AVCaptureDevice.default(for: .audio), device.isConnected else { throw MicError.deviceMissing }
        guard let input = try? AVCaptureDeviceInput(device: device) else { throw MicError.unavailable }
        let session = AVCaptureSession()
        guard session.canAddInput(input) else { throw MicError.unavailable }
        session.addInput(input)
        let output = AVCaptureAudioDataOutput()
        output.audioSettings = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: MicPCM.rate,
                                AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16,
                                AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsFloatKey: false,
                                AVLinearPCMIsNonInterleaved: false]
        guard session.canAddOutput(output) else { throw MicError.unavailable }
        session.addOutput(output)
        self.session = session
        output.setSampleBufferDelegate(self, queue: Self.queue)
        observe(AVCaptureDevice.wasDisconnectedNotification, device)
        observe(AVCaptureSession.runtimeErrorNotification, session)
        observe(AVCaptureSession.wasInterruptedNotification, session)
        observe(AVCaptureSession.didStopRunningNotification, session)
        session.startRunning()
        guard session.isRunning else { throw MicError.unavailable }
        // Stop even if the device stalls or the UI timer is delayed. Keep the capped result for stop().
        Self.queue.asyncAfter(deadline: .now() + duration) { [weak self] in self?.close() }
    }

    private func observe(_ name: Notification.Name, _ object: AnyObject) {
        observers.append(NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { [weak self] _ in
            Self.queue.async { [weak self] in self?.interrupt() }
        })
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard session != nil, !failed, !pcm.full, let onLevel else { return }
        do {
            try pcm.append(sampleBuffer) { rms in
                DispatchQueue.main.async { onLevel(self, rms) }
            }
            if pcm.full { Self.queue.async { self.close() } }
        } catch {
            failed = true
            Self.queue.async { self.interrupt() }
        }
    }

    private func interrupt() {
        guard session != nil, let onInterrupt else { return }
        failed = true
        pcm = MicPCM()
        close()
        DispatchQueue.main.async { onInterrupt(self) }
    }

    private func close() {
        guard let session else { return }
        self.session = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        for case let output as AVCaptureAudioDataOutput in session.outputs {
            output.setSampleBufferDelegate(nil, queue: nil)
        }
        session.stopRunning()
        onLevel = nil
        onInterrupt = nil
    }

    func discard() {
        Self.queue.async {
            self.pcm = MicPCM()
            self.close()
        }
    }

    func finish() throws -> Data {
        try Self.queue.sync {
            defer { discard() }
            guard !failed else { throw MicError.interrupted }
            return try pcm.wav()
        }
    }
}

struct MicPCM {
    static let rate = 16_000
    private let maxBytes: Int
    init(seconds: Double = 120) { maxBytes = Int(seconds * Double(Self.rate)) * 2 }
    private var samples = Data()
    private var sum = 0.0
    private var count = 0
    var full: Bool { samples.count == maxBytes }

    mutating func append(_ buffer: CMSampleBuffer, level: (Double) -> Void) throws {
        guard !full, buffer.numSamples > 0 else { return }
        guard let format = buffer.formatDescription?.audioStreamBasicDescription,
              format.mFormatID == kAudioFormatLinearPCM, format.mSampleRate == Double(Self.rate),
              format.mChannelsPerFrame == 1, format.mBitsPerChannel == 16, format.mBytesPerFrame == 2,
              format.mFormatFlags & (kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsBigEndian | kAudioFormatFlagIsFloat)
                == kAudioFormatFlagIsSignedInteger,
              let block = buffer.dataBuffer else { throw MicError.interrupted }
        let size = min(maxBytes - samples.count, buffer.numSamples * 2)
        var bytes = Data(count: size)
        let result = bytes.withUnsafeMutableBytes { raw in
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: size, destination: raw.baseAddress!)
        }
        guard result == noErr else { throw MicError.interrupted }
        samples.append(bytes)
        bytes.withUnsafeBytes { raw in
            for offset in stride(from: 0, to: size, by: 2) {
                let value = Double(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: Int16.self))) / 32768
                sum += value * value
                count += 1
                if count == Self.rate / 20 {
                    level((sum / Double(count)).squareRoot())
                    sum = 0
                    count = 0
                }
            }
        }
    }

    func wav() throws -> Data {
        guard !samples.isEmpty else { throw MicError.empty }
        var data = Data("RIFF".utf8)
        func write<T: FixedWidthInteger>(_ value: T) {
            withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
        }
        write(UInt32(36 + samples.count))
        data.append(contentsOf: "WAVEfmt ".utf8)
        write(UInt32(16))
        write(UInt16(1)) // PCM
        write(UInt16(1)) // mono
        write(UInt32(Self.rate))
        write(UInt32(Self.rate * 2))
        write(UInt16(2))
        write(UInt16(16))
        data.append(contentsOf: "data".utf8)
        write(UInt32(samples.count))
        data.append(samples)
        return data
    }
}
