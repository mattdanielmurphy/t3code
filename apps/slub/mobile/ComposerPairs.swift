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
  private static let sentence = try! NSRegularExpression(pattern: #"(?:^|[.!?]["'’”)*]*)[\s("“]*$"#)
  private var proseEnabled = false
  private var typedStart = 0
  private var typedEnd: Int?
  private static let checker = UITextChecker()
  private static var rejected = Set<String>()
  private struct Correction {
    let start: Int
    let original: String
    var replacement: String
    let emphasis: Bool
    let standalone: Bool
    var boundary: String

    var emphaticMarks: Bool {
      emphasis && !boundary.isEmpty && boundary.allSatisfy { $0 == "?" || $0 == "!" }
    }
    var inserted: String {
      guard emphasis else { return replacement + boundary }
      if emphaticMarks && (standalone || boundary != "?") { return "*\(replacement)\(boundary)*" }
      return "*\(replacement)*" + boundary
    }
  }
  private var correction: Correction?

  private func applyCorrection(_ edit: Correction) {
    typedEnd = nil
    selectedRange = NSRange(location: edit.start, length: textStorage.length - edit.start)
    super.insertText(edit.inserted)
    correction = edit
  }
  var literalWord: String?

  private func spelling(_ word: String) -> String? {
    guard (3...24).contains(word.count), word.allSatisfy({ $0.isASCII && $0.isLetter }),
          !literalWords.contains(word[...]),
          word != literalWord, !UITextChecker.hasLearnedWord(word) else { return nil }
    let range = NSRange(location: 0, length: word.utf16.count)
    guard Self.checker.rangeOfMisspelledWord(in: word, range: range, startingAt: 0, wrap: false, language: "en_US") == range,
          let guess = Self.checker.guesses(forWordRange: range, in: word, language: "en_US")?.first,
          guess.allSatisfy({ $0.isASCII && $0.isLowercase }) else { return nil }
    // UIKit supplies ranked guesses without a confidence score. Limit them to
    // one insertion, deletion, substitution or adjacent transposition.
    let common = word.commonPrefix(with: guess).count
    let a = word.dropFirst(common)
    let b = guess.dropFirst(common)
    if a.dropFirst() == b || b.dropFirst() == a || a.dropFirst() == b.dropFirst() ||
       (a.prefix(2).elementsEqual(b.prefix(2).reversed()) && a.dropFirst(2) == b.dropFirst(2)) {
      return guess
    }
    return nil
  }

  func resetProse(_ enabled: Bool) {
    correction = nil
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
    guard !Self.rejected.contains(lower) else { return false }
    // ALL-CAPS names are emphasis with their own casing: OPUS becomes *Opus* (composerProse.ts nameCasing).
    let name = word.count > 1 && word == word.uppercased() ? nameCasing[lower] : nil
    let emphasis = name != nil || (word == word.uppercased() &&
      (emphasisWords.contains(normalized[...]) ||
       (word.count == 2 && contextualEmphasis.firstMatch(in: source as String, range: line) != nil)))
    guard emphasis || (word.dropFirst() == lower.dropFirst() && (word.count > 1 || word == lower)) else { return false }
    var prefix = NSRange(location: line.location, length: range.location - line.location)
    var lead = ""
    if emphasis && (range.location < typedStart || literalPrefix.firstMatch(in: source as String, range: line) != nil) { return false }
    if emphasis, let match = emphasisLead.firstMatch(in: source as String, range: prefix),
       match.range(at: 1).location >= typedStart {
      lead = source.substring(with: match.range(at: 1))
      if Self.rejected.contains(lead.lowercased() + lower) { return false }
      prefix.length -= match.range(at: 1).length
    }
    let start = Self.sentence.firstMatch(in: source as String, range: prefix) != nil
    if lower == "lets" && !start && !emphasis { return false }
    let corrected = !emphasis && (word == lower || start) && contractions[lower] == nil ? spelling(lower) : nil
    var replacement = contractions[lower] ?? corrected ?? name ?? (emphasis ? lower : word)
    replacement = lead.lowercased() + replacement
    if (start && (!lead.isEmpty || name == nil)) || (!emphasis && word.first?.isUppercase == true) || ["i", "i'm", "i'd", "i'll", "i've"].contains(normalized) {
      replacement = replacement.prefix(1).uppercased() + replacement.dropFirst()
    }
    guard emphasis || replacement != word else { return false }
    applyCorrection(Correction(start: NSMaxRange(prefix), original: lead + word + period, replacement: replacement,
                               emphasis: emphasis, standalone: start && lead.isEmpty, boundary: period + boundary))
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
    let last = correction
    correction = nil
    let direct = proseEnabled && canPair && selectedRange.length == 0 && text.utf16.count == 1
    if direct, var last, selectedRange.location == textStorage.length,
       textStorage.length == last.start + last.inserted.utf16.count, textStorage.string.hasSuffix(last.inserted) {
      if last.emphaticMarks && (text == "?" || text == "!") {
        last.boundary += text
        applyCorrection(last)
        return
      }
      // A letter after a period makes this a file name or domain.
      if last.boundary == ".", text.range(of: "^[A-Za-z0-9_-]$", options: .regularExpression) != nil {
        selectedRange = NSRange(location: last.start, length: textStorage.length - last.start)
        super.insertText(last.original + "." + text)
        return
      }
    }
    if direct && " .,!?;:…—–)\n".contains(text) && finishWord(text) { return }
    if typedEnd != selectedRange.location { typedStart = selectedRange.location }
    let continuesWord = text.first?.isLetter == true || (". '’".contains(text) && typedEnd == selectedRange.location)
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
    let last = correction
    correction = nil
    if var last, canPair, selectedRange.length == 0, offset == textStorage.length,
       offset == last.start + last.inserted.utf16.count, textStorage.string.hasSuffix(last.inserted) {
      if last.emphasis {
        // Delete visible characters inside automatic Markdown, never a hidden star.
        if !last.boundary.isEmpty {
          last.boundary.removeLast()
        } else {
          last.replacement.removeLast()
          if last.replacement.isEmpty {
            selectedRange = NSRange(location: last.start, length: offset - last.start)
            super.deleteBackward()
            return
          }
        }
        applyCorrection(last)
        return
      }
      if last.original.lowercased() == last.replacement.lowercased() {
        super.deleteBackward()
        return
      }
      Self.rejected.insert(last.original.trimmingCharacters(in: .punctuationCharacters).lowercased())
      selectedRange = NSRange(location: last.start, length: offset - last.start)
      super.insertText(last.original)
      return
    }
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
