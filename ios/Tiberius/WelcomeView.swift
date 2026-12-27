import SwiftUI

/// The first start: a welcome and what Tiberius does, before the question where it is
struct WelcomeView: View {
    let done: () -> Void

    var body: some View {
        Pages(count: 3, next: { page in if page == 3 { done() } }) {
            Hello().tag(0)
            WelcomePage(title: "All your devices together", text: "Lights, blinds, music and cameras, whoever made them.") { Shot(name: "WelcomeHome") }.tag(1)
            WelcomePage(title: "Your home on a plan", text: "See what is on, and tap it to switch it.") { Shot(name: "WelcomePlan") }.tag(2)
        }
    }
}

private struct Hello: View {
    var body: some View {
        GeometryReader { space in
            VStack(spacing: 12) {
                Image("Logo").resizable().scaledToFit().frame(width: min(space.size.width, space.size.height) * 0.3).padding(.bottom, 16).accessibilityHidden(true)
                Text("Welcome to\nTiberius").font(.largeTitle.bold()).multilineTextAlignment(.center)
                Text("Your smart home, in one app").foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
            .minimumScaleFactor(0.7).padding(.horizontal, 28)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// At the top of every first page after the welcome. The sign-in, a page of Tiberius, has the same (AppSignIn.tsx)
struct TopTitle: View {
    var body: some View { Text("Tiberius").font(.title.bold()).padding(.top, 12).accessibilityAddTraits(.isHeader) }
}

/// The one button of a first page
struct MainButton: View {
    let title: String
    var busy = false
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            Group { if busy { ProgressView() } else { Text(title).fontWeight(.semibold).foregroundStyle(enabled ? Color("OnAccent") : Color.secondary) } }
                .frame(maxWidth: .infinity).padding(.vertical, 6)
        }
        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large)
    }
}

/// Once its person has signed in: what iOS will ask, and why. Only what it hasn't asked before
struct AskView: View {
    enum Question { case notifications, location }
    let questions: [Question]
    let done: () -> Void

    var body: some View {
        Pages(count: questions.count, next: { page in
            switch questions[page - 1] {
            case .notifications: await Notifications.shared.ask()
            case .location: Places.shared.setTelling(true)
            }
            if page == questions.count { done() }
        }) {
            ForEach(questions.indices, id: \.self) { i in
                switch questions[i] {
                case .notifications: WelcomePage(title: "Know what happens", text: "A door left open, the washing machine done, a device that stopped. You choose what.") { MessagesPicture() }.tag(i)
                case .location: WelcomePage(title: "It knows when you're home", text: "Lights on when you arrive, everything off when you leave. Your location goes only to your own Tiberius.") { ZonePicture() }.tag(i)
                }
            }
        }
    }
}

/// Pages with one button. `next` gets how many are done, and what it does comes before the next page
private struct Pages<Content: View>: View {
    let count: Int
    let next: (Int) async -> Void
    @ViewBuilder let content: Content
    @State private var page = 0
    @State private var busy = false

    var body: some View {
        VStack(spacing: 0) {
            TabView(selection: $page) { content }.tabViewStyle(.page(indexDisplayMode: .never))
            MainButton(title: "Continue", action: go).frame(maxWidth: 560).padding(.horizontal, 28).padding(.top, 26).padding(.bottom, 16)
        }
        .background(Color("Launch").ignoresSafeArea())
    }

    private func go() {
        guard !busy else { return }
        busy = true
        let reached = page + 1
        Task {
            await next(reached)
            if reached < count { withAnimation { page = reached } }
            busy = false
        }
    }
}

private struct WelcomePage<Picture: View>: View {
    let title: String
    let text: String
    @ViewBuilder let picture: Picture

    var body: some View {
        VStack(spacing: 10) {
            TopTitle()
            picture.frame(maxWidth: .infinity, maxHeight: .infinity).padding(.top, 20).accessibilityHidden(true)
            Text(title).font(.title2.bold()).multilineTextAlignment(.center).padding(.top, 12)
            Text(text).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .minimumScaleFactor(0.7)
        .padding(.horizontal, 28)
        .frame(maxWidth: 560)
    }
}

/// The upper part of a page of Tiberius, as on a phone that goes on below
private struct Shot: View {
    let name: String

    var body: some View {
        GeometryReader { space in
            let width = min(space.size.width * 0.86, space.size.height * 0.8), corner = width * 0.11
            let shape = UnevenRoundedRectangle(topLeadingRadius: corner, topTrailingRadius: corner, style: .continuous)
            Image(name).resizable().scaledToFill()
                .frame(width: width, height: space.size.height, alignment: .top)
                .clipShape(shape)
                .overlay { shape.stroke(Color(.separator), lineWidth: 1) }
                .mask { LinearGradient(stops: [.init(color: .black, location: 0.8), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom) }
                .frame(maxWidth: .infinity)
        }
    }
}

/// Notifications as they arrive on the iPhone
private struct MessagesPicture: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var shown = 0
    private let messages = [("door.left.hand.open", "Front door", "Open for 10 minutes"), ("washer", "Washing machine", "Done. The laundry is ready"), ("video", "Garage camera is offline", "It hasn't answered for 10 minutes")]

    var body: some View {
        VStack(spacing: 14) {
            ForEach(messages.indices, id: \.self) { i in
                HStack(spacing: 14) {
                    Image(systemName: messages[i].0).font(.title2).foregroundStyle(.white).frame(width: 46, height: 46)
                        .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(messages[i].1).fontWeight(.semibold)
                        Text(messages[i].2).font(.subheadline).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .padding(14)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .shadow(color: .black.opacity(0.08), radius: 10, y: 4)
                .opacity(shown > i ? 1 : 0).offset(y: shown > i ? 0 : -24)
            }
        }
        .frame(maxHeight: .infinity)
        .task {
            for i in 1...messages.count {
                if !still { try? await Task.sleep(for: .milliseconds(450)) }
                withAnimation(still ? nil : .spring(duration: 0.5)) { shown = i }
            }
        }
    }
}

/// Home, the zone around it, and its person on the way in
private struct ZonePicture: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var near = false

    var body: some View {
        GeometryReader { space in
            let size = min(space.size.width, space.size.height) * 0.9
            ZStack {
                Circle().fill(Color.accentColor.opacity(0.1))
                Circle().stroke(Color.accentColor.opacity(0.5), style: StrokeStyle(lineWidth: 2, dash: [6, 6]))
                Circle().fill(Color.accentColor.opacity(0.16)).frame(width: size * 0.56)
                Image(systemName: "house").resizable().scaledToFit().frame(width: size * 0.26).foregroundStyle(Color.accentColor)
                Circle().fill(Color.blue).overlay { Circle().stroke(.white, lineWidth: size * 0.012) }
                    .frame(width: size * 0.09).shadow(radius: size * 0.015)
                    .offset(x: size * (near ? 0.2 : 0.42), y: size * (near ? 0.17 : 0.34))
            }
            .frame(width: size, height: size)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .onAppear { if still { near = true } else { withAnimation(.easeInOut(duration: 2.4).delay(0.4).repeatForever(autoreverses: true)) { near = true } } }
    }
}
