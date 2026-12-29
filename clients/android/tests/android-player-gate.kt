// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetransport

import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Runs on a standard JVM; no Android SDK, real endpoint, player or peer needed. */
fun main() {
  var cases = 0
  fun expect(value: Boolean) { check(value) { "Android playback gate case ${cases + 1}" }; cases++ }
  val root = "a".repeat(32)
  val direct = "http://127.0.0.1:5432/" + "b".repeat(64)
  val peer = "http://127.0.0.1:5432/$root/video.mp4"
  val hls = "http://127.0.0.1:5432/$root/master.m3u8"
  val dash = "http://127.0.0.1:5432/$root/master.mpd"
  for (url in listOf(direct, peer, hls, dash,
    "http://127.0.0.1:1/$root/video.webm",
    "http://127.0.0.1:65535/$root/video.mkv")) {
    expect(PlayerCapability.parse(url) != null)
  }
  for (bad in listOf("https://127.0.0.1:5432/$root/video.mp4",
    "http://localhost:5432/$root/video.mp4",
    "http://127.0.0.1:65536/$root/video.mp4",
    "http://127.0.0.1:0/$root/video.mp4",
    "http://127.0.0.1:05432/$root/video.mp4",
    "http://user@127.0.0.1:5432/$root/video.mp4",
    "$peer?token=no", "$peer#fragment", "$peer/",
    "http://127.0.0.1:5432/$root/video.avi",
    "http://127.0.0.1:5432/$root/../video.mp4",
    "http://127.0.0.1:5432/${root.uppercase()}/video.mp4",
    "http://127.0.0.2:5432/$root/video.mp4", "$peer\n")) {
    expect(PlayerCapability.parse(bad) == null)
  }
  val p = checkNotNull(PlayerCapability.parse(peer))
  fun request(cap: PlayerCapability, path: List<String>, scheme: String = "http",
    host: String = "127.0.0.1", port: Int = 5432, username: String = "",
    password: String = "") = cap.allowsRequest(scheme,host,port,username,password,path)
  expect(request(p,listOf(root,"video.mp4")))
  expect(!request(p,listOf(root,"video.mkv")))
  expect(!request(p,listOf(root,"video.mp4","else")))
  expect(!request(p,listOf(root,"video.mp4"),scheme="https"))
  expect(!request(p,listOf(root,"video.mp4"),host="media.invalid"))
  expect(!request(p,listOf(root,"video.mp4"),port=5433))
  expect(!request(p,listOf(root,"video.mp4"),username="u"))
  expect(!request(p,listOf(root,"video.mp4"),password="p"))
  val ad = checkNotNull(PlayerCapability.parse(hls))
  expect(request(ad,listOf(root,"master.m3u8")))
  expect(request(ad,listOf(root,"c".repeat(32),"media.m4s")))
  expect(!request(ad,listOf("d".repeat(32),"media.m4s")))
  expect(!request(ad,listOf(root,"..","media.m4s")))
  expect(!request(ad,listOf(root)))
  expect(!request(ad,listOf(root,"","media.m4s")))
  expect(!request(ad,listOf(root,"media.m4s"),port=100))
  expect(!request(ad,listOf(root,"media.m4s"),host="media.invalid"))
  val directCap = checkNotNull(PlayerCapability.parse(direct))
  expect(request(directCap,listOf("b".repeat(64))))
  expect(!request(directCap,listOf("b".repeat(64),"child")))

  val gate = PlaybackGeneration()
  val first = checkNotNull(gate.begin())
  expect(gate.publish(first,peer))
  expect(gate.accepts(peer))
  val second = checkNotNull(gate.begin())
  expect(!gate.accepts(peer))
  expect(!gate.publish(first,peer))
  expect(!gate.publish(second,"https://media.invalid/disallowed"))
  expect(gate.publish(second,dash))
  expect(gate.accepts(dash) && !gate.accepts(peer))

  // Simulate JNI completing after Stop: use latches, not timing assumptions.
  val started = CountDownLatch(1)
  val stopped = CountDownLatch(1)
  val late = AtomicBoolean(true)
  val third = checkNotNull(gate.begin())
  val worker = thread {
    started.countDown()
    stopped.await()
    late.set(gate.publish(third,hls))
  }
  started.await()
  gate.invalidate()
  stopped.countDown()
  worker.join()
  expect(!late.get())
  expect(!gate.accepts(hls))
  val fourth = checkNotNull(gate.begin())
  expect(gate.publish(fourth,direct))
  gate.close()
  expect(!gate.accepts(direct))
  expect(!gate.publish(fourth,direct))
  expect(gate.begin() == null)

  // A user-paused player stays paused after a temporary save/UI pause.
  val intent = PlaybackIntent()
  expect(intent.playWhenReady)
  intent.changePaused(true,false)
  expect(!intent.playWhenReady)
  intent.changePaused(false,false)
  expect(!intent.playWhenReady)
  intent.newSource()
  expect(intent.playWhenReady)
  intent.changePaused(true,true)
  expect(!intent.playWhenReady)
  intent.changePaused(false,false)
  expect(intent.playWhenReady)
  intent.detach(false)
  expect(!intent.playWhenReady)
  intent.newSource()
  expect(intent.playWhenReady)
  intent.changePaused(true,null)
  intent.newSource()
  expect(!intent.playWhenReady)
  intent.detach(false)
  intent.changePaused(false,null)
  expect(intent.playWhenReady)
  println("$cases Android Kotlin capability, generation, cancellation and pause cases passed")
}
