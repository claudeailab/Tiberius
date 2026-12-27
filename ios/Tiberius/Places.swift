import CoreLocation
import os
import UIKit

/// The phone's location, for two things: Tiberius's own pages while they are open, and telling Tiberius that its person
/// arrived at or left a zone, also while the app is closed (iOS wakes it for that).
@MainActor
final class Places: NSObject, ObservableObject {
    static let shared = Places()

    /// A zone of Tiberius: `link` is its name in the address that says someone arrived
    struct Zone: Codable, Equatable { let name: String; let link: String; let latitude: Double; let longitude: Double; let radius: Double }
    /// What Tiberius answers at /api/location/phone/link
    private struct Link: Codable { let key: String; let zones: [Zone] }
    private struct Moved: Codable, Equatable { let home: UUID; let zone: String; let event: String; let at: Date }
    /// A zone, and the Tiberius that wants to know. iOS knows it by `name`: two homes can both have a zone "Home"
    struct Watched: Equatable {
        let home: UUID
        let zone: Zone
        var name: String { Home.kept(zone.link, home) }
    }

    /// To the page: a place, or 1 when the location isn't allowed
    var tellPage: ((_ place: [String: Any]?, _ problem: Int?) -> Void)?
    @Published private(set) var permission: CLAuthorizationStatus = .notDetermined
    /// Of every Tiberius, the first ones of each first: iOS watches only so many
    @Published private(set) var zones: [Watched] = []

    private let manager = CLLocationManager()
    private let store = UserDefaults.standard
    /// Never a zone, an address or a key: only what happened
    private let log = Logger(subsystem: "io.github.claudeailab.tiberius", category: "places")
    private var watching = false, sending = false
    private var links: [UUID: Link] = [:] { didSet { zones = Self.inTurn(links) } }
    private var waiting: [Moved] { didSet { store.set(try? JSONEncoder().encode(waiting), forKey: "waiting") } }

    /// iOS watches at most 20 places for an app, and notices smaller ones too late
    static let most = 20
    private static let smallest = 100.0
    /// Later than this, "arrived" would start flows for something long past
    private static let tooLate: TimeInterval = 15 * 60

    private override init() {
        waiting = store.data(forKey: "waiting").flatMap { try? JSONDecoder().decode([Moved].self, from: $0) } ?? []
        super.init()
        for home in AppSettings.shared.homes { links[home.id] = store.data(forKey: Home.kept("link", home.id)).flatMap { try? JSONDecoder().decode(Link.self, from: $0) } }
        zones = Self.inTurn(links)
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        permission = manager.authorizationStatus
    }

    // MARK: Tiberius open

    func watch() {
        watching = true
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .denied, .restricted: tellPage?(nil, 1)
        default: manager.startUpdatingLocation()
        }
    }

    func stopWatching() {
        watching = false
        manager.stopUpdatingLocation()
    }

    // MARK: Tiberius closed

    /// Turned on by the first questions (AskView), or on or off in the app's settings
    func setTelling(_ on: Bool) {
        AppSettings.shared.tellsPlaces = on
        if on { askForAlways() } else { waiting = [] }
        arm()
    }

    private func askForAlways() {
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()   // iOS asks for "always" only after this one
        case .authorizedWhenInUse: manager.requestAlwaysAuthorization()
        default: break
        }
    }

    /// The person's key and the zones, as the signed-in page of this Tiberius has just read them
    func learn(_ json: String, of home: UUID) {
        guard AppSettings.shared.homes.contains(where: { $0.id == home }), let fresh = try? JSONDecoder().decode(Link.self, from: Data(json.utf8)) else { return }
        links[home] = fresh
        store.set(try? JSONEncoder().encode(fresh), forKey: Home.kept("link", home))
        arm()
    }

    func forget(_ home: UUID) {
        links[home] = nil
        store.removeObject(forKey: Home.kept("link", home))
        waiting.removeAll { $0.home == home }
        arm()
    }

    private static func inTurn(_ links: [UUID: Link]) -> [Watched] {
        var all: [Watched] = []
        for n in 0..<(links.values.map(\.zones.count).max() ?? 0) {
            for home in AppSettings.shared.homes {
                if let zones = links[home.id]?.zones, n < zones.count { all.append(Watched(home: home.id, zone: zones[n])) }
            }
        }
        return all
    }

    private func arm() {
        let wanted = AppSettings.shared.tellsPlaces && manager.authorizationStatus == .authorizedAlways ? Array(zones.prefix(Self.most)) : []
        var kept = Set<String>()
        for case let region as CLCircularRegion in manager.monitoredRegions {
            if let zone = wanted.first(where: { $0.name == region.identifier })?.zone, region.center.latitude == zone.latitude, region.center.longitude == zone.longitude, region.radius == size(zone) {
                kept.insert(region.identifier)
            } else {
                manager.stopMonitoring(for: region)
            }
        }
        for one in wanted where !kept.contains(one.name) {
            manager.startMonitoring(for: CLCircularRegion(center: CLLocationCoordinate2D(latitude: one.zone.latitude, longitude: one.zone.longitude), radius: size(one.zone), identifier: one.name))
        }
    }

    private func size(_ zone: Zone) -> Double { max(Self.smallest, min(zone.radius, manager.maximumRegionMonitoringDistance)) }

    private func moved(_ event: String, _ name: String) {
        log.notice("iOS noticed: \(event, privacy: .public)")
        guard AppSettings.shared.tellsPlaces, let one = zones.first(where: { $0.name == name }) else { return }
        waiting.removeAll { $0.home == one.home && $0.zone == one.zone.link }
        waiting.append(Moved(home: one.home, zone: one.zone.link, event: event, at: Date()))
        send()
    }

    /// Says what is waiting. iOS gives the woken app about half a minute; the rest goes when it is next awake
    func send() {
        guard !sending, !waiting.isEmpty else { return }
        sending = true
        let end = Date().addingTimeInterval(25)
        let time = UIApplication.shared.beginBackgroundTask(withName: "arrive or leave")
        Task {
            while true {
                waiting.removeAll { Date().timeIntervalSince($0.at) > Self.tooLate }
                // Each Tiberius on its own: one that doesn't answer takes no time from the others
                await withTaskGroup(of: Void.self) { group in
                    for news in Dictionary(grouping: waiting, by: \.home).values { group.addTask { await self.say(news) } }
                }
                if waiting.isEmpty || Date() > end { break }
                try? await Task.sleep(for: .seconds(3))      // on arriving, Wi-Fi often isn't there yet
            }
            sending = false
            UIApplication.shared.endBackgroundTask(time)
        }
    }

    private func say(_ news: [Moved]) async {
        for one in news {
            let told = await said(one)
            log.notice("Tiberius answered: \(told)")
            if told { waiting.removeAll { $0 == one } }
        }
    }

    private func said(_ one: Moved) async -> Bool {
        guard let key = links[one.home]?.key, let address = AppSettings.shared.homes.first(where: { $0.id == one.home })?.address,
              var parts = URLComponents(url: address.appendingPathComponent("api/location/phone").appendingPathComponent(key), resolvingAgainstBaseURL: false) else { return true }
        parts.queryItems = [URLQueryItem(name: "zone", value: one.zone), URLQueryItem(name: "event", value: one.event)]
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = parts.url else { return true }
        var request = URLRequest(url: url, timeoutInterval: 6)
        request.httpMethod = "POST"
        guard let (data, _) = try? await URLSession.shared.data(for: request), let answer = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return answer["ok"] != nil || answer["error"] != nil     // an error is an old link or zone: asking again changes nothing
    }
}

extension Places: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated {
            let before = permission
            permission = self.manager.authorizationStatus
            if watching { watch() }
            if AppSettings.shared.tellsPlaces, permission == .authorizedWhenInUse, before == .notDetermined { self.manager.requestAlwaysAuthorization() }
            arm()
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let at = locations.last, at.horizontalAccuracy >= 0 else { return }
        func known(_ value: Double, _ really: Bool) -> Any { really ? value as Any : NSNull() }
        let place: [String: Any] = [
            "latitude": at.coordinate.latitude, "longitude": at.coordinate.longitude, "accuracy": at.horizontalAccuracy,
            "altitude": known(at.altitude, at.verticalAccuracy >= 0), "altitudeAccuracy": known(at.verticalAccuracy, at.verticalAccuracy >= 0),
            "heading": known(at.course, at.course >= 0), "speed": known(at.speed, at.speed >= 0),
            "timestamp": at.timestamp.timeIntervalSince1970 * 1000,
        ]
        MainActor.assumeIsolated { if watching { tellPage?(place, nil) } }
    }

    // It keeps looking by itself; a "no" comes through the permission
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}
    nonisolated func locationManager(_ manager: CLLocationManager, monitoringDidFailFor region: CLRegion?, withError error: Error) {
        let code = (error as NSError).code
        MainActor.assumeIsolated { log.error("iOS can't watch a zone: \(code)") }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        let zone = region.identifier
        MainActor.assumeIsolated { moved("arrives", zone) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        let zone = region.identifier
        MainActor.assumeIsolated { moved("leaves", zone) }
    }
}
