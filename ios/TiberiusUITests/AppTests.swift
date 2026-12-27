import CoreLocation
import XCTest

/// Run on GitHub's Mac with a real Tiberius at localhost:8028 (.github/workflows/build.yml): connect, sign in, use it,
/// and leave home with the app closed. Every screen is kept as a picture.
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
        picture("11-app-settings")
        app.buttons["Done"].tap()

        // Away with the app closed: what Tiberius then knows is read from its database by the workflow
        RunLoop.current.run(until: Date().addingTimeInterval(5))
        XCUIDevice.shared.press(.home)
        RunLoop.current.run(until: Date().addingTimeInterval(5))
        // As a drive: iOS can take minutes to notice, and may miss a single jump
        for step in 1...18 {
            XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: 40 + Double(step) * 0.003, longitude: -30))
            RunLoop.current.run(until: Date().addingTimeInterval(10))
        }
    }
}
