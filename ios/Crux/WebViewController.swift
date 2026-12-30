import UIKit
import WebKit

final class WebViewController: UIViewController {
    private static let background = UIColor(red: 12 / 255, green: 10 / 255, blue: 9 / 255, alpha: 1) // stone-950

    private var webView: WKWebView!
    private let retryView = UIStackView()
    private let retryLabel = UILabel()

    /// Running exports. Holding the download keeps its identifier unique until it ends.
    private var exports: [ObjectIdentifier: (download: WKDownload, file: URL)] = [:]

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.background
        setUpWebView()
        setUpRetryView()
        loadApp()
    }

    static func makeConfiguration(webRoot: URL) -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.setURLSchemeHandler(BundleSchemeHandler(root: webRoot), forURLScheme: AppOrigin.scheme)
        // Climb videos play inside their post, not full screen. Only sound needs a tap to start.
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .audio
        return configuration
    }

    private func setUpWebView() {
        let webRoot = Bundle.main.bundleURL.appendingPathComponent("web", isDirectory: true)
        webView = WKWebView(frame: .zero, configuration: Self.makeConfiguration(webRoot: webRoot))
        webView.navigationDelegate = self
        webView.allowsLinkPreview = false
        webView.isOpaque = false
        webView.backgroundColor = Self.background
        #if DEBUG
        webView.isInspectable = true
        #endif

        // Fill the screen and leave scrollView.contentInsetAdjustmentBehavior unset. WebKit then
        // insets the page itself, or, if the page sets viewport-fit=cover, stops insetting and
        // supplies env(safe-area-inset-*). Setting it or using safeAreaLayoutGuide here would
        // apply the insets twice.
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
    }

    private func setUpRetryView() {
        retryLabel.font = .preferredFont(forTextStyle: .body)
        retryLabel.adjustsFontForContentSizeCategory = true
        retryLabel.textColor = .white
        retryLabel.textAlignment = .center
        retryLabel.numberOfLines = 0

        var buttonStyle = UIButton.Configuration.filled()
        buttonStyle.title = "Try Again"
        buttonStyle.buttonSize = .large
        let button = UIButton(configuration: buttonStyle, primaryAction: UIAction { [weak self] _ in self?.loadApp() })

        retryView.axis = .vertical
        retryView.alignment = .center
        retryView.spacing = 20
        retryView.isHidden = true
        retryView.addArrangedSubview(retryLabel)
        retryView.addArrangedSubview(button)
        retryView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(retryView)

        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            retryView.centerYAnchor.constraint(equalTo: safeArea.centerYAnchor),
            retryView.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor, constant: 32),
            retryView.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor, constant: -32),
        ])
    }

    private func loadApp() {
        retryView.isHidden = true
        webView.isHidden = false
        webView.load(URLRequest(url: AppOrigin.startURL))
    }

    private func showRetry(_ message: String) {
        retryLabel.text = message
        webView.isHidden = true
        retryView.isHidden = false
        UIAccessibility.post(notification: .screenChanged, argument: retryLabel)
    }

    private func handleLoadFailure(_ error: Error) {
        let error = error as NSError
        // Blocked navigations and downloads are reported as failures but leave the page intact.
        let isCancelled = error.domain == NSURLErrorDomain && error.code == NSURLErrorCancelled
        let isInterruptedByPolicy = error.domain == "WebKitErrorDomain" && error.code == 102
        guard !isCancelled, !isInterruptedByPolicy else { return }
        showRetry("Crux couldn’t load.\n\(error.localizedDescription)")
    }
}

// MARK: - Navigation

extension WebViewController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        if url.scheme?.lowercased() == "blob" {
            // JSON export: the page clicks an <a download> that points at a blob it created.
            // Blob images and videos inside the page are not navigations, so they never get here.
            return AppOrigin.ownsBlob(url) && navigationAction.shouldPerformDownload ? .download : .cancel
        }
        return AppOrigin.contains(url) && !navigationAction.shouldPerformDownload ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        if navigationResponse.isForMainFrame,
           let response = navigationResponse.response as? HTTPURLResponse,
           response.statusCode != 200 {
            showRetry("Crux couldn’t load its app files (\(response.statusCode)). Try reinstalling the app.")
            return .cancel
        }
        return navigationResponse.canShowMIMEType ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleLoadFailure(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleLoadFailure(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        showRetry("Crux stopped unexpectedly. Changes since the last save may be lost.")
    }
}

// MARK: - Export to the share sheet

extension WebViewController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String) async -> URL? {
        let name = (suggestedFilename as NSString).lastPathComponent
        let isUsableName = !name.isEmpty && ![".", "..", "/"].contains(name)
        // A new folder per export: WebKit refuses to overwrite an existing file.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = folder.appendingPathComponent(isUsableName ? name : "route.crux.json", isDirectory: false)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            showExportError(error)
            return nil
        }
        exports[ObjectIdentifier(download)] = (download, file)
        return file
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = exports.removeValue(forKey: ObjectIdentifier(download))?.file else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, completed, _, _ in
            // This also fires when one activity is cancelled while the sheet stays open,
            // so only clean up after success. iOS purges the temporary folder otherwise.
            if completed { Self.removeExport(file) }
        }
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
        presentOnTop(sheet)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        // No entry means the destination step already reported the problem.
        guard let file = exports.removeValue(forKey: ObjectIdentifier(download))?.file else { return }
        Self.removeExport(file)
        showExportError(error)
    }

    private static func removeExport(_ file: URL) {
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }

    private func showExportError(_ error: Error) {
        let alert = UIAlertController(title: "Export failed", message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        presentOnTop(alert)
    }

    private func presentOnTop(_ controller: UIViewController) {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        top.present(controller, animated: true)
    }
}
