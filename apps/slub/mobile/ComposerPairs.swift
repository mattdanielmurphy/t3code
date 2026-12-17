import UIKit

class SlubPairingTextView: UITextView {
  private static let pairs = ["(": ")", "[": "]", "{": "}", "\"": "\"", "'": "'", "`": "`", "“": "”", "‘": "’"]
  private static let closers = Set(pairs.values)
  private static let ticks = try! NSRegularExpression(pattern: #"(?<![\\`])`+"#)

  private static func insideCode(_ source: NSString, at offset: Int) -> Bool {
    var width = 0
    ticks.enumerateMatches(in: source as String, range: NSRange(location: 0, length: offset)) { match, _, _ in
      guard let match else { return }
      if width == 0 { width = match.range.length }
      else if width == match.range.length { width = 0 }
    }
    return width != 0
  }

  private static let word = try! NSRegularExpression(pattern: #"(?:^|[\s("“])([A-Za-z]+(?:['’][A-Za-z]+)?)$"#)
  private static let technical = try! NSRegularExpression(pattern: #"^\s*(?:[/#>$@]|(?:git|bun|cd|echo|curl|sudo|const|var|func|import|export|def|return|pip|ls|mkdir|ssh|python|python3|docker|node|xcodebuild)(?:\s|$))"#)
  private static let sentence = try! NSRegularExpression(pattern: #"(?:^|[.!?]["'’”)]*)[\s("“]*$"#)
  private var proseEnabled = false
  private var typedEnd: Int?

  func resetProse(_ enabled: Bool) {
    proseEnabled = enabled
    typedEnd = nil
  }

  @discardableResult
  func finishWord(_ boundary: String) -> Bool {
    let end = textStorage.length
    guard canPair, typedEnd == end, selectedRange == NSRange(location: end, length: 0), end > 0 else { return false }
    let source = textStorage.string as NSString
    let period = source.hasSuffix(".") ? "." : ""
    var line = source.lineRange(for: NSRange(location: end, length: 0))
    line.length -= period.utf16.count
    guard let match = Self.word.firstMatch(in: source as String, range: line),
          Self.technical.firstMatch(in: source as String, range: line) == nil,
          !Self.insideCode(source, at: end) else { return false }
    let range = match.range(at: 1)
    let word = source.substring(with: range)
    let lower = word.lowercased()
    let normalized = lower.replacingOccurrences(of: "’", with: "'")
    let emphasis = word == word.uppercased() && emphasisWords.contains(normalized[...])
    guard emphasis || (word.dropFirst() == lower.dropFirst() && (word.count > 1 || word == lower)) else { return false }
    let prefix = NSRange(location: line.location, length: range.location - line.location)
    let start = Self.sentence.firstMatch(in: source as String, range: prefix) != nil
    if lower == "lets" && !start && !emphasis { return false }
    var replacement = contractions[lower] ?? (emphasis ? lower : word)
    if start || (!emphasis && word.first?.isUppercase == true) || ["i", "i'm", "i'd", "i'll", "i've"].contains(normalized) {
      replacement = replacement.prefix(1).uppercased() + replacement.dropFirst()
    }
    guard emphasis || replacement != word else { return false }
    typedEnd = nil
    selectedRange = NSRange(location: range.location, length: end - range.location)
    super.insertText((emphasis ? "*\(replacement)*" : replacement) + period + boundary)
    return true
  }

  private var insertingLiteralText = false
  var isReadOnly = false

  private var canPair: Bool {
    isEditable && !isReadOnly && !insertingLiteralText && markedTextRange == nil
      && undoManager?.isUndoing != true && undoManager?.isRedoing != true
  }

  // Slub Keyboard sends both delimiters in a single insertText, then moves the caret itself.
  override func insertText(_ text: String) {
    let direct = proseEnabled && canPair && selectedRange.length == 0 && text.utf16.count == 1
    if direct && " ,!?;:\n".contains(text) && finishWord(text) { return }
    let continuesWord = text.first?.isLetter == true || (text == "." && typedEnd == selectedRange.location)
    typedEnd = direct && continuesWord ? selectedRange.location + 1 : nil
    guard text.utf16.count == 1, Self.pairs[text] != nil || Self.closers.contains(text), canPair else {
      super.insertText(text)
      return
    }
    let source = textStorage.string as NSString
    let range = selectedRange
    let start = range.location
    let end = NSMaxRange(range)
    let before = start == 0 ? "" : source.substring(with: source.rangeOfComposedCharacterSequence(at: start - 1))
    let after = end == source.length ? "" : source.substring(with: source.rangeOfComposedCharacterSequence(at: end))
    if !(text == "`" && after == "`") && Self.insideCode(source, at: start) {
      super.insertText(text)
      return
    }
    if range.length == 0 && text == after && Self.closers.contains(text) && before != "\\" {
      selectedRange = NSRange(location: start + 1, length: 0)
      return
    }
    guard let close = Self.pairs[text] else {
      super.insertText(text)
      return
    }
    let selected = source.substring(with: range)
    if range.length == 0 {
      let atBoundary = after.isEmpty || after.first?.isWhitespace == true || ")]}.,!?;:'\"’”`".contains(after)
      let startsFence = text == "`" && before == "`" && start >= 2 && source.character(at: start - 2) == "`".utf16.first
      if !atBoundary || before == "\\" || startsFence || ("'\"`‘“".contains(text) && Self.isWord(before)) {
        super.insertText(text)
        return
      }
    } else if selected.contains("\u{fffc}") || (text == "'" && (Self.isWord(before) || Self.isWord(after))) {
      super.insertText(text)
      return
    }
    super.insertText(text + selected + close)
    selectedRange = NSRange(location: start + 1, length: range.length)
  }

  private static func isWord(_ character: String) -> Bool {
    character == "_" || character.first?.isLetter == true || character.first?.isNumber == true
  }

  override func deleteBackward() {
    typedEnd = nil
    let offset = selectedRange.location
    guard canPair, selectedRange.length == 0, offset > 0, offset < textStorage.length else {
      super.deleteBackward()
      return
    }
    let source = textStorage.string as NSString
    guard let closer = Self.pairs[source.substring(with: NSRange(location: offset - 1, length: 1))],
          closer == source.substring(with: NSRange(location: offset, length: 1)),
          closer == "`" || !Self.insideCode(source, at: offset),
          offset < 2 || source.character(at: offset - 2) != "\\".utf16.first,
          let start = position(from: beginningOfDocument, offset: offset - 1),
          let end = position(from: start, offset: 2),
          let pair = textRange(from: start, to: end) else {
      super.deleteBackward()
      return
    }
    replace(pair, withText: "")
  }

  private func insertLiterally(_ insert: () -> Void) {
    let previous = insertingLiteralText
    insertingLiteralText = true
    defer { insertingLiteralText = previous }
    insert()
  }

  override func paste(_ sender: Any?) {
    insertLiterally { super.paste(sender) }
  }

  override func paste(itemProviders: [NSItemProvider]) {
    insertLiterally { super.paste(itemProviders: itemProviders) }
  }

  override func insertDictationResult(_ dictationResult: [UIDictationPhrase]) {
    // This UITextInput method is optional. Some UIKit versions only implement insertText.
    insertLiterally {
      if UITextView.instancesRespond(to: #selector(UITextInput.insertDictationResult(_:))) {
        super.insertDictationResult(dictationResult)
      } else if !dictationResult.isEmpty {
        super.insertText(dictationResult.map(\.text).joined())
      }
    }
  }
}
