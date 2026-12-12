import UIKit

final class SlubComposerLayout: NSLayoutManager, NSLayoutManagerDelegate {
  var projectPalette: SlubProjectFieldPalette?
  private var spans: [SlubComposerFormatting.Span] = []
  private var hiddenGlyphs = IndexSet()
  private var continuations = IndexSet()
  private var blocks: [SlubComposerProjectFields.Block] = []
  private var activeBlocks = IndexSet()

  override init() {
    super.init()
    delegate = self
  }

  required init?(coder: NSCoder) { nil }

  /// Space above the first line when a project block opens the draft. It sits in that line's fragment
  /// but not its used rect, and on iOS UITextView.sizeThatFits returns the used rects' height, so the
  /// editor adds this back when it reports its content height.
  var leadingSpace: CGFloat {
    blocks.first?.range.location == 0 ? SlubComposerProjectFields.padding + SlubComposerProjectFields.gap : 0
  }

  func updateDocument(attributes: [NSAttributedString.Key: Any], placeholder: UIColor, selection: NSRange) {
    guard let textStorage, let font = attributes[.font] as? UIFont,
          let foreground = attributes[.foregroundColor] as? UIColor,
          let paragraph = attributes[.paragraphStyle] as? NSParagraphStyle else { return }
    textStorage.beginEditing()
    spans = SlubComposerFormatting.apply(to: textStorage, font: font, foreground: foreground, placeholder: placeholder)
    if !blocks.isEmpty || textStorage.string.contains("\u{fffc}") {
      (blocks, continuations) = SlubComposerProjectFields.apply(to: textStorage, paragraphStyle: paragraph)
    }
    textStorage.endEditing()
    updateSelection(selection)
  }

  @discardableResult
  func updateSelection(_ selection: NSRange) -> Bool {
    guard let textStorage else { return false }
    var nextHidden = IndexSet()
    for span in spans where selection.location > NSMaxRange(span.range)
      || NSMaxRange(selection) < span.range.location {
      nextHidden.insert(integersIn: span.opening.location..<NSMaxRange(span.opening))
      nextHidden.insert(integersIn: span.closing.location..<NSMaxRange(span.closing))
    }
    let changedGlyphs = hiddenGlyphs.symmetricDifference(nextHidden)
    hiddenGlyphs = nextHidden
    for run in changedGlyphs.rangeView where run.lowerBound < textStorage.length {
      let range = NSRange(location: run.lowerBound, length: min(run.upperBound, textStorage.length) - run.lowerBound)
      invalidateGlyphs(forCharacterRange: range, changeInLength: 0, actualCharacterRange: nil)
    }

    let nextActive = IndexSet(blocks.indices.filter { blocks[$0].contains(selection) })
    for index in activeBlocks.symmetricDifference(nextActive) where index < blocks.count {
      invalidateDisplay(forCharacterRange: blocks[index].range)
    }
    activeBlocks = nextActive
    return !changedGlyphs.isEmpty
  }

  func layoutManager(
    _ layoutManager: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
    properties: UnsafePointer<NSLayoutManager.GlyphProperty>, characterIndexes: UnsafePointer<Int>,
    font: UIFont, forGlyphRange glyphRange: NSRange
  ) -> Int {
    guard !hiddenGlyphs.isEmpty, let textStorage else { return 0 }
    var replacement = Array(UnsafeBufferPointer(start: properties, count: glyphRange.length))
    var changed = false
    for offset in replacement.indices where hiddenGlyphs.contains(characterIndexes[offset]) {
      let index = characterIndexes[offset]
      let marker = textStorage.attribute(SlubComposerFormatting.delimiter, at: index, effectiveRange: nil)
      let attachment = textStorage.attribute(.attachment, at: index, effectiveRange: nil) as? ComposerTextAttachment
      // Marked-text edits can move the tagged characters before presentation refreshes.
      guard marker != nil || attachment?.token.projectContinuation == true else { continue }
      // Zero-advance control glyphs are neither drawn nor measured, and their character indexes still
      // belong to UITextView's source. Null glyphs looked the same but sent TextKit's line breaker
      // into an endless loop when a wrap point fell next to a hidden marker.
      replacement[offset].insert(.controlCharacter)
      changed = true
    }
    guard changed else { return 0 }
    replacement.withUnsafeBufferPointer { buffer in
      setGlyphs(glyphs, properties: buffer.baseAddress!, characterIndexes: characterIndexes, font: font, forGlyphRange: glyphRange)
    }
    return glyphRange.length
  }

  func layoutManager(
    _ layoutManager: NSLayoutManager, shouldUse action: NSLayoutManager.ControlCharacterAction,
    forControlCharacterAt charIndex: Int
  ) -> NSLayoutManager.ControlCharacterAction {
    hiddenGlyphs.contains(charIndex) ? .zeroAdvancement : action
  }

  func layoutManager(
    _ layoutManager: NSLayoutManager, shouldSetLineFragmentRect fragment: UnsafeMutablePointer<CGRect>,
    lineFragmentUsedRect used: UnsafeMutablePointer<CGRect>, baselineOffset: UnsafeMutablePointer<CGFloat>,
    in container: NSTextContainer, forGlyphRange glyphs: NSRange
  ) -> Bool {
    let (top, bottom) = edgeSpace(forLine: characterRange(forGlyphRange: glyphs, actualGlyphRange: nil))
    guard top > 0 || bottom > 0 else { return false }
    fragment.pointee.size.height += top + bottom
    used.pointee.origin.y += top
    used.pointee.size.height += bottom
    baselineOffset.pointee += top
    return true
  }

  /// Space a line's fragment carries above and below its text because a block opens or closes the
  /// draft. TextKit drops paragraph spacing at the document edges, so the layout adds it here.
  private func edgeSpace(forLine chars: NSRange) -> (top: CGFloat, bottom: CGFloat) {
    guard let last = blocks.last else { return (0, 0) }
    let top = chars.location == 0 ? leadingSpace : 0
    let closesDraft = last.contentEnd == textStorage?.length && NSMaxRange(chars) == last.contentEnd
    return (top, closesDraft ? SlubComposerProjectFields.padding + SlubComposerProjectFields.gap : 0)
  }

  /// Space a line's fragment carries around its text because it opens or closes a block: edge space at
  /// the draft's ends, paragraph spacing (set by SlubComposerProjectFields) everywhere else.
  private func panelSpace(forLine chars: NSRange) -> (top: CGFloat, bottom: CGFloat) {
    let space = SlubComposerProjectFields.padding + SlubComposerProjectFields.gap
    let opens = blocks.contains { $0.range.location == chars.location }
    let closes = blocks.contains { NSMaxRange(chars) == NSMaxRange($0.range) || NSMaxRange(chars) == $0.contentEnd }
    return (opens ? space : 0, closes ? space : 0)
  }

  /// On a block's first or last line UITextView places the caret against the whole line fragment, panel
  /// space included: as tall as the fragment on the first line, at its bottom on the last. Either way it
  /// stuck out of the panel. Fits the caret to the line's text instead.
  func caretRect(_ rect: CGRect, at characterIndex: Int, insetTop: CGFloat) -> CGRect {
    guard !blocks.isEmpty, let textStorage, textStorage.length > 0 else { return rect }
    let string = textStorage.string as NSString
    // After a trailing newline the caret sits on the extra line, which carries no panel space.
    if characterIndex >= string.length && string.character(at: string.length - 1) == 0x0A { return rect }
    var lineGlyphs = NSRange()
    let glyph = glyphIndexForCharacter(at: min(characterIndex, string.length - 1))
    let fragment = lineFragmentRect(forGlyphAt: glyph, effectiveRange: &lineGlyphs).offsetBy(dx: 0, dy: insetTop)
    let space = panelSpace(forLine: characterRange(forGlyphRange: lineGlyphs, actualGlyphRange: nil))
    let textTop = fragment.minY + space.top
    let textBottom = fragment.maxY - space.bottom
    // Only a caret on this line, and only when it leaves the text.
    guard space.top + space.bottom > 0, rect.maxY > fragment.minY, rect.minY < fragment.maxY,
          rect.minY < textTop - 0.5 || rect.maxY > textBottom + 0.5 else { return rect }
    let height = min(rect.height, textBottom - textTop)
    let y = min(max(rect.minY, textTop), textBottom - height)
    return CGRect(x: rect.minX, y: y, width: rect.width, height: height)
  }

  struct ProjectPanel {
    let rect: CGRect
    let active: Bool
  }

  func projectPanels(in container: NSTextContainer, showing visibleGlyphs: NSRange) -> [ProjectPanel] {
    blocks.enumerated().compactMap { index, block in
      let glyphs = glyphRange(forCharacterRange: block.range, actualCharacterRange: nil)
      guard NSIntersectionRange(visibleGlyphs, glyphs).length > 0 else { return nil }
      let first = lineFragmentUsedRect(forGlyphAt: glyphs.location, effectiveRange: nil)
      let last = lineFragmentUsedRect(forGlyphAt: NSMaxRange(glyphs) - 1, effectiveRange: nil)
      let padding = SlubComposerProjectFields.padding
      let endSpace = block.contentEnd == textStorage?.length ? padding + SlubComposerProjectFields.gap : 0
      let rect = CGRect(x: 0, y: first.minY - padding, width: container.size.width,
                        height: last.maxY - first.minY + padding * 2 - endSpace)
      return ProjectPanel(rect: rect, active: activeBlocks.contains(index))
    }
  }

  override func drawBackground(forGlyphRange glyphsToShow: NSRange, at origin: CGPoint) {
    if !blocks.isEmpty, let palette = projectPalette, let container = textContainers.first,
       let context = UIGraphicsGetCurrentContext() {
      for panel in projectPanels(in: container, showing: glyphsToShow) {
        let rect = panel.rect.offsetBy(dx: origin.x, dy: origin.y)
        let shape = UIBezierPath(roundedRect: rect, cornerRadius: 8)
        palette.surface.setFill()
        shape.fill()
        let rule = panel.active ? palette.active : palette.border
        context.saveGState()
        shape.addClip()
        rule.setFill()
        UIRectFill(CGRect(x: rect.minX, y: rect.minY, width: 2, height: rect.height))
        context.restoreGState()
        // The light fill is barely darker than the glass behind it; the resting outline keeps the field visible.
        let outline = UIBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 8)
        rule.setStroke()
        outline.lineWidth = 1
        outline.stroke()
      }
    }
    super.drawBackground(forGlyphRange: glyphsToShow, at: origin)
  }
}
