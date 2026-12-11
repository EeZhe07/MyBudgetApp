package expo.modules.tngcapture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log

// Posts one notification per captured payment, so it can be reviewed with one tap.
// The amount and merchant are hidden on the lock screen.
internal object CaptureNotifier {
  private const val CHANNEL = "captured-payments"
  private const val GROUP = "captured-payments"
  private const val ID = 7101
  private const val SUMMARY_ID = 7100

  private val sourceNames = mapOf(
    "tng" to "TNG eWallet", "bsn" to "BSN", "hlb" to "Hong Leong",
    "shopeepay" to "ShopeePay", "ifast" to "iFAST"
  )
  private val kinds = mapOf(
    "expense" to "payment", "income" to "money received",
    "transfer" to "transfer", "incoming_transfer" to "money received"
  )

  private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

  // Off when the app's notifications are off or only the captured-payments channel is turned off.
  // The channel does not exist until the first payment is posted, which counts as on.
  fun enabled(context: Context): Boolean {
    val manager = manager(context)
    if (!manager.areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    return manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
  }

  // Returns whether the notification was posted.
  fun post(context: Context, id: String, source: String, type: String, amountSen: Long, merchant: String?): Boolean {
    try {
      val manager = manager(context)
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !enabled(context)) return false
      manager.createNotificationChannel(NotificationChannel(CHANNEL, "Captured payments",
        NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "One alert for each payment the app captures, so you can review it."
        lockscreenVisibility = Notification.VISIBILITY_PRIVATE
      })
      val amount = "RM%d.%02d".format(amountSen / 100, amountSen % 100)
      val title = if (merchant.isNullOrBlank()) amount else "$amount · ${merchant.take(60)}"
      val text = "${sourceNames[source] ?: "Payment app"} ${kinds[type] ?: "payment"} — tap to review"
      val hidden = builder(context).setContentTitle("New payment to review").build()
      val notification = builder(context)
        .setContentTitle(title)
        .setContentText(text)
        .setWhen(System.currentTimeMillis())
        .setShowWhen(true)
        .setPublicVersion(hidden)
        .setContentIntent(openInbox(context, id))
        .build()
      manager.notify(id, ID, notification)
      updateSummary(context)
      return true
    } catch (error: Exception) {
      Log.w("TngCapture", "Could not post captured-payment notification", error)
      return false
    }
  }

  fun clear(context: Context, id: String) {
    manager(context).cancel(id, ID)
    updateSummary(context, removed = id)
  }

  fun clearAll(context: Context) {
    val manager = manager(context)
    manager.activeNotifications.filter { it.id == ID || it.id == SUMMARY_ID }
      .forEach { manager.cancel(it.tag, it.id) }
  }

  private fun builder(context: Context) = Notification.Builder(context, CHANNEL)
    .setSmallIcon(R.drawable.tng_capture_notification)
    .setColor(0xFF22594F.toInt())
    .setCategory(Notification.CATEGORY_REMINDER)
    .setGroup(GROUP)
    .setAutoCancel(true)
    .setOnlyAlertOnce(true)

  // With two or more waiting, Android bundles them under one "N payments to review" summary.
  // Removing a summary also removes every notification in its group, so it stays until the
  // last payment is reviewed, and tapping it opens the inbox without clearing the others.
  private fun updateSummary(context: Context, removed: String? = null) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = manager(context)
    val active = manager.activeNotifications
    val count = active.count { it.id == ID && it.tag != null && it.tag != removed }
    val shown = active.any { it.id == SUMMARY_ID }
    if (count == 0) {
      manager.cancel(SUMMARY_ID)
      return
    }
    if (count < 2 && !shown) return
    val text = if (count == 1) "1 payment to review" else "$count payments to review"
    manager.notify(SUMMARY_ID, builder(context)
      .setContentTitle(text)
      .setGroupSummary(true)
      .setAutoCancel(false)
      .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
      .setPublicVersion(builder(context).setContentTitle(text).build())
      .setContentIntent(openInbox(context, null))
      .build())
  }

  private fun openInbox(context: Context, id: String?): PendingIntent {
    val path = if (id == null) "capture" else "capture/$id"
    val intent = listOf("mybudgetapp-test", "mybudgetapp").map { scheme ->
      Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://$path")).setPackage(context.packageName)
    }.firstOrNull { context.packageManager.queryIntentActivities(it, 0).isNotEmpty() }
      ?: requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(context, path.hashCode(), intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}
