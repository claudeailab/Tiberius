import CoreLocation
import SwiftUI

/// What only the app has: the address, Face ID, arriving and leaving. Opened from Account in Tiberius
struct SettingsView: View {
    let changed: () -> Void     // an address: open Tiberius there
    let forget: () -> Void
    @ObservedObject private var settings = AppSettings.shared
    @ObservedObject private var places = Places.shared
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var leaving = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NavigationLink { AddressPage(changed: changed) } label: { LabeledContent("Address", value: settings.address.map(Server.shown) ?? "") }
                } footer: { Text("Use one that also works away from home.") }
                Section {
                    Toggle("Open with \(Lock.name)", isOn: Binding(get: { settings.faceID }, set: { on in
                        Task { if await Lock.confirmed("Change how Tiberius opens") { settings.faceID = on } }
                    }))
                    Toggle("Tell Tiberius when I arrive and leave", isOn: Binding(get: { settings.tellsPlaces }, set: { places.setTelling($0) }))
                    if settings.tellsPlaces, [.denied, .restricted, .authorizedWhenInUse].contains(places.permission) {
                        Button("Allow the location always") { openURL(URL(string: UIApplication.openSettingsURLString)!) }
                    }
                } header: { Text("This iPhone") } footer: { Text(telling) }
                Section {
                    Button("Use another Tiberius", role: .destructive) { leaving = true }
                        .confirmationDialog("The app forgets this Tiberius and signs out. Nothing changes in Tiberius itself.", isPresented: $leaving, titleVisibility: .visible) {
                            Button("Forget this Tiberius", role: .destructive) { dismiss(); forget() }
                        }
                } footer: {
                    Text("Tiberius for iPhone \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")").frame(maxWidth: .infinity).padding(.top, 8)
                }
            }
            .navigationTitle("App settings").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }

    private var telling: String {
        guard settings.tellsPlaces else { return "Starts the flows for arriving and leaving, also while the app is closed." }
        switch places.permission {
        case .authorizedAlways:
            let names = places.zones.map(\.name)
            return names.isEmpty ? "Add your zones in Tiberius: Location → Zones." : "Also while the app is closed. Watching \(ListFormatter.localizedString(byJoining: names))."
        case .notDetermined: return "Allow the location when iOS asks."
        default: return "Choose Location → Always, so that it works while the app is closed."
        }
    }
}

private struct AddressPage: View {
    let changed: () -> Void
    @StateObject private var check = AddressCheck()
    @State private var typed = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section {
                AddressField(typed: $typed, submit: find)
            } footer: {
                CheckResult(check: check, use: save).frame(maxWidth: .infinity)
            }
        }
        .navigationTitle("Address").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                if check.busy { ProgressView() } else { Button("Save", action: find).disabled(typed.trimmingCharacters(in: .whitespaces).isEmpty) }
            }
        }
        .onAppear { typed = AppSettings.shared.address.map(Server.shown) ?? "" }
        .onChange(of: typed) { check.clear() }
    }

    private func find() { Task { if let found = await check.find(typed) { save(found) } } }
    private func save(_ new: URL) {
        AppSettings.shared.address = new
        dismiss()
        changed()
    }
}
