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

  private static let word = try! NSRegularExpression(pattern: #"(?:^|[\s("“\[])([A-Za-z]+(?:['’][A-Za-z]+)?)$"#)
  private static let technical = try! NSRegularExpression(pattern: #"^\s*(?:[/#>@]|\$(?![0-9]|\.[0-9])|(?:git|bun|cd|echo|curl|sudo|const|var|func|import|export|def|return|pip|ls|mkdir|ssh|python|python3|docker|node|xcodebuild)(?:\s|$))"#)
  private static let sentence = try! NSRegularExpression(pattern: #"(?:^|[.!?]["'’”)*]*)[\s("“]*$"#)

  private static func ordinaryCapital(_ word: String) -> Bool {
    if emphasisWords.contains(word[...]) { return true }
    guard !literalWords.contains(word[...]), (5...24).contains(word.count),
          word.utf8.allSatisfy({ (97...122).contains($0) }) else { return false }
    let ending = ["ing", "ed", "s"].first(where: { word.hasSuffix($0) })
    let stem = word.dropLast(ending?.count ?? 0)
    if ending != nil && stem.count >= 4 && emphasisWords.contains(stem) { return true }
    // Match the desktop vocabulary fallback for regular inflections and compounds.
    for base in (ending == nil ? [word[...]] : [word[...], stem]) where base.count >= 6 {
      for count in 3...(base.count - 3) {
        let left = base.prefix(count)
        let right = base.dropFirst(count)
        if (emphasisWords.contains(left) && (emphasisWords.contains(right) || compoundNameStems.contains(right)))
          || (compoundNameStems.contains(left) && emphasisWords.contains(right)) { return true }
      }
    }
    return false
  }

  private var proseEnabled = false
  private let hintLine = CAShapeLayer()
  private(set) var shortcutLetters: [Int] = []
  private var typedStart = 0
  private var typedEnd: Int?
  private static let checker = UITextChecker()
  private static var rejected = Set<String>()
  private struct Correction {
    let start: Int
    let original: String
    let replacement: String
    let emphasis: Bool
    let bold: Bool
    let standalone: Bool
    var boundary: String
    let previousInserted: String?

    var emphaticMarks: Bool {
      emphasis && !boundary.isEmpty && boundary.allSatisfy { $0 == "?" || $0 == "!" }
    }
    var inserted: String {
      guard emphasis else { return replacement + boundary }
      let mark = bold ? "**" : "*"
      if emphaticMarks && (standalone || boundary != "?") { return "\(mark)\(replacement)\(boundary)\(mark)" }
      return "\(mark)\(replacement)\(mark)" + boundary
    }
  }
  private var correction: Correction?
  private var emphasisChain: Correction?

  private func invalidateTyping() {
    typedEnd = nil
    correction = nil
    emphasisChain = nil
  }

  override var selectedRange: NSRange {
    get { super.selectedRange }
    set {
      if newValue != super.selectedRange { invalidateTyping() }
      super.selectedRange = newValue
    }
  }

  override var selectedTextRange: UITextRange? {
    get { super.selectedTextRange }
    set {
      let previous = selectedRange
      super.selectedTextRange = newValue
      if selectedRange != previous { invalidateTyping() }
    }
  }

  override func replace(_ range: UITextRange, withText text: String) {
    insertLiterally { super.replace(range, withText: text) }
  }

  override func setMarkedText(_ markedText: String?, selectedRange: NSRange) {
    insertLiterally { super.setMarkedText(markedText, selectedRange: selectedRange) }
  }

  private func applyCorrection(_ edit: Correction) {
    typedEnd = nil
    selectedRange = NSRange(location: edit.start, length: selectedRange.location - edit.start)
    super.insertText(edit.inserted)
    correction = edit
    emphasisChain = edit.emphasis && edit.boundary == " " ? edit : nil
  }
  var literalWord: String?

  private func spelling(_ word: String) -> String? {
    guard (3...24).contains(word.count), word.allSatisfy({ $0.isASCII && $0.isLetter }),
          !literalWords.contains(word[...]),
          word != literalWord?.lowercased(), !UITextChecker.hasLearnedWord(word) else { return nil }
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

  // Underline only matching initials, outside text storage, the clipboard and the undo stack.
  private func clearShortcut() {
    shortcutLetters = []
    hintLine.removeFromSuperlayer()
  }

  private func discoverShortcut() {
    guard typedEnd == textStorage.length, selectedRange.location == typedEnd, markedTextRange == nil else { return }
    let tail = String(textStorage.string.suffix(96))
    guard let key = ProseRules.hint(tail), let phrase = ProseRules.shortcuts[key],
          String(phrase.split(separator: " ").compactMap(\.first)).lowercased() == key,
          !Self.rejected.contains(key) else { return }
    let words = tail.split(whereSeparator: { $0.isWhitespace }).suffix(key.count)
    shortcutLetters = words.map { textStorage.length - tail[$0.startIndex...].utf16.count }
    hintLine.lineWidth = 1
    hintLine.lineDashPattern = [1, 1]
    layer.addSublayer(hintLine)
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard !shortcutLetters.isEmpty else { return }
    guard selectedRange == NSRange(location: textStorage.length, length: 0),
          typedEnd == textStorage.length, markedTextRange == nil else { clearShortcut(); return }
    let path = UIBezierPath()
    for index in shortcutLetters {
      guard index < textStorage.length else { clearShortcut(); return }
      let glyphs = layoutManager.glyphRange(forCharacterRange: NSRange(location: index, length: 1), actualCharacterRange: nil)
      let rect = layoutManager.boundingRect(forGlyphRange: glyphs, in: textContainer)
      let y = rect.maxY + textContainerInset.top
      path.move(to: CGPoint(x: rect.minX + textContainerInset.left, y: y))
      path.addLine(to: CGPoint(x: rect.maxX + textContainerInset.left, y: y))
    }
    hintLine.strokeColor = UIColor.secondaryLabel.resolvedColor(with: traitCollection).cgColor
    hintLine.path = path.cgPath
  }

  func resetProse(_ enabled: Bool) {
    clearShortcut()
    invalidateTyping()
    proseEnabled = enabled
  }

  @discardableResult
  func finishWord(_ boundary: String) -> Bool {
    let end = selectedRange.location
    guard canPair, typedEnd == end, selectedRange.length == 0, end > 0, end <= textStorage.length else { return false }
    let document = textStorage.string as NSString
    // Autopaired delimiters and later paragraphs can follow the caret. Never consume a word suffix.
    if end < document.length {
      let after = document.substring(with: document.rangeOfComposedCharacterSequence(at: end))
      guard after.first?.isWhitespace == true || ")]}.,!?;:…—–".contains(after)
        || (boundary == " " && after.first?.isLetter == true) else { return false }
    }
    let source = document.substring(to: end) as NSString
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
    guard range.location >= typedStart, word == word.uppercased() || !Self.rejected.contains(lower) else { return false }
    if let match = contextualIts.firstMatch(in: source as String, range: line),
       match.range(at: 1).location >= typedStart {
      let span = match.range(at: 1)
      let phrase = source.substring(with: span)
      if !Self.rejected.contains(phrase.lowercased()), !Self.rejected.contains("its") {
        applyCorrection(Correction(start: span.location, original: phrase + period,
                                   replacement: String(phrase.prefix(2)) + "'" + phrase.dropFirst(2),
                                   emphasis: false, bold: false, standalone: false, boundary: period + boundary,
                                   previousInserted: nil))
        return true
      }
    }
    let activeChain: Correction? = {
      guard let chain = emphasisChain, chain.emphasis, chain.boundary == " ", matchesSpan(chain) else { return nil }
      return chain
    }()
    let contextualMatch: Bool = {
      guard word.count == 2 else { return false }
      if contextualEmphasis.firstMatch(in: source as String, range: line) != nil { return true }
      guard let chain = activeChain,
            chain.start >= line.location,
            chain.start + chain.inserted.utf16.count == range.location else { return false }
      let before = source.substring(with: NSRange(location: line.location, length: chain.start - line.location))
      let plain = before + chain.replacement + " " + word
      return contextualEmphasis.firstMatch(in: plain, range: NSRange(location: 0, length: plain.utf16.count)) != nil
    }()
    // ALL-CAPS names are emphasis with their own casing: OPUS becomes *Opus* (composerProse.ts nameCasing).
    let name = word.count > 1 && word == word.uppercased() ? nameCasing[lower] : nil
    let emphasis = name != nil || (word == word.uppercased() &&
      (Self.ordinaryCapital(normalized) || contextualMatch))
    guard emphasis || ProseRules.emoji[lower] != nil || (word.dropFirst() == lower.dropFirst() && (word.count > 1 || word == lower)) else { return false }
    var prefix = NSRange(location: line.location, length: range.location - line.location)
    var lead = ""
    if (emphasis || ProseRules.emoji[lower] != nil) && (range.location < typedStart || literalPrefix.firstMatch(in: source as String, range: line) != nil) { return false }
    if emphasis, let match = emphasisLead.firstMatch(in: source as String, range: prefix),
       match.range(at: 1).location >= typedStart {
      lead = source.substring(with: match.range(at: 1))
      if Self.rejected.contains(lead.lowercased() + lower) { return false }
      prefix.length -= match.range(at: 1).length
    }
    let mergeChain = emphasis ? activeChain.flatMap { chain in
      chain.start + chain.inserted.utf16.count == NSMaxRange(prefix) ? chain : nil
    } : nil
    let start = mergeChain == nil && Self.sentence.firstMatch(in: source as String, range: prefix) != nil
    if lower == "lets" && !start && !emphasis { return false }
    let contextualName = literalWord.flatMap { candidate -> String? in
      guard candidate.lowercased() == lower, candidate != lower, candidate != candidate.uppercased() else { return nil }
      return candidate
    }
    let shared = emphasis ? nil : (ProseRules.emoji[lower] ?? contextualName ?? ProseRules.replacement(word, sentenceStart: start))
    let corrected = shared == nil && !emphasis && (word == lower || start) && contractions[lower] == nil ? spelling(lower) : nil
    var replacement = shared ?? contractions[lower] ?? corrected ?? name ?? (emphasis ? lower : word)
    if ["i", "i'm", "i'd", "i'll", "i've"].contains(normalized) {
      replacement = replacement.prefix(1).uppercased() + replacement.dropFirst()
    }
    replacement = lead.lowercased() + replacement
    let needsCapital = (start && (!lead.isEmpty || name == nil)) || (!emphasis && word.first?.isUppercase == true)
    if needsCapital && (emphasis || (ProseRules.names[lower] == nil && contextualName == nil)) {
      replacement = replacement.prefix(1).uppercased() + replacement.dropFirst()
    }
    guard emphasis || replacement != word else { return false }
    if let mergeChain {
      applyCorrection(Correction(start: mergeChain.start,
                                 original: lead + word + period,
                                 replacement: mergeChain.replacement + " " + replacement,
                                 emphasis: true, bold: true, standalone: mergeChain.standalone,
                                 boundary: period + boundary,
                                 previousInserted: mergeChain.inserted))
    } else {
      applyCorrection(Correction(start: NSMaxRange(prefix), original: lead + word + period, replacement: replacement,
                                 emphasis: emphasis, bold: false, standalone: start && lead.isEmpty,
                                 boundary: period + boundary, previousInserted: nil))
    }
    if lower == "its" && !emphasis && boundary == " " { typedEnd = selectedRange.location }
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
    clearShortcut()
    let last = correction
    correction = nil
    let direct = proseEnabled && canPair && selectedRange.length == 0 && text.utf16.count == 1
    if direct, var last, matchesCorrection(last) {
      if last.emphaticMarks && (text == "?" || text == "!") {
        last.boundary += text
        applyCorrection(last)
        return
      }
      // A letter after a period makes this a file name or domain.
      if last.boundary == ".", text.range(of: "^[A-Za-z0-9_-]$", options: .regularExpression) != nil {
        selectedRange = NSRange(location: last.start, length: last.inserted.utf16.count)
        let original = last.original.hasSuffix(".") ? last.original : last.original + "."
        super.insertText((last.previousInserted ?? "") + original + text)
        return
      }
    }
    if direct && " .,!?;:…—–)\n".contains(text) && finishWord(text) { return }
    let offset = selectedRange.location
    let selectionLength = selectedRange.length
    let length = textStorage.length
    let replacingSelection = proseEnabled && canPair && selectionLength > 0 &&
      text.utf16.count == 1 && text.first?.isLetter == true
    let continuesRun = direct && typedEnd == offset
    let proseStart = continuesRun ? typedStart : offset
    let continuesWord = text.first?.isLetter == true || (". '’".contains(text) && continuesRun)
    let activeChain: Correction? = {
      guard direct && continuesWord, let chain = emphasisChain, matchesSpan(chain) else { return nil }
      let chainEnd = chain.start + chain.inserted.utf16.count
      return offset >= chainEnd && proseStart == chainEnd ? chain : nil
    }()
    typedEnd = nil
    emphasisChain = nil
    defer {
      if (direct && continuesWord || replacingSelection) &&
         textStorage.length == length - selectionLength + 1 &&
         selectedRange == NSRange(location: offset + 1, length: 0) &&
         (textStorage.string as NSString).substring(with: NSRange(location: offset, length: 1)) == text {
        typedStart = proseStart
        typedEnd = offset + 1
        emphasisChain = activeChain
      }
      if direct && text == " " && !Self.insideCode(textStorage.string as NSString, at: selectedRange.location) {
        discoverShortcut()
      }
    }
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

  private func matchesSpan(_ edit: Correction) -> Bool {
    let range = NSRange(location: edit.start, length: edit.inserted.utf16.count)
    return NSMaxRange(range) <= textStorage.length
      && (textStorage.string as NSString).substring(with: range) == edit.inserted
  }

  private func matchesCorrection(_ edit: Correction) -> Bool {
    let end = edit.start + edit.inserted.utf16.count
    return selectedRange == NSRange(location: end, length: 0) && matchesSpan(edit)
  }

  override func deleteBackward() {
    clearShortcut()
    let offset = selectedRange.location
    let last = correction
    let chain = emphasisChain
    let inTypedRun = proseEnabled && canPair && selectedRange.length == 0 &&
      typedEnd == offset && offset > typedStart && offset <= textStorage.length
    invalidateTyping()
    if let last, canPair, matchesCorrection(last) {
      if !last.emphasis && last.original.lowercased() == last.replacement.lowercased() {
        super.deleteBackward()
        return
      }
      if !last.emphasis {
        Self.rejected.insert(last.original.trimmingCharacters(in: .punctuationCharacters).lowercased())
      }
      selectedRange = NSRange(location: last.start, length: offset - last.start)
      super.insertText((last.previousInserted ?? "") + last.original)
      return
    }
    if inTypedRun {
      let length = textStorage.length
      let lastCharacter = (textStorage.string as NSString).rangeOfComposedCharacterSequence(at: offset - 1)
      super.deleteBackward()
      if lastCharacter.length == 1 && textStorage.length == length - 1 &&
         selectedRange == NSRange(location: offset - 1, length: 0) {
        typedEnd = offset - 1
        if let chain, matchesSpan(chain), offset - 1 >= chain.start + chain.inserted.utf16.count {
          emphasisChain = chain
        }
      }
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
    invalidateTyping()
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
