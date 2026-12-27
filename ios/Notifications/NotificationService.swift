import UserNotifications

/// iOS starts this for each notification, before showing it: what came is sealed, and is opened here. If that fails, the
/// notification shows as it came, without what it is about.
final class NotificationService: UNNotificationServiceExtension {
    private var show: ((UNNotificationContent) -> Void)?
    private var content: UNNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        show = contentHandler
        content = request.content
        if let sealed = request.content.userInfo["sealed"] as? String, let from = Sealed.open(sealed), let open = request.content.mutableCopy() as? UNMutableNotificationContent {
            open.title = from.message.title
            open.body = from.message.body
            if !from.name.isEmpty {
                open.subtitle = from.name
                open.threadIdentifier = from.account
            }
            content = open
        }
        finish()
    }

    override func serviceExtensionTimeWillExpire() { finish() }

    private func finish() {
        if let show, let content { show(content) }
        show = nil
    }
}
