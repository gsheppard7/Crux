import Foundation
import WebKit

/// The one origin the app runs on. localStorage and IndexedDB are keyed by it,
/// so changing the scheme or host makes existing saved climbs unreachable.
enum AppOrigin {
    static let scheme = "crux"
    static let host = "app"
    static let origin = "\(scheme)://\(host)"
    static let startURL = URL(string: "\(origin)/")!

    static func contains(_ url: URL) -> Bool {
        url.scheme?.lowercased() == scheme && url.host?.lowercased() == host && url.port == nil
    }

    /// Whether a blob URL was created by a page of this app.
    static func ownsBlob(_ url: URL) -> Bool {
        url.absoluteString.hasPrefix("blob:\(origin)/")
    }
}

/// Serves the web build from the app bundle's `web` folder.
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    enum Lookup: Equatable {
        case file(URL)
        case forbidden
        case missing
    }

    private let root: URL

    init(root: URL) {
        self.root = root
        super.init()
    }

    // Each request is answered before returning, so a task can never be used after it was stopped.
    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        let method = urlSchemeTask.request.httpMethod ?? "GET"
        guard method == "GET" || method == "HEAD" else {
            respondWithError(405, "Method not allowed", url: url, task: urlSchemeTask)
            return
        }

        switch lookup(url) {
        case .forbidden:
            respondWithError(403, "Forbidden", url: url, task: urlSchemeTask)
        case .missing:
            respondWithError(404, "Not found", url: url, task: urlSchemeTask)
        case .file(let file):
            do {
                let data = try Data(contentsOf: file, options: .mappedIfSafe)
                respond(
                    200,
                    mimeType: Self.mimeType(forExtension: file.pathExtension),
                    body: data,
                    includeBody: method == "GET",
                    url: url,
                    task: urlSchemeTask
                )
            } catch {
                urlSchemeTask.didFailWithError(error)
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    func lookup(_ url: URL) -> Lookup {
        guard AppOrigin.contains(url),
              let encodedPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              let path = encodedPath.removingPercentEncoding,
              !path.contains("\0"), !path.contains("\\")
        else { return .forbidden }

        // Split after decoding, so encoded separators (%2f) and dots (%2e) are checked too.
        let parts = path.split(separator: "/").map(String.init)
        guard !parts.contains(".."), !parts.contains(".") else { return .forbidden }

        let relativePath = parts.isEmpty ? "index.html" : parts.joined(separator: "/")
        let file = root.appendingPathComponent(relativePath, isDirectory: false)
        let isRegularFile = (try? file.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile ?? false
        return isRegularFile ? .file(file) : .missing
    }

    private func respondWithError(_ status: Int, _ message: String, url: URL, task: WKURLSchemeTask) {
        respond(status, mimeType: "text/plain; charset=utf-8", body: Data(message.utf8), includeBody: true, url: url, task: task)
    }

    private func respond(_ status: Int, mimeType: String, body: Data, includeBody: Bool, url: URL, task: WKURLSchemeTask) {
        let headers = [
            "Content-Type": mimeType,
            "Content-Length": String(body.count),
            // Files are already local, and an app update must never show stale ones.
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        ]
        guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(response)
        if includeBody { task.didReceive(body) }
        task.didFinish()
    }

    static func mimeType(forExtension ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "json", "map": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json"
        case "wasm": return "application/wasm"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
