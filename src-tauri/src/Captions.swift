import Foundation
import NaturalLanguage
import Translation
import Vision

// All source and target text stays on this device. Language pack installation
// remains under the user's control in System Settings.
private struct Request: Decodable {
    let from: String
    let to: String
    let lines: [String]
}

private struct Reply: Encodable {
    var lines: [String] = []
    var error: String?
}

@available(macOS 26.0, *)
private func translate(_ request: Request) async throws -> Reply {
    let source = Locale.Language(identifier: request.from)
    let target = Locale.Language(identifier: request.to)
    let status = await LanguageAvailability().status(from: source, to: target)
    guard status == .installed else {
        return Reply(error: status == .unsupported
            ? "This language pair is unsupported. Choose another pair or a translation server."
            : "Download both languages in System Settings → General → Language & Region → Translation Languages.")
    }
    let session = TranslationSession(installedSource: source, target: target)
    let batch = request.lines.enumerated().map {
        TranslationSession.Request(sourceText: $0.element, clientIdentifier: String($0.offset))
    }
    let results = try await session.translations(from: batch)
    var output = request.lines
    for response in results {
        if let id = response.clientIdentifier, let index = Int(id), output.indices.contains(index) {
            output[index] = response.targetText
        }
    }
    return Reply(lines: output)
}

private struct PageRequest: Decodable {
    let image: Data
}

// Fractions of the page, measured from the top left corner.
private struct Bubble: Encodable {
    var x, y, w, h: Double
    var text: String
}

private struct PageReply: Encodable {
    var bubbles: [Bubble] = []
    var source = ""
    var error: String?
}

/// Join lines that sit in the same speech bubble.
func groupLines(_ lines: [(box: CGRect, text: String)]) -> [[(box: CGRect, text: String)]] {
    var groups: [[(box: CGRect, text: String)]] = []
    for line in lines {
        let gap = min(line.box.width, line.box.height) * 0.9
        let reach = line.box.insetBy(dx: -gap, dy: -gap)
        let near = groups.indices.filter { groups[$0].contains { $0.box.intersects(reach) } }
        var merged = [line]
        for index in near.reversed() { merged = groups.remove(at: index) + merged }
        groups.append(merged)
    }
    return groups
}

private func readPage(_ request: PageRequest) async throws -> PageReply {
    var reader = RecognizeTextRequest()
    reader.recognitionLevel = .accurate
    reader.automaticallyDetectsLanguage = true
    reader.recognitionLanguages = ["ja-JP", "ko-KR", "zh-Hans", "en-US", "vi-VT"]
        .map { Locale.Language(identifier: $0) }
    // Work in page-shaped units so a gap means the same distance both ways.
    let found = try await reader.perform(on: request.image).compactMap { item -> (box: CGRect, text: String)? in
        guard let best = item.topCandidates(1).first, best.confidence > 0.3 else { return nil }
        return (item.boundingBox.toImageCoordinates(CGSize(width: 1000, height: 1400), origin: .upperLeft), best.string)
    }
    guard !found.isEmpty else { return PageReply() }
    let detector = NLLanguageRecognizer()
    detector.processString(found.map(\.text).joined(separator: " "))
    guard let source = detector.dominantLanguage?.rawValue else { return PageReply() }
    let spaced = !["ja", "zh"].contains(source.prefix(2))
    let bubbles = groupLines(found).map { group -> Bubble in
        let vertical = group.filter { $0.box.height > $0.box.width * 1.5 }.count * 2 > group.count
        let ordered = group.sorted {
            vertical ? $0.box.midX > $1.box.midX : $0.box.midY < $1.box.midY
        }
        let box = group.dropFirst().reduce(group[0].box) { $0.union($1.box) }
        return Bubble(x: box.minX / 1000, y: box.minY / 1400, w: box.width / 1000, h: box.height / 1400,
                      text: ordered.map(\.text).joined(separator: spaced ? " " : ""))
    }
    return PageReply(bubbles: bubbles, source: source)
}

public typealias Completion = @convention(c) (UInt, UnsafePointer<CChar>) -> Void

private func finish(_ answer: some Encodable, _ id: UInt, _ complete: Completion) {
    let payload = (try? JSONEncoder().encode(answer)) ?? Data()
    String(decoding: payload, as: UTF8.self).withCString { complete(id, $0) }
}

@_cdecl("ani_translate")
public func aniTranslate(_ json: UnsafePointer<CChar>, _ id: UInt, _ complete: @escaping Completion) {
    let data = Data(String(cString: json).utf8)
    Task.detached {
        var answer = Reply(error: "Apple Translation requires macOS 26 or later.")
        if #available(macOS 26.0, *) {
            do {
                answer = try await translate(JSONDecoder().decode(Request.self, from: data))
            } catch {
                answer = Reply(error: error.localizedDescription)
            }
        }
        finish(answer, id, complete)
    }
}

@_cdecl("ani_read_page")
public func aniReadPage(_ json: UnsafePointer<CChar>, _ id: UInt, _ complete: @escaping Completion) {
    let data = Data(String(cString: json).utf8)
    Task.detached {
        var answer: PageReply
        do {
            answer = try await readPage(JSONDecoder().decode(PageRequest.self, from: data))
        } catch {
            answer = PageReply(error: error.localizedDescription)
        }
        finish(answer, id, complete)
    }
}
