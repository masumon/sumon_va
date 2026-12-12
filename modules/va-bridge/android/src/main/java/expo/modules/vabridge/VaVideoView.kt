package expo.modules.vabridge

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.widget.VideoView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

/**
 * চ্যাটের ভেতরেই ভিডিও চালানোর ছোট native view (Android-এর নিজের VideoView) —
 * নতুন কোনো library নয়। JS শুধু ফাইলের ঠিকানা (uri) আর চালু/থামা (playing) পাঠায়;
 * চালানো না গেলে onVideoError, শেষ হলে onVideoEnd জানিয়ে দেয়, যাতে পর্দা
 * কখনো ভুয়া "চলছে" না দেখায়। পর্দা থেকে সরে গেলে নিজে থেমে যায়।
 */
@SuppressLint("ViewConstructor")
class VaVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val videoView = VideoView(context)
  private var currentUri: String? = null
  private var wantPlaying = false
  private var prepared = false

  val onVideoError by EventDispatcher<Map<String, Any>>()
  val onVideoEnd by EventDispatcher<Map<String, Any>>()

  init {
    addView(videoView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    videoView.setOnPreparedListener {
      prepared = true
      if (wantPlaying) videoView.start()
    }
    videoView.setOnCompletionListener {
      wantPlaying = false
      onVideoEnd(mapOf("ended" to true))
    }
    videoView.setOnErrorListener { _, what, extra ->
      wantPlaying = false
      prepared = false
      onVideoError(mapOf("what" to what, "extra" to extra))
      true
    }
  }

  fun setUri(uri: String?) {
    val next = uri?.trim()?.takeIf { it.isNotEmpty() }
    if (next == currentUri) return
    currentUri = next
    prepared = false
    try {
      if (next == null) {
        videoView.stopPlayback()
      } else {
        videoView.setVideoURI(Uri.parse(next))
        // প্রথম ছবিটা দেখানোর জন্য এক মুহূর্ত এগিয়ে রাখা — চালু না করলে শব্দ হবে না।
        videoView.seekTo(1)
      }
    } catch (_: Exception) {
      onVideoError(mapOf("what" to -1, "extra" to 0))
    }
  }

  fun setPlaying(playing: Boolean) {
    wantPlaying = playing
    try {
      if (playing) {
        if (prepared || currentUri != null) videoView.start()
      } else if (videoView.isPlaying) {
        videoView.pause()
      }
    } catch (_: Exception) {
      onVideoError(mapOf("what" to -1, "extra" to 0))
    }
  }

  fun release() {
    wantPlaying = false
    try {
      videoView.stopPlayback()
    } catch (_: Exception) {
      // ইতিমধ্যে থেমে আছে — আর কিছু করার নেই।
    }
  }

  override fun onDetachedFromWindow() {
    release()
    super.onDetachedFromWindow()
  }
}
