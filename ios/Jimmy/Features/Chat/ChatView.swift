import SwiftUI

/// Text-Chat mit Jimmy: Glasblasen, SSE-Streaming, Kopf als Glasleiste mit kriechender Schnecke.
struct ChatView: View {
    @Environment(AppModel.self) private var app
    @State private var text = ""
    @FocusState private var focus: Bool
    @State private var tick = 0

    private var chat: ChatStore { app.chat }

    var body: some View {
        ZStack(alignment: .top) {
            RockBackground()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 10) {
                        if chat.items.isEmpty {
                            VStack(spacing: 12) {
                                Snail(pixel: 4)
                                Text(chat.error ?? "Frag Jimmy, was ansteht.").font(.jBody).foregroundStyle(Color.fg3)
                                    .multilineTextAlignment(.center)
                            }
                            .padding(.top, 120)
                        }
                        ForEach(chat.items) { item in
                            ChatBubble(item: item)
                                .id(item.id)
                                .transition(.asymmetric(insertion: .offset(y: 24).combined(with: .scale(scale: 0.92, anchor: item.role == "user" ? .bottomTrailing : .bottomLeading)).combined(with: .opacity),
                                                        removal: .opacity))
                        }
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 84)
                    .padding(.bottom, 12)
                    .animation(Springs.soft, value: chat.items.count)
                }
                .scrollIndicators(.hidden)
                .scrollDismissesKeyboard(.interactively)
                .defaultScrollAnchor(.bottom)
                .onChange(of: chat.items.last?.text) { _, _ in proxy.scrollTo("bottom", anchor: .bottom) }
                .onChange(of: chat.items.count) { _, _ in withAnimation(Springs.soft) { proxy.scrollTo("bottom", anchor: .bottom) } }
                .onChange(of: focus) { _, f in if f { withAnimation(Springs.soft) { proxy.scrollTo("bottom", anchor: .bottom) } } }
            }
            .mask(EdgeFade(top: 70, bottom: 10))
            .safeAreaInset(edge: .bottom) { composer }

            header
        }
        .task { await chat.loadHistory() }
        .haptic(.impact(weight: .light), trigger: tick)
    }

    private var header: some View {
        GlassEffectContainer(spacing: 10) {
            HStack(spacing: 10) {
                Button { focus = false; app.showChat = false } label: {
                    Image(systemName: "chevron.down").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.fg)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .glassEffect(GlassKit.chrome(), in: Circle())
                .accessibilityLabel("Chat schließen")

                HStack(spacing: 10) {
                    SnailLane(busy: chat.busy).frame(width: 64, height: 24)
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Jimmy").font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.fg)
                        HStack(spacing: 5) {
                            Circle().fill(chat.busy ? Color.amber : Color.ice).frame(width: 6, height: 6)
                            Text(status).font(.jMini).foregroundStyle(Color.fg2)
                        }
                    }
                    Spacer()
                    Menu {
                        Button { Task { await chat.newConversation() } } label: { Label("Neues Gespräch", systemImage: "square.and.pencil") }
                        Button { app.showChat = false; app.showVoice = true } label: { Label("Sprechen", systemImage: "waveform") }
                    } label: {
                        Image(systemName: "ellipsis").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.fg)
                            .frame(width: 36, height: 36)
                    }
                    .accessibilityLabel("Mehr")
                }
                .padding(.horizontal, 14)
                .frame(height: 52)
                .glassEffect(GlassKit.chrome(interactive: false), in: Capsule())
            }
            .padding(.horizontal, 12)
            .padding(.top, 6)
        }
    }

    private var status: String {
        if let t = chat.items.last?.activeTool, chat.busy { return t }
        return chat.busy ? "schreibt …" : "bereit"
    }

    private var composer: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Nachricht an Jimmy", text: $text, axis: .vertical)
                    .focused($focus)
                    .lineLimit(1...6)
                    .textFieldStyle(.plain)
                    .font(.jBody)
                    .padding(.horizontal, 18).padding(.vertical, 13)
                    .glassEffect(GlassKit.chrome(interactive: false), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .onSubmit(send)
                if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button { focus = false; app.showChat = false; app.showVoice = true } label: {
                        Image(systemName: "mic").font(.system(size: 19, weight: .medium)).foregroundStyle(Color.fg)
                            .frame(width: 48, height: 48)
                    }
                    .buttonStyle(.plain)
                    .glassEffect(GlassKit.chrome(), in: Circle())
                    .accessibilityLabel("Sprechen")
                } else {
                    Button(action: send) {
                        Image(systemName: "arrow.up").font(.system(size: 19, weight: .bold)).foregroundStyle(Color.iceInk)
                            .frame(width: 48, height: 48)
                            .background(Circle().fill(LinearGradient(colors: [.iceHi, .ice], startPoint: .top, endPoint: .bottom)))
                    }
                    .buttonStyle(.plain)
                    .disabled(chat.busy)
                    .accessibilityLabel("Senden")
                }
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 6)
            .animation(Springs.soft, value: text.isEmpty)
        }
    }

    private func send() {
        let t = text
        guard !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !chat.busy else { return }
        text = ""
        tick += 1
        Task {
            await chat.send(t)
            await app.refresh(app.tab)
        }
    }
}

/// Schnecke kriecht über die Bahn, solange Jimmy schreibt.
struct SnailLane: View {
    var busy: Bool
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !busy)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            let x = busy ? (t * 14).truncatingRemainder(dividingBy: 40) : 20
            Snail(pixel: 2, crawling: busy)
                .offset(x: x, y: 2)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct ChatBubble: View {
    let item: ChatItem

    var body: some View {
        let mine = item.role == "user"
        HStack {
            if mine { Spacer(minLength: 50) }
            VStack(alignment: .leading, spacing: 8) {
                if !mine && !item.tools.isEmpty {
                    HStack(spacing: 6) {
                        Image(systemName: "wrench.and.screwdriver").font(.system(size: 10))
                        Text(item.tools.joined(separator: " · ")).lineLimit(1)
                    }
                    .font(.jMini).foregroundStyle(Color.fg3)
                }
                if let tool = item.activeTool {
                    HStack(spacing: 6) {
                        ProgressView().controlSize(.mini).tint(.ice)
                        Text(tool).font(.jMini).foregroundStyle(Color.ice)
                    }
                }
                if item.text.isEmpty && item.streaming && item.activeTool == nil {
                    TypingDots()
                } else if !item.text.isEmpty {
                    Text(markdown(item.text))
                        .font(.jBody)
                        .foregroundStyle(item.failed ? Color.amber : Color.fg)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let p = item.proposal {
                    ProposalCard(proposal: p, blocks: [])
                }
            }
            .padding(.horizontal, 15).padding(.vertical, 11)
            .glassCard(mine ? .ice : nil, radius: 22, strength: mine ? 0.22 : 0)
            .textShadow()
            if !mine { Spacer(minLength: 30) }
        }
    }

    private func markdown(_ s: String) -> AttributedString {
        (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
    }
}

struct TypingDots: View {
    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 20)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { i in
                    Circle().fill(Color.fg2).frame(width: 7, height: 7)
                        .offset(y: -3 * max(0, sin(t * 6 - Double(i) * 0.7)))
                }
            }
            .frame(height: 18)
        }
    }
}
