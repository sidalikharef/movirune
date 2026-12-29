// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

/** Pure JVM policy. The JS boundary and native view both accept only a minted
 * loopback capability. Adaptive child requests stay inside its exact root;
 * progressive and peer requests may read only the originally minted path. */
internal data class PlayerCapability(
  val url: String,
  val port: Int,
  val root: String,
  val path: List<String>,
  val adaptive: Boolean
) {
  fun allowsRequest(scheme: String, host: String, port: Int, username: String,
    password: String, pathSegments: List<String>): Boolean {
    if (scheme != "http" || host != "127.0.0.1" || this.port != port ||
      username.isNotEmpty() || password.isNotEmpty()) return false
    return if (adaptive) pathSegments.size >= 2 && pathSegments.first() == root &&
      pathSegments.drop(1).all { it.isNotEmpty() && it != "." && it != ".." }
    else pathSegments == path
  }

  companion object {
    private val address = Regex("""http://127\.0\.0\.1:([1-9]\d{0,4})/([a-f0-9]{64}|[a-f0-9]{32}/(?:master\.(?:m3u8|mpd)|video\.(?:mp4|mkv|webm)))""")
    fun parse(value: String): PlayerCapability? {
      val m = address.matchEntire(value) ?: return null
      val port = m.groupValues[1].toIntOrNull() ?: return null
      if (port !in 1..65535) return null
      val path = m.groupValues[2].split("/")
      return PlayerCapability(value, port, path.first(), path,
        path.last() == "master.m3u8" || path.last() == "master.mpd")
    }
  }
}

/** One owner, with publish and cancellation ordered under the same monitor.
 * A late native return must never become current after stop or replacement. */
internal class PlaybackGeneration {
  private var generation = 0L
  private var current: String? = null
  private var closed = false

  @Synchronized fun begin(): Long? {
    if (closed) return null
    current = null
    return ++generation
  }
  @Synchronized fun isCurrent(ticket: Long): Boolean = !closed && generation == ticket
  @Synchronized fun publish(ticket: Long, value: String): Boolean {
    if (!isCurrent(ticket) || PlayerCapability.parse(value) == null) return false
    current = value
    return true
  }
  @Synchronized fun accepts(value: String): Boolean = !closed && current == value
  @Synchronized fun invalidate() {
    current = null
    generation++
  }
  @Synchronized fun close() {
    closed = true
    invalidate()
  }
}

/** Preserve native play/pause intent across a temporary JS save pause and view
 * detachment. A new source starts playing unless the caller requested pause. */
internal class PlaybackIntent {
  var paused: Boolean = false
    private set
  private var wantsPlay = true
  val playWhenReady: Boolean get() = !paused && wantsPlay

  fun newSource() { wantsPlay = true }
  fun changePaused(value: Boolean, currentPlayingIntent: Boolean?) {
    if (paused == value) return
    if (value && currentPlayingIntent != null) wantsPlay = currentPlayingIntent
    paused = value
  }
  fun detach(currentPlayingIntent: Boolean) {
    if (!paused) wantsPlay = currentPlayingIntent
  }
}
