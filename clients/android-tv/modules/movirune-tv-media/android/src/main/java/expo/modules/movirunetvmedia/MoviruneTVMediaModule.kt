// SPDX-License-Identifier: GPL-3.0-or-later
package expo.modules.movirunetvmedia

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class MoviruneTVMediaModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MoviruneTVMedia")
    Function("isAvailable") { true }
    View(AuthorizedTVVideo::class) {
      Events("onPlayback")
      Prop("source") { view: AuthorizedTVVideo, value: String -> view.source = value }
      Prop("origin") { view: AuthorizedTVVideo, value: String -> view.origin = value }
      Prop("resumeAt") { view: AuthorizedTVVideo, value: Int -> view.resumeAt = value }
      Prop("paused") { view: AuthorizedTVVideo, value: Boolean -> view.paused = value }
      Prop("command") { view: AuthorizedTVVideo, value: String -> view.command = value }
      OnViewDidUpdateProps { view -> view.applyProps() }
      OnViewDestroys { view -> view.release() }
    }
  }
}
