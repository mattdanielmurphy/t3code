import UIKit

struct SlubProjectFieldPalette {
  let surface: UIColor
  let border: UIColor
  let active: UIColor
}

enum SlubComposerProjectFields {
  static let indent: CGFloat = 12
  static let trailingInset: CGFloat = 10
  static let padding: CGFloat = 4
  static let gap: CGFloat = 2

  struct Block: Equatable {
    let range: NSRange
    let contentEnd: Int

    func contains(_ selection: NSRange) -> Bool {
      if selection.length == 0 {
        return selection.location >= range.location && selection.location <= contentEnd
      }
      return selection.location < contentEnd && NSMaxRange(selection) > range.location
    }
  }

  private struct Paragraph {
    let range: NSRange
    let contentEnd: Int
    let projectId: String
    let blockId: String
  }

  static func apply(to text: NSTextStorage, paragraphStyle: NSParagraphStyle) -> ([Block], IndexSet) {
    let full = NSRange(location: 0, length: text.length)
    let source = text.string as NSString
    var paragraphs: [Paragraph] = []
    var continuations = IndexSet()
    text.enumerateAttribute(.attachment, in: full) { value, range, _ in
      guard let chip = value as? ComposerTextAttachment, chip.token.type == "project",
            let blockId = chip.token.projectBlockId, let projectId = chip.token.projectId else { return }
      if chip.token.projectContinuation == true {
        continuations.insert(integersIn: range.location..<NSMaxRange(range))
      }
      var start = 0
      var end = 0
      var contentsEnd = 0
      source.getParagraphStart(&start, end: &end, contentsEnd: &contentsEnd, for: range)
      guard paragraphs.last?.range.location != start else { return }
      paragraphs.append(Paragraph(
        range: NSRange(location: start, length: end - start), contentEnd: contentsEnd,
        projectId: projectId, blockId: blockId
      ))
    }

    var blocks: [Block] = []
    var blockStart = 0
    var cursor = 0
    for (index, paragraph) in paragraphs.enumerated() {
      let previous = index > 0 ? paragraphs[index - 1] : nil
      let next = index + 1 < paragraphs.count ? paragraphs[index + 1] : nil
      let first = !areContiguous(previous, paragraph)
      let last = !areContiguous(paragraph, next)
      if first { blockStart = paragraph.range.location }
      if last {
        blocks.append(Block(
          range: NSRange(location: blockStart, length: NSMaxRange(paragraph.range) - blockStart),
          contentEnd: paragraph.contentEnd
        ))
      }
      setStyle(paragraphStyle, in: NSRange(location: cursor, length: paragraph.range.location - cursor), on: text)
      let style = paragraphStyle.mutableCopy() as! NSMutableParagraphStyle
      style.firstLineHeadIndent = indent
      style.headIndent = indent
      style.tailIndent = -trailingInset
      style.paragraphSpacingBefore = first ? padding + gap : 0
      style.paragraphSpacing = last ? padding + gap : 0
      setStyle(style, in: paragraph.range, on: text)
      cursor = NSMaxRange(paragraph.range)
    }
    setStyle(paragraphStyle, in: NSRange(location: cursor, length: full.length - cursor), on: text)
    return (blocks, continuations)
  }

  private static func areContiguous(_ left: Paragraph?, _ right: Paragraph?) -> Bool {
    guard let left, let right else { return false }
    return left.projectId == right.projectId && left.blockId == right.blockId
      && NSMaxRange(left.range) == right.range.location
  }

  private static func setStyle(_ style: NSParagraphStyle, in range: NSRange, on text: NSTextStorage) {
    guard range.length > 0 else { return }
    var changes: [NSRange] = []
    text.enumerateAttribute(.paragraphStyle, in: range) { value, run, _ in
      if (value as? NSParagraphStyle) != style { changes.append(run) }
    }
    for change in changes { text.addAttribute(.paragraphStyle, value: style, range: change) }
  }
}

final class SlubProjectChipAttachment: ComposerTextAttachment {
  private let title: NSAttributedString
  private let icon: UIImage?
  private let arrow: UIImage?
  private let palette: SlubProjectFieldPalette
  private let iconSide: CGFloat
  private let lineHeight: CGFloat
  private let padding: CGFloat = 6
  private let gap: CGFloat = 4
  private let baseline: CGFloat
  private var rendered: (width: CGFloat, image: UIImage)?

  init(token: ComposerTokenPayload, icon: UIImage?, font: UIFont, color: UIColor, palette: SlubProjectFieldPalette) {
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingMiddle
    self.title = NSAttributedString(string: token.label, attributes: [
      .font: font, .foregroundColor: color, .paragraphStyle: paragraph,
    ])
    self.icon = icon
    self.arrow = UIImage(systemName: "arrow.up.forward", withConfiguration:
      UIImage.SymbolConfiguration(pointSize: font.pointSize * 0.76, weight: .medium)
    )?.withTintColor(color, renderingMode: .alwaysOriginal)
    self.palette = palette
    self.iconSide = font.pointSize
    let height = ceil(font.ascender - font.descender) + 2
    self.lineHeight = height
    self.baseline = font.ascender - height + 1
    super.init(token: token, image: nil, size: .zero, baselineOffset: 0)
  }

  required init?(coder: NSCoder) { nil }

  private var iconSpace: CGFloat { icon == nil ? 0 : iconSide + gap }
  private var arrowSpace: CGFloat { arrow.map { $0.size.width + gap } ?? 0 }

  override func attachmentBounds(
    for textContainer: NSTextContainer?, proposedLineFragment lineFrag: CGRect,
    glyphPosition position: CGPoint, characterIndex charIndex: Int
  ) -> CGRect {
    if token.projectContinuation == true { return .zero }
    let desired = ceil(padding * 2 + iconSpace + title.size().width + arrowSpace)
    let width = min(desired, max(0, lineFrag.width - (textContainer?.lineFragmentPadding ?? 0) * 2))
    return CGRect(x: 0, y: baseline, width: width, height: lineHeight)
  }

  override func image(forBounds bounds: CGRect, textContainer: NSTextContainer?, characterIndex: Int) -> UIImage? {
    guard bounds.width > 0, bounds.height > 0 else { return nil }
    if let rendered, rendered.width == bounds.width { return rendered.image }
    let rect = CGRect(origin: .zero, size: bounds.size)
    let format = UIGraphicsImageRendererFormat.preferred()
    let renderer = UIGraphicsImageRenderer(size: rect.size, format: format)
    let image = renderer.image { _ in
      let strokeWidth = 1 / format.scale
      let shape = UIBezierPath(roundedRect: rect.insetBy(dx: strokeWidth / 2, dy: strokeWidth / 2), cornerRadius: 4)
      palette.surface.setFill()
      shape.fill()
      palette.border.setStroke()
      shape.lineWidth = strokeWidth
      shape.stroke()
      if let icon {
        icon.draw(in: CGRect(x: padding, y: (rect.height - iconSide) / 2, width: iconSide, height: iconSide))
      }
      if let arrow {
        arrow.draw(at: CGPoint(x: rect.width - padding - arrow.size.width, y: (rect.height - arrow.size.height) / 2))
      }
      title.draw(in: CGRect(
        x: padding + iconSpace, y: 1, width: max(0, rect.width - padding * 2 - iconSpace - arrowSpace),
        height: rect.height - 2
      ))
    }
    rendered = (bounds.width, image)
    return image
  }
}
