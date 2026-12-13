import AVFoundation
import UIKit

// Owned by one foreground call. Only the converter runs on the audio tap.
// Each event carries the capture ID, including the last callbacks after a stop.
final class ThreadVoiceIO: NSObject, AVSpeechSynthesizerDelegate {
  private var current: String?
  private var engine: AVAudioEngine?
  private var speaker: AVSpeechSynthesizer?
  private var speaking: AVSpeechUtterance?
  private var completion: ((Bool) -> Void)?
  private var notify: (([String: Any]) -> Void)?

  func start(_ id: String, notify: @escaping ([String: Any]) -> Void) throws {
    let session = AVAudioSession.sharedInstance()
    guard current == nil, UIApplication.shared.applicationState == .active,
          AVAudioApplication.shared.recordPermission == .granted, !session.isOtherAudioPlaying,
          !session.secondaryAudioShouldBeSilencedHint else { throw CocoaError(.featureUnsupported) }
    current = id
    self.notify = notify
    do {
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP, .mixWithOthers])
      try session.setActive(true)
      let audio = AVAudioEngine()
      let input = audio.inputNode
      try input.setVoiceProcessingEnabled(true)
      let source = input.outputFormat(forBus: 0)
      guard source.channelCount > 0, source.sampleRate > 0,
            let format = AVAudioFormat(standardFormatWithSampleRate: 16_000, channels: 1),
            let converter = AVAudioConverter(from: source, to: format)
      else { throw CocoaError(.featureUnsupported) }
      input.installTap(onBus: 0, bufferSize: 2048, format: source) { [weak self] buffer, _ in
        var offered = false
        let size = ceil(Double(buffer.frameLength) * format.sampleRate / source.sampleRate) + 32
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(size)) else { return }
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, state in
          if offered { state.pointee = .noDataNow; return nil }
          offered = true
          state.pointee = .haveData
          return buffer
        }
        guard status != .error, let samples = output.floatChannelData?[0], output.frameLength > 0 else { return }
        let data = Data(bytes: samples, count: Int(output.frameLength) * MemoryLayout<Float>.size)
        DispatchQueue.main.async { [weak self] in
          guard let self, self.current == id else { return }
          notify(["id": id, "pcm": data.base64EncodedString()])
        }
      }
      engine = audio
      let center = NotificationCenter.default
      for name in [UIApplication.willResignActiveNotification, AVAudioSession.mediaServicesWereResetNotification] {
        center.addObserver(self, selector: #selector(lost), name: name, object: nil)
      }
      center.addObserver(self, selector: #selector(interrupted), name: AVAudioSession.interruptionNotification, object: nil)
      try audio.start()
    } catch {
      shutdown()
      throw error
    }
  }

  @objc private func interrupted(_ note: Notification) {
    if (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue {
      lost()
    }
  }

  @objc private func lost() {
    if !Thread.isMainThread { DispatchQueue.main.async { [weak self] in self?.lost() }; return }
    guard let id = current, let notify else { return }
    shutdown()
    notify(["id": id, "lost": true])
  }

  func say(_ id: String, _ text: String, done: @escaping (Bool) -> Void) {
    guard id == current else { done(false); return }
    quiet(id)
    let synth = speaker ?? AVSpeechSynthesizer()
    speaker = synth
    synth.usesApplicationAudioSession = true
    synth.delegate = self
    let utterance = AVSpeechUtterance(string: text)
    speaking = utterance
    completion = done
    synth.speak(utterance)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    if utterance === speaking, let current { notify?(["id": current, "speaking": true]) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    if utterance === speaking { complete(true) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    if utterance === speaking { complete(false) }
  }

  private func complete(_ ok: Bool) {
    let done = completion
    speaking = nil
    completion = nil
    done?(ok)
  }

  func quiet(_ id: String) {
    guard current == id, speaking != nil else { return }
    complete(false)
    speaker?.stopSpeaking(at: .immediate)
  }

  func stop(_ id: String) {
    if id == current { shutdown() }
  }

  func shutdown() {
    guard let current else { return }
    NotificationCenter.default.removeObserver(self)
    quiet(current)
    self.current = nil
    notify = nil
    speaker = nil
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
  }
}
