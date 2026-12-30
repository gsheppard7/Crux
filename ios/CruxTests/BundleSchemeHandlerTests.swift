import AVFoundation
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

    /// The test page in a web view set up as in the app, but without saved data.
    @MainActor
    private func loadPage() async throws -> WKWebView {
        let configuration = WebViewController.makeConfiguration(webRoot: try makeWebRoot())
        configuration.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: .zero, configuration: configuration)
        let loaded = expectation(description: "page loaded")
        let observer = LoadObserver { loaded.fulfill() }
        webView.navigationDelegate = observer
        webView.load(URLRequest(url: AppOrigin.startURL))
        await fulfillment(of: [loaded], timeout: 30)
        withExtendedLifetime(observer) {} // The web view holds its delegate weakly.
        return webView
    }

    /// Exports depend on how WebKit writes the origin of a blob URL, so ask a real web view.
    @MainActor
    func testPageRunsModulesAndCreatesBlobsTheAppAccepts() async throws {
        let webView = try await loadPage()
        let title = try await webView.evaluateJavaScript("document.title") as? String
        XCTAssertEqual(title, "module ran")
        let blob = try await webView.evaluateJavaScript("URL.createObjectURL(new Blob(['{}']))") as? String
        let address = try XCTUnwrap(blob)
        XCTAssertTrue(AppOrigin.ownsBlob(try XCTUnwrap(URL(string: address))), address)
    }

    @MainActor
    func testPlaysVideoInline() throws {
        let configuration = WebViewController.makeConfiguration(webRoot: try makeWebRoot())
        XCTAssertTrue(configuration.allowsInlineMediaPlayback)
        XCTAssertEqual(configuration.mediaTypesRequiringUserActionForPlayback, .audio)
    }

    /// Climb videos are blobs. Neither the custom scheme nor the app's navigation rules may block them.
    @MainActor
    func testLoadsMetadataOfABlobVideo() async throws {
        let video = try await makeVideo()
        let webView = try await loadPage()
        let controller = WebViewController()
        webView.navigationDelegate = controller
        let script = """
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
        const video = document.createElement('video')
        video.muted = true
        video.playsInline = true
        video.preload = 'metadata'
        return await new Promise((resolve) => {
          video.onloadedmetadata = () => resolve(`${video.videoWidth}x${video.videoHeight}`)
          video.onerror = () => resolve(`error ${video.error?.code} ${video.error?.message}`)
          setTimeout(() => resolve('timed out'), 20000)
          video.src = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }))
          video.load()
        })
        """
        let result = try await webView.callAsyncJavaScript(
            script,
            arguments: ["base64": video.base64EncodedString()],
            in: nil,
            contentWorld: .page
        )
        withExtendedLifetime(controller) {}
        XCTAssertEqual(result as? String, "320x240")
    }

    /// One second of black H.264 video, made here so that no media file is needed in the repository.
    private func makeVideo() async throws -> Data {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).mp4")
        addTeardownBlock { try? FileManager.default.removeItem(at: file) }
        let writer = try AVAssetWriter(outputURL: file, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: 320,
            AVVideoHeightKey: 240,
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        writer.add(input)
        XCTAssertTrue(writer.startWriting(), String(describing: writer.error))
        writer.startSession(atSourceTime: .zero)

        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(kCFAllocatorDefault, 320, 240, kCVPixelFormatType_32BGRA, nil, &buffer)
        let frame = try XCTUnwrap(buffer)
        for index in 0..<10 {
            while !input.isReadyForMoreMediaData, writer.status == .writing {
                try await Task.sleep(nanoseconds: 5_000_000)
            }
            let time = CMTime(value: CMTimeValue(index), timescale: 10)
            XCTAssertTrue(adaptor.append(frame, withPresentationTime: time), String(describing: writer.error))
        }
        input.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status, .completed, String(describing: writer.error))
        return try Data(contentsOf: file)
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
