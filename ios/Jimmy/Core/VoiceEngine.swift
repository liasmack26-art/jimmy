import Foundation
import AVFoundation
import Speech
import Accelerate
import SwiftUI

/// Spracherkennung (SFSpeechRecognizer de-DE), Vorlesen (AVSpeechSynthesizer, beste deutsche Stimme)
/// und 6 Frequenzbänder für die Kugel – für Lias' Stimme (Mikro) und Jimmys Stimme (Ausgabe).
@MainActor @Observable
final class VoiceEngine {
    enum Phase: Equatable { case idle, listening, thinking, speaking, denied(String) }

    var phase: Phase = .idle
    var transcript = ""
    var bands: [Float] = Array(repeating: 0, count: 6)
    var energy: Float = 0

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let synth = AVSpeechSynthesizer()
    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "de-DE"))
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var inputTap = false
    @ObservationIgnored private var outputTap = false
    @ObservationIgnored private var playerFormat: AVAudioFormat?
    @ObservationIgnored private var lastChange = Date()
    @ObservationIgnored private var silenceTimer: Timer?
    @ObservationIgnored private var speakQueue: [String] = []
    @ObservationIgnored private var writing = false
    @ObservationIgnored private var pendingBuffers = 0
    @ObservationIgnored private var streamDone = true
    @ObservationIgnored var onFinishedListening: ((String) -> Void)?
    private let analyzer = BandAnalyzer()

    static let voice: AVSpeechSynthesisVoice? = {
        let de = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix("de") }
        func rank(_ v: AVSpeechSynthesisVoice) -> Int {
            switch v.quality {
            case .premium: return 3
            case .enhanced: return 2
            default: return 1
            }
        }
        return de.sorted { (rank($0), $0.language == "de-DE" ? 1 : 0) > (rank($1), $1.language == "de-DE" ? 1 : 0) }.first
            ?? AVSpeechSynthesisVoice(language: "de-DE")
    }()

    static var voiceName: String { voice.map { "\($0.name) (\($0.quality == .premium ? "Premium" : $0.quality == .enhanced ? "Erweitert" : "Standard"))" } ?? "Standard" }

    // MARK: Erlaubnis

    func authorize() async -> Bool {
        let speech = await withCheckedContinuation { c in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) }
        }
        guard speech == .authorized else { phase = .denied("Spracherkennung ist aus. Einstellungen → Jimmy → Spracherkennung."); return false }
        let mic = await AVAudioApplication.requestRecordPermission()
        guard mic else { phase = .denied("Mikrofon ist aus. Einstellungen → Jimmy → Mikrofon."); return false }
        return true
    }

    private func configureSession() throws {
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothA2DP])
        try s.setActive(true, options: .notifyOthersOnDeactivation)
    }

    // MARK: Zuhören

    func startListening() async {
        stopSpeaking()
        guard await authorize() else { return }
        guard let recognizer, recognizer.isAvailable else { phase = .denied("Spracherkennung gerade nicht verfügbar."); return }
        do {
            try configureSession()
            transcript = ""
            let req = SFSpeechAudioBufferRecognitionRequest()
            req.shouldReportPartialResults = true
            req.taskHint = .dictation
            request = req

            let input = engine.inputNode
            let fmt = input.outputFormat(forBus: 0)
            removeTaps()
            let analyzer = self.analyzer
            input.installTap(onBus: 0, bufferSize: 1024, format: fmt) { [weak self] buf, _ in
                req.append(buf)
                let b = analyzer.bands(buf)
                Task { @MainActor in self?.setBands(b) }
            }
            inputTap = true
            ensurePlayer(sampleRate: 22050)
            if !engine.isRunning { engine.prepare(); try engine.start() }

            task = recognizer.recognitionTask(with: req) { [weak self] result, error in
                let text = result?.bestTranscription.formattedString
                let final = result?.isFinal ?? false
                Task { @MainActor in
                    guard let self else { return }
                    if let text, text != self.transcript { self.transcript = text; self.lastChange = Date() }
                    if final || error != nil { if self.phase == .listening { self.finishListening() } }
                }
            }
            phase = .listening
            lastChange = Date()
            silenceTimer?.invalidate()
            silenceTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                Task { @MainActor in self?.checkSilence() }
            }
        } catch {
            phase = .denied("Audio konnte nicht starten.")
        }
    }

    private func checkSilence() {
        guard phase == .listening else { return }
        let quiet = Date().timeIntervalSince(lastChange)
        if !transcript.isEmpty && quiet > 1.6 { finishListening() }
        else if transcript.isEmpty && quiet > 8 { finishListening() }
    }

    /// Zuhören beenden und Text weitergeben.
    func finishListening() {
        guard phase == .listening else { return }
        silenceTimer?.invalidate()
        request?.endAudio()
        task?.finish()
        task = nil
        request = nil
        removeTaps()
        let t = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        phase = t.isEmpty ? .idle : .thinking
        decay()
        if !t.isEmpty { onFinishedListening?(t) }
    }

    // MARK: Sprechen (satzweise, während die Antwort noch streamt)

    @ObservationIgnored private var sentenceBuffer = ""

    func beginAnswer() {
        sentenceBuffer = ""
        speakQueue = []
        streamDone = false
    }

    func feed(_ delta: String) {
        sentenceBuffer += delta
        while let r = sentenceBuffer.rangeOfCharacter(from: CharacterSet(charactersIn: ".!?\n")) {
            let sentence = String(sentenceBuffer[..<r.upperBound])
            sentenceBuffer = String(sentenceBuffer[r.upperBound...])
            enqueue(sentence)
        }
    }

    func endAnswer() {
        enqueue(sentenceBuffer)
        sentenceBuffer = ""
        streamDone = true
        if !writing && pendingBuffers == 0 && speakQueue.isEmpty && phase != .listening { phase = .idle; decay() }
    }

    func speak(_ text: String) {
        beginAnswer()
        feed(text)
        endAnswer()
    }

    private func enqueue(_ s: String) {
        let clean = s.replacingOccurrences(of: "*", with: "").replacingOccurrences(of: "#", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count > 1 else { return }
        speakQueue.append(clean)
        pump()
    }

    private func pump() {
        guard !writing, !speakQueue.isEmpty else { return }
        writing = true
        let text = speakQueue.removeFirst()
        do { try configureSession() } catch {}
        let u = AVSpeechUtterance(string: text)
        u.voice = VoiceEngine.voice
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.02
        u.pitchMultiplier = 1.0
        phase = .speaking
        installOutputTap()
        synth.write(u) { [weak self] buffer in
            guard let pcm = buffer as? AVAudioPCMBuffer else { return }
            Task { @MainActor in self?.handle(pcm) }
        }
    }

    private func handle(_ pcm: AVAudioPCMBuffer) {
        if pcm.frameLength == 0 {
            writing = false
            pump()
            return
        }
        guard let buf = Self.toFloat(pcm) else { return }
        ensurePlayer(sampleRate: buf.format.sampleRate)
        do { if !engine.isRunning { engine.prepare(); try engine.start() } } catch { return }
        pendingBuffers += 1
        player.scheduleBuffer(buf) { [weak self] in
            Task { @MainActor in
                guard let self else { return }
                self.pendingBuffers -= 1
                if self.pendingBuffers == 0 && !self.writing && self.speakQueue.isEmpty && self.streamDone && self.phase == .speaking {
                    self.phase = .idle
                    self.decay()
                }
            }
        }
        if !player.isPlaying { player.play() }
    }

    func stopSpeaking() {
        synth.stopSpeaking(at: .immediate)
        speakQueue = []
        writing = false
        pendingBuffers = 0
        if player.isPlaying { player.stop() }
        if phase == .speaking { phase = .idle }
    }

    func stopAll() {
        silenceTimer?.invalidate()
        task?.cancel(); task = nil
        request = nil
        stopSpeaking()
        removeTaps()
        engine.stop()
        phase = .idle
        decay()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: Audio-Graph

    private func ensurePlayer(sampleRate: Double) {
        if player.engine == nil { engine.attach(player) }
        if playerFormat?.sampleRate != sampleRate {
            let wasRunning = engine.isRunning
            if player.isPlaying { player.stop() }
            let f = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1)!
            engine.disconnectNodeOutput(player)
            engine.connect(player, to: engine.mainMixerNode, format: f)
            playerFormat = f
            if wasRunning && !engine.isRunning { try? engine.start() }
        }
    }

    private func installOutputTap() {
        guard !outputTap else { return }
        let mixer = engine.mainMixerNode
        let fmt = mixer.outputFormat(forBus: 0)
        let analyzer = self.analyzer
        mixer.installTap(onBus: 0, bufferSize: 1024, format: fmt) { [weak self] buf, _ in
            let b = analyzer.bands(buf)
            Task { @MainActor in self?.setBands(b) }
        }
        outputTap = true
    }

    private func removeTaps() {
        if inputTap { engine.inputNode.removeTap(onBus: 0); inputTap = false }
        if outputTap { engine.mainMixerNode.removeTap(onBus: 0); outputTap = false }
    }

    private func setBands(_ b: [Float]) {
        guard phase == .listening || phase == .speaking else { return }
        bands = b
        energy = b.reduce(0, +) / Float(max(1, b.count))
    }

    private func decay() {
        bands = Array(repeating: 0, count: 6)
        energy = 0
    }

    /// Synthesizer-Puffer (oft Int16) in Float32 umwandeln.
    static func toFloat(_ b: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if b.format.commonFormat == .pcmFormatFloat32 && !b.format.isInterleaved && b.format.channelCount == 1 { return b }
        guard let target = AVAudioFormat(standardFormatWithSampleRate: b.format.sampleRate, channels: 1),
              let conv = AVAudioConverter(from: b.format, to: target),
              let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: b.frameLength) else { return nil }
        var fed = false
        var err: NSError?
        conv.convert(to: out, error: &err) { _, status in
            if fed { status.pointee = .noDataNow; return nil }
            fed = true
            status.pointee = .haveData
            return b
        }
        return err == nil ? out : nil
    }
}

/// FFT → 6 Frequenzbänder (0…1).
final class BandAnalyzer: @unchecked Sendable {
    private let n = 1024
    private let fft: vDSP.FFT<DSPSplitComplex>?
    private let window: [Float]
    private let edges: [Float] = [90, 220, 450, 900, 1800, 3500, 7000]
    private var smooth: [Float] = Array(repeating: 0, count: 6)
    private let lock = NSLock()

    init() {
        fft = vDSP.FFT(log2n: 10, radix: .radix2, ofType: DSPSplitComplex.self)
        window = vDSP.window(ofType: Float.self, usingSequence: .hanningDenormalized, count: 1024, isHalfWindow: false)
    }

    func bands(_ buf: AVAudioPCMBuffer) -> [Float] {
        guard let ch = buf.floatChannelData?[0], let fft else { return Array(repeating: 0, count: 6) }
        let count = min(Int(buf.frameLength), n)
        var samples = [Float](repeating: 0, count: n)
        for i in 0..<count { samples[i] = ch[i] }
        var windowed = [Float](repeating: 0, count: n)
        vDSP.multiply(samples, window, result: &windowed)

        let half = n / 2
        var inR = [Float](repeating: 0, count: half), inI = [Float](repeating: 0, count: half)
        var outR = [Float](repeating: 0, count: half), outI = [Float](repeating: 0, count: half)
        var mags = [Float](repeating: 0, count: half)
        inR.withUnsafeMutableBufferPointer { rp in
            inI.withUnsafeMutableBufferPointer { ip in
                outR.withUnsafeMutableBufferPointer { orp in
                    outI.withUnsafeMutableBufferPointer { oip in
                        var inSplit = DSPSplitComplex(realp: rp.baseAddress!, imagp: ip.baseAddress!)
                        var outSplit = DSPSplitComplex(realp: orp.baseAddress!, imagp: oip.baseAddress!)
                        windowed.withUnsafeBufferPointer { sp in
                            sp.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: half) { cp in
                                vDSP_ctoz(cp, 2, &inSplit, 1, vDSP_Length(half))
                            }
                        }
                        fft.forward(input: inSplit, output: &outSplit)
                        vDSP.squareMagnitudes(outSplit, result: &mags)
                    }
                }
            }
        }
        let sr = Float(buf.format.sampleRate)
        let binHz = sr / Float(n)
        var out = [Float](repeating: 0, count: 6)
        for b in 0..<6 {
            let lo = max(1, Int(edges[b] / binHz)), hi = min(half - 1, max(lo + 1, Int(edges[b + 1] / binHz)))
            var e: Float = 0
            for i in lo..<hi { e += mags[i] }
            e /= Float(hi - lo)
            let db = 10 * log10(e + 1e-9)
            out[b] = max(0, min(1, (db + 20) / 45))
        }
        lock.lock()
        for i in 0..<6 { smooth[i] = out[i] > smooth[i] ? out[i] * 0.7 + smooth[i] * 0.3 : smooth[i] * 0.75 + out[i] * 0.25 }
        let r = smooth
        lock.unlock()
        return r
    }
}
