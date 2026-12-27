import CryptoKit
import Foundation

/// Notifications travel sealed: Tiberius seals one with this iPhone's public key (src/lib/notifications/seal.ts), and only
/// this iPhone has the key that opens it. Each Tiberius has a key of its own, so the one that opens a message says which
/// Tiberius sent it. The app and its notification extension share them in the keychain.
enum Sealed {
    struct Message: Decodable { let title: String; let body: String }

    /// What a Tiberius gets. Made the first time. account: the key's place in the keychain; name: shown with its messages, or ""
    static func publicKey(_ account: String, name: String) -> String? {
        guard let key = stored(account) ?? make(account) else { return nil }
        self.name(account, name)
        return key.publicKey.x963Representation.base64EncodedString()
    }

    static func name(_ account: String, _ name: String) { SecItemUpdate(item(account) as CFDictionary, [kSecAttrLabel as String: name] as CFDictionary) }

    /// The message, and whose it is
    static func open(_ sealed: String) -> (message: Message, account: String, name: String)? {
        var found: CFTypeRef?
        let all = service.merging([kSecMatchLimit as String: kSecMatchLimitAll, kSecReturnAttributes as String: true]) { $1 }
        guard SecItemCopyMatching(all as CFDictionary, &found) == errSecSuccess, let items = found as? [[String: Any]] else { return nil }
        for one in items {
            guard let account = one[kSecAttrAccount as String] as? String, let key = stored(account), let message = open(sealed, with: key) else { continue }
            return (message, account, one[kSecAttrLabel as String] as? String ?? "")
        }
        return nil
    }

    static func open(_ sealed: String, with key: P256.KeyAgreement.PrivateKey) -> Message? {
        guard let data = Data(base64Encoded: sealed), data.count > 65 + 12 + 16 else { return nil }
        let theirs = Data(data.prefix(65)), rest = Data(data.dropFirst(65))
        guard let sender = try? P256.KeyAgreement.PublicKey(x963Representation: theirs), let agreed = try? key.sharedSecretFromKeyAgreement(with: sender) else { return nil }
        let secret = agreed.hkdfDerivedSymmetricKey(using: SHA256.self, salt: theirs + key.publicKey.x963Representation, sharedInfo: Data("tiberius-notification".utf8), outputByteCount: 32)
        guard let box = try? AES.GCM.SealedBox(combined: rest), let text = try? AES.GCM.open(box, using: secret) else { return nil }
        return try? JSONDecoder().decode(Message.self, from: text)
    }

    static func forget(_ account: String) { SecItemDelete(item(account) as CFDictionary) }

    private static let service: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "notifications"]
    private static func item(_ account: String) -> [String: Any] { service.merging([kSecAttrAccount as String: account]) { $1 } }

    private static func stored(_ account: String) -> P256.KeyAgreement.PrivateKey? {
        var found: CFTypeRef?
        guard SecItemCopyMatching(item(account).merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &found) == errSecSuccess, let raw = found as? Data else { return nil }
        return try? P256.KeyAgreement.PrivateKey(rawRepresentation: raw)
    }

    private static func make(_ account: String) -> P256.KeyAgreement.PrivateKey? {
        let key = P256.KeyAgreement.PrivateKey()
        // Readable while the iPhone is locked, once it was unlocked after starting. It never leaves this iPhone
        let added = SecItemAdd(item(account).merging([kSecValueData as String: key.rawRepresentation, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
        return added == errSecSuccess ? key : nil
    }
}
