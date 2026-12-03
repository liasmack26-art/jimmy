import SwiftUI

/// Block-Info mit „Fertig“ / „Brauche länger“ → Vorschlag bestätigen.
struct BlockSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let block: Block

    @State private var proposal: Proposal?
    @State private var askMinutes = false
    @State private var busy = false
    @State private var error: String?
    @State private var editing = false
    @State private var start = Date()
    @State private var end = Date()
    @State private var tick = 0
    @State private var confirmDelete = false

    var body: some View {
        let cat = Cat(block.category)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 8) {
                    CatDot(color: cat.color, size: 10)
                    Text(cat.name).font(.jSmall.weight(.semibold)).foregroundStyle(cat.color)
                    Spacer()
                    if block.isDone { Label("erledigt", systemImage: "checkmark").font(.jSmall).foregroundStyle(Color.ice) }
                }
                Text(block.title).font(.system(size: 28, weight: .bold)).foregroundStyle(Color.fg)
                Text("\(TimeUtil.hhmm(block.startMin, pad: false)) – \(TimeUtil.hhmm(block.endMin, pad: false)) · \(block.endMin - block.startMin) Min.")
                    .font(.system(size: 16)).monospacedDigit().foregroundStyle(Color.fg2)
                if let n = block.note, !n.isEmpty {
                    Text(n).font(.jBody).foregroundStyle(Color.fg2)
                }

                if isRunning {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let sec = TimeUtil.secondOfDay(ctx.date)
                        VStack(alignment: .leading, spacing: 6) {
                            IceProgress(value: DayLogic.progress(block, second: sec))
                            Text("noch \(max(0, block.endMin - Int(sec / 60))) Min.").font(.jSmall.weight(.semibold)).foregroundStyle(Color.ice)
                        }
                    }
                }

                if let error { Text(error).font(.jSmall).foregroundStyle(Color.warn) }

                if let p = proposal {
                    ProposalCard(proposal: p, blocks: app.day.blocks) { dismiss() }
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                } else if !block.isDone {
                    actions
                }

                if editing { editor }

                HStack {
                    Button(editing ? "Fertig bearbeiten" : "Zeit ändern") { withAnimation(Springs.soft) { editing.toggle() } }
                        .buttonStyle(.inner)
                    Spacer()
                    Button(role: .destructive) { confirmDelete = true } label: { Image(systemName: "trash") }
                        .buttonStyle(.inner)
                        .accessibilityLabel("Block löschen")
                }
                .padding(.top, 8)
            }
            .padding(20)
        }
        .scrollIndicators(.hidden)
        .haptic(.success, trigger: tick)
        .confirmationDialog("Block löschen?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Löschen", role: .destructive) {
                Task { try? await app.day.delete(block.id); dismiss() }
            }
        }
        .onAppear {
            start = DayLogic.dateOf(day: block.date, minute: block.startMin)
            end = DayLogic.dateOf(day: block.date, minute: block.endMin)
        }
        .animation(Springs.soft, value: proposal)
        .animation(Springs.soft, value: askMinutes)
    }

    private var isRunning: Bool {
        let m = TimeUtil.minuteOfDay()
        return block.date == TimeUtil.today() && block.startMin <= m && m < block.endMin
    }

    private var canFinish: Bool {
        block.date < TimeUtil.today() || (block.date == TimeUtil.today() && block.startMin <= TimeUtil.minuteOfDay())
    }

    @ViewBuilder private var actions: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                if canFinish {
                    Button {
                        Task { await finish() }
                    } label: { Label("Fertig", systemImage: "checkmark").frame(maxWidth: .infinity) }
                        .buttonStyle(.ice)
                }
                Button {
                    withAnimation(Springs.soft) { askMinutes.toggle() }
                } label: { Label("Brauche länger", systemImage: "clock").frame(maxWidth: .infinity) }
                    .buttonStyle(.inner)
            }
            .disabled(busy)
            if askMinutes {
                HStack(spacing: 8) {
                    ForEach([15, 30, 45, 60], id: \.self) { m in
                        Button("+\(m)") { Task { await longer(m) } }
                            .buttonStyle(.inner)
                            .frame(maxWidth: .infinity)
                    }
                }
                .transition(.move(edge: .top).combined(with: .opacity))
            }
            if busy { HStack { ProgressView().tint(.ice); Text("Jimmy plant um …").font(.jSmall).foregroundStyle(Color.fg2) } }
        }
    }

    private var editor: some View {
        VStack(spacing: 8) {
            DatePicker("Beginn", selection: $start, displayedComponents: .hourAndMinute)
            DatePicker("Ende", selection: $end, displayedComponents: .hourAndMinute)
            Button("Speichern") {
                Task {
                    let s = TimeUtil.minuteOfDay(start), e = TimeUtil.minuteOfDay(end)
                    do {
                        try await app.day.update(block.id, BlockFields(start: TimeUtil.hhmm(s), end: TimeUtil.hhmm(e == 0 ? 1440 : e)))
                        tick += 1
                        dismiss()
                    } catch { self.error = APIError.friendly(error) }
                }
            }
            .buttonStyle(.ice)
        }
        .padding(14)
        .glassCard(nil, radius: 20, strength: 0)
        .transition(.opacity)
    }

    private func finish() async {
        busy = true; defer { busy = false }
        do {
            let p = try await app.day.finish(block)
            tick += 1
            if let p { proposal = p } else { dismiss() }
        } catch { self.error = APIError.friendly(error) }
    }

    private func longer(_ m: Int) async {
        busy = true; defer { busy = false }
        do {
            proposal = try await app.day.longer(block, minutes: m)
            askMinutes = false
            if proposal == nil { error = "Kein Vorschlag nötig." }
        } catch { self.error = APIError.friendly(error) }
    }
}

/// Umplan-Vorschlag von Jimmy: Grund, Änderungen, Übernehmen / Ablehnen (+ Kommentar).
struct ProposalCard: View {
    @Environment(AppModel.self) private var app
    let proposal: Proposal
    var blocks: [Block]
    var onDone: () -> Void = {}

    @State private var busy = false
    @State private var showComment = false
    @State private var comment = ""
    @State private var result: String?
    @State private var tick = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Snail(pixel: 2)
                Text("Jimmy schlägt vor").font(.jHead).foregroundStyle(Color.fg)
                Spacer()
                Circle().fill(Color.amber).frame(width: 7, height: 7)
            }
            if let r = proposal.reason { Text(r).font(.jBody).foregroundStyle(Color.fg) }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array((proposal.changes ?? []).enumerated()), id: \.offset) { _, c in
                    changeRow(c)
                }
            }
            if let result {
                Text(result).font(.jSmall.weight(.semibold)).foregroundStyle(Color.ice)
            } else {
                HStack(spacing: 10) {
                    Button { Task { await accept() } } label: { Text("Übernehmen").frame(maxWidth: .infinity) }.buttonStyle(.ice)
                    Button { Task { await reject() } } label: { Text("Ablehnen").frame(maxWidth: .infinity) }.buttonStyle(.inner)
                    Button { withAnimation(Springs.soft) { showComment.toggle() } } label: { Image(systemName: "text.bubble") }
                        .buttonStyle(.inner).accessibilityLabel("Kommentar")
                }
                .disabled(busy)
                if showComment {
                    HStack {
                        TextField("z. B. lieber morgen", text: $comment)
                            .textFieldStyle(.plain).padding(.horizontal, 14).frame(height: 44).innerGlass(radius: 22)
                        Button { Task { await reject() } } label: { Image(systemName: "arrow.up") }
                            .buttonStyle(.ice).accessibilityLabel("Ablehnen mit Kommentar")
                    }
                    .transition(.opacity)
                }
            }
        }
        .padding(16)
        .glassCard(.amber, radius: 28, strength: 0.14)
        .haptic(.success, trigger: tick)
    }

    private func title(_ c: ProposalChange) -> String {
        c.after?.title ?? c.before?.title ?? blocks.first { $0.id == c.blockId }?.title ?? "Block"
    }

    @ViewBuilder private func changeRow(_ c: ProposalChange) -> some View {
        let t = title(c)
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            switch c.op {
            case "delete":
                Image(systemName: "minus.circle").foregroundStyle(Color.warn)
                Text("\(t) \(span(c.before)) entfällt").strikethrough(color: Color.fg3)
            case "create":
                Image(systemName: "plus.circle").foregroundStyle(Color.ice)
                Text("Neu: \(t) \(dayHint(c.after))\(span(c.after))")
            default:
                Image(systemName: "arrow.right.circle").foregroundStyle(Color.ice)
                Text("\(t) \(span(c.before)) → \(span(c.after))")
            }
        }
        .font(.system(size: 14)).monospacedDigit()
        .foregroundStyle(Color.fg2)
    }

    private func span(_ f: BlockFields?) -> String {
        guard let f, let s = f.start, let e = f.end else { return "" }
        return "\(TimeUtil.hhmm(TimeUtil.minutes(s), pad: false))–\(TimeUtil.hhmm(TimeUtil.minutes(e), pad: false))"
    }

    private func dayHint(_ f: BlockFields?) -> String {
        guard let d = f?.date, d != (proposal.date ?? d) else { return "" }
        let n = TimeUtil.daysBetween(TimeUtil.today(), d)
        return n == 1 ? "morgen " : "\(TimeUtil.weekdayShort[TimeUtil.weekdayIndex(d)]) "
    }

    private func accept() async {
        busy = true; defer { busy = false }
        do {
            try await app.day.accept(proposal)
            tick += 1
            withAnimation(Springs.soft) { result = "Übernommen." }
            try? await Task.sleep(for: .milliseconds(700))
            onDone()
        } catch { result = APIError.friendly(error) }
    }

    private func reject() async {
        busy = true; defer { busy = false }
        do {
            try await app.day.reject(proposal, comment: comment.isEmpty ? nil : comment)
            withAnimation(Springs.soft) { result = "Abgelehnt." }
            try? await Task.sleep(for: .milliseconds(600))
            onDone()
        } catch { result = APIError.friendly(error) }
    }
}

/// Neuer Block.
struct NewBlockSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let date: String

    @State private var title = ""
    @State private var cat: Cat = .projekte
    @State private var start = Date()
    @State private var end = Date().addingTimeInterval(3600)
    @State private var note = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                TextField("Titel", text: $title)
                Section("Kategorie") {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(Cat.blockCats) { c in
                                Button { cat = c } label: {
                                    HStack(spacing: 6) { CatDot(color: c.color); Text(c.name) }
                                        .font(.system(size: 14, weight: .medium))
                                        .padding(.horizontal, 12).frame(height: 34)
                                        .background(Capsule().fill(c == cat ? c.color.opacity(0.35) : Color.white.opacity(0.06)))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                Section("Zeit") {
                    DatePicker("Beginn", selection: $start, displayedComponents: .hourAndMinute)
                    DatePicker("Ende", selection: $end, displayedComponents: .hourAndMinute)
                }
                TextField("Notiz (optional)", text: $note)
                if let error { Text(error).foregroundStyle(Color.warn) }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Neuer Block")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") { Task { await save() } }.disabled(title.trimmingCharacters(in: .whitespaces).isEmpty || busy)
                }
            }
        }
        .onAppear {
            let m = (TimeUtil.minuteOfDay() / 15 + 1) * 15
            start = DayLogic.dateOf(day: date, minute: min(m, 1380))
            end = DayLogic.dateOf(day: date, minute: min(m + 60, 1440))
        }
    }

    private func save() async {
        busy = true; defer { busy = false }
        let s = TimeUtil.minuteOfDay(start)
        var e = TimeUtil.minuteOfDay(end)
        if e <= s { e = 1440 }
        do {
            try await app.day.create(NewBlock(date: date, start: TimeUtil.hhmm(s), end: TimeUtil.hhmm(e), title: title,
                                              category: cat.rawValue, note: note.isEmpty ? nil : note))
            dismiss()
        } catch { self.error = APIError.friendly(error) }
    }
}
