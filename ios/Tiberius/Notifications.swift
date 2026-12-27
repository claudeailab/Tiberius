import UIKit
import UserNotifications

/// Whether this iPhone may show notifications, and where Apple delivers them. The signed-in page gives that to Tiberius
/// (RootController), which then sends them through the relay (relay/).
@MainActor
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifications()
    /// As the pages know it (src/lib/iphone-app.ts)
    enum State: String { case on, off, denied, unavailable }

    private(set) var state = State.off
    private(set) var token: String?
    var changed: (() -> Void)?
    /// A notification was tapped: the Tiberius it is from. It can come before the window is there
    var tapped: ((UUID) -> Void)? { didSet { if let early { self.early = nil; tapped?(early) } } }
    private var early: UUID?
    private let center = UNUserNotificationCenter.current()

    func start() { center.delegate = self }

    /// iOS asks once
    func ask() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
        await look()
    }

    /// Asked for in Tiberius's settings. After a no, only the iPhone's settings change it
    func askOrOpenSettings() async {
        if await center.notificationSettings().authorizationStatus == .denied, let url = URL(string: UIApplication.openNotificationSettingsURLString) {
            await UIApplication.shared.open(url)
        } else {
            await ask()
        }
    }

    /// Apple's address for this iPhone can change, so it is asked for each time the app is in front
    func look() async {
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: set(.off)
        case .denied: set(.denied)
        default: UIApplication.shared.registerForRemoteNotifications()
        }
    }

    /// iOS hasn't asked yet
    func notAsked() async -> Bool { await center.notificationSettings().authorizationStatus == .notDetermined }

    func got(_ data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
        set(.on)
    }

    /// Without internet it is only not known yet; a copy signed without notifications never gets an address
    func failed(_ error: Error) {
        let error = error as NSError
        if error.domain == NSCocoaErrorDomain && error.code == 3000 { set(.unavailable) }
    }

    /// The last Tiberius is forgotten
    func stop() {
        UIApplication.shared.unregisterForRemoteNotifications()
        token = nil
        state = .off
    }

    // MARK: A Tiberius that is forgotten shall send nothing here any more

    private struct Farewell: Codable, Equatable { let address: URL; let token: String; let sandbox: Bool }
    private var farewells: [Farewell] {
        get { UserDefaults.standard.data(forKey: "farewells").flatMap { try? JSONDecoder().decode([Farewell].self, from: $0) } ?? [] }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "farewells") }
    }

    /// Tells it, with the sign-in the app has there: one before v0.1.261 wants that. If it doesn't answer, it is told later
    func leave(_ home: Home) -> Task<Void, Never>? {
        guard let token else { return nil }
        let last = Farewell(address: home.address, token: token, sandbox: Self.sandbox)
        farewells.append(last)
        let host = home.address.host ?? ""
        return Task { await tell(last, cookies: await home.data.httpCookieStore.allCookies().filter { host == $0.domain || host.hasSuffix($0.domain.hasPrefix(".") ? $0.domain : "." + $0.domain) }) }
    }

    /// Added again before it was told
    func stay(_ address: URL) { farewells.removeAll { $0.address == address } }

    func sayFarewells() { for one in farewells { Task { await tell(one, cookies: []) } } }

    private func tell(_ one: Farewell, cookies: [HTTPCookie]) async {
        var request = URLRequest(url: one.address.appendingPathComponent("api/push/iphone"), timeoutInterval: 6)
        request.httpMethod = "DELETE"
        request.httpShouldHandleCookies = false
        request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: cookies)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["token": one.token, "sandbox": one.sandbox])
        guard let (_, answer) = try? await URLSession.shared.data(for: request), let status = (answer as? HTTPURLResponse)?.statusCode, status < 500 else { return }
        farewells.removeAll { $0 == one }
    }

    private func set(_ next: State) {
        state = next
        changed?()
    }

    /// An app from TestFlight or the App Store has no profile in it; one from Xcode says which of Apple's two services it uses
    static let sandbox: Bool = {
        #if targetEnvironment(simulator)
        return true
        #else
        guard let file = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"), let data = try? Data(contentsOf: file) else { return false }
        return String(decoding: data, as: UTF8.self).range(of: "<key>aps-environment</key>\\s*<string>development</string>", options: .regularExpression) != nil
        #endif
    }()

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let sealed = response.notification.request.content.userInfo["sealed"] as? String
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                if let sealed, let from = Sealed.open(sealed), let home = AppSettings.shared.homes.first(where: { Home.kept("key", $0.id) == from.account }) {
                    if let tapped = self.tapped { tapped(home.id) } else { self.early = home.id }
                }
            }
            done()
        }
    }

    /// Also while Tiberius is open
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }
}
