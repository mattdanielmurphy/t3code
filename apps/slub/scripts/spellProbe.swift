import AppKit

// Dev tool for techWords.ts: asks the Mac's spell checker about each word on stdin and prints
// `word<TAB>flagged(0|1)<TAB>correction`. Never shows a window or takes focus.
NSApplication.shared.setActivationPolicy(.prohibited)
let checker = NSSpellChecker.shared
while let word = readLine() {
  autoreleasepool {
    let range = NSRange(location: 0, length: word.utf16.count)
    let miss = checker.checkSpelling(of: word, startingAt: 0, language: "en_US", wrap: false,
                                     inSpellDocumentWithTag: 0, wordCount: nil)
    let fix = checker.correction(forWordRange: range, in: word, language: "en_US",
                                 inSpellDocumentWithTag: 0) ?? ""
    print("\(word)\t\(miss.location == NSNotFound ? 0 : 1)\t\(fix)")
  }
}
