import CryptoKit
import Foundation

/// Notifications travel sealed: Tiberius seals one with this iPhone's public key (src/lib/notifications/seal.ts), and only
/// this iPhone has the key that opens it. The app and its notification extension share it in the keychain.
enum Sealed {
    struct Message: Decodable { let title: String; let body: String }

    /// What Tiberius gets. Made the first time
    static func publicKey() -> String? { (stored() ?? make())?.publicKey.x963Representation.base64EncodedString() }

    static func open(_ sealed: String) -> Message? { stored().flatMap { open(sealed, with: $0) } }

    static func open(_ sealed: String, with key: P256.KeyAgreement.PrivateKey) -> Message? {
        guard let data = Data(base64Encoded: sealed), data.count > 65 + 12 + 16 else { return nil }
        let theirs = Data(data.prefix(65)), rest = Data(data.dropFirst(65))
        guard let sender = try? P256.KeyAgreement.PublicKey(x963Representation: theirs), let agreed = try? key.sharedSecretFromKeyAgreement(with: sender) else { return nil }
        let secret = agreed.hkdfDerivedSymmetricKey(using: SHA256.self, salt: theirs + key.publicKey.x963Representation, sharedInfo: Data("tiberius-notification".utf8), outputByteCount: 32)
        guard let box = try? AES.GCM.SealedBox(combined: rest), let text = try? AES.GCM.open(box, using: secret) else { return nil }
        return try? JSONDecoder().decode(Message.self, from: text)
    }

    /// Another Tiberius gets another key
    static func forget() { SecItemDelete(item as CFDictionary) }

    private static let item: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "notifications", kSecAttrAccount as String: "key"]

    private static func stored() -> P256.KeyAgreement.PrivateKey? {
        var found: CFTypeRef?
        guard SecItemCopyMatching(item.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &found) == errSecSuccess, let raw = found as? Data else { return nil }
        return try? P256.KeyAgreement.PrivateKey(rawRepresentation: raw)
    }

    private static func make() -> P256.KeyAgreement.PrivateKey? {
        let key = P256.KeyAgreement.PrivateKey()
        // Readable while the iPhone is locked, once it was unlocked after starting. It never leaves this iPhone
        let added = SecItemAdd(item.merging([kSecValueData as String: key.rawRepresentation, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
        return added == errSecSuccess ? key : nil
    }
}
