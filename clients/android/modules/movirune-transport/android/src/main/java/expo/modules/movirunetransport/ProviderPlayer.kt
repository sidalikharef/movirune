// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import android.app.Dialog
import android.content.Context
import android.content.pm.ActivityInfo
import android.net.Uri
import android.view.ViewGroup
import androidx.media3.common.AudioAttributes
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import okhttp3.OkHttpClient
import java.io.IOException
import java.net.Proxy
import java.util.concurrent.TimeUnit

/** Media3 controls and system codecs; only the current capability is allowed,
 * including adaptive child requests. Native callbacks never expose raw URLs. */
@androidx.annotation.OptIn(UnstableApi::class)
class ProviderPlayer(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onPlayback by EventDispatcher()
  private val surface = PlayerView(context)
  private var player: ExoPlayer? = null
  private var client: OkHttpClient? = null
  private var fullscreen: Dialog? = null
  private var source: PlayerCapability? = null
  @Volatile private var authorized: (String) -> Boolean = { false }
  private val intent = PlaybackIntent()
  private var disposed = false
  var resumeAt = 0

  init {
    addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    surface.setShowSubtitleButton(true)
    surface.setFullscreenButtonClickListener { enter ->
      if (enter) expand() else fullscreen?.dismiss()
    }
  }

  fun setSource(value: String, isAuthorized: (String) -> Boolean) {
    authorized = isAuthorized
    val next = PlayerCapability.parse(value)
    if (next == null || !authorized(value)) {
      source = null
      releaseEngine()
      onPlayback(mapOf("error" to "ERROR_CODE_INVALID_PLAYBACK_CAPABILITY"))
      return
    }
    if (source?.url != value) {
      releaseEngine()
      source = next
      intent.newSource()
    }
  }

  fun setPaused(value: Boolean) {
    if (intent.paused == value) return
    intent.changePaused(value, player?.playWhenReady)
    player?.playWhenReady = intent.playWhenReady
  }

  fun retireIfInvalid() {
    val value = source ?: return
    if (!authorized(value.url)) {
      source = null
      releaseEngine()
    }
  }

  fun prepare() {
    val cap = source ?: return
    if (disposed || !isAttachedToWindow || player != null) return
    if (!authorized(cap.url)) { retireIfInvalid(); return }
    try {
      ensureSurface()
      val transport = OkHttpClient.Builder().proxy(Proxy.NO_PROXY)
        .followRedirects(false).followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .addInterceptor { chain ->
          val target = chain.request().url
          if (!authorized(cap.url) || !cap.allowsRequest(target.scheme, target.host,
              target.port, target.username, target.password, target.pathSegments)) {
            throw IOException("Invalid playback capability")
          }
          chain.proceed(chain.request())
        }.build()
      client = transport
      val item = MediaItem.Builder().setUri(Uri.parse(cap.url)).setMimeType(when {
        cap.url.endsWith(".m3u8") -> MimeTypes.APPLICATION_M3U8
        cap.url.endsWith(".mpd") -> MimeTypes.APPLICATION_MPD
        else -> null // sniff MP4, Matroska or WebM
      }).build()
      val engine = ExoPlayer.Builder(context)
        .setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(transport)))
        .setAudioAttributes(AudioAttributes.DEFAULT, true)
        .setHandleAudioBecomingNoisy(true)
        .build()
      player = engine
      surface.player = engine
      engine.addListener(object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) { report(engine) }
        override fun onIsPlayingChanged(isPlaying: Boolean) {
          if (player === engine) surface.keepScreenOn = isPlaying
        }
        override fun onPlayerError(error: PlaybackException) {
          if (player !== engine) return
          source = null
          releaseEngine()
          onPlayback(mapOf("error" to error.errorCodeName))
        }
      })
      engine.setMediaItem(item, resumeAt.coerceAtLeast(0).toLong() * 1000)
      engine.playWhenReady = intent.playWhenReady
      engine.prepare()
      if (player === engine) {
        report(engine)
        removeCallbacks(tick)
        post(tick)
      }
    } catch (_: Exception) {
      source = null
      releaseEngine()
      onPlayback(mapOf("error" to "ERROR_CODE_PLAYER_INITIALIZATION"))
    } catch (_: LinkageError) {
      source = null
      releaseEngine()
      onPlayback(mapOf("error" to "ERROR_CODE_PLAYER_INITIALIZATION"))
    }
  }

  private fun seconds(milliseconds: Long): Int =
    (milliseconds.coerceAtLeast(0) / 1000).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

  private fun report(engine: ExoPlayer) {
    if (player !== engine || engine.playerError != null) return
    val cap = source ?: return
    if (!authorized(cap.url)) { retireIfInvalid(); return }
    onPlayback(mapOf(
      "loading" to (engine.playbackState == Player.STATE_BUFFERING || engine.playbackState == Player.STATE_IDLE),
      "position" to seconds(engine.currentPosition),
      "duration" to seconds(engine.duration),
      "ended" to (engine.playbackState == Player.STATE_ENDED)
    ))
  }

  private val tick = object : Runnable {
    override fun run() {
      val engine = player ?: return
      report(engine)
      if (player === engine) postDelayed(this, 500)
    }
  }
  private val attach = Runnable { prepare() }

  private fun ensureSurface() {
    if (surface.parent === this || disposed) return
    (surface.parent as? ViewGroup)?.removeView(surface)
    addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  private fun expand() {
    val activity = appContext.currentActivity ?: return
    if (fullscreen != null || player == null || disposed || activity.isFinishing || activity.isDestroyed) return
    val orientation = activity.requestedOrientation
    val dialog = Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
    fullscreen = dialog
    removeView(surface)
    dialog.setContentView(surface)
    dialog.setOnDismissListener {
      (surface.parent as? ViewGroup)?.removeView(surface)
      fullscreen = null
      if (!disposed) ensureSurface()
      if (!activity.isDestroyed) activity.requestedOrientation = orientation
    }
    try {
      dialog.show()
      activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } catch (_: Exception) {
      dialog.dismiss()
      fullscreen = null
      ensureSurface()
      if (!activity.isDestroyed) activity.requestedOrientation = orientation
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    post(attach)
  }
  override fun onDetachedFromWindow() {
    removeCallbacks(attach)
    player?.let { resumeAt = seconds(it.currentPosition); intent.detach(it.playWhenReady) }
    releaseEngine()
    super.onDetachedFromWindow()
  }

  private fun releaseEngine() {
    removeCallbacks(tick)
    val engine = player
    player = null // stop late callbacks before release
    val transport = client
    client = null
    fullscreen?.dismiss()
    surface.keepScreenOn = false
    surface.player = null
    try { engine?.release() } catch (_: Exception) { } catch (_: LinkageError) { } finally {
      transport?.dispatcher?.cancelAll()
      transport?.connectionPool?.evictAll()
    }
  }

  fun dispose() {
    disposed = true
    source = null
    removeCallbacks(attach)
    releaseEngine()
    authorized = { false }
  }
}
