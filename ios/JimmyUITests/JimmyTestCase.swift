import XCTest

/// Gemeinsame Hilfen: App im Mock-Modus starten, Screenshots, robuste Taps, Sheets schließen.
class JimmyTestCase: XCTestCase {
    var app: XCUIApplication!
    private var shotNo = 0

    static let tabs = ["Tag", "Schule", "Todo", "Mindmaps", "Claude"]

    override func setUpWithError() throws {
        continueAfterFailure = true
        app = XCUIApplication()
        app.launchArguments += ["-UITestMock", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]
    }

    // MARK: Start

    @discardableResult
    func launchApp() -> Bool {
        app.launch()
        let ok = plus.waitForExistence(timeout: 25)
        if !ok { shot("Start_FEHLER"); XCTFail("App-Start: Dock-Leiste (dock.plus) nicht gefunden – Mock-Modus/Kopplung kaputt?") }
        sleep(1)
        return ok
    }

    func relaunch() {
        app.terminate()
        launchApp()
    }

    // MARK: Elemente

    func el(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    func dock(_ tab: String) -> XCUIElement { el("dock.\(tab)") }
    var plus: XCUIElement { el("dock.plus") }

    /// Element per Text suchen: erst exakt (Button, Text), dann „enthält“.
    func find(_ text: String, timeout: TimeInterval = 4) -> XCUIElement? {
        let candidates: [XCUIElement] = [
            app.buttons[text].firstMatch,
            app.staticTexts[text].firstMatch,
            app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch,
            app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS[c] %@", text)).firstMatch,
        ]
        let end = Date().addingTimeInterval(timeout)
        repeat {
            for c in candidates where c.exists { return c }
            usleep(250_000)
        } while Date() < end
        return nil
    }

    /// Wie `find`, aber bei Fehlen Screenshot + XCTFail (Test läuft weiter).
    func need(_ text: String, step: String, timeout: TimeInterval = 4) -> XCUIElement? {
        if let e = find(text, timeout: timeout) { return e }
        shot("\(step)_FEHLT")
        XCTFail("[\(step)] Element „\(text)“ nicht gefunden.")
        return nil
    }

    func tap(_ e: XCUIElement) {
        e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
    }

    /// Element in den sichtbaren Bereich scrollen (über der Dock-Leiste).
    func reveal(_ e: XCUIElement, maxSwipes: Int = 8) {
        let win = app.windows.firstMatch.frame
        for _ in 0..<maxSwipes {
            guard e.exists else { return }
            let f = e.frame
            if f.minY > win.minY + 60 && f.maxY < win.maxY - 120 { return }
            if f.midY >= win.maxY - 120 { drag(from: 0.7, to: 0.35) } else { drag(from: 0.35, to: 0.7) }
        }
    }

    func drag(from y0: CGFloat, to y1: CGFloat, x: CGFloat = 0.5) {
        let a = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y0))
        let b = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y1))
        a.press(forDuration: 0.05, thenDragTo: b, withVelocity: .default, thenHoldForDuration: 0.1)
        usleep(400_000)
    }

    // MARK: Zustand

    /// Hauptansicht sichtbar = Plus-Knopf da und antippbar (nichts liegt darüber).
    func mainVisible(timeout: TimeInterval = 2) -> Bool {
        let end = Date().addingTimeInterval(timeout)
        repeat {
            if plus.exists && plus.isHittable { return true }
            usleep(250_000)
        } while Date() < end
        return false
    }

    func gotoTab(_ t: String) {
        let d = dock(t)
        guard d.waitForExistence(timeout: 5) else { shot("Tab_\(t)_FEHLT"); XCTFail("Dock-Tab „\(t)“ nicht gefunden."); return }
        tap(d)
        usleep(900_000)
    }

    /// Offenes Sheet/Vollbild schließen: Knöpfe, dann Wischen, dann Tippen daneben.
    func closeSheet(_ step: String) {
        if mainVisible(timeout: 0.5) { return }
        for b in ["Abbrechen", "Fertig", "Schließen", "Zurück"] {
            let e = app.buttons[b].firstMatch
            if e.exists && e.isHittable { e.tap(); if mainVisible() { return } }
        }
        drag(from: 0.075, to: 0.97)
        if mainVisible() { return }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.04)).tap()
        if mainVisible() { return }
        drag(from: 0.52, to: 0.99)
        if mainVisible() { return }
        shot("\(step)_NICHT_ZU")
        XCTFail("[\(step)] Sheet/Ansicht ließ sich nicht schließen – App wird neu gestartet.")
        relaunch()
    }

    /// Öffnet per Tipp ein Sheet, Screenshot, schließt es wieder.
    func openAndClose(_ text: String, step: String, reveal r: Bool = true, inside: (() -> Void)? = nil) {
        guard let e = need(text, step: step) else { return }
        if r { reveal(e) }
        tap(e)
        sleep(1)
        if mainVisible(timeout: 0.6) {
            shot("\(step)_NICHTS_OFFEN")
            XCTFail("[\(step)] Tipp auf „\(text)“ hat nichts geöffnet.")
            return
        }
        shot(step)
        inside?()
        closeSheet(step)
        shot("\(step)_zu")
    }

    /// In der aktuellen Liste runter und wieder hoch scrollen (mit Screenshots).
    func scrollList(_ step: String) {
        for _ in 0..<3 { app.swipeUp(velocity: .fast) }
        usleep(500_000)
        shot("\(step)_unten")
        for _ in 0..<4 { app.swipeDown(velocity: .fast) }
        usleep(500_000)
    }

    // MARK: Systemdialoge (Mikrofon, Spracherkennung)

    func acceptSystemAlerts(timeout: TimeInterval = 3) {
        let sb = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for _ in 0..<3 {
            let a = sb.alerts.firstMatch
            guard a.waitForExistence(timeout: timeout) else { return }
            var tapped = false
            for t in ["Erlauben", "OK", "Allow", "Beim Verwenden der App erlauben", "Allow While Using App"] where a.buttons[t].exists {
                a.buttons[t].tap(); tapped = true; break
            }
            if !tapped { a.buttons.element(boundBy: a.buttons.count - 1).tap() }
            usleep(600_000)
        }
    }

    // MARK: Screenshots

    func shot(_ name: String) {
        shotNo += 1
        let a = XCTAttachment(screenshot: app.screenshot())
        a.name = String(format: "%02d_%@", shotNo, name)
        a.lifetime = .keepAlways
        add(a)
    }
}
