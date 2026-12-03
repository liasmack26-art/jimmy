import Foundation
import CoreLocation
import UserNotifications
import BackgroundTasks
import UIKit

// MARK: - Standort

/// Standort „Immer“: signifikante Ortswechsel + Regionen (Zuhause, Schule, Gym), auch im Hintergrund an die API.
final class LocationService: NSObject, CLLocationManagerDelegate, @unchecked Sendable {
    static let shared = LocationService()

    private let manager = CLLocationManager()
    private var saveContinuation: CheckedContinuation<CLLocation?, Never>?
    private let queueKey = "location.queue"

    var onAuthChange: ((CLAuthorizationStatus) -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.pausesLocationUpdatesAutomatically = true
        manager.activityType = .other
    }

    var status: CLAuthorizationStatus { manager.authorizationStatus }

    var statusText: String {
        switch status {
        case .authorizedAlways: return "Immer erlaubt"
        case .authorizedWhenInUse: return "Nur beim Benutzen (bitte „Immer“)"
        case .denied, .restricted: return "Aus (Einstellungen → Jimmy → Standort)"
        default: return "Noch nicht gefragt"
        }
    }

    /// Erst „Beim Verwenden“, danach „Immer“ (iOS fragt zweistufig).
    func requestAlways() {
        switch status {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse: manager.requestAlwaysAuthorization()
        case .denied, .restricted:
            if let u = URL(string: UIApplication.openSettingsURLString) { DispatchQueue.main.async { UIApplication.shared.open(u) } }
        default: break
        }
    }

    func start() {
        guard status == .authorizedAlways || status == .authorizedWhenInUse else { return }
        if status == .authorizedAlways { manager.allowsBackgroundLocationUpdates = true }
        manager.showsBackgroundLocationIndicator = false
        manager.startMonitoringSignificantLocationChanges()
        Task { await self.syncRegions() }
    }

    /// Regionen vom Server holen und überwachen (max. 20).
    func syncRegions() async {
        guard API.shared.isPaired, CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }
        guard let regions: [SavedRegion] = try? await API.shared.get("/api/location/regions") else { return }
        apply(regions)
    }

    func apply(_ regions: [SavedRegion]) {
        for r in manager.monitoredRegions { manager.stopMonitoring(for: r) }
        for r in regions.prefix(20) {
            let c = CLCircularRegion(center: CLLocationCoordinate2D(latitude: r.lat, longitude: r.lon),
                                     radius: min(max(r.radiusM, 60), manager.maximumRegionMonitoringDistance),
                                     identifier: r.name)
            c.notifyOnEntry = true
            c.notifyOnExit = true
            manager.startMonitoring(for: c)
        }
    }

    /// Aktuellen Ort holen (für „aktuellen Ort speichern“).
    func currentLocation() async -> CLLocation? {
        if status == .notDetermined { requestAlways() }
        return await withCheckedContinuation { c in
            saveContinuation = c
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.requestLocation()
        }
    }

    /// Ort unter Namen speichern (zuhause/schule/gym) und an den Server schicken.
    func saveCurrent(as name: String, radius: Double) async throws -> [SavedRegion] {
        guard let loc = await currentLocation() else { throw APIError.offline("Kein Standort. Ist Standort erlaubt?") }
        var regions: [SavedRegion] = (try? await API.shared.get("/api/location/regions")) ?? []
        regions.removeAll { $0.name == name }
        regions.append(SavedRegion(name: name, lat: loc.coordinate.latitude, lon: loc.coordinate.longitude, radiusM: radius))
        let saved: [SavedRegion] = try await API.shared.send("PUT", "/api/location/regions", body: regions)
        apply(saved)
        return saved
    }

    // MARK: Delegate

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        let s = m.authorizationStatus
        if s == .authorizedWhenInUse && UserDefaults.standard.bool(forKey: "wantsAlways") {
            m.requestAlwaysAuthorization()
        }
        if s == .authorizedAlways || s == .authorizedWhenInUse { start() }
        onAuthChange?(s)
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locs: [CLLocation]) {
        if let c = saveContinuation, let last = locs.last {
            saveContinuation = nil
            manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            c.resume(returning: last)
            return
        }
        let pts = locs.map {
            LocationPoint(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude,
                          accuracy: $0.horizontalAccuracy, ts: TimeUtil.iso($0.timestamp),
                          speed: $0.speed >= 0 ? $0.speed : nil)
        }
        upload(pts)
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        if let c = saveContinuation { saveContinuation = nil; c.resume(returning: nil) }
    }

    func locationManager(_ m: CLLocationManager, didEnterRegion region: CLRegion) { regionEvent(region.identifier, "enter") }
    func locationManager(_ m: CLLocationManager, didExitRegion region: CLRegion) { regionEvent(region.identifier, "exit") }

    // MARK: Hochladen (mit Warteschlange, falls offline)

    private func upload(_ pts: [LocationPoint]) {
        var queue = (UserDefaults.standard.data(forKey: queueKey)).flatMap { try? JSONDecoder().decode([LocationPoint].self, from: $0) } ?? []
        queue.append(contentsOf: pts)
        queue = Array(queue.suffix(200))
        let toSend = queue
        backgroundWork("Standort") {
            do {
                let _: OKResponse = try await API.shared.send("POST", "/api/location", body: LocationBatch(points: toSend))
                UserDefaults.standard.removeObject(forKey: self.queueKey)
            } catch {
                UserDefaults.standard.set(try? JSONEncoder().encode(toSend), forKey: self.queueKey)
            }
            await Widgets.refreshInBackground()
        }
    }

    private func regionEvent(_ name: String, _ event: String) {
        backgroundWork("Region") {
            let r: RegionEventResponse? = try? await API.shared.send("POST", "/api/location/region",
                                                                    body: RegionEvent(region: name, event: event, ts: TimeUtil.iso(Date())))
            if let p = r?.proposal {
                LocalNotes.post(title: "Jimmy schlägt vor", body: p.reason ?? "Neuer Umplan-Vorschlag", link: "jimmy://proposal/\(p.id)")
            }
        }
    }

    private func backgroundWork(_ name: String, _ work: @escaping @Sendable () async -> Void) {
        final class Box: @unchecked Sendable { var id: UIBackgroundTaskIdentifier = .invalid }
        DispatchQueue.main.async {
            let box = Box()
            box.id = UIApplication.shared.beginBackgroundTask(withName: name) {
                UIApplication.shared.endBackgroundTask(box.id)
                box.id = .invalid
            }
            Task {
                await work()
                await MainActor.run {
                    if box.id != .invalid { UIApplication.shared.endBackgroundTask(box.id); box.id = .invalid }
                }
            }
        }
    }
}

// MARK: - Lokale Benachrichtigungen

enum LocalNotes {
    static func requestPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    static func post(title: String, body: String, link: String? = nil, id: String = UUID().uuidString) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        if let link { c.userInfo = ["link": link] }
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
    }

    /// 5 Minuten vor Blockende: „fertig oder länger?“ (nur heute, nicht für Schlafen/Schule).
    static func scheduleBlockEnds(_ blocks: [Block]) {
        guard UserDefaults.standard.object(forKey: "blockEndNotes") as? Bool ?? true else { return }
        let center = UNUserNotificationCenter.current()
        center.getPendingNotificationRequests { reqs in
            center.removePendingNotificationRequests(withIdentifiers: reqs.map(\.identifier).filter { $0.hasPrefix("blockend-") })
            let now = Date()
            let today = TimeUtil.today()
            for b in blocks where b.date == today && !b.isDone && b.category != "schlafen" && b.category != "schule" && b.endMin - b.startMin >= 20 {
                let fire = DayLogic.dateOf(day: b.date, minute: b.endMin - 5)
                guard fire > now else { continue }
                let c = UNMutableNotificationContent()
                c.title = "\(b.title) endet gleich"
                c.body = "Noch 5 Min. Fertig oder brauchst du länger?"
                c.userInfo = ["link": "jimmy://tag/\(b.date)"]
                c.interruptionLevel = .active
                let comps = TimeUtil.cal.dateComponents([.year, .month, .day, .hour, .minute], from: fire)
                let trig = UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)
                center.add(UNNotificationRequest(identifier: "blockend-\(b.id)", content: c, trigger: trig))
            }
        }
    }
}

// MARK: - Hintergrund-Aktualisierung (Widget)

enum BackgroundRefresh {
    static let id = "de.lias.jimmy.refresh"

    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: nil) { task in
            schedule()
            let t = Task {
                await Widgets.refreshInBackground()
                task.setTaskCompleted(success: true)
            }
            task.expirationHandler = { t.cancel() }
        }
    }

    static func schedule() {
        let r = BGAppRefreshTaskRequest(identifier: id)
        r.earliestBeginDate = Date(timeIntervalSinceNow: 30 * 60)
        try? BGTaskScheduler.shared.submit(r)
    }
}

// MARK: - App-Delegate (Start durch Standort, Benachrichtigungen antippen)

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static var openLink: ((URL) -> Void)?
    static var pendingLink: URL?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        BackgroundRefresh.register()
        // Auch wenn iOS die App wegen eines Ortswechsels im Hintergrund startet
        if API.shared.isPaired { LocationService.shared.start() }
        return true
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        if let s = response.notification.request.content.userInfo["link"] as? String, let u = URL(string: s) {
            await MainActor.run {
                if let open = AppDelegate.openLink { open(u) } else { AppDelegate.pendingLink = u }
            }
        }
    }
}
