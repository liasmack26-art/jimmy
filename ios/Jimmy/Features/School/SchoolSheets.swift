import SwiftUI

/// Drehbare Klassenarbeits-Karte: Übersicht, Themen, Abfrage, Notiz (3D-Wischen, Glas dreht mit).
struct ExamCard: View {
    @Environment(AppModel.self) private var app
    @State var exam: Exam
    var height: CGFloat = 400
    @State private var page: Int? = 0
    @State private var note = ""
    @State private var tick = 0

    private let pages = ["Übersicht", "Themen", "Abfrage", "Notiz"]

    var body: some View {
        VStack(spacing: 10) {
            GeometryReader { g in
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 0) {
                        ForEach(0..<pages.count, id: \.self) { i in
                            face(i)
                                .padding(18)
                                .frame(width: g.size.width - 8, height: height, alignment: .topLeading)
                                .glassCard(Cat.schule.color, radius: 28, strength: 0.2)
                                .padding(.horizontal, 4)
                                .visualEffect { content, proxy in
                                    let x = proxy.frame(in: .scrollView(axis: .horizontal)).minX
                                    let w = max(1, proxy.size.width)
                                    return content
                                        .rotation3DEffect(.degrees(Double(-x / w) * 55), axis: (x: 0, y: 1, z: 0),
                                                          anchor: x < 0 ? .trailing : .leading, perspective: 0.6)
                                        .scaleEffect(1 - min(0.12, abs(x / w) * 0.12))
                                }
                                .id(i)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollIndicators(.hidden)
                .scrollPosition(id: $page)
            }
            .frame(height: height)
            HStack(spacing: 6) {
                ForEach(0..<pages.count, id: \.self) { i in
                    Button { withAnimation(Springs.page) { page = i } } label: {
                        Text(pages[i]).font(.system(size: 12, weight: (page ?? 0) == i ? .bold : .medium))
                            .foregroundStyle((page ?? 0) == i ? Color.iceInk : Color.fg2)
                            .padding(.horizontal, 10).frame(height: 28)
                            .background(Capsule().fill((page ?? 0) == i ? Color.ice : Color.white.opacity(0.06)))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .onAppear { note = exam.note ?? "" }
        .onChange(of: page) { _, _ in tick += 1 }
        .haptic(.selection, trigger: tick)
    }

    @ViewBuilder private func face(_ i: Int) -> some View {
        switch i {
        case 0: overview
        case 1: topics
        case 2: QuizBody(subject: exam.subject, topic: nil, examId: exam.id, compact: true)
        default: noteFace
        }
    }

    private var days: Int { exam.daysLeft ?? TimeUtil.daysBetween(TimeUtil.today(), exam.date) }

    private var overview: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Klassenarbeit").font(.jSmall.weight(.bold)).foregroundStyle(Color.ice)
            Text(exam.subject).font(.system(size: 34, weight: .bold)).foregroundStyle(Color.fg)
            Text(TimeUtil.longDay(exam.date)).font(.jBody).foregroundStyle(Color.fg2)
            Spacer()
            HStack(alignment: .bottom) {
                ReadinessRing(value: exam.readiness ?? 0, size: 96)
                Spacer()
                Countdown(days: days).scaleEffect(1.4).padding(.trailing, 10).padding(.bottom, 10)
            }
            Text("Wischen für Themen, Abfrage und Notiz").font(.jMini).foregroundStyle(Color.fg3)
        }
        .textShadow()
    }

    private var topics: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Themen").font(.jSection).foregroundStyle(Color.fg)
            let list = exam.topics ?? []
            if list.isEmpty {
                Text("Noch keine Themen. Jimmy trägt sie ein, sobald sie bekannt sind.").font(.jSmall).foregroundStyle(Color.fg3)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(list.enumerated()), id: \.offset) { i, t in
                        Button { Task { await toggle(i) } } label: {
                            HStack(spacing: 12) {
                                CheckCircle(on: t.ready)
                                Text(t.text).font(.jBody).foregroundStyle(Color.fg).multilineTextAlignment(.leading)
                                Spacer()
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            HStack {
                Text("Bereit").font(.jSmall).foregroundStyle(Color.fg2)
                IceProgress(value: (exam.readiness ?? 0) / 100)
                Text("\(Int(exam.readiness ?? 0)) %").font(.jSmall.weight(.bold)).monospacedDigit().foregroundStyle(Color.fg)
            }
        }
    }

    private var noteFace: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Notiz").font(.jSection).foregroundStyle(Color.fg)
            TextEditor(text: $note)
                .scrollContentBackground(.hidden)
                .font(.jBody)
                .padding(8)
                .innerGlass(radius: 16)
            Button("Speichern") {
                Task {
                    if let n = try? await app.school.patchExam(exam, note: note) { exam = n; app.showToast("Gespeichert") }
                }
            }
            .buttonStyle(.ice)
        }
    }

    private func toggle(_ i: Int) async {
        var list = exam.topics ?? []
        guard i < list.count else { return }
        list[i].ready.toggle()
        let old = exam
        exam.topics = list
        exam.readiness = Double(list.filter(\.ready).count) / Double(max(1, list.count)) * 100
        tick += 1
        do { exam = try await app.school.patchExam(old, topics: list) }
        catch { exam = old; app.showToast(APIError.friendly(error)) }
    }
}

// MARK: - Abfrage

struct QuizSheet: View {
    @Environment(AppModel.self) private var app
    var exam: Exam?
    @State private var subject = ""

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    let subjects = subjectList
                    if !subjects.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(subjects, id: \.self) { s in
                                    Button { withAnimation(Springs.soft) { subject = s } } label: {
                                        Text(s).font(.system(size: 14, weight: .medium))
                                            .foregroundStyle(s == subject ? Color.iceInk : Color.fg)
                                            .padding(.horizontal, 12).frame(height: 34)
                                            .background(Capsule().fill(s == subject ? Color.ice : Color.white.opacity(0.07)))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    if !subject.isEmpty {
                        QuizBody(subject: subject, topic: nil, examId: app.school.exams.first { $0.subject == subject }?.id, compact: false)
                            .id(subject)
                    }
                }
                .padding(16)
            }
            .navigationTitle("Abfrage")
            .navigationBarTitleDisplayMode(.inline)
        }
        .onAppear { subject = exam?.subject ?? subjectList.first ?? "" }
    }

    private var subjectList: [String] {
        var s = app.school.exams.map(\.subject)
        for l in app.school.day?.lessons ?? [] where !s.contains(l.subject) { s.append(l.subject) }
        return s
    }
}

/// Quiz von Jimmy laden und durchspielen.
struct QuizBody: View {
    @Environment(AppModel.self) private var app
    let subject: String
    let topic: String?
    let examId: Int?
    var compact: Bool

    @State private var quiz: Quiz?
    @State private var loading = false
    @State private var error: String?
    @State private var picked: [Int: Int] = [:]
    @State private var revealed: Set<Int> = []
    @State private var tick = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let quiz {
                let score = picked.filter { quiz.questions[$0.key].answer == $0.value }.count
                HStack {
                    Text("Abfrage: \(subject)").font(.jHead).foregroundStyle(Color.fg)
                    Spacer()
                    Text("\(score)/\(quiz.questions.filter { $0.choices != nil }.count)").font(.jSmall.weight(.bold)).foregroundStyle(Color.ice)
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(Array(quiz.questions.enumerated()), id: \.offset) { i, q in question(i, q) }
                    }
                }
                Button("Neue Fragen") { Task { await load() } }.buttonStyle(.inner)
            } else if loading {
                HStack(spacing: 10) { ProgressView().tint(.ice); Text("Jimmy überlegt sich Fragen …").font(.jSmall).foregroundStyle(Color.fg2) }
                    .frame(maxWidth: .infinity, minHeight: 120)
            } else {
                Text(compact ? "Abfrage" : "Jimmy fragt dich ab").font(compact ? .jSection : .jHead).foregroundStyle(Color.fg)
                Text("5 Fragen zu \(subject). Tipp eine Antwort an.").font(.jSmall).foregroundStyle(Color.fg2)
                if let error { Text(error).font(.jSmall).foregroundStyle(Color.warn) }
                Button { Task { await load() } } label: { Label("Los", systemImage: "play.fill").frame(maxWidth: .infinity) }
                    .buttonStyle(.ice)
            }
        }
        .haptic(.selection, trigger: tick)
    }

    @ViewBuilder private func question(_ i: Int, _ q: QuizQuestion) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(i + 1). \(q.q)").font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.fg)
            if let choices = q.choices {
                ForEach(Array(choices.enumerated()), id: \.offset) { ci, c in
                    let chosen = picked[i] == ci
                    let answered = picked[i] != nil
                    let right = q.answer == ci
                    Button {
                        guard picked[i] == nil else { return }
                        tick += 1
                        withAnimation(Springs.soft) { picked[i] = ci }
                    } label: {
                        HStack {
                            Text(c).font(.system(size: 15)).foregroundStyle(Color.fg).multilineTextAlignment(.leading)
                            Spacer()
                            if answered && right { Image(systemName: "checkmark").foregroundStyle(Color.ice) }
                            else if chosen { Image(systemName: "xmark").foregroundStyle(Color.warn) }
                        }
                        .padding(.horizontal, 14).frame(minHeight: 42)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(
                            answered && right ? Color.ice.opacity(0.22) : chosen ? Color.warn.opacity(0.2) : Color.white.opacity(0.06)))
                    }
                    .buttonStyle(.plain)
                }
                if picked[i] != nil, let e = q.explain { Text(e).font(.jSmall).foregroundStyle(Color.fg2) }
            } else {
                if revealed.contains(i) {
                    Text(q.explain ?? "").font(.jSmall).foregroundStyle(Color.fg2).transition(.opacity)
                } else {
                    Button("Lösung zeigen") { withAnimation(Springs.soft) { _ = revealed.insert(i) } }
                        .font(.jSmall.weight(.semibold)).foregroundStyle(Color.ice)
                }
            }
        }
    }

    private func load() async {
        loading = true; error = nil; defer { loading = false }
        do {
            let q = try await app.school.quiz(subject: subject, topic: topic, examId: examId)
            picked = [:]; revealed = []
            withAnimation(Springs.soft) { quiz = q }
        } catch {
            self.error = APIError.friendly(error)
            quiz = nil
        }
    }
}

// MARK: - Eingaben

struct HomeworkEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var subject = ""
    @State private var text = ""
    @State private var due = Date().addingTimeInterval(86400)
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                SubjectField(subject: $subject)
                TextField("Aufgabe, z. B. S. 52 Nr. 3", text: $text, axis: .vertical)
                DatePicker("Bis", selection: $due, displayedComponents: .date)
                if let error { Text(error).foregroundStyle(Color.warn) }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Hausaufgabe").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") {
                        Task {
                            do { try await app.school.addHomework(subject: subject, text: text, due: TimeUtil.dayString(due)); dismiss() }
                            catch { self.error = APIError.friendly(error) }
                        }
                    }
                    .disabled(subject.isEmpty || text.isEmpty)
                }
            }
        }
    }
}

struct GradeEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var subject = ""
    @State private var grade = 2.0
    @State private var kind = "ka"
    @State private var date = Date()
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                SubjectField(subject: $subject)
                Stepper(value: $grade, in: 1...6, step: 0.3) {
                    Text("Note \(String(format: "%.1f", grade).replacingOccurrences(of: ".", with: ","))").monospacedDigit()
                }
                Picker("Art", selection: $kind) {
                    Text("KA").tag("ka")
                    Text("Test").tag("test")
                    Text("Mündlich").tag("muendlich")
                    Text("Sonstiges").tag("sonstiges")
                }
                .pickerStyle(.segmented)
                DatePicker("Datum", selection: $date, displayedComponents: .date)
                if let error { Text(error).foregroundStyle(Color.warn) }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Note").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") {
                        Task {
                            do { try await app.school.addGrade(subject: subject, grade: (grade * 10).rounded() / 10, kind: kind, date: TimeUtil.dayString(date)); dismiss() }
                            catch { self.error = APIError.friendly(error) }
                        }
                    }
                    .disabled(subject.isEmpty)
                }
            }
        }
    }
}

struct ExamEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var subject = ""
    @State private var date = Date().addingTimeInterval(7 * 86400)
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                SubjectField(subject: $subject)
                DatePicker("Datum", selection: $date, displayedComponents: .date)
                if let error { Text(error).foregroundStyle(Color.warn) }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Klassenarbeit").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") {
                        Task {
                            do { try await app.school.addExam(date: TimeUtil.dayString(date), subject: subject); dismiss() }
                            catch { self.error = APIError.friendly(error) }
                        }
                    }
                    .disabled(subject.isEmpty)
                }
            }
        }
    }
}

struct PrepEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let lesson: Lesson
    @State private var text = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading) {
                TextEditor(text: $text)
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .innerGlass(radius: 18)
                if let error { Text(error).foregroundStyle(Color.warn) }
            }
            .padding(16)
            .navigationTitle("\(lesson.subject), \(lesson.period). Std.").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") {
                        Task {
                            do { try await app.school.savePrep(lesson, text: text); dismiss() }
                            catch { self.error = APIError.friendly(error) }
                        }
                    }
                }
            }
        }
        .onAppear { text = lesson.prep?.text ?? "" }
    }
}

/// Fach eintippen oder aus dem Stundenplan wählen.
struct SubjectField: View {
    @Environment(AppModel.self) private var app
    @Binding var subject: String

    var body: some View {
        let subjects = Array(Set((app.school.timetable?.days.values.flatMap { $0.map(\.subject) } ?? []))).sorted()
        TextField("Fach", text: $subject)
        if !subjects.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(subjects, id: \.self) { s in
                        Button(s) { subject = s }
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(s == subject ? Color.iceInk : Color.fg)
                            .padding(.horizontal, 10).frame(height: 30)
                            .background(Capsule().fill(s == subject ? Color.ice : Color.white.opacity(0.07)))
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}
