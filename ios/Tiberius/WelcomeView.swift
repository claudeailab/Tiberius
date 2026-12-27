import SwiftUI

/// The first start: what Tiberius does, before the question where it is. Its last page asks for the location
struct WelcomeView: View {
    let done: () -> Void
    @State private var page = 0

    var body: some View {
        VStack(spacing: 0) {
            TabView(selection: $page) {
                WelcomePage(title: "Your whole home", text: "Lights, blinds, music and cameras together, whoever made them.") { Shot(name: "WelcomeHome") }.tag(0)
                WelcomePage(title: "On a plan of your home", text: "See what is on, and tap it to switch it. Use your own picture, or let Tiberius draw it in 3D with Anthropic or OpenAI connected.") { Shot(name: "WelcomePlan") }.tag(1)
                WelcomePage(title: "It knows when you're home", text: "Lights on when you arrive, everything off when you leave, also while the app is closed. Your location goes only to your own Tiberius.") { ZonePicture() }.tag(2)
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            HStack(spacing: 8) {
                ForEach(0..<3) { Circle().fill($0 == page ? Color.accentColor : Color(.tertiaryLabel)).frame(width: 8, height: 8) }
            }
            .padding(.vertical, 20).accessibilityHidden(true)
            Button(action: next) { Text("Continue").fontWeight(.semibold).frame(maxWidth: .infinity).padding(.vertical, 6) }
                .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large)
                .frame(maxWidth: 560).padding(.horizontal, 28).padding(.bottom, 16)
        }
        .background(Color("Launch").ignoresSafeArea())
    }

    private func next() {
        if page < 2 { withAnimation { page += 1 } } else { done() }
    }
}

private struct WelcomePage<Picture: View>: View {
    let title: String
    let text: String
    @ViewBuilder let picture: Picture

    var body: some View {
        VStack(spacing: 12) {
            picture.frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityHidden(true)
            Text(title).font(.largeTitle.bold()).multilineTextAlignment(.center).padding(.top, 12)
            Text(text).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .minimumScaleFactor(0.7)
        .padding(.horizontal, 28).padding(.top, 24)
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
                Image(systemName: "house.fill").resizable().scaledToFit().frame(width: size * 0.26).foregroundStyle(Color.accentColor)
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
