// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetvmedia

import android.content.Context
import androidx.media3.common.AudioAttributes
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ProgressiveMediaSource
import androidx.media3.ui.PlayerView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import okhttp3.Authenticator
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import java.io.IOException
import java.net.Inet4Address
import java.net.Proxy
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

/**
 * Exact operator-owned progressive MP4 only. No proxy, credentials, cookies,
 * redirects, nested manifests or arbitrary destinations. OkHttp's DNS
 * callback supplies the checked concrete IPv4 addresses to its socket layer;
 * a different/private DNS result is checked again before any new connection.
 * IPv6-only origins are intentionally not supported by this preview.
 */
internal object AuthorizedMediaPolicy {
  private val host = Regex("(?i)^([a-z0-9][a-z0-9-]{0,62}\\.)+[a-z]{2,24}$")

  fun validate(raw: String, origin: String): HttpUrl {
    val target = raw.toHttpUrlOrNull() ?: throw IOException("invalid_media")
    val expected = origin.toHttpUrlOrNull() ?: throw IOException("invalid_origin")
    if (raw.length > 4096 || raw.any { it.isWhitespace() || it == '\\' } ||
        target.scheme != "https" || expected.scheme != "https" ||
        !host.matches(target.host) || target.host != expected.host ||
        target.host.endsWith(".local") || target.host.endsWith(".internal") || target.host.endsWith(".localhost") ||
        target.port != 443 || expected.port != 443 || origin != "https://" + expected.host ||
        target.username.isNotEmpty() || target.password.isNotEmpty() ||
        target.query != null || target.fragment != null || !target.encodedPath.endsWith(".mp4", ignoreCase = true)) {
      throw IOException("invalid_media")
    }
    return target
  }

  fun publicIPv4(address: Inet4Address): Boolean {
    val b = address.address.map { it.toInt() and 255 }
    val a = b[0]; val n = b[1]; val third = b[2]
    return !(a == 0 || a == 10 || a == 127 || a >= 224 ||
      (a == 100 && n in 64..127) || (a == 169 && n == 254) ||
      (a == 172 && n in 16..31) || (a == 192 && n == 168) ||
      (a == 192 && n == 0 && third in 0..2) ||
      (a == 192 && n == 88 && third == 99) ||
      (a == 198 && n in 18..19) || (a == 198 && n == 51 && third == 100) ||
      (a == 203 && n == 0 && third == 113))
  }

  fun client(target: HttpUrl): OkHttpClient = OkHttpClient.Builder()
    .proxy(Proxy.NO_PROXY)
    .cookieJar(CookieJar.NO_COOKIES)
    .authenticator(Authenticator.NONE)
    .proxyAuthenticator(Authenticator.NONE)
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .connectTimeout(12, TimeUnit.SECONDS)
    .readTimeout(25, TimeUnit.SECONDS)
    .dns(object : Dns {
      override fun lookup(hostname: String): List<java.net.InetAddress> {
      if (hostname != target.host) throw UnknownHostException("invalid_media_host")
      val addresses = Dns.SYSTEM.lookup(hostname).filterIsInstance<Inet4Address>()
      if (addresses.isEmpty() || addresses.any { !publicIPv4(it) }) throw UnknownHostException("unapproved_media_address")
        return addresses
      }
    })
    .addInterceptor { chain ->
      val request = chain.request()
      if (request.url != target || request.method != "GET" ||
          request.header("Authorization") != null || request.header("Cookie") != null ||
          request.header("Proxy-Authorization") != null) throw IOException("unapproved_media_request")
      val response = chain.proceed(request)
      if (response.code !in listOf(200, 206)) {
        response.close()
        throw IOException("unapproved_media_response")
      }
      val type = response.header("Content-Type")?.substringBefore(';')?.trim()?.lowercase()
      if (type != "video/mp4" && type != "application/octet-stream") {
        response.close()
        throw IOException("unsupported_media_type")
      }
      response
    }.build()
}

@androidx.annotation.OptIn(UnstableApi::class)
class AuthorizedTVVideo(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onPlayback by EventDispatcher()
  private val surface = PlayerView(context)
  private var player: ExoPlayer? = null
  private var client: OkHttpClient? = null
  private var currentKey: String? = null
  private var appliedCommand = ""
  private var firstFrame = false
  var source = ""
  var origin = ""
  var resumeAt = 0
  var paused = false
  var command = ""

  init {
    surface.useController = false
    surface.isFocusable = false
    surface.isFocusableInTouchMode = false
    addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  fun applyProps() {
    if (source.isEmpty() || origin.isEmpty()) { release(); return }
    val key = origin + "\n" + source
    if (key != currentKey) {
      release()
      currentKey = key
      firstFrame = false
      try {
        val approved = AuthorizedMediaPolicy.validate(source, origin)
        val http = AuthorizedMediaPolicy.client(approved)
        client = http
        val engine = ExoPlayer.Builder(context)
          .setAudioAttributes(AudioAttributes.DEFAULT, true)
          .setHandleAudioBecomingNoisy(true)
          .build()
        player = engine
        surface.player = engine
        engine.addListener(object : Player.Listener {
          override fun onPlaybackStateChanged(playbackState: Int) = report()
          override fun onRenderedFirstFrame() { if (player === engine) { firstFrame = true; report() } }
          override fun onIsPlayingChanged(isPlaying: Boolean) {
            surface.keepScreenOn = isPlaying
            report()
          }
          override fun onPlayerError(error: PlaybackException) {
            // Never emit exception messages or original URLs.
            val code = error.errorCodeName
            val reason = when {
              code.contains("DECOD") || code.contains("FORMAT_UNSUPPORTED") -> "decoder"
              code.contains("PARSING") || code.contains("CONTENT_TYPE") -> "format"
              else -> "network"
            }
            onPlayback(mapOf("status" to "error", "reason" to reason))
          }
        })
        val item = MediaItem.Builder().setUri(approved.toString()).setMimeType(MimeTypes.VIDEO_MP4).build()
        engine.setMediaSource(ProgressiveMediaSource.Factory(OkHttpDataSource.Factory(http)).createMediaSource(item),
          resumeAt.coerceAtLeast(0).toLong() * 1000)
        engine.playWhenReady = !paused
        engine.prepare()
        post(tick)
      } catch (_: Exception) {
        release()
        currentKey = key
        onPlayback(mapOf("status" to "error", "reason" to "policy"))
      }
    }
    val engine = player ?: return
    if (paused && engine.playWhenReady) engine.pause()
    if (!paused && !engine.playWhenReady) engine.play()
    if (command != appliedCommand) {
      appliedCommand = command
      if (engine.playbackState == Player.STATE_READY || engine.playbackState == Player.STATE_ENDED) {
        val durationMs = engine.duration
        val positionMs = engine.currentPosition
        when (command.substringBefore(':')) {
          "back" -> engine.seekTo((positionMs - 10_000).coerceAtLeast(0))
          "forward" -> if (durationMs > 0) engine.seekTo((positionMs + 10_000).coerceAtMost(durationMs))
          "restart" -> engine.seekTo(0)
          "mute" -> engine.volume = 0f
          "unmute" -> engine.volume = 1f
        }
      }
    }
  }

  private fun report() {
    val engine = player ?: return
    if (engine.playerError != null) return
    val status = when (engine.playbackState) {
      Player.STATE_READY -> "ready"
      Player.STATE_ENDED -> "ended"
      else -> "loading"
    }
    onPlayback(mapOf("status" to status,
      "position" to (engine.currentPosition.coerceAtLeast(0) / 1000.0),
      "duration" to (engine.duration.coerceAtLeast(0) / 1000.0),
      "buffered" to (engine.bufferedPosition.coerceAtLeast(0) / 1000.0),
      "firstFrame" to firstFrame,
      "seekable" to engine.isCurrentMediaItemSeekable,
      "playing" to engine.isPlaying))
  }
  private val tick = object : Runnable {
    override fun run() {
      if (player == null) return
      report()
      postDelayed(this, 1000)
    }
  }
  fun release() {
    removeCallbacks(tick)
    val engine = player
    player = null
    surface.keepScreenOn = false
    surface.player = null
    engine?.release()
    client?.dispatcher?.cancelAll()
    client?.connectionPool?.evictAll()
    client = null
    currentKey = null
  }
}
