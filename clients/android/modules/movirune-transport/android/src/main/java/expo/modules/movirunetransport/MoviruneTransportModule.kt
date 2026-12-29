// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import android.content.Context
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.WeakHashMap
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

class MoviruneTransportModule : Module() {
  private external fun nativeInit(context: Context)
  private external fun nativeFetch(target: String): String
  private external fun nativeStart(cache: String, kind: String, target: String, index: Int, budget: Long): String
  private external fun nativeStop()
  private external fun nativeCancel()

  private val generation = PlaybackGeneration()
  private val worker = Executors.newSingleThreadExecutor()
  private val ui = Handler(Looper.getMainLooper())
  private val players = WeakHashMap<ProviderPlayer, Unit>() // accessed on UI thread only
  @Volatile private var loaded = false
  private val initLock = Any()

  private fun initialize(): File = synchronized(initLock) {
    val context = requireNotNull(appContext.reactContext).applicationContext
    val cache = File(context.cacheDir, "movirune-peer")
    if (!loaded) {
      System.loadLibrary("movirune_mobile_transport")
      nativeInit(context)
      check(cache.isDirectory || cache.mkdirs())
      // Recover only this module's private leftovers after process death.
      cache.listFiles()?.filter { it.name.startsWith("stream-") || it.name.startsWith("movirune-peer-test-") }
        ?.forEach { it.deleteRecursively() }
      loaded = true
    }
    cache
  }

  private fun retireInvalidViews() {
    ui.post {
      players.keys.toList().forEach { it.retireIfInvalid() }
    }
  }

  private fun safeStop(): Boolean {
    if (!loaded) return true
    return try { nativeStop(); true } catch (_: Exception) { false } catch (_: LinkageError) { false }
  }

  private fun interrupt() {
    if (loaded) {
      try { nativeCancel() } catch (_: Exception) { } catch (_: LinkageError) { }
    }
  }

  @Synchronized private fun start(kind: String, target: String, index: Int, promise: Promise) {
    val ticket = generation.begin() ?: return promise.resolve("cancelled")
    retireInvalidViews()
    // Stop current peer discovery promptly instead of queueing behind it.
    interrupt()
    try {
      worker.execute {
        try {
          val cache = initialize()
          if (!generation.isCurrent(ticket)) return@execute promise.resolve("cancelled")
          if (!safeStop()) return@execute promise.resolve("session")
          if (!generation.isCurrent(ticket)) return@execute promise.resolve("cancelled")
          val budget = (cache.usableSpace - 512L * 1024 * 1024).coerceAtLeast(0)
          val result = nativeStart(cache.absolutePath, kind, target, index, budget)
          if (!generation.isCurrent(ticket)) {
            safeStop()
            promise.resolve("cancelled")
          } else if (PlayerCapability.parse(result) != null) {
            if (generation.publish(ticket, result)) promise.resolve(result)
            else { safeStop(); promise.resolve("cancelled") }
          } else {
            // Never forward a malformed capability or any raw address.
            safeStop()
            promise.resolve(if (result in safeFailureCodes) result else "session")
          }
        } catch (_: Exception) {
          safeStop()
          promise.resolve(if (generation.isCurrent(ticket)) "session" else "cancelled")
        } catch (_: LinkageError) {
          safeStop()
          promise.resolve(if (generation.isCurrent(ticket)) "session" else "cancelled")
        }
      }
    } catch (_: RejectedExecutionException) {
      promise.resolve("cancelled")
    }
  }

  @Synchronized private fun stop(destroy: Boolean = false) {
    if (destroy) generation.close() else generation.invalidate()
    retireInvalidViews()
    interrupt()
    // Queue cleanup even during lazy initialization so no pending start can
    // leave a listener or private peer file behind.
    try { worker.execute { safeStop() } } catch (_: RejectedExecutionException) { }
    if (destroy) worker.shutdown()
  }

  override fun definition() = ModuleDefinition {
    Name("MoviruneTransport")
    AsyncFunction("fetchProvider") { url: String ->
      initialize()
      nativeFetch(url)
    }
    AsyncFunction("startDiagnostic") { promise: Promise -> start("diagnostic", "", -1, promise) }
    AsyncFunction("stopDiagnostic") { stop() }
    AsyncFunction("startPlayback") { kind: String, target: String, index: Int, promise: Promise ->
      start(kind, target, index, promise)
    }
    Function("stopPlayback") { stop() }
    OnActivityEntersBackground { stop() }
    OnDestroy { stop(destroy = true) }
    View(ProviderPlayer::class) {
      Events("onPlayback")
      Prop("source") { view: ProviderPlayer, value: String ->
        players[view] = Unit
        view.setSource(value, generation::accepts)
      }
      Prop("resumeAt") { view: ProviderPlayer, seconds: Int -> view.resumeAt = seconds }
      Prop("paused") { view: ProviderPlayer, paused: Boolean -> view.setPaused(paused) }
      OnViewDidUpdateProps { view -> view.prepare() }
      OnViewDestroys { view -> players.remove(view); view.dispose() }
    }
  }

  private val safeFailureCodes = setOf("storage", "index", "metadata", "discovery",
    "buffer", "container", "https", "source", "session", "cancelled",
    "Peer media startup timed out", "Transport cancelled")
}
