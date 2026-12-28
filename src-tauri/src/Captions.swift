import Foundation
import Translation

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

@_cdecl("ani_translate")
public func aniTranslate(_ json: UnsafePointer<CChar>, _ id: UInt,
                         _ complete: @escaping @convention(c) (UInt, UnsafePointer<CChar>) -> Void) {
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
        let payload = (try? JSONEncoder().encode(answer)) ?? Data()
        String(decoding: payload, as: UTF8.self).withCString { complete(id, $0) }
    }
}
