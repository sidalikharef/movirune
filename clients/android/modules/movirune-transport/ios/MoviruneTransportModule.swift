// SPDX-License-Identifier: GPL-3.0-or-later
import ExpoModulesCore
import Foundation
import UIKit
import MovirunePeerCore

private struct PeerError: Error {}

public class MoviruneTransportModule: Module {
  private var backgroundObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("MoviruneTransport")
    OnCreate {
      self.backgroundObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
      ) { _ in DispatchQueue.global(qos: .utility).async { movirune_peer_stop() } }
    }
    AsyncFunction("startDiagnostic") { () -> String in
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
      DispatchQueue.global(qos: .utility).async { movirune_peer_stop() }
    }
  }
}
