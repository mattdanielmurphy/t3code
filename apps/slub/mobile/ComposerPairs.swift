import UIKit

class SlubPairingTextView: UITextView {
  private static let pairs = ["(": ")", "[": "]", "{": "}", "\"": "\"", "'": "'", "`": "`", "“": "”", "‘": "’"]
  private static let closers = Set(pairs.values)
  private var insertingLiteralText = false
  var isReadOnly = false

  private var canPair: Bool {
    isEditable && !isReadOnly && !insertingLiteralText && markedTextRange == nil
      && undoManager?.isUndoing != true && undoManager?.isRedoing != true
  }

  // Slub Keyboard sends both delimiters in a single insertText, then moves the caret itself.
  override func insertText(_ text: String) {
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
    let offset = selectedRange.location
    guard canPair, selectedRange.length == 0, offset > 0, offset < textStorage.length else {
      super.deleteBackward()
      return
    }
    let source = textStorage.string as NSString
    guard let closer = Self.pairs[source.substring(with: NSRange(location: offset - 1, length: 1))],
          closer == source.substring(with: NSRange(location: offset, length: 1)),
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
