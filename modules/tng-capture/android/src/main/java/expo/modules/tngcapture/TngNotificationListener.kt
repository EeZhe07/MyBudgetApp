package expo.modules.tngcapture

import android.app.Notification
import android.content.ComponentName
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONException
import java.io.IOException

class TngNotificationListener : NotificationListenerService() {
  companion object {
    // The listener runs in the app's process, so the module can read this directly.
    @Volatile
    var connected = false
      private set
  }

  private val activeTimes = mutableMapOf<String, Long>()

  override fun onListenerConnected() {
    super.onListenerConnected()
    connected = true
    // Android binds the listener after a restart or an update, which also ends the wait for screenshots.
    try {
      ScreenshotCapture.schedule(this)
    } catch (_: Exception) {
      // Opening the app asks again; alerts must keep arriving meanwhile.
    }
    activeNotifications?.forEach { onNotificationPosted(it) }
  }

  override fun onListenerDisconnected() {
    connected = false
    super.onListenerDisconnected()
    // Android can drop the binding after an app update or when memory is low; ask to be bound again.
    requestRebind(ComponentName(this, TngNotificationListener::class.java))
  }

  override fun onDestroy() {
    connected = false
    super.onDestroy()
  }

  override fun onNotificationPosted(event: StatusBarNotification) {
    if (!CaptureQueue.supports(event.packageName)) return
    try {
      if (!CaptureQueue.isEnabled(this, event.packageName)) return
      if (event.notification.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
      // Each alert carries its own time, even when the app reuses the slot of an earlier alert
      // (Touch 'n Go posts every transfer as notification 1 or 2). Only an alert without one falls
      // back to when its slot was first seen, so an update to that alert is not counted twice.
      val postedAt = event.notification.`when`.takeIf { it > 0 }
        ?: activeTimes.getOrPut(event.key) { event.postTime }
      CaptureQueue.markSeen(this, event.packageName, event.postTime)
      val extras = event.notification.extras
      CaptureQueue.ingest(
        this, event.packageName, "${event.key}:$postedAt", postedAt,
        extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty(),
        extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty(),
        fallbackBody = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
      )
      // An alert the parser could not read waits for the AI; in Direct mode it goes now, app closed or not.
      if (CaptureQueue.aiPendingCount(this) > 0) AiBackground.kick(this)
    } catch (_: IOException) {
      // Keep notification contents out of device logs even if storage is unavailable.
    } catch (_: JSONException) {
      // Settings surfaces a read error if the queue cannot be decoded.
    }
  }

  override fun onNotificationRemoved(event: StatusBarNotification) {
    activeTimes.remove(event.key)
  }
}
