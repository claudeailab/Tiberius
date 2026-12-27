import CoreLocation
import SwiftUI

/// What only the app has: each Tiberius, Face ID, arriving and leaving. Opened from Account in Tiberius
struct SettingsView: View {
    let changed: () -> Void     // an address or a name
    let choose: (UUID) -> Void
    let add: (Home) -> Void
    let forget: (Home) -> Void
    @ObservedObject private var settings = AppSettings.shared
    @ObservedObject private var places = Places.shared
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var leaving = false
    @State private var shown: Home?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if settings.several {
                        ForEach(settings.homes) { row($0) }
                    } else if let home = settings.home {
                        NavigationLink { HomePage(home: home, save: change) } label: { LabeledContent("Address", value: Server.shown(home.address)) }
                    }
                    NavigationLink("Add another Tiberius") { HomePage(save: add) }
                } footer: { Text(settings.several ? "Tap one to open it." : "Use an address that also works away from home.") }
                Section {
                    Toggle("Open with \(Lock.name)", isOn: Binding(get: { settings.faceID }, set: { on in
                        Task { if await Lock.confirmed("Change how Tiberius opens") { settings.faceID = on } }
                    }))
                    Toggle("Tell Tiberius when I arrive and leave", isOn: Binding(get: { settings.tellsPlaces }, set: { places.setTelling($0) }))
                    if settings.tellsPlaces, [.denied, .restricted, .authorizedWhenInUse].contains(places.permission) {
                        Button("Allow the location always") { openURL(URL(string: UIApplication.openSettingsURLString)!) }
                    }
                } header: { Text("This iPhone") } footer: { Text(telling) }
                if !settings.several, let home = settings.home {
                    Button("Forget this Tiberius", role: .destructive) { leaving = true }.forgetting(isPresented: $leaving) { dismiss(); forget(home) }
                }
                Section {
                    Link("Support", destination: Server.about("support"))
                    Link("Privacy policy", destination: Server.about("privacy"))
                } footer: {
                    Text("Tiberius for iPhone \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")").frame(maxWidth: .infinity).padding(.top, 8)
                }
            }
            .navigationTitle("App settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(item: $shown) { HomePage(home: $0, save: change, forget: forget) }
        }
    }

    private func row(_ home: Home) -> some View {
        let here = home.id == settings.home?.id
        return HStack {
            Button { if here { dismiss() } else { choose(home.id) } } label: {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(home.name)
                        Text(Server.shown(home.address)).font(.footnote).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if here { Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accentColor).accessibilityHidden(true) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).accessibilityLabel("Open \(home.name)").accessibilityAddTraits(here ? .isSelected : [])
            Button { shown = home } label: { Image(systemName: "info.circle").imageScale(.large) }
                .buttonStyle(.borderless).accessibilityLabel("Change \(home.name)")
        }
    }

    private func change(_ home: Home) {
        settings.change(home)
        changed()
    }

    private var telling: String {
        guard settings.tellsPlaces else { return "Starts the flows for arriving and leaving, also while the app is closed." }
        switch places.permission {
        case .authorizedAlways:
            let zones = places.zones
            if zones.isEmpty { return "Add your zones in Tiberius: Location → Zones." }
            if zones.count > Places.most { return "Also while the app is closed. iOS watches \(Places.most) of your \(zones.count) zones." }
            return "Also while the app is closed. Watching \(settings.several ? "\(zones.count) zones" : ListFormatter.localizedString(byJoining: zones.map(\.zone.name)))."
        case .notDetermined: return "Allow the location when iOS asks."
        default: return "Choose Location → Always, so that it works while the app is closed."
        }
    }
}

/// The address of a Tiberius and, with several, its name. home: nil for a new one
private struct HomePage: View {
    var home: Home?
    let save: (Home) -> Void
    var forget: ((Home) -> Void)?
    @ObservedObject private var settings = AppSettings.shared
    @StateObject private var check = AddressCheck()
    @State private var name = ""
    @State private var typed = ""
    @State private var taken: String?
    @State private var leaving = false
    @Environment(\.dismiss) private var dismiss

    private var named: Bool { home == nil || settings.several }

    var body: some View {
        Form {
            if named {
                Section { TextField("Name", text: $name, prompt: Text(home == nil ? "Beach house" : "Name")).submitLabel(.next).accessibilityLabel("Name") } header: { Text("Name") }
            }
            Section {
                AddressField(typed: $typed, submit: find)
            } header: { if named { Text("Address") } } footer: {
                VStack(spacing: 8) {
                    CheckResult(check: check, use: done)
                    if let taken { Text(taken).font(.subheadline).foregroundStyle(.red).multilineTextAlignment(.center) }
                }
                .frame(maxWidth: .infinity)
            }
            if let home, let forget {
                Button("Forget this Tiberius", role: .destructive) { leaving = true }.forgetting(isPresented: $leaving) { dismiss(); forget(home) }
            }
        }
        .navigationTitle(home == nil ? "Another Tiberius" : named ? home?.name ?? "" : "Address").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                if check.busy { ProgressView() } else { Button("Save", action: find).disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty || (named && calledSo.isEmpty)) }
            }
        }
        .onAppear {
            name = home?.name ?? ""
            typed = home.map { Server.shown($0.address) } ?? ""
        }
        .onChange(of: typed) { check.clear(); taken = nil }
        .onChange(of: name) { taken = nil }
    }

    private var calledSo: String { String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40)) }

    private func find() {
        guard !named || !calledSo.isEmpty else { return }
        if let home, typed == Server.shown(home.address) { done(home.address); return }       // only the name
        Task { if let found = await check.find(typed) { done(found) } }
    }

    private func done(_ address: URL) {
        if let other = settings.homes.first(where: { $0.address == address && $0.id != home?.id }) {
            taken = settings.several ? "\(other.name) has this address." : "You already have this one."
            return
        }
        if named, settings.homes.contains(where: { $0.name == calledSo && $0.id != home?.id }) {
            taken = "Another one is called \(calledSo)."
            return
        }
        var next = home ?? Home(name: calledSo, address: address)
        next.address = address
        if named { next.name = calledSo }
        if home != nil { dismiss() }
        save(next)
    }
}

private extension View {
    func forgetting(isPresented: Binding<Bool>, forget: @escaping () -> Void) -> some View {
        confirmationDialog("The app forgets this Tiberius and signs out. Nothing changes in Tiberius itself.", isPresented: isPresented, titleVisibility: .visible) {
            Button("Forget it", role: .destructive, action: forget)
        }
    }
}
