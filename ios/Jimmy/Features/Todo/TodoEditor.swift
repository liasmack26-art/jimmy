import SwiftUI

/// Neues Todo anlegen oder bearbeiten.
struct TodoEditor: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let todo: Todo?

    @State private var text = ""
    @State private var cat: Cat = .schule
    @State private var prio = 2
    @State private var hasDue = false
    @State private var due = Date()
    @State private var error: String?
    @State private var busy = false
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                TextField("Was ist zu tun?", text: $text, axis: .vertical)
                    .focused($focused)
                    .lineLimit(1...4)
                Section("Kategorie") {
                    Picker("Kategorie", selection: $cat) {
                        ForEach(Cat.todoCats) { c in Text(c.name).tag(c) }
                    }
                    .pickerStyle(.segmented)
                }
                Section("Priorität") {
                    Picker("Priorität", selection: $prio) {
                        Text("Dringend").tag(1)
                        Text("Wichtig").tag(2)
                        Text("Später").tag(3)
                    }
                    .pickerStyle(.segmented)
                }
                Section {
                    Toggle("Fällig am", isOn: $hasDue.animation(Springs.soft))
                    if hasDue {
                        DatePicker("Datum", selection: $due, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .environment(\.locale, Locale(identifier: "de_DE"))
                    }
                }
                if let error { Text(error).foregroundStyle(Color.warn) }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle(todo == nil ? "Neues Todo" : "Todo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Sichern") { Task { await save() } }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
            }
        }
        .onAppear {
            if let t = todo {
                text = t.text
                cat = Cat(t.category)
                prio = t.prio
                if let d = t.due.flatMap(TimeUtil.date) { hasDue = true; due = d }
            } else {
                cat = app.todoFilter.map { Cat($0) } ?? .schule
                focused = true
            }
        }
    }

    private func save() async {
        busy = true; defer { busy = false }
        let d = hasDue ? TimeUtil.dayString(due) : nil
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if let todo {
                try await app.todos.update(todo, text: t, category: cat.rawValue, priority: prio, due: d)
            } else {
                let r = try await app.todos.add(NewTodo(text: t, category: cat.rawValue, priority: prio, due: d))
                if r.accepted == false { app.showToast(r.reason ?? "Von Jimmy abgelehnt") }
            }
            dismiss()
        } catch { self.error = APIError.friendly(error) }
    }
}
