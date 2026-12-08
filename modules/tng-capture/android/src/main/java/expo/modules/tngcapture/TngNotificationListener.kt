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
      val postedAt = activeTimes.getOrPut(event.key) {
        event.notification.`when`.takeIf { it > 0 } ?: event.postTime
      }
      CaptureQueue.markSeen(this, event.packageName, event.postTime)
      val extras = event.notification.extras
      CaptureQueue.ingest(
        this, event.packageName, "${event.key}:$postedAt", postedAt,
        extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty(),
        extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty(),
        fallbackBody = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
      )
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
