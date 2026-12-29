import UIKit
import UniformTypeIdentifiers

final class ShareController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let providers =
      (extensionContext?.inputItems as? [NSExtensionItem])?.flatMap { $0.attachments ?? [] } ?? []
    for kind in [UTType.url, .image, .plainText] {
      guard
        let item = providers.first(where: { $0.hasItemConformingToTypeIdentifier(kind.identifier) })
      else { continue }
      if kind == .image {
        item.loadObject(ofClass: UIImage.self) { value, _ in
          self.save((value as? UIImage).flatMap { compressed($0) }.map { ["photo": $0] })
        }
      } else {
        item.loadItem(forTypeIdentifier: kind.identifier) { value, _ in
          let text = (value as? URL)?.absoluteString ?? value as? String
          self.save(text.map { ["text": String($0.prefix(30000))] })
        }
      }
      return
    }
    save(nil)
  }
  func save(_ value: [String: String]?) {
    DispatchQueue.main.async {
      let pending = !PhoneStore.read("share").isEmpty
      let alert = UIAlertController(
        title: value == nil
          ? "Could not read this item" : pending ? "Replace the pending share?" : "Save to Outpost?",
        message: "Open Outpost to choose a destination and review before sending.",
        preferredStyle: .alert)
      if let value {
        alert.addAction(
          UIAlertAction(title: pending ? "Replace" : "Save", style: .default) { _ in
            if PhoneStore.write("share", value) {
              self.extensionContext?.completeRequest(returningItems: nil)
            } else {
              self.extensionContext?.cancelRequest(withError: NSError(domain: "Orbit", code: 1))
            }
          })
      }
      alert.addAction(
        UIAlertAction(title: "Cancel", style: .cancel) { _ in
          self.extensionContext?.completeRequest(returningItems: nil)
        })
      self.present(alert, animated: true)
    }
  }
}
