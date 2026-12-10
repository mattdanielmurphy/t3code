import UIKit

/// Style the prompt source in place so mentions, selection offsets, undo and the text sent to the agent stay aligned.
enum SlubComposerFormatting {
  private static let rendered = NSAttributedString.Key("SlubComposerFormatting")
  private static let spans = try! NSRegularExpression(pattern:
    #"(?ms)^`{3,}[^\n]*\n.*?(?:^`{3,}[^\n]*$|\z)|(?<!\\)`[^`\n]*`|(?<![\\*])\*\*([^*\n]+?)\*\*(?!\*)|(?<![\\*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)|<u>([^\n<>]+)</u>"#)

  static func apply(to text: NSMutableAttributedString, font: UIFont) {
    let full = NSRange(location: 0, length: text.length)
    let source = text.string
    var prior: [NSRange] = []
    text.enumerateAttribute(rendered, in: full) { value, range, _ in
      if value != nil { prior.append(range) }
    }
    guard !prior.isEmpty || source.contains("*") || source.contains("<u>") else { return }
    text.beginEditing()
    defer { text.endEditing() }
    for range in prior {
      text.removeAttribute(rendered, range: range)
      text.removeAttribute(.underlineStyle, range: range)
      text.addAttribute(.font, value: font, range: range)
    }
    spans.enumerateMatches(in: source, range: full) { match, _, _ in
      guard let match else { return }
      for index in 1...3 where match.range(at: index).location != NSNotFound {
        let range = match.range(at: index)
        // Attachments have their own fonts, metrics and tap behavior.
        guard !(source as NSString).substring(with: range).contains("\u{fffc}") else { continue }
        text.addAttribute(rendered, value: true, range: range)
        if index == 3 {
          text.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range)
        } else {
          let trait: UIFontDescriptor.SymbolicTraits = index == 1 ? .traitBold : .traitItalic
          let fallback = UIFont.systemFont(ofSize: font.pointSize).fontDescriptor
          if let face = font.fontDescriptor.withSymbolicTraits(trait) ?? fallback.withSymbolicTraits(trait) {
            text.addAttribute(.font, value: UIFont(descriptor: face, size: font.pointSize), range: range)
          }
        }
      }
    }
  }
}
