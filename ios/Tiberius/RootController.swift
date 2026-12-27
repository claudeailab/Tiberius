import Network
import SwiftUI
import UIKit
import WebKit

/// The whole screen: Tiberius in a web view, and over it the app's own screens while there is no page to show.
final class RootController: UIViewController {
    private enum Screen { case page, opening, welcome, connect, offline }

    private lazy var web = makeWeb()
    private var cover: UIViewController?
    private var screen = Screen.opening
    private var origin: URL?                    // the address Tiberius is open at
    private var opening = false, openAgain = false
    private var askedForNotifications = false
    private var placeWaits = false              // the page wants the location, before it was explained
    private var asking = false                  // the first questions are on the screen
    private var farewell: Task<Void, Never>?      // the last word to a Tiberius that is forgotten
    private var loading = false                 // on its way, and not on the screen yet
    private var watchers: [NSKeyValueObservation] = []
    private let network = NWPathMonitor()
    private var files: [ObjectIdentifier: URL] = [:]
    private var pageIsDark = false { didSet { if pageIsDark != oldValue { setNeedsStatusBarAppearanceUpdate() } } }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        guard screen == .page else { return .default }
        return pageIsDark ? .lightContent : .darkContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Launch")
        fill(view, with: web)
        watchers = [web.observe(\.themeColor, options: [.initial, .new]) { [weak self] web, _ in
            MainActor.assumeIsolated { self?.follow(web.themeColor) }
        }]
        Notifications.shared.changed = { [weak self] in self?.tellNotifications() }
        Places.shared.tellPage = { [weak self] place, problem in self?.tellPlace(place, problem) }
        // Wi-Fi came or went: the other address may be the one now
        network.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in self?.open() }
        }
        network.start(queue: .main)
        open()
    }

    private func makeWeb() -> WKWebView {
        let config = WKWebViewConfiguration()
        // As Safari says it, so that Tiberius knows the iPhone and its iOS; then what tells it that this is the app
        config.applicationNameForUserAgent = "Version/\(UIDevice.current.systemVersion) Mobile/15E148 Safari/604.1 TiberiusApp/2"
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(Messages(self), name: "tiberius")
        config.userContentController.addUserScript(WKUserScript(source: pageScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never     // the pages keep clear of the status bar themselves
        return web
    }

    private func fill(_ parent: UIView, with child: UIView) {
        child.translatesAutoresizingMaskIntoConstraints = false
        parent.addSubview(child)
        NSLayoutConstraint.activate([
            child.topAnchor.constraint(equalTo: parent.topAnchor), child.bottomAnchor.constraint(equalTo: parent.bottomAnchor),
            child.leadingAnchor.constraint(equalTo: parent.leadingAnchor), child.trailingAnchor.constraint(equalTo: parent.trailingAnchor),
        ])
    }

    private func follow(_ color: UIColor?) {
        guard let color else { return }
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        color.getRed(&red, green: &green, blue: &blue, alpha: nil)
        view.backgroundColor = color
        pageIsDark = 0.299 * red + 0.587 * green + 0.114 * blue < 0.5
    }

    // MARK: What is shown

    private func show(_ next: Screen) {
        if next != .opening { loading = false }
        guard next != screen || (next != .page && cover == nil) else { return }
        screen = next
        cover?.willMove(toParent: nil)
        cover?.view.removeFromSuperview()
        cover?.removeFromParent()
        cover = nil
        let host: UIViewController?
        switch next {
        case .page: host = nil
        case .opening: host = UIHostingController(rootView: ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color("Launch").ignoresSafeArea()))
        case .welcome: host = UIHostingController(rootView: WelcomeView { [weak self] in
            AppSettings.shared.welcomed = true
            self?.open()
        })
        case .connect: host = UIHostingController(rootView: ConnectView { [weak self] url in
            AppSettings.shared.home = url
            self?.show(.opening)
            self?.open()
        })
        case .offline: host = UIHostingController(rootView: OfflineView(address: AppSettings.shared.home.map(Server.shown) ?? "", retry: { [weak self] in await self?.reopen() }, settings: { [weak self] in self?.openSettings() }))
        }
        if let host {
            addChild(host)
            fill(view, with: host.view)
            host.didMove(toParent: self)
            cover = host
        }
        web.accessibilityElementsHidden = next != .page
        setNeedsStatusBarAppearanceUpdate()
    }

    /// Back in front of its person
    func appeared() {
        open()
        learnPlaces()
        Task { await Notifications.shared.look() }
        Places.shared.send()
    }

    func open() {
        if opening { openAgain = true; return }
        opening = true
        Task {
            repeat {
                openAgain = false
                await reopen()
            } while openAgain
            opening = false
        }
    }

    /// Opens Tiberius where it answers. A page that is there already stays, unless its address changed
    private func reopen() async {
        guard AppSettings.shared.welcomed else { show(.welcome); return }
        guard AppSettings.shared.home != nil else { show(.connect); return }
        if screen == .page, AppSettings.shared.away == nil, origin == AppSettings.shared.home { return }   // the page itself waits for a server that is away
        if screen == .connect || screen == .welcome { show(.opening) }
        guard let next = await AppSettings.shared.choose() else {
            if screen != .page { show(.offline) }
            return
        }
        if screen == .page || loading, next == origin { return }
        var target = next
        // From one address to the other: the same page
        if screen == .page, let at = web.url, isTiberius(at), var parts = URLComponents(url: at, resolvingAgainstBaseURL: false) {
            parts.scheme = next.scheme
            parts.host = next.host
            parts.port = next.port
            target = parts.url ?? next
        }
        origin = next
        loading = true
        web.load(URLRequest(url: target))
    }

    private func isTiberius(_ url: URL?) -> Bool {
        guard let url, let origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }

    func openSettings() {
        guard AppSettings.shared.welcomed, AppSettings.shared.home != nil, presentedViewController == nil else { return }
        present(UIHostingController(rootView: SettingsView(changed: { [weak self] in self?.open() }, forget: { [weak self] in self?.forget() })), animated: true)
    }

    private func forget() {
        forgetNotifications()
        AppSettings.shared.forget()
        Places.shared.forget()
        origin = nil
        web.stopLoading()
        Task {
            await farewell?.value
            await WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
            web.loadHTMLString("", baseURL: nil)
            show(.connect)
        }
    }

    private func share(_ file: URL) {
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        (presentedViewController ?? self).present(sheet, animated: true)
    }

    private func say(_ text: String, buttons: [UIAlertAction]) {
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        buttons.forEach(alert.addAction)
        (presentedViewController ?? self).present(alert, animated: true)
    }

    // MARK: What the pages get from the app

    /// Says when the page is painted. And the location: a web view asks again and again for it, and gives nothing
    /// without https, so the pages get it from the app
    private var pageScript: String { """
    (() => {
      const asks = new Map(), post = type => webkit.messageHandlers.tiberius.postMessage({ type });
      addEventListener("DOMContentLoaded", () => requestAnimationFrame(() => requestAnimationFrame(() => post("shown"))));
      let next = 1;
      const drop = id => { if (asks.delete(id) && !asks.size) post("placeEnough"); };
      const ask = (ok, no, options, watch) => {
        const id = next++;
        asks.set(id, { ok, no, watch });
        if (!watch && options?.timeout < 1e9) setTimeout(() => { if (asks.has(id)) { drop(id); no?.({ code: 3, message: "Timeout", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }); } }, options.timeout);
        post("place");
        return id;
      };
      window.__tiberiusPlace = (coords, code) => {
        for (const [id, a] of [...asks]) {
          if (code || !a.watch) drop(id);
          if (code) a.no?.({ code, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
          else a.ok({ coords, timestamp: coords.timestamp });
        }
      };
      Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
        getCurrentPosition: (ok, no, options) => { ask(ok, no, options, false); },
        watchPosition: (ok, no, options) => ask(ok, no, options, true),
        clearWatch: drop,
      } });
    })();
    """ }

    private func tellPlace(_ place: [String: Any]?, _ problem: Int?) {
        guard isTiberius(web.url) else { return }
        web.callAsyncJavaScript("window.__tiberiusPlace?.(place, problem)", arguments: ["place": place.map { $0 as Any } ?? NSNull(), "problem": problem ?? 0], in: nil, in: .page) { _ in }
    }

    /// The zones and the person's own link, asked by the signed-in page, for telling Tiberius while the app is closed
    private func learnPlaces() {
        guard screen == .page, isTiberius(web.url) else { return }
        web.callAsyncJavaScript("const r = await fetch('/api/location/phone/link', { cache: 'no-store' }); return r.ok ? await r.text() : ''", arguments: [:], in: nil, in: .defaultClient) { [weak self] result in
            if case .success(let value) = result, let text = value as? String, !text.isEmpty {
                Places.shared.learn(text)
                self?.askOnce()
            } else {
                self?.givePlace()                // an older Tiberius: nothing will be explained
            }
        }
    }

    /// Signed in for the first time: now it is clear what notifications and the location are for
    private func askOnce() {
        guard !AppSettings.shared.asked, !asking else { return }
        asking = true
        Task {
            var questions: [AskView.Question] = []
            if await Notifications.shared.notAsked() { questions.append(.notifications) }
            if Places.shared.permission == .notDetermined { questions.append(.location) }
            guard !questions.isEmpty else { asked(); return }
            guard presentedViewController == nil else { asking = false; return }      // the next time
            let ask = UIHostingController(rootView: AskView(questions: questions) { [weak self] in
                self?.asked()
                self?.dismiss(animated: true)
            })
            ask.modalPresentationStyle = .fullScreen
            present(ask, animated: true)
        }
    }

    private func asked() {
        AppSettings.shared.asked = true
        asking = false
        givePlace()
    }

    private func givePlace() {
        if placeWaits { Places.shared.watch() }
        placeWaits = false
    }

    private func stopPlace() {
        placeWaits = false
        Places.shared.stopWatching()
    }

    /// Where Apple delivers this iPhone's notifications, given to Tiberius by the signed-in page; then the page hears how it is
    private func tellNotifications() {
        guard screen == .page, isTiberius(web.url), let origin else { return }
        let push = Notifications.shared
        guard push.state == .on, let token = push.token, let key = Sealed.publicKey() else { say(push.state, id: nil); return }
        // Told before, and not asked for now: Tiberius then doesn't add it again if it was removed there
        let told = "\(origin.absoluteString) \(token) \(key)", known = !askedForNotifications && UserDefaults.standard.string(forKey: "notificationsTold") == told
        askedForNotifications = false
        let phone: [String: Any] = ["token": token, "sandbox": Notifications.sandbox, "key": key, "name": UIDevice.current.name, "known": known]
        web.callAsyncJavaScript("const r = await fetch('/api/push/iphone', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(phone) }); return r.ok ? (await r.json()).id : ''", arguments: ["phone": phone], in: nil, in: .defaultClient) { [weak self] result in
            guard case .success(let value) = result, let id = value as? String, !id.isEmpty else { return }     // not signed in, or an older Tiberius
            UserDefaults.standard.set(told, forKey: "notificationsTold")
            self?.say(.on, id: id)
        }
    }

    private func say(_ state: Notifications.State, id: String?) {
        web.callAsyncJavaScript("window.__tiberiusNotifications = id ? { state, id } : { state }; dispatchEvent(new Event('tiberius-notifications'))", arguments: ["state": state.rawValue, "id": id ?? ""], in: nil, in: .page) { _ in }
    }

    /// This Tiberius shall send nothing here any more
    private func forgetNotifications() {
        UserDefaults.standard.removeObject(forKey: "notificationsTold")
        let token = Notifications.shared.token
        Notifications.shared.forget()
        guard let token, isTiberius(web.url) else { return }
        farewell = Task { [web] in
            _ = try? await web.callAsyncJavaScript("await fetch('/api/push/iphone', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(phone), signal: AbortSignal.timeout(4000) })", arguments: ["phone": ["token": token, "sandbox": Notifications.sandbox]], in: nil, contentWorld: .defaultClient)
        }
    }

    fileprivate func received(_ body: [String: Any]) {
        switch body["type"] as? String {
        case "shown": show(.page)
        case "settings": openSettings()
        case "touch": UISelectionFeedbackGenerator().selectionChanged()
        case "notifications": askedForNotifications = true; Task { await Notifications.shared.askOrOpenSettings() }
        // The page wants the location as soon as someone is signed in: not before it was explained (AskView)
        case "place": if AppSettings.shared.asked { Places.shared.watch() } else { placeWaits = true }
        case "placeEnough": stopPlace()
        default: break
        }
    }

    /// WKUserContentController keeps what it is given: this one lets the screen go. Only Tiberius's own page is heard
    private final class Messages: NSObject, WKScriptMessageHandler {
        weak var root: RootController?
        init(_ root: RootController) { self.root = root }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let root, message.frameInfo.isMainFrame, root.isTiberius(message.webView?.url), let body = message.body as? [String: Any] else { return }
            root.received(body)
        }
    }
}

// MARK: Loading and links

extension RootController: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.allow); return }
        if action.shouldPerformDownload { decisionHandler(.download); return }
        if !["http", "https", "about", "blob", "data"].contains(url.scheme?.lowercased() ?? "") {
            UIApplication.shared.open(url)      // mail, phone…
            decisionHandler(.cancel)
            return
        }
        // Another website opens in Safari. A sign-in (Microsoft, or a page in front of Tiberius) isn't a link: it stays, and comes back
        if action.navigationType == .linkActivated, action.targetFrame?.isMainFrame ?? true, isTiberius(webView.url), !isTiberius(url) {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let attached = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") ?? false
        decisionHandler(attached || !response.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === web, origin != nil else { return }
        stopPlace()                             // the page that asked is gone
        web.allowsBackForwardNavigationGestures = webView.url?.path.hasPrefix("/kiosk") ?? false     // a dashboard has no way back of its own
    }

    /// The page has said "shown" by now, unless it isn't Tiberius's own: a sign-in in front of it
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === web, origin != nil else { return }
        show(.page)
        learnPlaces()
        tellNotifications()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if webView === web, origin != nil, (error as NSError).code != NSURLErrorCancelled { show(.page) }      // a part of it is there
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let error = error as NSError
        // Not failures: a newer page took over, or it became a download
        if webView !== web || error.code == NSURLErrorCancelled || error.domain == "WebKitErrorDomain" { return }
        show(.offline)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

// MARK: Files

extension RootController: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(suggestedFilename)
        files[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let file = files.removeValue(forKey: ObjectIdentifier(download)) { share(file) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        files.removeValue(forKey: ObjectIdentifier(download))
        say("The file didn't arrive.", buttons: [UIAlertAction(title: "OK", style: .default)])
    }
}

// MARK: New windows, questions, the microphone

extension RootController: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        guard isTiberius(url) else { UIApplication.shared.open(url); return nil }
        // A page of Tiberius in a window of its own, signed in like this one
        let window = WKWebView(frame: .zero, configuration: configuration), page = UIViewController()
        page.view.backgroundColor = .systemBackground
        page.view.addSubview(window)
        window.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            window.topAnchor.constraint(equalTo: page.view.safeAreaLayoutGuide.topAnchor), window.bottomAnchor.constraint(equalTo: page.view.bottomAnchor),
            window.leadingAnchor.constraint(equalTo: page.view.leadingAnchor), window.trailingAnchor.constraint(equalTo: page.view.trailingAnchor),
        ])
        page.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak page] _ in page?.dismiss(animated: true) })
        present(UINavigationController(rootViewController: page), animated: true)
        return window
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        say(message, buttons: [UIAlertAction(title: "OK", style: .default) { _ in completionHandler() }])
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        say(message, buttons: [UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) }, UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) }])
    }

    /// iOS itself asks once whether Tiberius may listen. After that its own pages may, without asking each time
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == self.origin?.host && type == .microphone ? .grant : .prompt)
    }
}
