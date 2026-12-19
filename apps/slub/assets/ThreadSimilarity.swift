import Foundation
import NaturalLanguage

// One local request on stdin. Never put the query or excerpts in argv or diagnostics.
struct Request: Decodable {
    let query: String
    let passages: [String]
}

guard let request = try? JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile()),
      let model = NLEmbedding.sentenceEmbedding(for: .english),
      let query = model.vector(for: request.query) else { exit(1) }

let similarities = request.passages.map { passage -> Double in
    guard let vector = model.vector(for: passage) else { return 0 }
    var dot = 0.0
    var a = 0.0
    var b = 0.0
    for (x, y) in zip(query, vector) {
        dot += x * y
        a += x * x
        b += y * y
    }
    return a * b > 0 ? dot / sqrt(a * b) : 0
}
FileHandle.standardOutput.write(try JSONEncoder().encode(similarities))
