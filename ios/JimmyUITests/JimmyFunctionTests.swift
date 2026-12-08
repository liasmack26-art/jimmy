import XCTest

/// Klickt die ganze App im Mock-Modus durch. Weiche Schritte: fehlt etwas, gibt es
/// Screenshot + XCTFail, der Rest läuft weiter (continueAfterFailure = true).
final class JimmyFunctionTests: JimmyTestCase {

    func testClickThroughEverything() throws {
        guard launchApp() else { return }
        shot("Start")

        tagTab()
        schuleTab()
        todoTab()
        mindmapsTab()
        claudeTab()
        chatOpenAndBack()
        voiceOpenAndClose()

        // Zum Schluss alle Tabs einmal der Reihe nach
        for t in Self.tabs { gotoTab(t) }
        shot("Ende")
    }

    // MARK: Tag

    private func tagTab() {
        gotoTab("Tag")
        shot("Tag_Tab")
        scrollList("Tag_Liste")
        openAndClose("Neuer Block", step: "Tag_NeuerBlock")
        openAndClose("Gym,", step: "Tag_Block_Gym")
        if let e = need("Nächste Woche", step: "Tag_NaechsteWoche") {
            tap(e); sleep(1); shot("Tag_NaechsteWoche")
            if let b = find("Vorige Woche") { tap(b); sleep(1) }
        }
        if let n = find("aufklappen", timeout: 1) {
            reveal(n); tap(n); sleep(1); shot("Tag_Nacht_auf")
        }
    }

    // MARK: Schule

    private func schuleTab() {
        gotoTab("Schule")
        shot("Schule_Tab")
        openAndClose("Jimmy, frag mich ab", step: "Schule_Quiz")
        openAndClose("Energieumwandlung", step: "Schule_Klassenarbeit")   // Themen der Physik-KA (ExamRow)
        openAndClose("Klassenarbeit eintragen", step: "Schule_KA_neu")
        openAndClose("Hausaufgabe eintragen", step: "Schule_HA_neu")
        if find("Bearbeiten", timeout: 1) != nil {   // nur sichtbar, wenn eine Stunde aufgeklappt ist
            openAndClose("Bearbeiten", step: "Schule_Vorbereitung")
        }
        if let st = find("Stundenplan") { reveal(st); shot("Schule_Stundenplan") }
        openAndClose("Note eintragen", step: "Schule_Note_neu")
        scrollList("Schule_Liste")
    }

    // MARK: Todo

    private func todoTab() {
        gotoTab("Todo")
        shot("Todo_Tab")
        openAndClose("Neues Todo", step: "Todo_Neu")
        openAndClose("Referat Bio: Folien fertig machen", step: "Todo_Bearbeiten")
        for m in ["Priorität", "Kalender"] {
            if let b = need(m, step: "Todo_Modus_\(m)") {
                reveal(b); tap(b); sleep(1); shot("Todo_Modus_\(m)")
                if m == "Kalender", let n = find("Nächster Monat", timeout: 2) {
                    tap(n); sleep(1); shot("Todo_Kalender_naechster")
                    if let v = find("Voriger Monat", timeout: 1) { tap(v) }
                }
            }
        }
        if let k = find("Kategorie") { reveal(k); tap(k); sleep(1) }
        scrollList("Todo_Liste")
        if let r = need("Von Jimmy abgelehnt", step: "Todo_Abgelehnt") {
            reveal(r); tap(r); sleep(1); shot("Todo_Abgelehnt_auf")
        }
        for _ in 0..<4 { app.swipeDown(velocity: .fast) }
    }

    // MARK: Mindmaps

    private func mindmapsTab() {
        gotoTab("Mindmaps")
        shot("Mindmaps_Tab")
        openAndClose("Alles über mich", step: "Mindmaps_UeberMich")
        openAndClose("Jimmy", step: "Mindmaps_Notiz_Jimmy") { [self] in
            if let n = find("Stand", timeout: 3) { tap(n); sleep(1); shot("Mindmaps_Notiz_Knoten") }
        }
        scrollList("Mindmaps_Liste")
    }

    // MARK: Claude

    private func claudeTab() {
        gotoTab("Claude")
        shot("Claude_Tab")
        openAndClose("Einstellungen", step: "Claude_Einstellungen", reveal: false) { [self] in
            for _ in 0..<2 { app.swipeUp(velocity: .fast) }
            shot("Claude_Einstellungen_unten")
        }
        openAndClose("pvp-ki", step: "Claude_Session")
        scrollList("Claude_Liste")
    }

    // MARK: Chat (bekannter Bug: Zurück schließt den Chat nicht)

    private func chatOpenAndBack() {
        gotoTab("Tag")
        tap(plus)
        let close = app.buttons["Chat schließen"].firstMatch
        guard close.waitForExistence(timeout: 5) else {
            shot("Chat_FEHLT"); XCTFail("[Chat] Plus-Knopf hat den Chat nicht geöffnet."); return
        }
        sleep(1)
        shot("Chat_offen")
        app.swipeDown(velocity: .fast); usleep(400_000)
        shot("Chat_hochgescrollt")
        app.swipeUp(velocity: .fast)

        let field = app.textFields["Nachricht an Jimmy"].firstMatch.exists ? app.textFields["Nachricht an Jimmy"].firstMatch : app.textViews.firstMatch
        if field.exists {
            tap(field)
            field.typeText("Was steht heute an?")
            if let s = find("Senden", timeout: 2) { tap(s) }
            sleep(2)
            shot("Chat_Antwort")
        }

        tap(close)
        sleep(2)
        let back = mainVisible(timeout: 3)
        shot(back ? "Chat_zurueck" : "Chat_zurueck_FEHLER")
        if !back || (close.exists && close.isHittable) {
            XCTFail("[Chat-Zurück] Nach Tippen auf „Chat schließen“ ist der Chat noch offen bzw. die Hauptansicht nicht bedienbar (bekannter Bug).")
            relaunch()
        }
    }

    // MARK: Orb / Sprache

    private func voiceOpenAndClose() {
        guard mainVisible(timeout: 3) else { relaunch(); return }
        plus.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1.5)
        acceptSystemAlerts()
        guard let close = find("Schließen", timeout: 5) else {
            shot("Voice_FEHLT"); XCTFail("[Voice] Langes Drücken auf Plus hat die Kugel nicht geöffnet."); return
        }
        sleep(1)
        shot("Voice_offen")
        tap(close)
        sleep(1)
        if !mainVisible(timeout: 3) {
            shot("Voice_zu_FEHLER")
            XCTFail("[Voice] Nach „Schließen“ ist die Kugel noch offen.")
            relaunch()
        } else {
            shot("Voice_zu")
        }
    }
}
