import AppKit

// Keep AppKit off Electron's main thread and independent of model startup.
NSApplication.shared.setActivationPolicy(.prohibited)
let checker = NSSpellChecker.shared
while let line = readLine() {
  autoreleasepool {
    var result = ""
    if let word = try? JSONDecoder().decode(String.self, from: Data(line.utf8)),
       word.range(of: "^[a-z]{3,24}$", options: .regularExpression) != nil,
       !checker.hasLearnedWord(word),
       let correction = checker.correction(forWordRange: NSRange(location: 0, length: word.utf16.count),
                                           in: word, language: "en_US", inSpellDocumentWithTag: 0),
       correction.range(of: "^[a-z]{2,25}$", options: .regularExpression) != nil
        // The same letters with Apple's capitals (macos to macOS, github to GitHub) are a fix too.
        || (correction != word && correction.lowercased() == word
          && correction.range(of: "^[A-Za-z]{3,24}$", options: .regularExpression) != nil) {
      result = correction
    }
    print("\"\(result)\"")
    fflush(stdout)
  }
}
