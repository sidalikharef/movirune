// SPDX-License-Identifier: GPL-3.0-or-later
import ExpoModulesCore
import Foundation
import UIKit
import MovirunePeerCore

private struct PeerError: Error {}

/// The JS-facing address is not sufficient authority by itself. A view can
/// load only the currently installed native ticket/capability and length.
final class IOSMediaLease: @unchecked Sendable {
  static let shared = IOSMediaLease()
  private let lock = NSLock()
  private var ticket: UInt64 = 0
  private var address: String?
  private var length: UInt64 = 0

  func begin() -> UInt64 {
    lock.lock()
    defer { lock.unlock() }
    ticket = movirune_ios_begin()
    address = nil
    length = 0
    return ticket
  }

  func install(_ candidate: String, length candidateLength: UInt64, ticket candidateTicket: UInt64) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard ticket != 0, ticket == candidateTicket,
          VerifiedMP4Loader.parseAddress(candidate) != nil,
          candidateLength > 0, candidateLength <= 8 * 1024 * 1024 * 1024 else { return false }
    address = candidate
    length = candidateLength
    return true
  }

  func lookup(_ candidate: String) -> UInt64? {
    lock.lock()
    defer { lock.unlock() }
    return ticket != 0 && candidate == address ? length : nil
  }

  func stop(ticket expected: UInt64? = nil, address expectedAddress: String? = nil) {
    lock.lock()
    defer { lock.unlock() }
    guard ticket != 0, expected == nil || ticket == expected,
          expectedAddress == nil || address == expectedAddress else { return }
    movirune_ios_cancel(ticket)
    ticket = 0
    address = nil
    length = 0
  }
}

public class MoviruneTransportModule: Module {
  private var backgroundObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("MoviruneTransport")
    OnCreate {
      self.backgroundObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
      ) { _ in
        IOSMediaLease.shared.stop()
        DispatchQueue.global(qos: .utility).async { movirune_peer_stop() }
      }
    }

    Function("playbackCapability") { "ios-https-mp4-v1" }

    AsyncFunction("fetchProvider") { (url: String) -> String in
      guard let response = url.withCString({ movirune_ios_fetch($0) }) else { throw PeerError() }
      defer { movirune_ios_free(response) }
      return String(cString: response)
    }.runOnQueue(.global(qos: .utility))

    AsyncFunction("startPlayback") { (kind: String, target: String, index: Int) -> String in
      guard kind == "https", index == -1 else { return "container" }
      let lease = IOSMediaLease.shared
      let ticket = lease.begin()
      guard ticket != 0 else { return "session" }
      movirune_peer_stop()
      var length: UInt64 = 0
      guard let response = target.withCString({ movirune_ios_open(ticket, $0, &length) }) else {
        lease.stop(ticket: ticket)
        return "https"
      }
      defer { movirune_ios_free(response) }
      let result = String(cString: response)
      guard lease.install(result, length: length, ticket: ticket) else {
        lease.stop(ticket: ticket)
        return result == "cancelled" ? "cancelled" : "https"
      }
      return result
    }.runOnQueue(.global(qos: .userInitiated))

    Function("stopPlayback") { IOSMediaLease.shared.stop() }

    AsyncFunction("startDiagnostic") { () -> String in
      IOSMediaLease.shared.stop()
      guard let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { throw PeerError() }
      let path = cache.appendingPathComponent("movirune-peer", isDirectory: true)
      try FileManager.default.createDirectory(at: path, withIntermediateDirectories: true)
      guard let value = path.path.withCString({ movirune_peer_start($0) }) else { throw PeerError() }
      defer { movirune_peer_free(value) }
      return String(cString: value)
    }
    AsyncFunction("stopDiagnostic") { movirune_peer_stop() }
    OnDestroy {
      if let token = self.backgroundObserver { NotificationCenter.default.removeObserver(token) }
      self.backgroundObserver = nil
      IOSMediaLease.shared.stop()
      DispatchQueue.global(qos: .utility).async { movirune_peer_stop() }
    }

    View(IOSProviderPlayer.self) {
      Events("onPlayback")
      Prop("source") { (view: IOSProviderPlayer, value: String) in
        view.source = value
      }
      Prop("resumeAt") { (view: IOSProviderPlayer, value: Int) in
        view.resumeAt = max(0, value)
      }
      Prop("paused") { (view: IOSProviderPlayer, value: Bool) in
        view.requestedPause = value
      }
      OnViewDidUpdateProps { (view: IOSProviderPlayer) in view.apply() }
    }
  }
}
