import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        ZStack {
            RockBackground()
            if app.paired {
                MainView()
                    .transition(.opacity)
            } else {
                PairView()
                    .transition(.scale(scale: 0.96).combined(with: .opacity))
            }
        }
        .animation(Springs.soft, value: app.paired)
        .task {
            if app.paired {
                app.startServices()
                app.startPolling()
                await app.refreshAll()
            }
        }
    }
}

struct MainView: View {
    @Environment(AppModel.self) private var app
    @State private var dockMenuOpen = false

    var body: some View {
        @Bindable var app = app
        GeometryReader { g in
            ZStack(alignment: .bottom) {
                ZStack {
                    // Nur die sichtbare Seite (und während des Wechsels die vorige) existiert.
                    // Vorher liefen alle 5 Seiten mit Timern und Glas unsichtbar mit.
                    ForEach(Tab.allCases.filter { $0 == app.tab || $0 == app.previousTab }) { t in
                        page(t)
                            .frame(width: g.size.width, height: g.size.height)
                            .offset(x: CGFloat(t.rawValue - app.tab.rawValue) * (g.size.width + 24))
                            .allowsHitTesting(t == app.tab)
                            .accessibilityHidden(t != app.tab)
                            .transition(.asymmetric(
                                insertion: .offset(x: (app.tab.rawValue >= app.previousTab.rawValue ? 1 : -1) * (g.size.width + 24)),
                                removal: .identity))
                    }
                }
                // weiche Kanten oben/unten als einfache Verläufe (statt Maske über alles = Offscreen-Pass pro Frame)
                VStack(spacing: 0) {
                    LinearGradient(colors: [Color.bg.opacity(0.85), Color.bg.opacity(0)], startPoint: .top, endPoint: .bottom)
                        .frame(height: g.safeAreaInsets.top + 6)
                    Spacer()
                    LinearGradient(colors: [Color.bg.opacity(0), Color.bg.opacity(0.7)], startPoint: .top, endPoint: .bottom)
                        .frame(height: 70 + g.safeAreaInsets.bottom)
                }
                .ignoresSafeArea()
                .allowsHitTesting(false)

                if dockMenuOpen {
                    Color.black.opacity(0.35).ignoresSafeArea()
                        .onTapGesture { dockMenuOpen = false }
                        .transition(.opacity)
                }

                DockBar(menuOpen: $dockMenuOpen)
                    .padding(.bottom, max(6, g.safeAreaInsets.bottom > 0 ? 0 : 10))
            }
            .overlay(alignment: .top) { BannerView() }
            .overlay(alignment: .bottom) { ToastView().padding(.bottom, 104) }
        }
        .overlay {
            if app.showChat {
                ChatView()
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .zIndex(2)
            }
        }
        .overlay {
            if app.showVoice {
                VoiceView()
                    .transition(.scale(scale: 0.2, anchor: .bottomTrailing).combined(with: .opacity))
                    .zIndex(3)
            }
        }
        .animation(Springs.soft, value: app.showChat)
        .animation(Springs.orb, value: app.showVoice)
        .animation(Springs.soft, value: dockMenuOpen)
        .sheet(isPresented: $app.showSettings) {
            SettingsView()
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
    }

    @ViewBuilder private func page(_ t: Tab) -> some View {
        switch t {
        case .tag: DayView()
        case .schule: SchoolView()
        case .todo: TodoView()
        case .mindmaps: MindmapsView()
        case .claude: ClaudeView()
        }
    }
}

/// Text verschwindet weich an der Statusleiste und über der Leiste.
struct EdgeFade: View {
    var top: CGFloat = 10
    var bottom: CGFloat = 90
    var body: some View {
        GeometryReader { g in
            VStack(spacing: 0) {
                LinearGradient(colors: [.black.opacity(0), .black], startPoint: .top, endPoint: .bottom)
                    .frame(height: g.safeAreaInsets.top + top)
                Rectangle().fill(.black)
                LinearGradient(colors: [.black, .black.opacity(0.25)], startPoint: .top, endPoint: .bottom)
                    .frame(height: bottom + g.safeAreaInsets.bottom)
            }
            .ignoresSafeArea()
        }
    }
}

/// Push von oben (ntfy, solange die App offen ist).
struct BannerView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if let b = app.banner {
            Button {
                if let l = b.link, let u = URL(string: l) { app.open(u) }
                withAnimation(Springs.soft) { app.banner = nil }
            } label: {
                HStack(alignment: .top, spacing: 12) {
                    Snail(pixel: 2).padding(.top, 4)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(b.title).font(.jHead).foregroundStyle(Color.fg)
                            Spacer()
                            Text("jetzt").font(.jMini).foregroundStyle(Color.fg3)
                        }
                        Text(b.message).font(.jSmall).foregroundStyle(Color.fg2).lineLimit(3).multilineTextAlignment(.leading)
                    }
                }
                .padding(14)
                .glassCard(.ice, radius: 26, strength: 0.12)
            }
            .buttonStyle(.press)
            .padding(.horizontal, 12)
            .padding(.top, 4)
            .transition(.move(edge: .top).combined(with: .scale(scale: 0.92)))
            .haptic(.impact(weight: .light), trigger: b.id)
            .gesture(DragGesture().onEnded { v in if v.translation.height < -10 { withAnimation(Springs.soft) { app.banner = nil } } })
        }
    }
}

struct ToastView: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        if let t = app.toast {
            Text(t)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Color.fg)
                .padding(.horizontal, 16).padding(.vertical, 11)
                .glassPill(nil)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .textShadow()
        }
    }
}
