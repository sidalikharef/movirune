// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import android.content.Context
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class MoviruneTransportModule : Module() {
  private external fun nativeInit(context: Context)
  private external fun nativeStart(cache: String, kind: String, target: String, index: Int, budget: Long): String
  private external fun nativeStop()

  private val generation = AtomicLong()
  private val worker = Executors.newSingleThreadExecutor()
  @Volatile private var loaded = false
  @Volatile private var current: String? = null

  @Synchronized private fun initialize(): File {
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
    return cache
  }

  private fun start(kind: String, target: String, index: Int, promise: Promise) {
    val ticket = generation.incrementAndGet()
    worker.execute {
      try {
        val cache = initialize()
        if (ticket != generation.get()) return@execute promise.resolve("cancelled")
        nativeStop()
        val budget = (cache.usableSpace - 512L * 1024 * 1024).coerceAtLeast(0)
        val result = nativeStart(cache.absolutePath, kind, target, index, budget)
        if (ticket != generation.get()) {
          nativeStop()
          promise.resolve("cancelled")
        } else {
          current = result.takeIf { it.startsWith("http://127.0.0.1:") }
          promise.resolve(result)
        }
      } catch (_: Exception) {
        promise.resolve("session")
      }
    }
  }

  private fun stop() {
    generation.incrementAndGet()
    current = null
    if (loaded) {
      // Interrupt pending metadata discovery without waiting for its worker.
      nativeCancel()
      worker.execute { nativeStop() }
    }
  }
  private external fun nativeCancel()

  override fun definition() = ModuleDefinition {
    Name("MoviruneTransport")
    AsyncFunction("fetchProvider") { url: String ->
      ProviderHttp.fetch(url)
    }
    AsyncFunction("startDiagnostic") { promise: Promise -> start("diagnostic", "", -1, promise) }
    AsyncFunction("stopDiagnostic") { stop() }
    AsyncFunction("startPlayback") { kind: String, target: String, index: Int, promise: Promise ->
      start(kind, target, index, promise)
    }
    Function("stopPlayback") { stop() }
    OnActivityEntersBackground { stop() }
    OnDestroy { stop(); worker.shutdown() }
    View(ProviderPlayer::class) {
      Events("onPlayback")
      Prop("source") { view: ProviderPlayer, value: String ->
        view.source = value.takeIf { it == current }
      }
      Prop("resumeAt") { view: ProviderPlayer, seconds: Int -> view.resumeAt = seconds }
      Prop("customControls") { view: ProviderPlayer, enabled: Boolean -> view.setCustomControls(enabled) }
      Prop("paused") { view: ProviderPlayer, paused: Boolean -> view.setPaused(paused) }
      Prop("command") { view: ProviderPlayer, value: String -> view.command = value }
      OnViewDidUpdateProps { view -> view.prepare() }
      OnViewDestroys { it.release() }
    }
  }
}
