import SwiftUI

struct SchoolView: View {
    @Environment(AppModel.self) private var app
    @State private var openPeriods: Set<Int> = []
    @State private var quiz = false
    @State private var exam: Exam?
    @State private var newHomework = false
    @State private var newGrade = false
    @State private var newExam = false
    @State private var editPrep: Lesson?

    private var store: SchoolStore { app.school }
    private var lessons: [Lesson] { store.day?.lessons.sorted { $0.period < $1.period } ?? [] }
    private var isToday: Bool { store.date == TimeUtil.today() }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    PageHeader(title: "Schule", sub: TimeUtil.longDay(store.date))
                    if let b = store.state.banner { OfflineBanner(text: b) { Task { await store.load() } } }
                    TimelineView(.periodic(from: .now, by: 20)) { ctx in
                        let m = TimeUtil.minuteOfDay(ctx.date)
                        VStack(alignment: .leading, spacing: 14) {
                            NowCard(lessons: lessons, minute: isToday ? m : -1, holiday: store.day?.holiday)
                            if let n = nextLesson(m), let t = n.prep?.text, !t.isEmpty {
                                Button {
                                    withAnimation(Springs.soft) { _ = openPeriods.insert(n.period) }
                                    withAnimation(Springs.soft) { proxy.scrollTo("lesson-\(n.period)", anchor: .center) }
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        Snail(pixel: 2).padding(.top, 3)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text("Vor der Stunde").font(.jSmall.weight(.bold)).foregroundStyle(Color.fg)
                                            Text("Gleich \(n.subject). \(firstSentence(t))").font(.jSmall).foregroundStyle(Color.fg2).lineLimit(2)
                                                .multilineTextAlignment(.leading)
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(12)
                                    .glassCard(.ice, radius: 22, strength: 0.1)
                                }
                                .buttonStyle(.press)
                            }
                        }
                    }
                    Button { quiz = true } label: {
                        Label("Jimmy, frag mich ab", systemImage: "questionmark.circle").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.ice)

                    if !lessons.isEmpty {
                        SectionHeader(title: "Vorbereitung", detail: "\(lessons.count) Stunden")
                        prepList
                    }

                    SectionHeader(title: "Klassenarbeiten", detail: store.exams.isEmpty ? nil : "\(store.exams.count)")
                    if store.exams.isEmpty { EmptyHint(text: "Keine in Sicht.") }
                    ForEach(store.exams) { e in
                        Button { exam = e } label: { ExamRow(exam: e) }.buttonStyle(.press)
                    }
                    Button { newExam = true } label: { Label("Klassenarbeit eintragen", systemImage: "plus").font(.jSmall) }
                        .buttonStyle(.plain).foregroundStyle(Color.ice)

                    HStack {
                        SectionHeader(title: "Hausaufgaben", detail: "\(store.homework.count) offen")
                        SphereButton(symbol: "plus", size: 34, label: "Hausaufgabe eintragen") { newHomework = true }.padding(.top, 14)
                    }
                    HomeworkList()

                    if let tt = store.timetable {
                        SectionHeader(title: "Stundenplan", detail: tt.stand)
                        TimetableGrid(tt: tt, today: TimeUtil.weekdayIndex(TimeUtil.today()), currentPeriod: isToday ? store.day?.currentPeriod : nil)
                    }

                    HStack {
                        SectionHeader(title: "Noten", detail: "Schnitt pro Fach")
                        SphereButton(symbol: "plus", size: 34, label: "Note eintragen") { newGrade = true }.padding(.top, 14)
                    }
                    GradesCard()
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 120)
            }
            .scrollIndicators(.hidden)
            .refreshable { await store.load() }
            .onAppear { if let n = nextLesson(TimeUtil.minuteOfDay()) { openPeriods.insert(n.period) } }
            .onChange(of: app.focusPeriod) { _, p in
                guard let p else { return }
                openPeriods.insert(p)
                withAnimation(Springs.soft) { proxy.scrollTo("lesson-\(p)", anchor: .center) }
                app.focusPeriod = nil
            }
        }
        .sheet(isPresented: $quiz) { QuizSheet(exam: store.exams.first).presentationDetents([.large]) }
        .sheet(item: $exam) { e in
            ScrollView { ExamCard(exam: e).padding(16) }
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $newHomework) { HomeworkEditor().presentationDetents([.medium, .large]) }
        .sheet(isPresented: $newGrade) { GradeEditor().presentationDetents([.medium, .large]) }
        .sheet(isPresented: $newExam) { ExamEditor().presentationDetents([.medium]) }
        .sheet(item: $editPrep) { l in PrepEditor(lesson: l).presentationDetents([.medium, .large]) }
    }

    private func nextLesson(_ m: Int) -> Lesson? {
        guard isToday else { return lessons.first }
        return lessons.first { TimeUtil.minutes($0.start ?? "00:00") > m && $0.mark != "entfall" }
    }

    private func firstSentence(_ t: String) -> String {
        let s = t.split(whereSeparator: { ".!?\n".contains($0) }).first.map(String.init) ?? t
        return s.trimmingCharacters(in: .whitespaces) + "."
    }

    private var prepList: some View {
        VStack(spacing: 0) {
            ForEach(lessons) { l in
                let open = openPeriods.contains(l.period)
                let past = isToday && TimeUtil.minutes(l.end ?? "00:00") <= TimeUtil.minuteOfDay()
                VStack(alignment: .leading, spacing: 8) {
                    Button {
                        withAnimation(Springs.soft) {
                            if open { openPeriods.remove(l.period) } else { openPeriods.insert(l.period) }
                        }
                    } label: {
                        HStack(spacing: 12) {
                            Text(l.start.map { TimeUtil.hhmm(TimeUtil.minutes($0), pad: false) } ?? "\(l.period).")
                                .font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundStyle(Color.fg2)
                                .frame(width: 40, alignment: .leading)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(l.subject).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.fg)
                                    .strikethrough(l.mark == "entfall", color: Color.fg3)
                                Text(["\(l.period). Std.", l.room, l.teacher].compactMap { $0 }.joined(separator: ", "))
                                    .font(.jMini).foregroundStyle(Color.fg3)
                            }
                            Spacer()
                            MarkTag(mark: l.mark)
                            Image(systemName: "chevron.down").font(.system(size: 12, weight: .bold)).foregroundStyle(Color.fg3)
                                .rotationEffect(.degrees(open ? 180 : 0))
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if open {
                        VStack(alignment: .leading, spacing: 8) {
                            if l.mark == "entfall" { Text("Fällt heute aus.").font(.jSmall.weight(.semibold)).foregroundStyle(Color.amber) }
                            Text(l.prep?.text?.isEmpty == false ? l.prep!.text! : "Noch keine Vorbereitung.")
                                .font(.system(size: 15)).foregroundStyle(l.prep?.text?.isEmpty == false ? Color.fg : Color.fg3)
                            HStack {
                                if let src = l.prep?.source { Text("Quelle: \(src)").font(.jMini).foregroundStyle(Color.fg3) }
                                Spacer()
                                Button("Bearbeiten") { editPrep = l }.font(.jSmall.weight(.semibold)).foregroundStyle(Color.ice)
                            }
                        }
                        .padding(.leading, 52)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 12)
                .opacity(past || l.mark == "entfall" ? 0.6 : 1)
                .id("lesson-\(l.period)")
                if l.id != lessons.last?.id { Rectangle().fill(Color.hair).frame(height: 0.5).padding(.leading, 68) }
            }
        }
        .glassCard(Cat.schule.color, radius: 24, strength: 0.14)
    }
}

struct MarkTag: View {
    var mark: String?
    var body: some View {
        if let m = mark?.lowercased(), !m.isEmpty {
            let (t, c): (String, Color) = switch m {
            case "entfall": ("Entfall", .amber)
            case "vertretung": ("V", .ice)
            case "ka": ("KA", .warn)
            case "test": ("T", .amber)
            default: (m.uppercased(), Color.fg2)
            }
            Text(t).font(.system(size: 11, weight: .bold)).foregroundStyle(c)
                .padding(.horizontal, 7).frame(height: 20).innerGlass(radius: 10)
        }
    }
}

// MARK: - Jetzt-Karte

struct NowCard: View {
    var lessons: [Lesson]
    var minute: Int
    var holiday: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let h = holiday {
                top("Frei")
                Text(h).font(.system(size: 30, weight: .bold)).foregroundStyle(Color.fg)
            } else if lessons.isEmpty {
                top("Heute")
                Text("Kein Unterricht").font(.system(size: 30, weight: .bold)).foregroundStyle(Color.fg)
            } else if let cur = current {
                let s = TimeUtil.minutes(cur.start ?? "0:00"), e = TimeUtil.minutes(cur.end ?? "0:00")
                top("Jetzt", detail: "\(cur.period). Stunde")
                Text(cur.subject).font(.system(size: 34, weight: .bold)).foregroundStyle(Color.fg)
                HStack(spacing: 8) {
                    ForEach([cur.room, cur.teacher, "\(TimeUtil.hhmm(s, pad: false)) – \(TimeUtil.hhmm(e, pad: false))"].compactMap { $0 }, id: \.self) {
                        Text($0).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.fg2)
                            .padding(.horizontal, 10).frame(height: 26).innerGlass(radius: 13)
                    }
                }
                IceProgress(value: Double(minute - s) / Double(max(1, e - s)))
                Text("noch \(max(0, e - minute)) Min.").font(.jSmall.weight(.semibold)).foregroundStyle(Color.ice)
                if let n = after(cur) {
                    HStack(spacing: 10) {
                        Text("Danach").font(.jMini).foregroundStyle(Color.fg3)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(n.subject).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.fg)
                            Text([n.room, n.start.map { TimeUtil.hhmm(TimeUtil.minutes($0), pad: false) }].compactMap { $0 }.joined(separator: ", "))
                                .font(.jMini).foregroundStyle(Color.fg3)
                        }
                        Spacer()
                        MarkTag(mark: n.mark)
                    }
                    .padding(10).innerGlass(radius: 16)
                }
            } else if let n = upcoming {
                top("Pause")
                Text("\(n.subject) um \(TimeUtil.hhmm(TimeUtil.minutes(n.start ?? "0:00"), pad: false))")
                    .font(.system(size: 28, weight: .bold)).foregroundStyle(Color.fg)
                if let r = n.room { Text(r).font(.jSmall).foregroundStyle(Color.fg2) }
            } else {
                top("Heute")
                Text("Schluss für heute").font(.system(size: 30, weight: .bold)).foregroundStyle(Color.fg)
            }
        }
        .textShadow()
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassCard(Cat.schule.color, radius: 28, strength: 0.2)
    }

    private func top(_ t: String, detail: String? = nil) -> some View {
        HStack(spacing: 8) {
            PulseDot(pulsing: t == "Jetzt")
            Text(t).font(.jSmall.weight(.bold)).foregroundStyle(Color.ice)
            if let detail { Text(detail).font(.jSmall).foregroundStyle(Color.fg3) }
        }
    }

    private var current: Lesson? {
        guard minute >= 0 else { return nil }
        return lessons.first { l in
            let s = TimeUtil.minutes(l.start ?? "0:00"), e = TimeUtil.minutes(l.end ?? "0:00")
            return s <= minute && minute < e
        }
    }

    private var upcoming: Lesson? {
        minute < 0 ? lessons.first : lessons.first { TimeUtil.minutes($0.start ?? "0:00") > minute }
    }

    private func after(_ l: Lesson) -> Lesson? { lessons.first { $0.period > l.period } }
}

// MARK: - Klassenarbeiten

struct ExamRow: View {
    let exam: Exam
    var body: some View {
        HStack(spacing: 14) {
            ReadinessRing(value: exam.readiness ?? 0, size: 54)
            VStack(alignment: .leading, spacing: 3) {
                Text(exam.subject).font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.fg)
                Text((exam.topics ?? []).map(\.text).joined(separator: ", ").ifEmpty(exam.note ?? TimeUtil.longDay(exam.date)))
                    .font(.jSmall).foregroundStyle(Color.fg2).lineLimit(2).multilineTextAlignment(.leading)
            }
            Spacer(minLength: 4)
            Countdown(days: exam.daysLeft ?? TimeUtil.daysBetween(TimeUtil.today(), exam.date))
        }
        .padding(14)
        .glassCard(Cat.schule.color, radius: 24, strength: 0.16)
    }
}

struct Countdown: View {
    var days: Int
    var body: some View {
        VStack(spacing: 0) {
            if days <= 0 { Text("heute").font(.system(size: 16, weight: .bold)) }
            else if days == 1 { Text("morgen").font(.system(size: 16, weight: .bold)) }
            else {
                Text("noch").font(.jMini)
                Text("\(days)").font(.system(size: 24, weight: .bold)).monospacedDigit()
                Text("Tage").font(.jMini)
            }
        }
        .foregroundStyle(days <= 3 ? Color.warn : Color.fg)
    }
}

struct ReadinessRing: View {
    var value: Double
    var size: CGFloat
    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.1), lineWidth: 4)
            Circle().trim(from: 0, to: max(0.001, min(1, value / 100)))
                .stroke(LinearGradient(colors: [.iceD, .ice], startPoint: .top, endPoint: .bottom), style: StrokeStyle(lineWidth: 4, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .shadow(color: .ice.opacity(0.5), radius: 4)
            Text("\(Int(value)) %").font(.system(size: size * 0.24, weight: .bold)).monospacedDigit().foregroundStyle(Color.fg)
        }
        .frame(width: size, height: size)
        .animation(Springs.soft, value: value)
    }
}

extension String {
    func ifEmpty(_ alt: String) -> String { isEmpty ? alt : self }
}

// MARK: - Hausaufgaben

struct HomeworkList: View {
    @Environment(AppModel.self) private var app
    var body: some View {
        let items = app.school.homework.sorted { ($0.due ?? "9999") < ($1.due ?? "9999") }
        if items.isEmpty {
            EmptyHint(text: "Alles erledigt.")
        } else {
            VStack(spacing: 0) {
                ForEach(items) { h in HomeworkRow(hw: h) }
            }
            .padding(.vertical, 4)
            .glassCard(Cat.schule.color, radius: 24, strength: 0.14)
            .animation(Springs.collapse, value: items.map(\.id))
        }
    }
}

struct HomeworkRow: View {
    @Environment(AppModel.self) private var app
    let hw: Homework
    @State private var checked = false
    @State private var flyX: CGFloat = 0
    @State private var tick = 0

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Button { check() } label: { CheckCircle(on: checked) }.buttonStyle(.plain).accessibilityLabel("Abhaken")
            VStack(alignment: .leading, spacing: 2) {
                Text(hw.text).font(.jBody).foregroundStyle(checked ? Color.fg3 : Color.fg).strikethrough(checked, color: .iceHi)
                HStack(spacing: 5) { CatDot(color: Cat.schule.color, size: 6); Text(hw.subject) }.font(.jMini).foregroundStyle(Color.fg3)
            }
            Spacer()
            if let d = TimeUtil.dueLabel(hw.due) {
                Text(d).font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(TimeUtil.daysBetween(TimeUtil.today(), hw.due ?? "") <= 1 ? Color.warn : Color.fg2)
                    .padding(.horizontal, 9).frame(height: 24).innerGlass(radius: 12)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .offset(x: flyX)
        .rotationEffect(.degrees(Double(flyX) / 400 * 6), anchor: .leading)
        .haptic(.impact(weight: .light), trigger: tick)
        .contextMenu {
            Button(role: .destructive) {
                Task { try? await API.shared.fire("DELETE", "/api/school/homework/\(hw.id)"); await app.school.load() }
            } label: { Label("Löschen", systemImage: "trash") }
        }
    }

    private func check() {
        guard !checked else { return }
        tick += 1
        withAnimation(Springs.press) { checked = true }
        Task {
            do {
                try await Task.sleep(for: .milliseconds(380))
                withAnimation(Springs.fly) { flyX = 480 }
                try await Task.sleep(for: .milliseconds(240))
                try await app.school.homeworkDone(hw)
                app.showToast("Erledigt: \(hw.subject)")
            } catch {
                withAnimation(Springs.soft) { checked = false; flyX = 0 }
                app.showToast(APIError.friendly(error))
            }
        }
    }
}

// MARK: - Stundenplan

struct TimetableGrid: View {
    let tt: Timetable
    var today: Int
    var currentPeriod: Int?

    var body: some View {
        let keys = Array(TimeUtil.weekdayKeys.prefix(5))
        let periods = Set(keys.flatMap { tt.days[$0]?.map(\.period) ?? [] }).sorted()
        Grid(horizontalSpacing: 4, verticalSpacing: 4) {
            GridRow {
                Text("").frame(width: 18)
                ForEach(0..<5, id: \.self) { i in
                    Text(TimeUtil.weekdayShort[i]).font(.jMini).foregroundStyle(i == today ? Color.ice : Color.fg3)
                        .frame(maxWidth: .infinity)
                }
            }
            ForEach(periods, id: \.self) { p in
                GridRow {
                    Text("\(p)").font(.jMini).monospacedDigit().foregroundStyle(Color.fg3).frame(width: 18)
                    ForEach(0..<5, id: \.self) { d in
                        let e = tt.days[keys[d]]?.first { $0.period == p }
                        let now = d == today && currentPeriod == p
                        cell(e, today: d == today, now: now)
                    }
                }
            }
        }
        .padding(12)
        .glassCard(Cat.schule.color, radius: 24, strength: 0.12)
    }

    @ViewBuilder private func cell(_ e: TimetableEntry?, today: Bool, now: Bool) -> some View {
        let short = e.map { String($0.subject.prefix(4)) } ?? ""
        Text(short)
            .font(.system(size: 12, weight: now ? .bold : .medium))
            .foregroundStyle(now ? Color.iceInk : e == nil ? Color.clear : Color.fg)
            .strikethrough(e?.mark == "entfall", color: .amber)
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity, minHeight: 30)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(now ? Color.ice : today ? Color.white.opacity(0.09) : e == nil ? .clear : Color.white.opacity(0.04)))
            .overlay(alignment: .topTrailing) {
                if let m = e?.mark, m != "entfall" {
                    Text(m == "vertretung" ? "V" : m.uppercased()).font(.system(size: 8, weight: .bold)).foregroundStyle(Color.amber).padding(2)
                }
            }
            .accessibilityLabel(e?.subject ?? "frei")
    }
}

// MARK: - Noten

struct GradesCard: View {
    @Environment(AppModel.self) private var app
    @State private var confirm: Grade?

    var body: some View {
        let g = app.school.grades
        let avgs = g?.averages ?? [:]
        let subjects = avgs.keys.sorted()
        VStack(spacing: 0) {
            if subjects.isEmpty {
                EmptyHint(text: "Noch keine Noten.")
            }
            ForEach(subjects, id: \.self) { s in
                let list = (g?.grades ?? []).filter { $0.subject == s }.sorted { ($0.date ?? "") < ($1.date ?? "") }
                HStack {
                    Text(s).font(.jBody).foregroundStyle(Color.fg)
                    Spacer()
                    ForEach(list.suffix(4)) { gr in
                        Text(fmt(gr.grade)).font(.system(size: 12)).monospacedDigit().foregroundStyle(Color.fg3)
                            .onLongPressGesture { confirm = gr }
                    }
                    trend(list)
                    Text(fmt(avgs[s] ?? 0)).font(.system(size: 17, weight: .bold)).monospacedDigit().foregroundStyle(Color.fg)
                        .frame(width: 44, alignment: .trailing)
                }
                .padding(.horizontal, 16).frame(minHeight: 46)
            }
            if !subjects.isEmpty {
                Rectangle().fill(Color.hair).frame(height: 0.5)
                HStack {
                    Text("Schnitt").font(.jHead).foregroundStyle(Color.fg)
                    Spacer()
                    Text(fmt(avgs.values.reduce(0, +) / Double(max(1, avgs.count))))
                        .font(.system(size: 20, weight: .bold)).monospacedDigit().foregroundStyle(Color.ice)
                }
                .padding(.horizontal, 16).frame(minHeight: 50)
            }
        }
        .glassCard(Cat.schule.color, radius: 24, strength: 0.12)
        .confirmationDialog("Note löschen?", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible) {
            Button("Löschen", role: .destructive) { if let c = confirm { Task { try? await app.school.deleteGrade(c) } } }
        }
    }

    private func fmt(_ v: Double) -> String { String(format: "%.1f", v).replacingOccurrences(of: ".", with: ",") }

    @ViewBuilder private func trend(_ l: [Grade]) -> some View {
        if l.count >= 2 {
            let d = l[l.count - 1].grade - l[l.count - 2].grade
            Image(systemName: d < 0 ? "arrow.up" : d > 0 ? "arrow.down" : "minus")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(d < 0 ? Color.ice : d > 0 ? Color.amber : Color.fg3)
        }
    }
}
