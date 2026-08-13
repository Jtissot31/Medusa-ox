import ExpoModulesCore
import Foundation
import Network
import UIKit

private let orbotUrlSchemes = ["orbot://", "orbot-auth://"]
private let defaultSocksHost = "127.0.0.1"
private let defaultSocksPorts = [9050, 9150]

/**
 * Tor assist for iOS — Orbot URL detection + local SOCKS TCP probe.
 * No embedded libtor. Transparent VPN requires the user to enable Orbot.
 */
public class TorProxyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TorProxy")

    AsyncFunction("isOrbotInstalled") { () -> Bool in
      return self.isOrbotInstalled()
    }

    AsyncFunction("probeSocks") { (host: String, port: Int) -> Bool in
      return await self.probeSocks(host: host, port: port)
    }

    AsyncFunction("openOrbot") { () -> Bool in
      return await self.openOrbot()
    }

    AsyncFunction("getStatus") { () -> [String: Any] in
      return await self.buildStatusMap()
    }

    AsyncFunction("bootstrap") { () -> [String: Any] in
      let status = await self.buildStatusMap()
      guard (status["ready"] as? Bool) == true else {
        throw NSError(
          domain: "TorProxy",
          code: 1,
          userInfo: [NSLocalizedDescriptionKey: "Tor SOCKS / Orbot VPN not ready"]
        )
      }
      return [
        "socksHost": status["socksHost"] as Any,
        "socksPort": status["socksPort"] as Any,
        "orbotInstalled": status["orbotInstalled"] as Any,
        "socksReachable": status["socksReachable"] as Any,
        "mode": status["mode"] as Any,
      ]
    }

    AsyncFunction("shutdown") { () in
      // No daemon owned by this module.
    }
  }

  private func isOrbotInstalled() -> Bool {
    for scheme in orbotUrlSchemes {
      if let url = URL(string: scheme), UIApplication.shared.canOpenURL(url) {
        return true
      }
    }
    return false
  }

  private func probeSocks(host: String, port: Int) async -> Bool {
    guard (1...65535).contains(port), let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
      return false
    }
    return await withCheckedContinuation { continuation in
      let queue = DispatchQueue(label: "ox.torproxy.socks.probe")
      let conn = NWConnection(
        host: NWEndpoint.Host(host),
        port: nwPort,
        using: .tcp
      )
      let lock = NSLock()
      var resumed = false
      let finish: (Bool) -> Void = { ok in
        lock.lock()
        defer { lock.unlock() }
        guard !resumed else { return }
        resumed = true
        conn.cancel()
        continuation.resume(returning: ok)
      }
      conn.stateUpdateHandler = { state in
        switch state {
        case .ready:
          finish(true)
        case .failed, .cancelled:
          finish(false)
        default:
          break
        }
      }
      conn.start(queue: queue)
      queue.asyncAfter(deadline: .now() + 0.8) {
        finish(false)
      }
    }
  }

  private func findReachableSocks() async -> (String, Int)? {
    for port in defaultSocksPorts {
      if await probeSocks(host: defaultSocksHost, port: port) {
        return (defaultSocksHost, port)
      }
    }
    return nil
  }

  private func openOrbot() async -> Bool {
    await MainActor.run {
      for scheme in orbotUrlSchemes {
        if let url = URL(string: scheme), UIApplication.shared.canOpenURL(url) {
          UIApplication.shared.open(url)
          return true
        }
      }
      if let url = URL(string: "https://apps.apple.com/app/orbot/id1609461599") {
        UIApplication.shared.open(url)
        return true
      }
      return false
    }
  }

  private func buildStatusMap() async -> [String: Any] {
    let orbot = isOrbotInstalled()
    let socks = await findReachableSocks()
    let ready = socks != nil
    let mode: String
    if ready && orbot {
      mode = "orbot_vpn"
    } else if ready {
      mode = "socks5"
    } else {
      mode = "direct"
    }
    let detail: String
    if ready && orbot {
      detail = "Tor prêt (SOCKS/VPN)"
    } else if let socks {
      detail = "Tor SOCKS détecté (\(socks.0):\(socks.1))"
    } else if orbot {
      detail = "Orbot installé — activez VPN / SOCKS (9050)"
    } else {
      detail = "Tor non lié — relais LAN direct (installez Orbot VPN ou module tor-native)"
    }
    return [
      "ready": ready,
      "orbotInstalled": orbot,
      "socksReachable": socks != nil,
      "socksHost": socks?.0 ?? defaultSocksHost,
      "socksPort": socks?.1 ?? defaultSocksPorts[0],
      "mode": mode,
      "detail": detail,
    ]
  }
}
