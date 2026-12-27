import UIKit
import WebKit

/// One Tiberius of this iPhone's person. Most have one; its name shows only when there are several
struct Home: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var address: URL

    /// The one from when the app knew only one (up to v0.1.260). What was kept for it stays where it was
    static let first = UUID(uuidString: "00000000-0000-0000-0000-000000000000")!
    /// Where something of this home is kept
    static func kept(_ what: String, _ id: UUID) -> String { id == first ? what : "\(what) \(id.uuidString)" }

    /// Its own cookies: two at the same computer would otherwise sign each other out
    @MainActor var data: WKWebsiteDataStore { id == Self.first ? .default() : WKWebsiteDataStore(forIdentifier: id) }
}

/// What is kept on the phone: where Tiberius is, and what the app may do.
@MainActor
final class AppSettings: ObservableObject {
    static let shared = AppSettings()
    private let store = UserDefaults.standard

    @Published private(set) var homes: [Home] { didSet { keepHomes() } }
    @Published private var chosen: UUID? { didSet { store.set(chosen?.uuidString, forKey: "chosen") } }
    @Published var faceID: Bool { didSet { store.set(faceID, forKey: "faceID") } }
    @Published var tellsPlaces: Bool { didSet { store.set(tellsPlaces, forKey: "tellsPlaces") } }
    /// Has seen the first pages (WelcomeView)
    var welcomed: Bool { didSet { store.set(welcomed, forKey: "welcomed") } }

    /// iOS has asked for notifications and the location (AskView)
    var asked: Bool { didSet { store.set(asked, forKey: "asked") } }

    /// The one that is open
    var home: Home? { homes.first { $0.id == chosen } ?? homes.first }
    var several: Bool { homes.count > 1 }

    private init() {
        var all = store.data(forKey: "homes").flatMap { try? JSONDecoder().decode([Home].self, from: $0) } ?? []
        // Up to v0.1.260 there was one; up to v0.1.257 with two addresses, of which the one from outside works in both places
        if all.isEmpty, let old = (store.string(forKey: "away") ?? store.string(forKey: "home") ?? store.string(forKey: "address")).flatMap({ URL(string: $0) }) {
            all = [Home(id: Home.first, name: "Home", address: old)]
            store.set(try? JSONEncoder().encode(all), forKey: "homes")
        }
        for old in ["away", "home", "address"] { store.removeObject(forKey: old) }
        homes = all
        chosen = store.string(forKey: "chosen").flatMap { UUID(uuidString: $0) }
        faceID = store.bool(forKey: "faceID")
        tellsPlaces = store.bool(forKey: "tellsPlaces")
        welcomed = store.bool(forKey: "welcomed")
        asked = store.bool(forKey: "asked")
    }

    /// Adds one, and opens it
    func add(_ home: Home) {
        homes.append(home)
        chosen = home.id
    }

    func change(_ home: Home) {
        guard let at = homes.firstIndex(where: { $0.id == home.id }) else { return }
        homes[at] = home
    }

    func choose(_ id: UUID) { chosen = id }

    /// Without the last one the app starts again. Telling when its person arrives stays as it was: that is about the iPhone
    func remove(_ id: UUID) {
        homes.removeAll { $0.id == id }
        if homes.isEmpty { faceID = false }
    }

    private func keepHomes() {
        store.set(try? JSONEncoder().encode(homes), forKey: "homes")
        // With several, a notification says which one it is from, and holding the app's icon offers them
        for home in homes { Sealed.name(Home.kept("key", home.id), several ? home.name : "") }
        UIApplication.shared.shortcutItems = several ? homes.map {
            UIApplicationShortcutItem(type: "home", localizedTitle: $0.name, localizedSubtitle: nil, icon: UIApplicationShortcutIcon(systemImageName: "house"), userInfo: ["id": $0.id.uuidString as NSString])
        } : []
    }
}

enum Server {
    /// A page about the app, on the website of Tiberius
    static func about(_ page: String) -> URL { URL(string: "https://claudeailab.github.io/Tiberius/reference/\(page)/")! }

    enum Answer {
        case tiberius
        case other              // something else, or a sign-in page in front of Tiberius
        case nothing(String)    // why
    }

    private struct Health: Decodable { let status: String; let boot: String; let version: String }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    static func ask(_ origin: URL, timeout: TimeInterval) async -> Answer {
        var request = URLRequest(url: origin.appendingPathComponent("api/health"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, _) = try await session.data(for: request)
            return (try? JSONDecoder().decode(Health.self, from: data))?.status == "ok" ? .tiberius : .other
        } catch {
            switch (error as? URLError)?.code {
            case .serverCertificateUntrusted, .serverCertificateHasUnknownRoot, .serverCertificateHasBadDate, .serverCertificateNotYetValid:
                return .nothing("The certificate of this address isn't trusted by the iPhone.")
            case .cannotFindHost, .dnsLookupFailed: return .nothing("There is no such address.")
            case .notConnectedToInternet: return .nothing("The iPhone isn't connected.")
            default: return .nothing("Nothing answers at this address.")
            }
        }
    }

    /// What was typed, as the addresses it can mean, the likeliest first.
    static func meanings(of typed: String) -> [URL] {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return [] }
        func origin(_ whole: String, port: Int? = nil) -> URL? {
            guard let parts = URLComponents(string: whole), let host = parts.host, !host.isEmpty else { return nil }
            var clean = URLComponents()
            clean.scheme = parts.scheme?.lowercased()
            clean.host = host.lowercased()
            clean.port = parts.port ?? port
            return clean.url
        }
        let lower = text.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
            var all = [origin(text)]
            if lower.hasPrefix("http://"), origin(text)?.port == nil { all.append(origin(text, port: 8028)) }
            return all.compactMap { $0 }
        }
        guard let plain = origin("http://" + text) else { return [] }
        let secure = origin("https://" + text)
        if isLocal(plain.host ?? "") {
            return (plain.port == nil ? [origin("http://" + text, port: 8028), plain, secure] : [plain, secure]).compactMap { $0 }
        }
        return [secure, plain].compactMap { $0 }
    }

    /// An address on the own network, by how it looks.
    static func isLocal(_ host: String) -> Bool {
        if host.hasSuffix(".local") || host.contains(":") || !host.contains(".") { return true }
        let n = host.split(separator: ".").compactMap { Int($0) }
        guard n.count == 4 else { return false }
        return n[0] == 10 || n[0] == 127 || (n[0] == 192 && n[1] == 168) || (n[0] == 172 && (16...31).contains(n[1])) || (n[0] == 100 && (64...127).contains(n[1]))
    }

    /// As people write it: without https://, which goes without saying
    static func shown(_ url: URL) -> String {
        let text = url.absoluteString
        return text.hasPrefix("https://") ? String(text.dropFirst(8)) : text
    }
}

/// Whether what someone typed is their Tiberius.
@MainActor
final class AddressCheck: ObservableObject {
    @Published private(set) var busy = false
    @Published private(set) var hint: String?
    @Published private(set) var problem: String?
    /// Answers, but not as Tiberius: a sign-in page can be in front of it
    @Published private(set) var doubtful: URL?

    func clear() {
        problem = nil
        doubtful = nil
    }

    func find(_ typed: String) async -> URL? {
        clear()
        let meanings = Server.meanings(of: typed)
        guard !meanings.isEmpty else { problem = "This isn't an address."; return nil }
        busy = true
        defer { busy = false; hint = nil }
        var why = "", other: URL?
        for url in meanings {
            let reached = await LocalNetwork.reach(url) { self.hint = "Allow Tiberius to use your local network." }
            hint = nil
            if reached == .notAllowed { problem = LocalNetwork.notAllowedText; return nil }
            switch await Server.ask(url, timeout: 10) {
            case .tiberius: return url
            case .other: if other == nil || url.scheme == "https" { other = url }
            case .nothing(let reason): if why.isEmpty { why = reason }
            }
        }
        if let other {
            problem = "Something answers at \(Server.shown(other)), but it isn't Tiberius."
            doubtful = other.scheme == "https" ? other : nil
        } else {
            problem = why
        }
        return nil
    }
}
