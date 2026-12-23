package expo.modules.tngcapture

import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.service.notification.NotificationListenerService
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

class TngCaptureModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("TngCapture")

    AsyncFunction("status") {
      val context = context
      val component = ComponentName(context, TngNotificationListener::class.java)
      val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        context.getSystemService(NotificationManager::class.java)
          .isNotificationListenerAccessGranted(component)
      } else {
        Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners")
          ?.split(':')?.any { ComponentName.unflattenFromString(it) == component } == true
      }
      mapOf(
        "granted" to granted,
        "connected" to TngNotificationListener.connected,
        "batteryUnrestricted" to context.getSystemService(PowerManager::class.java)
          .isIgnoringBatteryOptimizations(context.packageName),
        // Xiaomi, Redmi and POCO block apps from starting in the background unless Autostart is on,
        // which stops Android from delivering notifications to the listener.
        "needsAutostart" to (Build.MANUFACTURER.lowercase() in setOf("xiaomi", "redmi", "poco")),
        "canReplay" to canReplay(context),
        "aiEnabled" to CaptureQueue.aiEnabled(context),
        "aiQueued" to CaptureQueue.aiPendingCount(context),
        "aiError" to CaptureQueue.aiError(context),
        "backgroundAi" to AiKeyStore.has(context),
        "notificationsEnabled" to CaptureNotifier.enabled(context),
        "sources" to CaptureQueue.statuses(context),
        "screenshots" to CaptureQueue.screenshotStatus(context)
      )
    }
    // Forces Android to bind the listener again when access is granted but no alerts arrive.
    AsyncFunction("reconnect") {
      val context = context
      val component = ComponentName(context, TngNotificationListener::class.java)
      val packages = context.packageManager
      packages.setComponentEnabledSetting(component,
        PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
      packages.setComponentEnabledSetting(component,
        PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
      NotificationListenerService.requestRebind(component)
    }
    AsyncFunction("openBatterySettings") {
      context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    AsyncFunction("openAutostartSettings") {
      val context = context
      val autostart = Intent().setComponent(ComponentName("com.miui.securitycenter",
        "com.miui.permcenter.autostart.AutoStartManagementActivity")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(autostart)
      } catch (_: ActivityNotFoundException) {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: SecurityException) {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }
    AsyncFunction("openNotificationSettings") {
      val context = context
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    AsyncFunction("clearCaptureNotification") { id: String -> CaptureNotifier.clear(context, id) }
    AsyncFunction("clearCaptureNotifications") { CaptureNotifier.clearAll(context) }
    AsyncFunction("openAppInfo") {
      context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    AsyncFunction("setEnabled") { source: String, enabled: Boolean ->
      CaptureQueue.setEnabled(context, source, enabled)
    }
    AsyncFunction("setScreenshotsEnabled") { enabled: Boolean ->
      CaptureQueue.setScreenshotsEnabled(context, enabled)
      ScreenshotCapture.schedule(context)
    }
    // Reads screenshots Android has not reported yet, and waits for the next one.
    AsyncFunction("scanScreenshots") {
      ScreenshotCapture.schedule(context)
      ScreenshotCapture.scan(context)
    }
    AsyncFunction("openSettings") {
      context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    AsyncFunction("setAiEnabled") { enabled: Boolean -> CaptureQueue.setAiEnabled(context, enabled) }
    AsyncFunction("aiPending") { CaptureQueue.aiPending(context) }
    // The background reader's copy of the ILMU key: the key in Direct mode, null to delete it.
    AsyncFunction("setBackgroundAi") { apiKey: String? ->
      val context = context
      if (apiKey.isNullOrEmpty()) {
        // Stop the retry job first, then delete the key, and fail loudly if the copy is still there,
        // so the app can tell you instead of alerts quietly going on to ILMU.
        AiBackground.cancel(context)
        AiKeyStore.save(context, null)
        if (AiKeyStore.has(context)) throw IllegalStateException("Could not delete the background AI key")
      } else {
        AiKeyStore.save(context, apiKey)
        if (CaptureQueue.aiPendingCount(context) > 0) AiBackground.kick(context)
      }
    }
    // Runs the background reader now (the app is open) and reports why it stopped, if it did.
    AsyncFunction("classifyPending") {
      val context = context
      val retry = AiBackground.runOnce(context)
      if (retry) AiBackground.schedule(context)
      mapOf("error" to CaptureQueue.aiError(context), "queued" to CaptureQueue.aiPendingCount(context))
    }
    AsyncFunction("aiUsage") { CaptureQueue.aiUsage(context) }
    AsyncFunction("consumeAiQuota") { limit: Int -> CaptureQueue.consumeAiQuota(context, limit) }
    AsyncFunction("resolveAi") { id: String, evidence: String, type: String, amountSen: Int ->
      CaptureQueue.resolveAi(context, id, evidence, type, amountSen)
    }
    AsyncFunction("readQueue") {
      CaptureQueue.read(context)
    }
    AsyncFunction("acknowledge") { ids: List<String> ->
      CaptureQueue.acknowledge(context, ids)
    }
    AsyncFunction("replaySamples") {
      val context = context
      check(canReplay(context))
      val batch = UUID.randomUUID().toString()
      val now = System.currentTimeMillis()
      CaptureQueue.ingest(context, CaptureQueue.TNG_PACKAGE, "$batch-1", now,
        "Test purchase complete", "Paid RM8.00 to Demo Cafe", synthetic = true)
      CaptureQueue.ingest(context, CaptureQueue.TNG_PACKAGE, "$batch-1", now,
        "Test purchase complete", "Paid RM8.00 to Demo Cafe", synthetic = true)
      CaptureQueue.ingest(context, CaptureQueue.TNG_PACKAGE, "$batch-2", now,
        "Test purchase complete", "Paid RM8.00 to Demo Cafe", synthetic = true)
      CaptureQueue.ingest(context, CaptureQueue.TNG_PACKAGE, "$batch-3", now,
        "Reload complete", "Reloaded RM50.00", synthetic = true)
      CaptureQueue.ingest(context, CaptureQueue.TNG_PACKAGE, "$batch-4", now,
        "Approval pending", "Approve RM8.00 payment", synthetic = true)
      CaptureQueue.ingest(context, "example.unrelated", "$batch-5", now,
        "Test purchase complete", "Paid RM8.00 to Demo Cafe", synthetic = true)
      CaptureQueue.ingest(context, CaptureQueue.TNG_PACKAGE, "$batch-6", now - 1000,
        "Test purchase complete", "Paid RM12.40 to Demo Bookshop", synthetic = true)
    }
  }

  private fun canReplay(context: Context) =
    context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
}
