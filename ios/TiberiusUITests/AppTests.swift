import CoreLocation
import XCTest

/// Run on GitHub's Mac with two real Tiberius, at localhost:8028 and :8029 (.github/workflows/build.yml): connect, sign in,
/// use it, add the second one, leave home with the app closed, and forget the second one. Every screen is kept as a picture.
final class AppTests: XCTestCase {
    private let app = XCUIApplication()
    private let phone = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    private let home = CLLocation(latitude: 40, longitude: -30)

    override func setUp() { continueAfterFailure = false }

    private func picture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// Presses a button of a question iOS asks. False: it didn't ask
    @discardableResult private func answer(_ button: String, wait: TimeInterval = 10) -> Bool {
        let found = phone.buttons[button]
        guard found.waitForExistence(timeout: wait) else { return false }
        found.tap()
        return true
    }

    /// Taps a field of a page until it takes the letters: a slow Mac can know the page seconds before it draws it
    private func type(_ text: String, into field: XCUIElement) {
        for _ in 1...8 {
            field.tap()
            if app.keyboards.firstMatch.waitForExistence(timeout: 5) { break }
        }
        field.typeText(text)
    }

    func testTiberius() {
        XCUIDevice.shared.location = XCUILocation(location: home)
        app.launch()

        XCTAssertTrue(app.staticTexts["Your smart home, in one app"].waitForExistence(timeout: 30), "No welcome")
        picture("1-welcome")
        for (name, title) in [("2-devices", "All your devices together"), ("3-plan", "Your home on a plan")] {
            app.buttons["Continue"].tap()
            XCTAssertTrue(app.staticTexts[title].waitForExistence(timeout: 10), "\(title) didn't come")
            RunLoop.current.run(until: Date().addingTimeInterval(1))
            picture(name)
        }
        app.buttons["Continue"].tap()

        let address = app.textFields["Address"]
        XCTAssertTrue(address.waitForExistence(timeout: 30), "No question for the address")
        picture("4-address")
        address.tap()
        address.typeText("localhost:1")
        app.buttons["Connect"].tap()
        XCTAssertTrue(app.staticTexts["Nothing answers at this address."].waitForExistence(timeout: 40), "A wrong address isn't explained")
        address.tap()
        address.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 20) + "localhost:8028")
        app.buttons["Connect"].tap()

        let page = app.webViews.firstMatch, name = page.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 60), "Tiberius's sign-in didn't open")
        // Only there once the page's script runs: from then on it can be used
        XCTAssertTrue(page.buttons["Change the address"].waitForExistence(timeout: 30), "Tiberius doesn't know that this is its app")
        type("admin", into: name)
        picture("5-sign-in")
        type("pass\n", into: page.secureTextFields.firstMatch)

        // Signed in: now it asks
        XCTAssertTrue(app.staticTexts["Know what happens"].waitForExistence(timeout: 60), "Nothing about notifications after signing in")
        RunLoop.current.run(until: Date().addingTimeInterval(3))
        picture("6-ask-notifications")
        app.buttons["Continue"].tap()
        XCTAssertTrue(answer("Allow", wait: 20), "iOS didn't ask for notifications")
        XCTAssertTrue(app.staticTexts["It knows when you're home"].waitForExistence(timeout: 10), "Nothing about the location after notifications")
        RunLoop.current.run(until: Date().addingTimeInterval(1))
        picture("7-ask-location")
        app.buttons["Continue"].tap()
        XCTAssertTrue(answer("Allow While Using App", wait: 20), "iOS didn't ask for the location")
        XCTAssertTrue(answer("Change to Always Allow", wait: 20), "iOS didn't ask for the location while closed")

        let account = page.links["Account"]
        XCTAssertTrue(account.waitForExistence(timeout: 60), "Signing in didn't open Tiberius")
        picture("8-home")
        page.links["Management"].tap()
        XCTAssertTrue(page.links["Devices"].firstMatch.waitForExistence(timeout: 30), "Management didn't open")
        RunLoop.current.run(until: Date().addingTimeInterval(3))
        picture("9-management")
        // Into a page, and back with a finger from the middle of the screen
        page.links["Devices"].firstMatch.tap()
        XCTAssertTrue(page.links["Management"].firstMatch.waitForExistence(timeout: 30))
        XCTAssertTrue(page.links["Scenes"].firstMatch.waitForNonExistence(timeout: 30), "Devices didn't open")
        RunLoop.current.run(until: Date().addingTimeInterval(2))
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.6)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.62)), withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(page.links["Scenes"].firstMatch.waitForExistence(timeout: 15), "Swiping to the right didn't go back")
        account.tap()
        let settings = page.buttons["App settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 30), "No App settings below Account")
        picture("10-account")
        settings.tap()

        let telling = app.switches["Tell Tiberius when I arrive and leave"]
        XCTAssertTrue(telling.waitForExistence(timeout: 20), "The app's settings didn't open")
        XCTAssertEqual(telling.value as? String, "1", "Telling isn't on after the first pages")
        let watching = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Watching Home'")).firstMatch
        XCTAssertTrue(watching.waitForExistence(timeout: 20), "The zones of Tiberius didn't reach the app")
        // Apple asks for it inside the app
        XCTAssertTrue(app.descendants(matching: .any)["Privacy policy"].firstMatch.waitForExistence(timeout: 5), "No privacy policy in the app's settings")
        picture("11-app-settings")

        // Another Tiberius, at the same computer: the hardest for keeping the sign-ins apart
        app.buttons["Add another Tiberius"].tap()
        let called = app.textFields["Name"]
        XCTAssertTrue(called.waitForExistence(timeout: 10), "No question for a name")
        type("Beach house", into: called)
        type("localhost:8028", into: address)
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["You already have this one."].waitForExistence(timeout: 40), "The same one was added twice")
        type(XCUIKeyboardKey.delete.rawValue + "9", into: address)
        picture("12-another")
        app.buttons["Save"].tap()
        XCTAssertTrue(page.staticTexts["Beach house"].waitForExistence(timeout: 60), "The second one's sign-in didn't open")
        XCTAssertTrue(page.buttons["Change the address"].waitForExistence(timeout: 30))
        type("second", into: name)
        picture("13-another-sign-in")
        type("pass\n", into: page.secureTextFields.firstMatch)
        XCTAssertTrue(account.waitForExistence(timeout: 60), "Signing in to the second one didn't open it")
        account.tap()
        let first = page.buttons["Home"], second = page.buttons["Beach house"]
        XCTAssertTrue(first.waitForExistence(timeout: 30), "Account doesn't offer the other one")
        XCTAssertTrue(page.staticTexts["second"].firstMatch.exists, "This isn't the second one")
        picture("14-account-two")
        first.tap()
        RunLoop.current.run(until: Date().addingTimeInterval(3))       // not the page that is about to go
        XCTAssertTrue(account.waitForExistence(timeout: 60), "Going back to the first one asked for a sign-in")
        account.tap()
        XCTAssertTrue(second.waitForExistence(timeout: 30))
        XCTAssertTrue(page.staticTexts["admin"].firstMatch.waitForExistence(timeout: 10), "This isn't the first one")
        settings.tap()
        let both = app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Watching 2 zones'")).firstMatch
        XCTAssertTrue(both.waitForExistence(timeout: 20), "The zones of both aren't watched")
        picture("15-app-settings-two")
        app.buttons["Open Beach house"].tap()
        RunLoop.current.run(until: Date().addingTimeInterval(3))
        XCTAssertTrue(account.waitForExistence(timeout: 60), "Going to the second one asked for a sign-in")

        // Away with the app closed: what each Tiberius then knows is read from its database by the workflow, which says so in a file
        RunLoop.current.run(until: Date().addingTimeInterval(5))
        XCUIDevice.shared.press(.home)
        RunLoop.current.run(until: Date().addingTimeInterval(5))
        // As a drive: iOS can take minutes to notice, and may miss a single jump
        for step in 1...18 where !FileManager.default.fileExists(atPath: "/tmp/tiberius-both-know") {
            XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 40 + Double(step) * 0.003, longitude: -30))
            RunLoop.current.run(until: Date().addingTimeInterval(10))
        }

        app.activate()
        XCTAssertTrue(account.waitForExistence(timeout: 60))
        account.tap()
        XCTAssertTrue(settings.waitForExistence(timeout: 30))
        settings.tap()
        XCTAssertTrue(app.buttons["Change Beach house"].waitForExistence(timeout: 20))
        app.buttons["Change Beach house"].tap()
        XCTAssertTrue(app.buttons["Forget this Tiberius"].waitForExistence(timeout: 10))
        picture("16-change")
        app.buttons["Forget this Tiberius"].tap()
        XCTAssertTrue(app.buttons["Forget it"].firstMatch.waitForExistence(timeout: 10))
        app.buttons["Forget it"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Forget it"].firstMatch.waitForNonExistence(timeout: 10))
        RunLoop.current.run(until: Date().addingTimeInterval(3))
        // It was open: now the first one is, still signed in
        XCTAssertTrue(account.waitForExistence(timeout: 60), "The other one didn't open after forgetting")
        account.tap()
        XCTAssertTrue(page.staticTexts["admin"].firstMatch.waitForExistence(timeout: 30))
        XCTAssertFalse(second.exists, "The forgotten one is still offered")
        RunLoop.current.run(until: Date().addingTimeInterval(8))       // its last word to the second one

        // What an app before v0.1.258 had kept: of its two addresses the one from outside stays
        app.terminate()
        app.launchArguments = ["-homes", "x", "-home", "http://10.255.255.1:8028", "-away", "http://localhost:8028"]
        app.launch()
        let change = page.buttons["Change the address"]
        XCTAssertTrue(change.waitForExistence(timeout: 60), "The address of an older app is lost")
        // As type(_:into:): the button can be known before the page is drawn, and then moves
        for _ in 1...8 {
            change.tap()
            if app.navigationBars["App settings"].waitForExistence(timeout: 5) { break }
        }
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'http://localhost:8028' OR value CONTAINS 'http://localhost:8028'")).firstMatch.waitForExistence(timeout: 20), "Not the address from outside")
    }
}
