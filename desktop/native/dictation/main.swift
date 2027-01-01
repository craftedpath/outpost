// Outpost's dictation helper. Electron main starts it, writes one JSON command per line to stdin and reads one JSON
// event per line from stdout. It does the four things Electron cannot: notice a lone modifier key being held in any
// app, record the microphone at 16 kHz, run TinyASR, and paste into the front app without losing the clipboard.
//
// Commands: configure, start, stop, cancel, paste, preview, devices. Events: ready, hold, release, abort, level, asr,
// final, pasted, devices, tap, error. Closing stdin ends the process.

import AppKit
import AVFoundation
import Carbon.HIToolbox
import CoreAudio

// MARK: Messages

let outputLock = NSLock()

func write(line: String) {
    outputLock.lock()
    defer { outputLock.unlock() }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

func emit(_ type: String, _ fields: [String: Any] = [:]) {
    var message = fields
    message["type"] = type
    guard let data = try? JSONSerialization.data(withJSONObject: message) else { return }
    write(line: String(decoding: data, as: UTF8.self))
}

// MARK: Recognizer

/// Every TinyASR call runs on this one queue, so audio that arrives while the model loads simply waits its turn.
final class Recognizer {
    private let queue = DispatchQueue(label: "dictation.recognizer", qos: .userInteractive)
    private var models: OpaquePointer?
    private var session: OpaquePointer?
    private var loadedModel = ""
    private var unload: DispatchWorkItem?
    /// Read by the key watcher: a stray key press only cancels while nothing has been said.
    private(set) var heardWords = false

    var model = ""
    var vad = ""
    var language = "en"
    var words = ""

    private func load(_ model: String, _ vad: String) -> String? {
        if models != nil && loadedModel == model { return nil }
        release()
        var reason = [CChar](repeating: 0, count: 512)
        models = tinyasr_load_file(model, vad, &reason, reason.count)
        guard models != nil else { return String(cString: reason) }
        var cores: Int32 = 0
        var size = MemoryLayout<Int32>.size
        sysctlbyname("hw.perflevel0.physicalcpu", &cores, &size, nil, 0)
        tinyasr_set_threads(models, UInt32(min(4, max(1, cores))))
        loadedModel = model
        return nil
    }

    private func release() {
        if session != nil { tinyasr_session_free(session); session = nil }
        if models != nil { tinyasr_free(models); models = nil }
        loadedModel = ""
    }

    func begin() {
        heardWords = false
        let (model, vad, language, words) = (self.model, self.vad, self.language, self.words)
        queue.async { [self] in
            unload?.cancel()
            if let reason = load(model, vad) { return emit("error", ["message": reason]) }
            if session != nil { tinyasr_session_free(session) }
            var reason = [CChar](repeating: 0, count: 512)
            session = tinyasr_session_new(models, language, nil, 0, 0, &reason, reason.count)
            guard session != nil else { return emit("error", ["message": String(cString: reason)]) }
            if !words.isEmpty { tinyasr_session_set_context(session, words, nil, nil, 0) }
        }
    }

    private func forward(_ events: UnsafePointer<CChar>?) {
        guard let events else { return }
        let json = String(cString: events)
        guard json != "[]" else { return }
        if json.contains("\"text\"") { heardWords = true }
        write(line: "{\"type\":\"asr\",\"events\":\(json)}")
    }

    func push(_ samples: [Float]) {
        queue.async { [self] in
            guard session != nil else { return }
            forward(tinyasr_session_push(session, samples, samples.count))
        }
    }

    func finish() {
        queue.async { [self] in
            if session != nil {
                forward(tinyasr_session_finish(session))
                tinyasr_session_free(session)
                session = nil
            }
            emit("final")
            idle()
        }
    }

    func discard() {
        queue.async { [self] in
            if session != nil { tinyasr_session_free(session); session = nil }
            idle()
        }
    }

    func drain() { queue.sync {} }

    func languages() -> [String] {
        queue.sync {
            guard load(model, vad) == nil else { return [] }
            return (0..<tinyasr_lang_count(models)).compactMap { tinyasr_lang(models, $0).map { String(cString: $0) } }
        }
    }

    /// The model reloads in under 100 ms, so it does not hold memory through a day without dictation.
    private func idle() {
        let work = DispatchWorkItem { [self] in if session == nil { release() } }
        unload = work
        queue.asyncAfter(deadline: .now() + 300, execute: work)
    }
}

// MARK: Microphone

/// Turns whatever a microphone delivers, often 48 kHz stereo, into the 16 kHz mono floats TinyASR takes.
final class Resampler {
    static let output = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!
    private var converter: AVAudioConverter?

    func convert(_ input: AVAudioPCMBuffer) -> [Float] {
        if converter?.inputFormat != input.format {
            converter = AVAudioConverter(from: input.format, to: Self.output)
            // An interface can offer more than two channels. Its microphone is on the first.
            if input.format.channelCount > 2 { converter?.channelMap = [0] }
        }
        let capacity = AVAudioFrameCount(Double(input.frameLength) * 16_000 / input.format.sampleRate) + 64
        guard let converter, let output = AVAudioPCMBuffer(pcmFormat: Self.output, frameCapacity: capacity) else { return [] }
        var given = false
        converter.convert(to: output, error: nil) { _, status in
            status.pointee = given ? .noDataNow : .haveData
            defer { given = true }
            return given ? nil : input
        }
        guard let samples = output.floatChannelData?[0] else { return [] }
        return Array(UnsafeBufferPointer(start: samples, count: Int(output.frameLength)))
    }
}

final class Microphone: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate {
    private let queue = DispatchQueue(label: "dictation.microphone", qos: .userInteractive)
    private var session: AVCaptureSession?
    private var resampler = Resampler()
    private var pending: [Float] = []
    private var onSamples: (([Float]) -> Void)?
    var deviceId = ""

    static func devices() -> [AVCaptureDevice] {
        var types: [AVCaptureDevice.DeviceType] = [.builtInMicrophone, .externalUnknown]
        if #available(macOS 14.0, *) { types = [.microphone] }
        return AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .audio, position: .unspecified).devices
    }

    static var allowed: Bool { AVCaptureDevice.authorizationStatus(for: .audio) == .authorized }

    func start(_ onSamples: @escaping ([Float]) -> Void) {
        let wanted = deviceId
        queue.async { [self] in
            halt()
            // A saved microphone that is unplugged falls back to the system one.
            let chosen = wanted.isEmpty ? nil : AVCaptureDevice(uniqueID: wanted)
            guard let device = chosen ?? AVCaptureDevice.default(for: .audio), let input = try? AVCaptureDeviceInput(device: device) else {
                return emit("error", ["message": "No microphone was found."])
            }
            let session = AVCaptureSession()
            let output = AVCaptureAudioDataOutput()
            output.setSampleBufferDelegate(self, queue: queue)
            guard session.canAddInput(input), session.canAddOutput(output) else {
                return emit("error", ["message": "\(device.localizedName) could not be used."])
            }
            session.addInput(input)
            session.addOutput(output)
            self.onSamples = onSamples
            self.session = session
            resampler = Resampler()
            session.startRunning()
        }
    }

    /// `tail` keeps listening briefly after the key is released, so the last sound is not cut off.
    func stop(tail: Double, then done: @escaping () -> Void) {
        queue.asyncAfter(deadline: .now() + tail) { [self] in
            if !pending.isEmpty { onSamples?(pending) }
            halt()
            done()
        }
    }

    private func halt() {
        session?.stopRunning()
        session = nil
        onSamples = nil
        pending = []
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput buffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let frames = AVAudioFrameCount(CMSampleBufferGetNumSamples(buffer))
        guard frames > 0, let description = CMSampleBufferGetFormatDescription(buffer),
              let audio = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(cmAudioFormatDescription: description), frameCapacity: frames) else { return }
        audio.frameLength = frames
        guard CMSampleBufferCopyPCMDataIntoAudioBufferList(buffer, at: 0, frameCount: Int32(frames), into: audio.mutableAudioBufferList) == noErr else { return }
        pending += resampler.convert(audio)
        // 40 ms at a time: smooth enough for the wave, and TinyASR gathers its own 320 ms steps.
        while pending.count >= 640 {
            let chunk = Array(pending.prefix(640))
            pending.removeFirst(640)
            let power = chunk.reduce(0) { $0 + $1 * $1 } / Float(chunk.count)
            emit("level", ["db": Double((10 * log10(power + 1e-12) * 10).rounded() / 10)])
            onSamples?(chunk)
        }
    }
}

// MARK: Other sound

/// Mutes the speakers while the microphone is open, and only undoes a mute it made itself.
final class Speakers {
    private var muted: AudioDeviceID?

    private func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    private func set(_ device: AudioDeviceID, _ on: Bool) -> Bool {
        var mute = address(kAudioDevicePropertyMute, kAudioDevicePropertyScopeOutput)
        var value: UInt32 = on ? 1 : 0
        return AudioObjectSetPropertyData(device, &mute, 0, nil, UInt32(MemoryLayout<UInt32>.size), &value) == noErr
    }

    func mute() {
        guard muted == nil else { return }
        var output = address(kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal)
        var device = AudioDeviceID(0)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &output, 0, nil, &size, &device) == noErr else { return }
        var state = address(kAudioDevicePropertyMute, kAudioDevicePropertyScopeOutput)
        var value: UInt32 = 0
        size = UInt32(MemoryLayout<UInt32>.size)
        guard AudioObjectGetPropertyData(device, &state, 0, nil, &size, &value) == noErr, value == 0 else { return }
        if set(device, true) { muted = device }
    }

    func restore() {
        guard let device = muted else { return }
        _ = set(device, false)
        muted = nil
    }
}

// MARK: Hold key

struct HoldKey {
    let code: Int64
    let mask: UInt64

    static let all: [String: HoldKey] = [
        "right-option": HoldKey(code: 61, mask: 0x40),
        "right-command": HoldKey(code: 54, mask: 0x10),
        "right-control": HoldKey(code: 62, mask: 0x2000),
        "fn": HoldKey(code: 63, mask: 0x800000),
    ]
}

/// Watches one modifier key. The tap for ordinary keys is on only while that key is down or a dictation is running, so
/// normal typing never passes through this process.
final class KeyWatcher {
    private var modifiers: CFMachPort?
    private var keys: CFMachPort?
    private var key: HoldKey?
    private(set) var down = false
    var onDown: () -> Void = {}
    var onUp: () -> Void = {}
    var onEscape: () -> Bool = { false }
    var onOtherKey: () -> Void = {}

    var active: Bool { modifiers != nil }

    private func tap(_ type: CGEventType, _ options: CGEventTapOptions) -> CFMachPort? {
        let callback: CGEventTapCallBack = { _, type, event, context in
            let watcher = Unmanaged<KeyWatcher>.fromOpaque(context!).takeUnretainedValue()
            return watcher.handle(type, event) ? nil : Unmanaged.passUnretained(event)
        }
        guard let port = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: options,
                                           eventsOfInterest: 1 << type.rawValue, callback: callback,
                                           userInfo: Unmanaged.passUnretained(self).toOpaque()) else { return nil }
        CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, port, 0), .commonModes)
        return port
    }

    func watch(_ name: String) {
        key = HoldKey.all[name]
        guard key != nil, modifiers == nil, AXIsProcessTrusted() else { return }
        modifiers = tap(.flagsChanged, .listenOnly)
        keys = tap(.keyDown, .defaultTap)
        listenToKeys(false)
    }

    func listenToKeys(_ on: Bool) {
        if let keys { CGEvent.tapEnable(tap: keys, enable: on) }
    }

    /// Returns true to keep the event from the front app.
    private func handle(_ type: CGEventType, _ event: CGEvent) -> Bool {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let modifiers { CGEvent.tapEnable(tap: modifiers, enable: true) }
            // The release may have been missed while the tap was off.
            if down { down = false; onUp() }
            return false
        }
        if type == .keyDown {
            if event.getIntegerValueField(.keyboardEventKeycode) == Int64(kVK_Escape) { return onEscape() }
            if down { onOtherKey() }
            return false
        }
        guard let key else { return false }
        let flags = event.flags
        if event.getIntegerValueField(.keyboardEventKeycode) == key.code {
            let pressed = flags.rawValue & key.mask != 0
            if pressed && !down {
                let own: [Int64: CGEventFlags] = [61: .maskAlternate, 54: .maskCommand, 62: .maskControl, 63: .maskSecondaryFn]
                let others: CGEventFlags = [.maskAlternate, .maskCommand, .maskControl, .maskShift, .maskSecondaryFn]
                // Already part of another shortcut.
                guard flags.intersection(others).subtracting(own[key.code] ?? []).isEmpty else { return false }
                down = true
                onDown()
            } else if !pressed && down {
                down = false
                onUp()
            }
        } else if down {
            onOtherKey()
        }
        return false
    }
}

// MARK: Paste

/// Offers the text to the front app and puts the old clipboard back once it has been read. The text is a promise, so
/// the helper knows whether anything took it. If nothing did, the text stays on the clipboard.
final class Paste: NSObject, NSPasteboardItemDataProvider {
    private static let quiet = 0.25
    private static let patience = 1.5
    private var current: (id: String, text: String, saved: [NSPasteboardItem], count: Int, sent: Date, read: Date?)?
    private var board = NSPasteboard.general

    func run(id: String, text: String, board name: String?, chord: Bool) {
        settle(force: true)
        board = name.map { NSPasteboard(name: NSPasteboard.Name($0)) } ?? .general
        let saved = (board.pasteboardItems ?? []).map { item in
            let copy = NSPasteboardItem()
            for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
            return copy
        }
        let item = NSPasteboardItem()
        item.setDataProvider(self, forTypes: [.string])
        // Clipboard managers skip items marked this way.
        for marker in ["org.nspasteboard.TransientType", "org.nspasteboard.ConcealedType", "org.nspasteboard.AutoGeneratedType"] {
            item.setData(Data(), forType: NSPasteboard.PasteboardType(marker))
        }
        board.clearContents()
        board.writeObjects([item])
        current = (id, text, saved, board.changeCount, Date(), nil)
        if chord { sendCommandV() }
        wait()
    }

    func pasteboard(_ pasteboard: NSPasteboard?, item: NSPasteboardItem, provideDataForType type: NSPasteboard.PasteboardType) {
        guard let current else { return }
        item.setString(current.text, forType: type)
        self.current?.read = Date()
    }

    private func wait() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [self] in
            guard let current else { return }
            let now = Date()
            let read = current.read.map { now.timeIntervalSince($0) >= Self.quiet } ?? false
            if read || board.changeCount != current.count || now.timeIntervalSince(current.sent) >= Self.patience { settle(force: false) } else { wait() }
        }
    }

    private func settle(force: Bool) {
        guard let done = current else { return }
        current = nil
        let taken = done.read != nil
        // Something else was copied meanwhile. That is newer than both, so leave it.
        if board.changeCount == done.count {
            board.clearContents()
            if taken || force { if !done.saved.isEmpty { board.writeObjects(done.saved) } } else { board.setString(done.text, forType: .string) }
        }
        emit("pasted", ["id": done.id, "taken": taken])
    }

    /// The key that types v on this keyboard layout; it is not key 9 on Dvorak.
    private static func keyCodeForV() -> CGKeyCode {
        guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
              let pointer = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return 9 }
        let data = Unmanaged<CFData>.fromOpaque(pointer).takeUnretainedValue() as Data
        return data.withUnsafeBytes { raw -> CGKeyCode in
            guard let layout = raw.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return 9 }
            for code in UInt16(0)..<128 {
                var dead: UInt32 = 0
                var length = 0
                var characters = [UniChar](repeating: 0, count: 4)
                UCKeyTranslate(layout, code, UInt16(kUCKeyActionDown), UInt32(cmdKey >> 8), UInt32(LMGetKbdType()),
                               OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, 4, &length, &characters)
                if length == 1 && characters[0] == 118 { return code }
            }
            return 9
        }
    }

    private func sendCommandV() {
        let code = Self.keyCodeForV()
        let source = CGEventSource(stateID: .privateState)
        for pressed in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: pressed)
            event?.flags = .maskCommand
            event?.post(tap: .cghidEventTap)
        }
    }
}

// MARK: Dictation

final class Dictation {
    static let holdDelay = 0.2
    static let tail = 0.12
    static let limit = 600.0

    let recognizer = Recognizer()
    let microphone = Microphone()
    let speakers = Speakers()
    let watcher = KeyWatcher()
    let paste = Paste()
    private var sounds = true
    private var mutes = true
    private var cues: [String: NSSound] = [:]
    private var theme = ""
    private var volume: Float = 0.25
    private var previews = 0
    /// Rises with every start and end, so delayed work for an earlier dictation does nothing.
    private var turn = 0
    private var recording = false
    private var announced = false

    init() {
        watcher.onDown = { [self] in keyDown() }
        watcher.onUp = { [self] in keyUp() }
        watcher.onOtherKey = { [self] in
            guard recording, !announced || !recognizer.heardWords else { return }
            let told = announced
            cancel()
            if told { emit("abort", ["reason": "key"]) }
        }
        watcher.onEscape = { [self] in
            guard announced else { return false }
            cancel()
            emit("abort", ["reason": "escape"])
            return true
        }
    }

    func configure(_ command: [String: Any]) {
        recognizer.model = command["model"] as? String ?? ""
        recognizer.vad = command["vad"] as? String ?? ""
        recognizer.language = command["language"] as? String ?? "en"
        recognizer.words = (command["words"] as? [String] ?? []).joined(separator: ", ")
        microphone.deviceId = command["microphone"] as? String ?? ""
        sounds = command["sounds"] as? Bool ?? true
        mutes = command["mute"] as? Bool ?? true
        volume = Float(command["volume"] as? Double ?? 0.25)
        load(command["sound"] as? String ?? "pulse")
        watcher.watch(command["key"] as? String ?? "")
        emit("tap", ["active": watcher.active])
    }

    /// The sound files sit beside the helper, in development and in the packaged app.
    private func load(_ name: String) {
        guard name != theme else { return }
        theme = name
        cues = [:]
        let folder = Bundle.main.executableURL?.deletingLastPathComponent()
        for moment in ["start", "stop"] {
            guard let file = folder?.appendingPathComponent("\(name)-\(moment).wav") else { continue }
            cues[moment] = NSSound(contentsOf: file, byReference: false)
        }
    }

    private func cue(_ name: String) {
        guard sounds, let sound = cues[name] else { return }
        sound.stop()
        sound.volume = volume
        sound.play()
    }

    /// Settings plays the pair: the start sound, then the stop sound.
    private func preview() {
        guard !recording else { return }
        previews += 1
        let mine = previews
        cues["stop"]?.stop()
        cue("start")
        DispatchQueue.main.asyncAfter(deadline: .now() + (cues["start"]?.duration ?? 0) + 0.25) { [self] in
            if previews == mine && !recording { cue("stop") }
        }
    }

    private func record() {
        turn += 1
        recording = true
        recognizer.begin()
        microphone.start { [recognizer] in recognizer.push($0) }
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.limit) { [self] in
            guard turn == mine, recording else { return }
            emit("release")
            stop()
        }
    }

    /// Shown once the key has clearly been held, though recording began when it went down.
    private func announce() {
        announced = true
        cue("start")
        let mine = turn
        // Muting waits for the start sound to finish, or it would be cut off.
        let wait = sounds ? cues["start"]?.duration ?? 0 : 0
        if mutes { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [self] in if turn == mine && recording { speakers.mute() } } }
    }

    private func keyDown() {
        guard !recording else { return }
        let ready = Microphone.allowed
        watcher.listenToKeys(true)
        let front = NSWorkspace.shared.frontmostApplication
        if ready { record() } else { turn += 1 }
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.holdDelay) { [self] in
            guard turn == mine, watcher.down else { return }
            if ready { announce() }
            emit("hold", ["app": front?.localizedName ?? "", "pid": Int(front?.processIdentifier ?? 0), "microphone": ready])
        }
    }

    private func keyUp() {
        guard recording else { turn += 1; return watcher.listenToKeys(false) }
        if announced { emit("release"); stop() } else { cancel() }
    }

    func start() {
        guard !recording else { return }
        guard Microphone.allowed else { return emit("error", ["message": "Outpost can't use the microphone."]) }
        record()
        announce()
    }

    private func end() {
        turn += 1
        recording = false
        announced = false
        speakers.restore()
        watcher.listenToKeys(false)
    }

    func stop() {
        guard recording else { return }
        end()
        cue("stop")
        microphone.stop(tail: Self.tail) { [recognizer] in recognizer.finish() }
    }

    func cancel() {
        guard recording else { return }
        end()
        microphone.stop(tail: 0) { [recognizer] in recognizer.discard() }
    }

    func handle(_ command: [String: Any]) {
        switch command["type"] as? String {
        case "configure": configure(command)
        case "start": start()
        case "stop": stop()
        case "cancel": cancel()
        case "preview": preview()
        case "devices": emit("devices", ["devices": Microphone.devices().map { ["id": $0.uniqueID, "name": $0.localizedName] }])
        case "paste":
            paste.run(id: command["id"] as? String ?? "", text: command["text"] as? String ?? "",
                      board: command["board"] as? String, chord: command["chord"] as? Bool ?? true)
        default: break
        }
    }

    func quit() -> Never {
        speakers.restore()
        exit(0)
    }
}

/// `--transcribe model vad language file` prints the events for a raw 16 kHz mono float32 file, to check a build.
/// The file may also be any audio file macOS reads. That goes through the same conversion as the microphone.
/// `--languages model vad` prints the language codes a model has.
func check(_ arguments: [String]) {
    let recognizer = Recognizer()
    (recognizer.model, recognizer.vad) = (arguments[1], arguments[2])
    if arguments[0] == "--languages" { return emit("languages", ["codes": recognizer.languages()]) }
    recognizer.language = arguments[3]
    var samples: [Float] = []
    if let file = try? AVAudioFile(forReading: URL(fileURLWithPath: arguments[4])) {
        let resampler = Resampler()
        while let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 512), (try? file.read(into: buffer)) != nil, buffer.frameLength > 0 {
            samples += resampler.convert(buffer)
        }
    } else if let data = FileManager.default.contents(atPath: arguments[4]) {
        samples = data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    }
    guard !samples.isEmpty else { return emit("error", ["message": "No audio."]) }
    recognizer.begin()
    for start in stride(from: 0, to: samples.count, by: 640) { recognizer.push(Array(samples[start..<min(start + 640, samples.count)])) }
    recognizer.finish()
    recognizer.drain()
}

let arguments = Array(CommandLine.arguments.dropFirst())
if ["--transcribe": 5, "--languages": 3][arguments.first ?? ""] == arguments.count {
    check(arguments)
    exit(0)
}

let application = NSApplication.shared
application.setActivationPolicy(.prohibited)
let dictation = Dictation()
signal(SIGTERM, SIG_IGN)
let terminate = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
terminate.setEventHandler { dictation.quit() }
terminate.resume()

Thread.detachNewThread {
    while let line = readLine() {
        guard let command = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { continue }
        DispatchQueue.main.async { dictation.handle(command) }
    }
    DispatchQueue.main.async { dictation.quit() }
}
emit("ready")
application.run()
