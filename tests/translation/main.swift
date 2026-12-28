// Standalone smoke test. Apple Translation needs the main dispatch queue.
import Foundation
let request = #"{"from":"en","to":"vi","lines":["Good morning","How are you?"]}"#
aniTranslate(request,0) { _, data in
    let result = String(cString: data)
    print(result)
    guard let payload = try? JSONSerialization.jsonObject(with: Data(result.utf8)) as? [String:Any] else {exit(1)}
    if let lines = payload["lines"] as? [String], lines.count == 2, lines[0] != "Good morning" {exit(0)}
    if let error = payload["error"] as? String, error.contains("Download both") {exit(0)}
    exit(1)
}
DispatchQueue.main.asyncAfter(deadline:.now()+30){exit(2)}
dispatchMain()
