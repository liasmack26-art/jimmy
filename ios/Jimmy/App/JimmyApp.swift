import SwiftUI

@main
struct JimmyApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var app = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .environment(app.light)
                .preferredColorScheme(.dark)
                .tint(.ice)
                .onOpenURL { app.open($0) }
                .onAppear {
                    AppDelegate.openLink = { url in app.open(url) }
                    if let u = AppDelegate.pendingLink { AppDelegate.pendingLink = nil; app.open(u) }
                }
        }
        .onChange(of: phase) { _, p in
            switch p {
            case .active:
                guard app.paired else { return }
                app.startServices()
                app.startPolling()
                Task { await app.refreshAll() }
            case .background:
                app.stopPolling()
                app.stopNtfy()
                app.light.stop()
                BackgroundRefresh.schedule()
            default: break
            }
        }
    }
}
