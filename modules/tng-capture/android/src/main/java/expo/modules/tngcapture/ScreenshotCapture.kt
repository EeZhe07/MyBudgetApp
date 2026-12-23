package expo.modules.tngcapture

import android.Manifest
import android.app.Activity
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Log
import android.widget.Toast
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

// ShopeePay shows no notification after paying a shop's QR, so the payment is read from a screenshot of
// the page it shows instead. Pictures are read on the phone and never sent anywhere.
internal object ScreenshotCapture {
  private const val TAG = "TngCapture"
  // Above the small ids WorkManager hands out, and next to AiBackground's.
  private const val JOB_ID = 1296171010
  private const val DAY = 86_400_000L
  // Large enough for a phone's full screen, small enough for memory when someone shares a long picture.
  private const val MAX_PIXELS = 12_000_000L
  private const val MAX_BYTES = 30_000_000

  // "all", "some" (Android 14 and later: only pictures chosen one by one, which never includes a new
  // screenshot) or "none".
  fun access(context: Context): String {
    fun granted(permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
    return when {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ->
        if (granted(Manifest.permission.READ_EXTERNAL_STORAGE)) "all" else "none"
      granted(Manifest.permission.READ_MEDIA_IMAGES) -> "all"
      Build.VERSION.SDK_INT >= 34 && granted("android.permission.READ_MEDIA_VISUAL_USER_SELECTED") -> "some"
      else -> "none"
    }
  }

  // Android starts this job when a picture is added, even with the app closed. It runs once, so every
  // run asks for the next one. Android forgets it at a restart or an update: see ScreenshotRestartReceiver.
  fun schedule(context: Context) {
    val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
    if (!CaptureQueue.screenshotsEnabled(context) || access(context) != "all") {
      scheduler.cancel(JOB_ID)
      return
    }
    scheduler.schedule(JobInfo.Builder(JOB_ID, ComponentName(context, ScreenshotJobService::class.java))
      .addTriggerContentUri(JobInfo.TriggerContentUri(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        JobInfo.TriggerContentUri.FLAG_NOTIFY_FOR_DESCENDANTS))
      .setTriggerContentUpdateDelay(1_000)
      .setTriggerContentMaxDelay(5_000)
      .build())
  }

  // Reads every new ShopeePay screenshot once. Other pictures are passed over by name, without opening them.
  @Synchronized
  fun scan(context: Context) {
    if (!CaptureQueue.screenshotsEnabled(context) || access(context) != "all") return
    val since = maxOf(CaptureQueue.screenshotsSince(context), System.currentTimeMillis() - 7 * DAY)
    val found = mutableListOf<Pair<Long, Long>>()
    context.contentResolver.query(
      MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
      arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME, MediaStore.Images.Media.DATE_ADDED),
      "${MediaStore.Images.Media.DATE_ADDED} >= ? AND ${MediaStore.Images.Media.DISPLAY_NAME} LIKE ?",
      arrayOf((since / 1000).toString(), "%shopee%"), "${MediaStore.Images.Media.DATE_ADDED} ASC"
    )?.use { rows ->
      while (rows.moveToNext()) {
        if (ScreenshotNames.isShopeePay(rows.getString(1).orEmpty())) found += rows.getLong(0) to rows.getLong(2) * 1000
      }
    }
    for ((id, takenAt) in found) {
      if (CaptureQueue.screenshotRead(context, id)) continue
      val picture = try {
        load(context, ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id))
      } catch (error: IOException) {
        Log.w(TAG, "Could not open a screenshot", error)
        continue // Deleted, or not readable yet: the next run tries again.
      }
      val receipt = try {
        read(picture)
      } catch (error: Exception) {
        Log.w(TAG, "Could not read a screenshot", error)
        continue // The text reader failed on this one: try it again next time, after the others.
      }
      CaptureQueue.addReceipt(context, receipt, picture.hash, takenAt, screenshotId = id)
    }
  }

  // For a picture shared to the app: Receipt.PAYMENT means it is now in the queue.
  fun share(context: Context, uri: Uri): Receipt {
    val picture = load(context, uri)
    val receipt = read(picture)
    CaptureQueue.addReceipt(context, receipt, picture.hash, System.currentTimeMillis())
    return receipt
  }

  private class Picture(val bitmap: Bitmap?, val hash: String)

  private fun load(context: Context, uri: Uri): Picture {
    val bytes = context.contentResolver.openInputStream(uri)?.use { input ->
      val buffer = java.io.ByteArrayOutputStream()
      val chunk = ByteArray(65_536)
      while (true) {
        val count = input.read(chunk)
        if (count < 0) break
        buffer.write(chunk, 0, count)
        if (buffer.size() > MAX_BYTES) throw IOException("Picture is too large")
      }
      buffer.toByteArray()
    } ?: throw IOException("Picture could not be opened")
    val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
    val options = BitmapFactory.Options()
    while (size.outWidth.toLong() * size.outHeight / (options.inSampleSize.coerceAtLeast(1).toLong().let { it * it }) > MAX_PIXELS) {
      options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
    }
    val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }
    return Picture(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options), hash)
  }

  private fun read(picture: Picture): Receipt {
    val bitmap = picture.bitmap ?: return Receipt(Receipt.NONE)
    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
      val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 30, TimeUnit.SECONDS)
      return ReceiptParser.read(text.textBlocks.flatMap { it.lines }.mapNotNull { line ->
        line.boundingBox?.let { ReceiptLine(line.text, it.left, it.top, it.right, it.bottom) }
      })
    } finally {
      recognizer.close()
      bitmap.recycle()
    }
  }
}

class ScreenshotJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    thread(name = "mybudget-screenshots") {
      try {
        ScreenshotCapture.scan(applicationContext)
      } catch (error: Exception) {
        // Tried again at the next picture, or when the app opens.
        Log.w("TngCapture", "Could not look for screenshots", error)
      }
      // Asking for the next run before finishing this one keeps pictures added meanwhile.
      try {
        ScreenshotCapture.schedule(applicationContext)
      } finally {
        jobFinished(params, false)
      }
    }
    return true
  }

  override fun onStopJob(params: JobParameters) = false
}

// Waits for screenshots again after the phone restarts or the app is updated, also without notification access.
class ScreenshotRestartReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    try {
      ScreenshotCapture.schedule(context)
    } catch (error: Exception) {
      Log.w("TngCapture", "Could not wait for screenshots after a restart", error)
    }
  }
}

// "ShopeePay receipt" in Android's share sheet. Works on every phone and without access to photos.
class ReceiptShareActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    @Suppress("DEPRECATION")
    val uri = if (intent.action == Intent.ACTION_SEND) intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM) else null
    if (uri?.scheme != "content") {
      finish()
      return
    }
    // The picture may only be read while this activity is open.
    thread(name = "mybudget-share") {
      val receipt = try {
        ScreenshotCapture.share(applicationContext, uri)
      } catch (error: Exception) {
        Log.w("TngCapture", "Could not read a shared picture", error)
        null
      }
      runOnUiThread {
        val paid = receipt?.status == Receipt.PAYMENT
        Toast.makeText(applicationContext, if (paid) "Read " + CaptureNotifier.describe(receipt!!.amountSen, receipt.merchant) + ". Check your Payment inbox."
          else "Could not read a ShopeePay payment in this picture. Add it here instead.", Toast.LENGTH_LONG).show()
        if (!paid) startActivity(CaptureNotifier.appIntent(this, "add"))
        finish()
      }
    }
  }
}
