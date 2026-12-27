import WebKit
import XCTest
@testable import Crux

final class BundleSchemeHandlerTests: XCTestCase {
    /// A folder with a small web build in `web`, and a file next to it that must stay unreachable.
    private func makeWebRoot() throws -> URL {
        let files = FileManager.default
        let parent = files.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let root = parent.appendingPathComponent("web", isDirectory: true)
        try files.createDirectory(at: root.appendingPathComponent("assets", isDirectory: true), withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: parent) }
        try Data("secret".utf8).write(to: parent.appendingPathComponent("secret.txt"))
        try Data("<!doctype html><title>loading</title><script type=\"module\" src=\"/assets/app.js\"></script>".utf8)
            .write(to: root.appendingPathComponent("index.html"))
        try Data("document.title = 'module ran'".utf8).write(to: root.appendingPathComponent("assets/app.js"))
        return root
    }

    private func lookup(_ address: String, in root: URL) throws -> BundleSchemeHandler.Lookup {
        BundleSchemeHandler(root: root).lookup(try XCTUnwrap(URL(string: address), address))
    }

    func testServesBundledFiles() throws {
        let root = try makeWebRoot()
        let index = root.appendingPathComponent("index.html", isDirectory: false)
        let script = root.appendingPathComponent("assets/app.js", isDirectory: false)
        XCTAssertEqual(try lookup("crux://app/", in: root), .file(index))
        XCTAssertEqual(try lookup("crux://app/index.html?v=1#top", in: root), .file(index))
        XCTAssertEqual(try lookup("crux://app/assets/app.js", in: root), .file(script))
    }

    func testReportsMissingFilesAndFolders() throws {
        let root = try makeWebRoot()
        for address in ["crux://app/missing.js", "crux://app/assets", "crux://app/assets/"] {
            XCTAssertEqual(try lookup(address, in: root), .missing, address)
        }
    }

    func testRejectsPathTraversal() throws {
        let root = try makeWebRoot()
        for address in [
            "crux://app/../secret.txt",
            "crux://app/%2e%2e/secret.txt",
            "crux://app/..%2fsecret.txt",
            "crux://app/assets%2F..%2F..%2Fsecret.txt",
            "crux://app/..%5csecret.txt",
            "crux://app/index.html%00.js",
        ] {
            XCTAssertEqual(try lookup(address, in: root), .forbidden, address)
        }
        // Decoded once only, so this names a file that does not exist.
        XCTAssertEqual(try lookup("crux://app/%252e%252e/secret.txt", in: root), .missing)
    }

    func testRejectsOtherOrigins() throws {
        let root = try makeWebRoot()
        for address in ["crux://other/index.html", "crux://app:8080/index.html", "https://app/index.html"] {
            XCTAssertEqual(try lookup(address, in: root), .forbidden, address)
        }
    }

    func testMimeTypes() {
        let expected = [
            "html": "text/html; charset=utf-8",
            "js": "text/javascript; charset=utf-8",
            "css": "text/css; charset=utf-8",
            "svg": "image/svg+xml",
            "json": "application/json; charset=utf-8",
            "wasm": "application/wasm",
            "WASM": "application/wasm",
            "unknown": "application/octet-stream",
        ]
        for (ext, type) in expected {
            XCTAssertEqual(BundleSchemeHandler.mimeType(forExtension: ext), type, ext)
        }
    }

    /// Exports depend on how WebKit writes the origin of a blob URL, so ask a real web view.
    @MainActor
    func testPageRunsModulesAndCreatesBlobsTheAppAccepts() async throws {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.setURLSchemeHandler(BundleSchemeHandler(root: try makeWebRoot()), forURLScheme: AppOrigin.scheme)
        let webView = WKWebView(frame: .zero, configuration: configuration)
        let loaded = expectation(description: "page loaded")
        let observer = LoadObserver { loaded.fulfill() }
        webView.navigationDelegate = observer
        webView.load(URLRequest(url: AppOrigin.startURL))
        await fulfillment(of: [loaded], timeout: 30)
        withExtendedLifetime(observer) {} // The web view holds its delegate weakly.

        let title = try await webView.evaluateJavaScript("document.title") as? String
        XCTAssertEqual(title, "module ran")
        let blob = try await webView.evaluateJavaScript("URL.createObjectURL(new Blob(['{}']))") as? String
        let address = try XCTUnwrap(blob)
        XCTAssertTrue(AppOrigin.ownsBlob(try XCTUnwrap(URL(string: address))), address)
    }
}

private final class LoadObserver: NSObject, WKNavigationDelegate {
    private let onLoad: () -> Void

    init(onLoad: @escaping () -> Void) {
        self.onLoad = onLoad
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        onLoad()
    }
}
