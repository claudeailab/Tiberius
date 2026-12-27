import SwiftUI

/// Where is Tiberius?
struct ConnectView: View {
    let done: (URL) -> Void
    @StateObject private var check = AddressCheck()
    @State private var typed = ""
    @FocusState private var typing: Bool

    var body: some View {
        GeometryReader { screen in
            ScrollView {
                VStack(spacing: 16) {
                    TopTitle()
                    Spacer(minLength: 24)
                    Text("Where is your Tiberius?").font(.title2.bold()).multilineTextAlignment(.center)
                    Text("Enter the address you open it at in your browser.").foregroundStyle(.secondary).multilineTextAlignment(.center).padding(.bottom, 8)
                    AddressField(typed: $typed, submit: connect).focused($typing)
                        .padding(.horizontal, 20).padding(.vertical, 15)
                        .background(Color(.secondarySystemGroupedBackground), in: Capsule())
                    MainButton(title: "Connect", busy: check.busy, action: connect)
                    .disabled(check.busy || typed.trimmingCharacters(in: .whitespaces).isEmpty)
                    CheckResult(check: check, use: done)
                    if check.problem == nil, check.hint == nil {
                        Text("Use one that also works away from home, and you never have to change it.").font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }
                    Spacer(minLength: 24)
                    Link("I don't have Tiberius yet", destination: URL(string: "https://claudeailab.github.io/Tiberius/")!)
                }
                .padding(.horizontal, 28).padding(.bottom, 16)
                .frame(maxWidth: 560).frame(maxWidth: .infinity, minHeight: screen.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .background(Color("Launch").ignoresSafeArea())
        .onChange(of: typed) { check.clear() }
    }

    private func connect() {
        typing = false
        Task { if let url = await check.find(typed) { done(url) } }
    }
}

struct AddressField: View {
    @Binding var typed: String
    let submit: () -> Void

    var body: some View {
        TextField("home.example.com", text: $typed)
            .keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
            .accessibilityLabel("Address")
            .onSubmit(submit)
    }
}

/// What came of looking: a hint while iOS asks, or why it didn't work
struct CheckResult: View {
    @ObservedObject var check: AddressCheck
    let use: (URL) -> Void

    var body: some View {
        if let hint = check.hint {
            Text(hint).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        if let problem = check.problem {
            VStack(spacing: 8) {
                Text(problem).font(.subheadline).foregroundStyle(.red).multilineTextAlignment(.center)
                if let url = check.doubtful { Button("Open it anyway") { use(url) }.font(.subheadline) }
            }
        }
    }
}

/// On its way
struct OpeningView: View {
    @ObservedObject private var settings = AppSettings.shared

    var body: some View {
        VStack(spacing: 16) {
            ProgressView().controlSize(.large)
            if settings.several, let home = settings.home { Text(home.name).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color("Launch").ignoresSafeArea())
    }
}

/// Tiberius doesn't answer. It looks again by itself
struct OfflineView: View {
    let retry: () async -> Void
    let settings: () -> Void
    @ObservedObject private var kept = AppSettings.shared
    @State private var busy = false

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "wifi.exclamationmark").font(.system(.largeTitle)).foregroundStyle(.secondary)
            Text("\(kept.several ? kept.home?.name ?? "" : "Tiberius") doesn't answer").multilineTextAlignment(.center).font(.title2.bold())
            Text("Nothing answers at \(kept.home.map { Server.shown($0.address) } ?? ""). The app keeps trying.").foregroundStyle(.secondary).multilineTextAlignment(.center)
            Button { Task { await again() } } label: {
                Group { if busy { ProgressView() } else { Text("Try again") } }.frame(minWidth: 96)
            }
            .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large).disabled(busy)
            Button("App settings", action: settings)
        }
        .padding(28).frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("Launch").ignoresSafeArea())
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(8))
                if !Task.isCancelled { await retry() }
            }
        }
    }

    private func again() async {
        busy = true
        await retry()
        busy = false
    }
}
