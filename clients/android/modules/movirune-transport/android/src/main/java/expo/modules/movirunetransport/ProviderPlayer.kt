// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import android.app.Dialog
import android.content.Context
import android.content.pm.ActivityInfo
import android.net.Uri
import android.view.ViewGroup
import android.view.WindowManager
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import androidx.media3.ui.TrackSelectionDialogBuilder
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
  private var trackDialog: Dialog? = null
  private var http: OkHttpClient? = null
  private var preparedSource: String? = null
  private var firstFrame = false
  private var appliedCommand = ""
  private var tvControlsEnabled = false
  private var desiredPaused = false
  var command = ""
  var source: String? = null
  var resumeAt = 0

  init {
    addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    surface.setShowSubtitleButton(true)
    surface.setFullscreenButtonClickListener { enter ->
      if (enter) expand() else fullscreen?.dismiss()
    }
  }

  fun setCustomControls(enabled: Boolean) {
    tvControlsEnabled = enabled
    surface.useController = !enabled
    surface.isFocusable = !enabled
    surface.isFocusableInTouchMode = !enabled
  }

  fun setPaused(paused: Boolean) {
    desiredPaused = paused
    if (tvControlsEnabled) player?.playWhenReady = !paused
    else if (paused) player?.pause()
  }

  fun prepare() {
    val url = source
    if (url == null) { if (player != null) release(); return }
    if (player != null && preparedSource == url) { applyCommand(); return }
    if (player != null) release()
    val local = Uri.parse(url)
    val token = local.pathSegments.firstOrNull()
    if (local.scheme != "http" || local.host != "127.0.0.1" || local.port !in 1..65535 || token.isNullOrEmpty()) {
      onPlayback(mapOf("error" to "policy"))
      return
    }
    preparedSource = url
    firstFrame = false
    appliedCommand = ""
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
    http = client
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
      override fun onPlaybackStateChanged(playbackState: Int) { if (player === engine) report() }
      override fun onIsPlayingChanged(isPlaying: Boolean) { if (player === engine) { surface.keepScreenOn = isPlaying; report() } }
      override fun onRenderedFirstFrame() { if (player === engine) { firstFrame = true; report() } }
      override fun onPlayerError(error: PlaybackException) {
        if (player !== engine) return
        fullscreen?.dismiss()
        trackDialog?.dismiss()
        onPlayback(mapOf("error" to error.errorCodeName))
      }
    })
    engine.setMediaItem(item, resumeAt.coerceAtLeast(0).toLong() * 1000)
    engine.prepare()
    engine.playWhenReady = !desiredPaused
    applyCommand()
    post(tick)
  }

  private fun report() {
    val engine = player ?: return
    if (engine.playerError != null) return
    onPlayback(mapOf(
      "loading" to (engine.playbackState == Player.STATE_BUFFERING),
      "state" to when (engine.playbackState) {
        Player.STATE_READY -> "ready"
        Player.STATE_ENDED -> "ended"
        else -> "buffering"
      },
      "firstFrame" to firstFrame,
      "playing" to engine.isPlaying,
      "seekable" to engine.isCurrentMediaItemSeekable,
      "buffered" to (engine.bufferedPosition.coerceAtLeast(0) / 1000).toInt(),
      "audioTracks" to engine.currentTracks.groups.any { it.type == C.TRACK_TYPE_AUDIO },
      "textTracks" to engine.currentTracks.groups.any { it.type == C.TRACK_TYPE_TEXT },
      "position" to (engine.currentPosition.coerceAtLeast(0) / 1000).toInt(),
      "duration" to (engine.duration.coerceAtLeast(0) / 1000).toInt(),
      "ended" to (engine.playbackState == Player.STATE_ENDED)
    ))
  }

  private fun applyCommand() {
    val engine = player ?: return
    if (!tvControlsEnabled || command == appliedCommand || !command.matches(Regex("^(back|forward|restart|audio|subtitles):[0-9]{1,10}$"))) return
    appliedCommand = command
    when (command.substringBefore(':')) {
      "back" -> if (engine.isCurrentMediaItemSeekable) engine.seekTo((engine.currentPosition - 10_000).coerceAtLeast(0))
      "forward" -> if (engine.isCurrentMediaItemSeekable && engine.duration > 0) engine.seekTo((engine.currentPosition + 10_000).coerceAtMost(engine.duration))
      "restart" -> if (engine.isCurrentMediaItemSeekable) engine.seekTo(0)
      "audio" -> selectTrack(engine, C.TRACK_TYPE_AUDIO, "Audio")
      "subtitles" -> selectTrack(engine, C.TRACK_TYPE_TEXT, "Subtitles")
    }
    report()
  }

  private fun selectTrack(engine: ExoPlayer, type: Int, title: String) {
    val activity = appContext.currentActivity ?: return
    if (trackDialog != null || engine.currentTracks.groups.none { it.type == type }) return
    try {
      val dialog = TrackSelectionDialogBuilder(activity, title, engine, type)
        .setShowDisableOption(type == C.TRACK_TYPE_TEXT)
        .setAllowAdaptiveSelections(false)
        .setAllowMultipleOverrides(false)
        .build()
      trackDialog = dialog
      dialog.setOnDismissListener { if (trackDialog === dialog) trackDialog = null }
      dialog.show()
    } catch (_: RuntimeException) {
      trackDialog = null
      // A system dialog failure must not stop a valid video session.
    }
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
    firstFrame = false
    preparedSource = null
    trackDialog?.dismiss()
    fullscreen?.dismiss()
    surface.player = null
    engine?.release()
    http?.connectionPool?.evictAll()
    http = null
  }
}
