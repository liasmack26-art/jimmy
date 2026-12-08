import XCTest

/// Baseline-Messungen im Simulator (Mock-Modus). Wenige Durchläufe, damit es schnell bleibt.
final class JimmyPerformanceTests: JimmyTestCase {

    private func options(_ n: Int = 3, manual: Bool = false) -> XCTMeasureOptions {
        let o = XCTMeasureOptions()
        o.iterationCount = n
        if manual { o.invocationOptions = [.manuallyStop] }
        return o
    }

    /// App-Start bis bedienbar.
    func testLaunchPerformance() throws {
        measure(metrics: [XCTApplicationLaunchMetric(waitUntilResponsive: true)], options: options()) {
            app.launch()
        }
    }

    /// Alle Tabs der Reihe nach durchwechseln (eine Runde pro Durchlauf).
    func testTabSwitchPerformance() throws {
        guard launchApp() else { return }
        let order = ["Schule", "Todo", "Mindmaps", "Claude", "Tag"]
        for t in order { _ = dock(t).waitForExistence(timeout: 5) }
        measure(metrics: [XCTClockMetric()], options: options()) {
            for t in order {
                let d = dock(t)
                tap(d)
                // XCUITest wartet vor jeder Abfrage, bis die App ruhig ist (Animation fertig)
                let end = Date().addingTimeInterval(5)
                while !d.isSelected && Date() < end { usleep(20_000) }
                XCTAssertTrue(d.isSelected, "Tab \(t) wurde nicht ausgewählt")
            }
        }
        shot("Perf_Tabs_Ende")
    }

    // MARK: Scrollen (Hitch-Rate, Bildrate über os_signpost)

    private func scrollPerformance(_ tab: String) {
        guard launchApp() else { return }
        gotoTab(tab)
        sleep(1)
        shot("Perf_Scroll_\(tab)")
        measure(metrics: [XCTOSSignpostMetric.scrollDecelerationMetric, XCTOSSignpostMetric.scrollDraggingMetric],
                options: options(manual: true)) {
            app.swipeUp(velocity: .fast)
            stopMeasuring()
            app.swipeDown(velocity: .fast)
            app.swipeDown(velocity: .fast)
        }
    }

    func testScrollTodo() throws { scrollPerformance("Todo") }
    func testScrollTag() throws { scrollPerformance("Tag") }
    func testScrollSchule() throws { scrollPerformance("Schule") }
}
