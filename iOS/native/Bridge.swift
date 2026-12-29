import ActivityKit
import LocalAuthentication
import Photos
import React
import Speech
import UIKit
import UserNotifications
import WidgetKit

@objc(OrbitPhone)
final class OrbitPhone: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate,
  UNUserNotificationCenterDelegate
{
  static var token = ""
  static var route = ""
  static let notifications = OrbitPhone()
  static func prepare() {
    UNUserNotificationCenter.current().delegate = notifications
    UNUserNotificationCenter.current().getNotificationSettings { settings in
      if settings.authorizationStatus == .authorized {
        DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
      }
    }
  }
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    let data = response.notification.request.content.userInfo
    DispatchQueue.main.async {
      Self.route = data["route"] as? String ?? ""
      done()
    }
  }
  @objc static func requiresMainQueueSetup() -> Bool { true }
  private var pickerResult: RCTPromiseResolveBlock?
  private var engine: AVAudioEngine?
  private var task: SFSpeechRecognitionTask?
  private var speechResult: RCTPromiseResolveBlock?
  private var transcript = ""
  private var activityToken = ""
  private var watched = ""
  private var observer: Task<Void, Never>?
  @objc func call(
    _ action: String, args: NSDictionary, resolve: @escaping RCTPromiseResolveBlock,
    reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async { [self] in
      switch action {
      case "unlock":
        LAContext().evaluatePolicy(
          .deviceOwnerAuthentication, localizedReason: "Confirm your identity for Outpost"
        ) { ok, _ in resolve(ok) }
      case "notify":
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) {
          ok, _ in
          DispatchQueue.main.async {
            if ok { UIApplication.shared.registerForRemoteNotifications() }
            resolve(ok)
          }
        }
      case "sync":
        sync(args)
        resolve(true)
      case "inbox":
        resolve([
          "share": PhoneStore.read("share"), "route": Self.route, "token": Self.token,
          "activity": activityToken,
        ])
        Self.route = ""
      case "clearShare": resolve(PhoneStore.write("share", [:]))
      case "photo", "camera":
        guard let vc = RCTPresentedViewController(), pickerResult == nil else {
          resolve(nil)
          return
        }
        pickerResult = resolve
        if action == "camera" {
          guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            finish(nil)
            return
          }
          let camera = UIImagePickerController()
          camera.sourceType = .camera
          camera.delegate = self
          vc.present(camera, animated: true)
        } else {
          let picker = UIImagePickerController()
          picker.sourceType = .photoLibrary
          picker.delegate = self
          vc.present(picker, animated: true)
        }
      case "dictate":
        guard speechResult == nil else {
          resolve(nil)
          return
        }
        speechResult = resolve
        transcript = ""
        SFSpeechRecognizer.requestAuthorization { access in
          AVAudioSession.sharedInstance().requestRecordPermission { ok in
            DispatchQueue.main.async {
              guard access == .authorized, ok else {
                self.stopSpeech()
                return
              }
              self.listen()
            }
          }
        }
      case "stopSpeech":
        stopSpeech()
        resolve(true)
      default: reject("unknown", "Unknown action", nil)
      }
    }
  }
  func listen() {
    guard speechResult != nil, let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else {
      stopSpeech()
      return
    }
    do {
      let audio = AVAudioSession.sharedInstance()
      try audio.setCategory(.record, mode: .measurement)
      try audio.setActive(true)
      let mic = AVAudioEngine()
      engine = mic
      let request = SFSpeechAudioBufferRecognitionRequest()
      request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
      let input = mic.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        stopSpeech()
        return
      }
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
        request.append(buffer)
      }
      try mic.start()
      task = recognizer.recognitionTask(with: request) { result, error in
        DispatchQueue.main.async {
          guard self.engine === mic else { return }
          if let result { self.transcript = result.bestTranscription.formattedString }
          if result?.isFinal == true || error != nil { self.stopSpeech() }
        }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 55) { [weak mic] in
        if let mic, self.engine === mic { self.stopSpeech() }
      }
    } catch { stopSpeech() }
  }
  func stopSpeech() {
    guard speechResult != nil else { return }
    engine?.stop()
    engine = nil
    task?.cancel()
    task = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    speechResult?(transcript)
    speechResult = nil
  }
  func finish(_ image: UIImage?) {
    pickerResult?(image.flatMap(compressed))
    pickerResult = nil
  }
  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
    finish(nil)
  }
  func imagePickerController(
    _ picker: UIImagePickerController,
    didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
  ) {
    picker.dismiss(animated: true)
    finish(info[.originalImage] as? UIImage)
  }
  func sync(_ args: NSDictionary) {
    let running = args["running"] as? Int ?? 0
    let waiting = args["waiting"] as? Int ?? 0
    let host = args["host"] as? String ?? ""
    PhoneStore.write(
      "stats",
      [
        "running": running, "waiting": waiting,
        "synced": host.isEmpty ? 0 : Date().timeIntervalSince1970,
      ])
    WidgetCenter.shared.reloadTimelines(ofKind: "OrbitOverview")
    let active =
      args["live"] as? Bool == true && ActivityAuthorizationInfo().areActivitiesEnabled
      && running + waiting > 0
    let content = ActivityContent(
      state: OrbitRun.ContentState(running: running, waiting: waiting),
      staleDate: Date().addingTimeInterval(300))
    let current = Activity<OrbitRun>.activities
    for item in current where !active || item.attributes.host != host {
      Task { await item.end(nil, dismissalPolicy: .immediate) }
    }
    guard active else {
      observer?.cancel()
      activityToken = ""
      watched = ""
      return
    }
    let activity: Activity<OrbitRun>
    if let item = current.first(where: { $0.attributes.host == host }) {
      activity = item
      Task { await item.update(content) }
    } else {
      guard
        let item = try? Activity.request(
          attributes: OrbitRun(start: Date(), host: host), content: content, pushType: .token)
      else { return }
      activity = item
    }
    if watched != activity.id {
      watched = activity.id
      activityToken = ""
      observer?.cancel()
      observer = Task { @MainActor in
        for await token in activity.pushTokenUpdates {
          if Task.isCancelled { break }
          self.activityToken = token.map { String(format: "%02x", $0) }.joined()
        }
      }
    }
  }
}
