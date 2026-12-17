import UIKit

// The preview lives outside textStorage. It scrolls with the caret, but
// contributes no glyphs to the source, selection, clipboard or undo history.
final class SlubComposerPrediction: UIButton {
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
    guard let editor, end > 0, editor.textStorage.length == end,
          let font = editor.font, let selection = editor.selectedTextRange else {
      isHidden = true
      return
    }
    let caret = editor.caretRect(for: selection.end)
    let available = editor.bounds.width - caret.maxX - editor.textContainerInset.right
      - editor.textContainer.lineFragmentPadding - 4
    // Show and accept the same whole words, even on a narrow phone.
    var text = suffix[...]
    var width: CGFloat = 0
    while !text.isEmpty {
      width = ceil((String(text) as NSString).size(withAttributes: [.font: font]).width)
      if width <= available { break }
      text = text[..<(text.lastIndex(of: " ") ?? text.startIndex)]
    }
    isHidden = text.isEmpty || editor.markedTextRange != nil ||
      editor.selectedRange != NSRange(location: end, length: 0)
    guard !isHidden else { return }
    if titleLabel?.font != font { titleLabel?.font = font }
    if currentTitle != String(text) { setTitle(String(text), for: .normal) }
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

  func accept() {
    guard let editor, superview === editor, !isHidden, editor.isEditable,
          editor.markedTextRange == nil, editor.textStorage.length == end,
          editor.selectedRange == NSRange(location: end, length: 0),
          let text = currentTitle else { return }
    removeFromSuperview()
    editor.insertText(text)
  }
}
