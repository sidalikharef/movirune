// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import android.app.Dialog
import android.content.Context
import android.content.pm.ActivityInfo
import android.net.Uri
import android.view.ViewGroup
import android.view.WindowManager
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

/** Media3 controls and system codecs, with a closed network boundary even for
 * nested or malicious manifests. No remote URL, cookies or JS headers. */
@androidx.annotation.OptIn(UnstableApi::class)
class ProviderPlayer(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onPlayback by EventDispatcher()
  private val surface = PlayerView(context)
  private var player: ExoPlayer? = null
  private var fullscreen: Dialog? = null
  var source: String? = null
  var resumeAt = 0

  init {
    addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    surface.setShowSubtitleButton(true)
    surface.setFullscreenButtonClickListener { enter ->
      if (enter) expand() else fullscreen?.dismiss()
    }
  }

  fun prepare() {
    val url = source ?: return
    if (player != null) return
    val local = Uri.parse(url)
    val token = local.pathSegments.first()
    val client = OkHttpClient.Builder().proxy(Proxy.NO_PROXY)
      .followRedirects(false).followSslRedirects(false)
      .readTimeout(35, TimeUnit.SECONDS)
      .addInterceptor { chain ->
        val target = chain.request().url
        if (target.scheme != "http" || target.host != "127.0.0.1" ||
            target.port != local.port || target.pathSegments.firstOrNull() != token ||
            target.username.isNotEmpty() || target.password.isNotEmpty()) {
          throw IOException("Invalid playback capability")
        }
        chain.proceed(chain.request())
      }.build()
    val data = OkHttpDataSource.Factory(client)
    val item = MediaItem.Builder().setUri(local).setMimeType(when {
      url.endsWith(".m3u8") -> MimeTypes.APPLICATION_M3U8
      url.endsWith(".mpd") -> MimeTypes.APPLICATION_MPD
      else -> null // sniff MP4, Matroska or WebM
    }).build()
    val engine = ExoPlayer.Builder(context)
      .setMediaSourceFactory(DefaultMediaSourceFactory(data))
      .setAudioAttributes(AudioAttributes.DEFAULT, true)
      .setHandleAudioBecomingNoisy(true)
      .build()
    player = engine
    surface.player = engine
    engine.addListener(object : Player.Listener {
      override fun onPlaybackStateChanged(playbackState: Int) = report()
      override fun onIsPlayingChanged(isPlaying: Boolean) { surface.keepScreenOn = isPlaying }
      override fun onPlayerError(error: PlaybackException) {
        fullscreen?.dismiss()
        onPlayback(mapOf("error" to error.errorCodeName))
      }
    })
    engine.setMediaItem(item, resumeAt.coerceAtLeast(0).toLong() * 1000)
    engine.prepare()
    engine.play()
    post(tick)
  }

  private fun report() {
    val engine = player ?: return
    if (engine.playerError != null) return
    onPlayback(mapOf(
      "loading" to (engine.playbackState == Player.STATE_BUFFERING),
      "position" to (engine.currentPosition.coerceAtLeast(0) / 1000).toInt(),
      "duration" to (engine.duration.coerceAtLeast(0) / 1000).toInt(),
      "ended" to (engine.playbackState == Player.STATE_ENDED)
    ))
  }

  private val tick = object : Runnable {
    override fun run() {
      if (player == null) return
      report()
      postDelayed(this, 500)
    }
  }

  private fun expand() {
    val activity = appContext.currentActivity ?: return
    if (fullscreen != null) return
    val orientation = activity.requestedOrientation
    val dialog = Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
    fullscreen = dialog
    removeView(surface)
    dialog.setContentView(surface)
    dialog.setOnDismissListener {
      (surface.parent as? ViewGroup)?.removeView(surface)
      if (player != null) addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
      activity.requestedOrientation = orientation
      fullscreen = null
    }
    dialog.show()
    dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
  }

  fun pause() { player?.pause() }

  fun release() {
    removeCallbacks(tick)
    val engine = player
    player = null
    fullscreen?.dismiss()
    surface.player = null
    engine?.release()
  }
}
