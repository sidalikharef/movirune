// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class MoviruneTransportModule : Module() {
  companion object {
    @Volatile private var loaded = false
    @Synchronized private fun ensureLoaded() {
      if (!loaded) {
        System.loadLibrary("movirune_mobile_transport")
        loaded = true
      }
    }
  }

  private external fun nativeStart(cache: String): String?
  private external fun nativeStop()

  override fun definition() = ModuleDefinition {
    Name("MoviruneTransport")
    AsyncFunction("startDiagnostic") {
      ensureLoaded()
      val context = requireNotNull(appContext.reactContext)
      val cache = File(context.cacheDir, "movirune-peer")
      check(cache.isDirectory || cache.mkdirs()) { "Cannot create transport cache" }
      nativeStart(cache.absolutePath) ?: throw IllegalStateException("Peer diagnostic could not start")
    }
    AsyncFunction("stopDiagnostic") { if (loaded) nativeStop() }
    OnActivityEntersBackground { if (loaded) Thread { nativeStop() }.start() }
    OnDestroy { if (loaded) Thread { nativeStop() }.start() }
  }
}
