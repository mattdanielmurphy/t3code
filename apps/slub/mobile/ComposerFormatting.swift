import UIKit

enum SlubComposerFormatting {
  static let delimiter = NSAttributedString.Key("SlubComposerDelimiter")
  private static let rendered = NSAttributedString.Key("SlubComposerFormatting")
  // Code consumes its whole span before the inline formatting alternatives can match.
  private static let spans = try! NSRegularExpression(pattern:
    #"(?ms)^[ \t]{0,3}(?:`{3,}[^\n]*\n.*?(?:^[ \t]{0,3}`{3,}[^\n]*$|\z)|~{3,}[^\n]*\n.*?(?:^[ \t]{0,3}~{3,}[^\n]*$|\z))|(?<![\\`])(?<ticks>`+)(?!`)[^\n]*?(?<!`)\k<ticks>(?!`)|(?<![\\*])\*\*([^*\n]+?)\*\*(?!\*)|(?<![\\*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)|<u>([^\n<>]+)</u>"#)

  struct Span {
    let range: NSRange
    let body: NSRange

    var opening: NSRange { NSRange(location: range.location, length: body.location - range.location) }
    var closing: NSRange { NSRange(location: NSMaxRange(body), length: NSMaxRange(range) - NSMaxRange(body)) }
  }

  static func apply(
    to text: NSMutableAttributedString, font: UIFont, foreground: UIColor, placeholder: UIColor
  ) -> [Span] {
    let full = NSRange(location: 0, length: text.length)
    let source = text.string
    var prior: [NSRange] = []
    text.enumerateAttribute(rendered, in: full) { value, range, _ in
      if value != nil { prior.append(range) }
    }
    guard !prior.isEmpty || source.contains("*") || source.contains("<u>") else { return [] }
    for range in prior {
      text.removeAttribute(rendered, range: range)
      text.removeAttribute(delimiter, range: range)
      text.removeAttribute(.underlineStyle, range: range)
      text.addAttributes([.font: font, .foregroundColor: foreground], range: range)
    }
    var formatted: [Span] = []
    let regular = font.fontDescriptor.withSymbolicTraits([]).map { UIFont(descriptor: $0, size: font.pointSize) }
      ?? UIFont.systemFont(ofSize: font.pointSize)
    spans.enumerateMatches(in: source, range: full) { match, _, _ in
      guard let match, !(source as NSString).substring(with: match.range).contains("\u{fffc}") else { return }
      for index in 2...4 where match.range(at: index).location != NSNotFound {
        let range = match.range(at: index)
        let span = Span(range: match.range, body: range)
        formatted.append(span)
        text.addAttribute(rendered, value: true, range: span.range)
        for marker in [span.opening, span.closing] {
          text.addAttributes([.font: regular, .foregroundColor: placeholder, delimiter: true], range: marker)
        }
        if index == 4 {
          text.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range)
        } else {
          let trait: UIFontDescriptor.SymbolicTraits = index == 2 ? .traitBold : .traitItalic
          let fallback = UIFont.systemFont(ofSize: font.pointSize).fontDescriptor
          if let face = font.fontDescriptor.withSymbolicTraits(trait) ?? fallback.withSymbolicTraits(trait) {
            text.addAttribute(.font, value: UIFont(descriptor: face, size: font.pointSize), range: range)
          }
        }
      }
    }
    return formatted
  }
}
