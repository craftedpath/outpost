import ActivityKit
import Foundation
import Security
import UIKit

struct OrbitRun: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var running: Int
    var waiting: Int
  }
  var start: Date
  var host: String
}
enum PhoneStore {
  static var accessGroup: String? {
    Bundle.main.object(forInfoDictionaryKey: "OrbitKeychainAccessGroup") as? String
  }
  static func query(_ name: String) -> [String: Any] {
    var result: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "orbit.ios.share",
      kSecAttrAccount as String: name,
    ]
    if let group = accessGroup, !group.isEmpty {
      result[kSecAttrAccessGroup as String] = group
    }
    return result
  }
  static func read(_ name: String) -> [String: Any] {
    var q = query(name)
    q[kSecReturnData as String] = true
    var value: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &value) == errSecSuccess, let data = value as? Data
    else { return [:] }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
  }
  @discardableResult static func write(_ name: String, _ object: [String: Any]) -> Bool {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else { return false }
    var q = query(name)
    let attrs =
      [
        kSecValueData as String: data,
        kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      ] as [String: Any]
    let status = SecItemUpdate(q as CFDictionary, attrs as CFDictionary)
    if status == errSecItemNotFound {
      q.merge(attrs) { _, v in v }
      return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
    return status == errSecSuccess
  }
}
// Leave room for message text, JSON and relay encryption.
func compressed(_ image: UIImage) -> String? {
  for side in [1600.0, 1200, 900, 600] {
    let scale = min(1, CGFloat(side) / max(image.size.width, image.size.height))
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    guard size.width > 0 && size.height > 0 else { return nil }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let data = UIGraphicsImageRenderer(size: size, format: format).jpegData(
      withCompressionQuality: 0.78
    ) { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
    if data.count < 300000 { return "data:image/jpeg;base64," + data.base64EncodedString() }
  }
  return nil
}
