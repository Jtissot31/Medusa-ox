package expo.modules.torproxy

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.InetSocketAddress
import java.net.Socket

private const val ORBOT_PACKAGE = "org.torproject.android"
private const val DEFAULT_SOCKS_HOST = "127.0.0.1"
private val DEFAULT_SOCKS_PORTS = intArrayOf(9050, 9150)

/**
 * Native Tor assist — Orbot package detection + local SOCKS TCP probe.
 * Does **not** embed libtor. Transparent VPN still requires the user to
 * enable Orbot VPN; we only report what we can verify (package + port).
 */
class TorProxyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TorProxy")

    AsyncFunction("isOrbotInstalled") {
      isOrbotInstalled()
    }

    AsyncFunction("probeSocks") { host: String, port: Int ->
      probeSocks(host, port)
    }

    AsyncFunction("openOrbot") {
      openOrbot()
    }

    AsyncFunction("getStatus") {
      buildStatusMap()
    }

    AsyncFunction("bootstrap") {
      val status = buildStatusMap()
      val ready = status["ready"] as Boolean
      if (!ready) {
        throw Exception("Tor SOCKS / Orbot VPN not ready")
      }
      mapOf(
        "socksHost" to (status["socksHost"] ?: DEFAULT_SOCKS_HOST),
        "socksPort" to (status["socksPort"] ?: DEFAULT_SOCKS_PORTS[0]),
        "orbotInstalled" to (status["orbotInstalled"] ?: false),
        "socksReachable" to (status["socksReachable"] ?: false),
        "mode" to (status["mode"] ?: "socks5"),
      )
    }

    AsyncFunction("shutdown") {
      // No daemon owned by this module.
      null
    }
  }

  private fun appContextSafe() = appContext.reactContext
    ?: throw Exception("React context unavailable")

  private fun isOrbotInstalled(): Boolean {
    val pm = appContextSafe().packageManager
    return try {
      if (android.os.Build.VERSION.SDK_INT >= 33) {
        pm.getPackageInfo(ORBOT_PACKAGE, PackageManager.PackageInfoFlags.of(0))
      } else {
        @Suppress("DEPRECATION")
        pm.getPackageInfo(ORBOT_PACKAGE, 0)
      }
      true
    } catch (_: PackageManager.NameNotFoundException) {
      false
    }
  }

  private fun probeSocks(host: String, port: Int): Boolean {
    if (port < 1 || port > 65535) return false
    return try {
      Socket().use { socket ->
        socket.connect(InetSocketAddress(host, port), 800)
        true
      }
    } catch (_: Exception) {
      false
    }
  }

  private fun findReachableSocks(): Pair<String, Int>? {
    for (port in DEFAULT_SOCKS_PORTS) {
      if (probeSocks(DEFAULT_SOCKS_HOST, port)) {
        return DEFAULT_SOCKS_HOST to port
      }
    }
    return null
  }

  private fun openOrbot(): Boolean {
    val context = appContextSafe()
    val pm = context.packageManager
    val launch = pm.getLaunchIntentForPackage(ORBOT_PACKAGE)
    if (launch != null) {
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(launch)
      return true
    }
    return try {
      val market = Intent(
        Intent.ACTION_VIEW,
        Uri.parse("market://details?id=$ORBOT_PACKAGE"),
      ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(market)
      true
    } catch (_: Exception) {
      try {
        val web = Intent(
          Intent.ACTION_VIEW,
          Uri.parse("https://play.google.com/store/apps/details?id=$ORBOT_PACKAGE"),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(web)
        true
      } catch (_: Exception) {
        false
      }
    }
  }

  private fun buildStatusMap(): Map<String, Any?> {
    val orbot = isOrbotInstalled()
    val socks = findReachableSocks()
    val ready = socks != null
    val mode = when {
      ready && orbot -> "orbot_vpn"
      ready -> "socks5"
      else -> "direct"
    }
    val detail = when {
      ready && orbot -> "Tor prêt (SOCKS/VPN)"
      ready -> "Tor SOCKS détecté (${socks!!.first}:${socks.second})"
      orbot -> "Orbot installé — activez VPN / SOCKS (9050)"
      else -> "Tor non lié — relais LAN direct (installez Orbot VPN ou module tor-native)"
    }
    return mapOf(
      "ready" to ready,
      "orbotInstalled" to orbot,
      "socksReachable" to (socks != null),
      "socksHost" to (socks?.first ?: DEFAULT_SOCKS_HOST),
      "socksPort" to (socks?.second ?: DEFAULT_SOCKS_PORTS[0]),
      "mode" to mode,
      "detail" to detail,
    )
  }
}
