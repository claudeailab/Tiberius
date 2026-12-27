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

    func forget() {
        UIApplication.shared.unregisterForRemoteNotifications()
        token = nil
        state = .off
        Sealed.forget()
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

    /// Also while Tiberius is open
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }
}
