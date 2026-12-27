# Tiberius for iPhone

A native app around your own Tiberius. You give it the address once.

- `project.yml`: the Xcode project, made with [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`cd ios && xcodegen`)
- `Tiberius/RootController.swift`: Tiberius in a web view, and what the pages can ask of the app
- `Tiberius/WelcomeView.swift`: the first pages, and the questions after the first sign-in
- `Tiberius/Server.swift`: the address, and whether Tiberius answers there
- `Tiberius/Places.swift`: the location, and telling Tiberius when you arrive and leave while the app is closed
- `Tiberius/Notifications.swift`: whether iOS allows them, and where Apple delivers them; `Notifications/` opens each one, `Shared/Sealed.swift` how
- `Tiberius/Lock.swift`: Face ID
- `TiberiusUITests/`: the test, with a real Tiberius

GitHub builds and tests it after every change here (`.github/workflows/build.yml`, jobs `ios` and `ios-app`) and puts the unsigned app on the
[iphone-app](https://github.com/claudeailab/Tiberius/releases/tag/iphone-app) release.
