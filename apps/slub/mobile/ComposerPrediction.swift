import UIKit

// The preview lives outside textStorage. It scrolls with the caret, but
// contributes no glyphs to the source, selection, clipboard or undo history.
final class SlubComposerPrediction: UIButton {
  private(set) var extraHeight: CGFloat = 0
  private let suffix: String
  private let end: Int
  private weak var editor: UITextView?

  init(_ suffix: String, in editor: UITextView, color: UIColor) {
    self.suffix = suffix
    self.end = editor.textStorage.length
    self.editor = editor
    super.init(frame: .zero)
    contentHorizontalAlignment = .left
    setTitleColor(color, for: .normal)
    addAction(UIAction { [weak self] _ in self?.accept() }, for: .touchUpInside)
    editor.addSubview(self)
    position()
  }

  required init?(coder: NSCoder) { nil }

  func position() {
    extraHeight = 0
    guard let editor, end > 0, editor.textStorage.length == end,
          let font = editor.font, let selection = editor.selectedTextRange else {
      isHidden = true
      return
    }
    let caret = editor.caretRect(for: selection.end)
    let available = editor.bounds.width - caret.maxX - editor.textContainerInset.right
      - editor.textContainer.lineFragmentPadding - 4
    let padding = editor.textContainer.lineFragmentPadding
    let left = editor.textContainerInset.left + padding
    let fullWidth = max(1, editor.bounds.width - left - editor.textContainerInset.right - padding - 4)
    let width = ceil((suffix as NSString).size(withAttributes: [.font: font]).width)
    let wrap = width > available
    isHidden = editor.markedTextRange != nil ||
      editor.selectedRange != NSRange(location: end, length: 0)
    guard !isHidden else { return }
    if titleLabel?.font != font { titleLabel?.font = font }
    if currentTitle != suffix { setTitle(suffix, for: .normal) }
    titleLabel?.lineBreakMode = .byWordWrapping
    titleLabel?.numberOfLines = 0
    if wrap {
      let rect = (suffix as NSString).boundingRect(with: CGSize(width: fullWidth, height: .greatestFiniteMagnitude),
        options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font], context: nil)
      extraHeight = ceil(rect.height) + 3
      frame = CGRect(x: left, y: ceil(caret.maxY), width: fullWidth, height: extraHeight)
      return
    }
    // The composer sets a paragraph line height. The caret's center can
    // sit above the text, so align the label to TextKit's last baseline.
    let layout = editor.layoutManager
    let glyph = layout.glyphIndexForCharacter(at: end - 1)
    let line = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: nil)
    let baseline = editor.textContainerInset.top + line.minY + layout.location(forGlyphAt: glyph).y
    let height = max(36, caret.height)
    let y = baseline - (font.ascender + font.descender + height) / 2
    frame = CGRect(x: caret.maxX, y: y.rounded(),
                   width: min(available, max(44, width + 2)), height: height)
  }

  var onRemainder: ((String) -> Void)?

  func accept(wordOnly: Bool = false) {
    guard let editor, superview === editor, !isHidden, editor.isEditable,
          editor.markedTextRange == nil, editor.textStorage.length == end,
          editor.selectedRange == NSRange(location: end, length: 0),
          let text = currentTitle else { return }
    removeFromSuperview()
    let word = text.prefix(while: { $0.isWhitespace })
    let throughWord = word.count + text.dropFirst(word.count).prefix(while: { !$0.isWhitespace }).count
    let rest = wordOnly ? String(text.dropFirst(throughWord).drop(while: { $0.isWhitespace })) : ""
    let accepted = String(text.dropLast(rest.count))
    let before = editor.textStorage.length
    editor.insertText(accepted)
    if !rest.isEmpty, editor.textStorage.length == before + accepted.utf16.count {
      onRemainder?(rest)
    }
  }
}

#if canImport(FoundationModels)
import FoundationModels
#endif

@MainActor
final class SlubSentenceRequest {
  private var task: Task<Void, Never>?
  private(set) var latest = ""
  private var requested = ""
  private var completion = ""

  func cancel() {
    task?.cancel()
    task = nil
    latest = ""
    requested = ""
    completion = ""
  }

  nonisolated static func remaining(_ sentence: String, after text: String) -> String? {
    guard sentence.hasPrefix(text) else { return nil }
    let suffix = String(sentence.dropFirst(text.count))
    let words = suffix.split(separator: " ")
    guard words.count >= 2, suffix.count >= 7, suffix.count <= 220,
          !suffix.contains(where: { $0.isNewline || "/@#<>{}`".contains($0) }) else { return nil }
    return suffix
  }

  func retained(_ text: String, fallback: String?) -> String? {
    if !latest.isEmpty, text.hasPrefix(latest), completion.hasPrefix(text), completion != text {
      let rest = String(completion.dropFirst(text.count))
      latest = text
      return rest
    }
    guard let fallback else { return nil }
    cancel()
    latest = text
    completion = text + fallback
    return fallback
  }

  func update(_ text: String, display: @escaping (String) -> Void) {
    #if canImport(FoundationModels)
    guard #available(iOS 26, macCatalyst 26, *),
          case .available = SystemLanguageModel.default.availability,
          text.count >= 11, text.count <= 320, text.split(separator: " ").count >= 3,
          !text.contains(where: { $0.isNewline || "/\\@#:<>{}`=".contains($0) }),
          text.last?.isLetter == true || text.last == " " else { cancel(); return }
    if !text.hasPrefix(latest) { cancel() }
    latest = text
    if let suffix = Self.remaining(completion, after: text) { display(suffix); return }
    let prompt = text.trimmingCharacters(in: .whitespaces)
    guard task == nil, prompt != requested else { return }
    requested = prompt
    task = Task { [weak self] in
      if !text.hasSuffix(" ") { try? await Task.sleep(for: .milliseconds(100)) }
      guard !Task.isCancelled else { return }
      let session = LanguageModelSession(instructions: """
        Continue an unfinished message as inline autocomplete. Supply only the missing end of this sentence, in the writer's voice, through the final punctuation, including any clauses after a comma. Never answer the message or repeat the input.
        """)
      let response = try? await session.respond(to: prompt, options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 48))
      guard !Task.isCancelled, let self else { return }
      task = nil
      if let result = response?.content.trimmingCharacters(in: .whitespacesAndNewlines), !result.isEmpty,
         !result.hasPrefix(prompt) {
        completion = prompt + (result.first?.isLetter == true ? " " : "") + result
        if let suffix = Self.remaining(completion, after: latest) { display(suffix); return }
      }
      if latest != text { update(latest, display: display) }
    }
    #endif
  }
}
