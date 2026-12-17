package expo.modules.tngcapture

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.thread

// Sends alerts the app could not read to ILMU without the app being open, in Direct mode.
// It starts as soon as such an alert arrives; when ILMU cannot be reached, Android's job scheduler
// tries again once there is a network. Results go through CaptureQueue.resolveAi, so a payment
// becomes the usual "tap to review" notification.
internal object AiBackground {
  const val DAILY_LIMIT = 200
  // Far above the small ids WorkManager hands out from 0, so the two never share a job.
  private const val JOB_ID = 1296171009
  private val lock = ReentrantLock()

  // Classifies every queued alert once. Returns true when it stopped on a problem that may clear by itself.
  fun runOnce(context: Context): Boolean {
    if (!lock.tryLock()) return false // Another run is working through the queue.
    try {
      val tried = mutableSetOf<String>()
      while (true) {
        // Read the queue each time, so alerts that arrive during the run are included.
        val (id, evidence) = CaptureQueue.aiPendingNotices(context).firstOrNull { it.first !in tried } ?: break
        // Check again before every alert, so turning the AI off or removing the key stops the run
        // at the next alert instead of after the whole queue.
        if (!CaptureQueue.aiEnabled(context) || !AiKeyStore.has(context)) return false
        tried += id
        if (!CaptureQueue.consumeAiQuota(context, DAILY_LIMIT)) {
          CaptureQueue.setAiError(context, "Daily AI limit reached ($DAILY_LIMIT requests). It resets at midnight.")
          return false
        }
        // Read the setting and the key again right before sending, so switching off during the steps
        // above still stops this alert. The request given back is not counted.
        val apiKey = if (CaptureQueue.aiEnabled(context)) AiKeyStore.read(context) else null
        if (apiKey == null) {
          CaptureQueue.refundAiQuota(context)
          return false
        }
        when (val outcome = AiClassifier.classify(evidence, apiKey)) {
          is AiClassifier.Outcome.Payment -> CaptureQueue.resolveAi(context, id, evidence, outcome.type, outcome.amountSen.toInt())
          AiClassifier.Outcome.Ignore -> CaptureQueue.resolveAi(context, id, evidence, "ignore", 0)
          // Set aside, so it does not block the alerts behind it; it stays in Settings as unmatched.
          AiClassifier.Outcome.Unusable -> CaptureQueue.resolveAi(context, id, evidence, "unreadable", 0)
          is AiClassifier.Outcome.Failed -> {
            // Offline attempts cost no credit, so they do not use up the day's requests.
            if (!outcome.reached) CaptureQueue.refundAiQuota(context)
            CaptureQueue.setAiError(context, outcome.message)
            return outcome.retry
          }
        }
      }
      CaptureQueue.setAiError(context, null)
      return false
    } finally {
      lock.unlock()
    }
  }

  // Called when an alert joins the AI queue.
  fun kick(context: Context) {
    val app = context.applicationContext
    if (!AiKeyStore.has(app)) return
    thread(name = "mybudget-ai") {
      try {
        if (runOnce(app)) schedule(app)
      } catch (_: Exception) {
        schedule(app)
      }
    }
  }

  fun schedule(context: Context) {
    val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
    if (scheduler.getPendingJob(JOB_ID) != null) return
    scheduler.schedule(JobInfo.Builder(JOB_ID, ComponentName(context, AiJobService::class.java))
      .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
      .setBackoffCriteria(60_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
      .build())
  }

  fun cancel(context: Context) {
    context.getSystemService(JobScheduler::class.java)?.cancel(JOB_ID)
  }
}

class AiJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    thread(name = "mybudget-ai-job") {
      val retry = try {
        AiBackground.runOnce(applicationContext)
      } catch (_: Exception) {
        true
      }
      jobFinished(params, retry)
    }
    return true
  }

  override fun onStopJob(params: JobParameters) = true
}
