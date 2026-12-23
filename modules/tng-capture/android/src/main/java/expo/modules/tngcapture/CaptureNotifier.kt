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
  private const val UNCLEAR_ID = 7102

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

  private fun createChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    manager(context).createNotificationChannel(NotificationChannel(CHANNEL, "Captured payments",
      NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = "One alert for each payment the app captures, so you can review it."
      lockscreenVisibility = Notification.VISIBILITY_PRIVATE
    })
  }

  // Returns whether the notification was posted.
  fun post(context: Context, id: String, source: String, type: String, amountSen: Long, merchant: String?): Boolean {
    try {
      val manager = manager(context)
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !enabled(context)) return false
      createChannel(context)
      val title = describe(amountSen, merchant)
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

  fun describe(amountSen: Long, merchant: String?): String {
    val amount = "RM%d.%02d".format(amountSen / 100, amountSen % 100)
    return if (merchant.isNullOrBlank()) amount else "$amount · ${merchant.take(60)}"
  }

  // A screenshot of a payment whose amount could not be told: tapping opens an empty record to fill in.
  fun postUnclear(context: Context) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !enabled(context)) return
      createChannel(context)
      manager(context).notify(UNCLEAR_ID, builder(context).setGroup(null)
        .setContentTitle("Could not read that ShopeePay screenshot")
        .setContentText("Tap to add the payment yourself")
        .setContentIntent(openApp(context, "add"))
        .build())
    } catch (error: Exception) {
      Log.w("TngCapture", "Could not post unread-screenshot notification", error)
    }
  }

  private fun openInbox(context: Context, id: String?) = openApp(context, if (id == null) "capture" else "capture/$id")

  fun appIntent(context: Context, path: String): Intent {
    val intent = listOf("mybudgetapp-test", "mybudgetapp").map { scheme ->
      Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://$path")).setPackage(context.packageName)
    }.firstOrNull { context.packageManager.queryIntentActivities(it, 0).isNotEmpty() }
      ?: requireNotNull(context.packageManager.getLaunchIntentForPackage(context.packageName))
    return intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
  }

  private fun openApp(context: Context, path: String) = PendingIntent.getActivity(context, path.hashCode(),
    appIntent(context, path), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
}
