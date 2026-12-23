package expo.modules.tngcapture

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal object CaptureQueue {
  // Android's notification dispatcher supplies this package name.
  const val TNG_PACKAGE = "my.com.tngdigital.ewallet"
  private val sources = mapOf(
    TNG_PACKAGE to "tng",
    "com.bsn.mybsn" to "bsn",
    "my.com.hongleongconnect.mobileconnect" to "hlb",
    "com.shopeepay.my" to "shopeepay",
    "com.ifast.fsm" to "ifast"
  )

  fun supports(packageName: String) = packageName in sources

  private fun enabled(state: JSONObject, source: String) =
    state.optJSONObject("enabledSources")?.optBoolean(source, source == "tng" && state.optBoolean("enabled"))
      ?: (source == "tng" && state.optBoolean("enabled"))

  private fun unmatchedTime(unmatched: JSONObject?, source: String) =
    unmatched?.optJSONObject(source)?.optLong("postedAt") ?: unmatched?.optLong(source) ?: 0L

  @Synchronized
  fun statuses(context: Context): Map<String, Map<String, Any>> {
    val state = readFile(context)
    val unrecognized = state.optJSONObject("unmatchedPayments")
    val seen = state.optJSONObject("lastSeen")
    return sources.values.associateWith { source ->
      mapOf("enabled" to enabled(state, source), "unrecognizedAt" to unmatchedTime(unrecognized, source),
        "lastSeenAt" to (seen?.optLong(source) ?: 0L))
    }
  }

  // Records only when an alert arrived from a payment app, never its contents.
  @Synchronized
  fun markSeen(context: Context, packageName: String, time: Long) {
    val source = sources[packageName] ?: return
    val state = readFile(context)
    val seen = state.optJSONObject("lastSeen") ?: JSONObject()
    if (time <= seen.optLong(source)) return
    writeFile(context, state.put("lastSeen", seen.put(source, time)))
  }

  @Synchronized
  fun aiPendingCount(context: Context) = readFile(context).optJSONObject("aiPending")?.length() ?: 0

  @Synchronized
  fun isEnabled(context: Context, packageName: String) = sources[packageName]?.let { enabled(readFile(context), it) } ?: false

  @Synchronized
  fun setEnabled(context: Context, source: String, enabled: Boolean) {
    require(source in sources.values)
    val state = readFile(context)
    val settings = state.optJSONObject("enabledSources") ?: JSONObject()
    if (!enabled) {
      state.optJSONObject("unmatchedPayments")?.remove(source)
      val pending = state.optJSONObject("aiPending")
      pending?.keys()?.asSequence()?.filter { pending.optJSONObject(it)?.optString("source") == source }?.toList()?.forEach { pending.remove(it) }
    }
    writeFile(context, state.put("enabledSources", settings.put(source, enabled)))
  }

  @Synchronized
  fun aiEnabled(context: Context) = readFile(context).optBoolean("aiEnabled")

  @Synchronized
  fun setAiEnabled(context: Context, enabled: Boolean) {
    val state = readFile(context).put("aiEnabled", enabled)
    if (!enabled) {
      state.remove("aiPending")
      state.remove("aiError")
    }
    writeFile(context, state)
  }

  @Synchronized
  fun aiPending(context: Context) = (readFile(context).optJSONObject("aiPending") ?: JSONObject()).toString()

  @Synchronized
  fun resolveAi(context: Context, id: String, evidence: String, type: String, amountSen: Int) {
    val state = readFile(context)
    val pending = state.optJSONObject("aiPending") ?: return
    val notice = pending.optJSONObject(id) ?: return
    if (notice.optString("evidence") != evidence) return
    var announce = false
    if (type in setOf("expense", "income", "transfer", "incoming_transfer") && amountSen in 1..999999999 &&
        !seenOtherWay(state, id, notice.getString("source"), type, amountSen.toLong(), notice.getLong("postedAt"), "alert")) {
      val drafts = state.optJSONObject("drafts") ?: JSONObject()
      if (!drafts.has(id)) {
        drafts.put(id, JSONObject().put("id", id).put("source", notice.getString("source"))
          .put("postedAt", notice.getLong("postedAt")).put("type", type).put("amountSen", amountSen))
        announce = !notified(state, id)
      }
      state.put("drafts", drafts)
    }
    pending.remove(id)
    // The AI has dealt with the alert, so it no longer shows as unmatched. One it could not read
    // ("unreadable") stays, so the payment can still be recorded by hand.
    val source = notice.getString("source")
    val unmatched = state.optJSONObject("unmatchedPayments")
    if (type != "unreadable" && unmatched?.optJSONObject(source)?.optString("id") == id) unmatched.remove(source)
    writeFile(context, state)
    if (announce) postAndRemember(context, id, source, type, amountSen.toLong(), null)
  }

  // Remembers the last 300 payments already announced, so an alert seen again is not announced twice.
  // A payment is recorded only once its notification is up, so one that could not be shown
  // (notifications off) is announced when the alert is seen again.
  private fun notified(state: JSONObject, id: String): Boolean {
    val notified = state.optJSONArray("notified") ?: return false
    for (index in 0 until notified.length()) if (notified.optString(index) == id) return true
    return false
  }

  private fun postAndRemember(context: Context, id: String, source: String, type: String, amountSen: Long, merchant: String?) {
    if (!CaptureNotifier.post(context, id, source, type, amountSen, merchant)) return
    val state = readFile(context)
    if (notified(state, id)) return
    val list = state.optJSONArray("notified") ?: JSONArray()
    list.put(id)
    while (list.length() > 300) list.remove(0)
    writeFile(context, state.put("notified", list))
  }

  @Synchronized
  fun ingest(
    context: Context, source: String, eventKey: String, time: Long, title: String,
    body: String, synthetic: Boolean = false, fallbackBody: String = ""
  ) {
    val provider = sources[source] ?: return
    val state = readFile(context)
    if (!synthetic && !enabled(state, provider)) return
    if (provider == "tng" && (TngAlertParser.isGoPlusCashMovement(title, body) ||
        TngAlertParser.isGoPlusCashMovement(title, fallbackBody))) return

    val payment = TngAlertParser.parseNotice(title, body, provider, synthetic)
      ?: TngAlertParser.parseNotice(title, fallbackBody, provider, synthetic)
    val unmatched = state.optJSONObject("unmatchedPayments") ?: JSONObject()
    val id = draftId(eventKey)
    val pending = state.optJSONObject("aiPending") ?: JSONObject()
    if (payment == null) {
      if (!synthetic && state.optBoolean("aiEnabled")) {
        val evidence = TngAlertParser.aiEvidence(title, body.ifBlank { fallbackBody })
        if (evidence != null) {
          pending.put(id, JSONObject().put("id", id).put("source", provider).put("postedAt", time).put("evidence", evidence))
          if (pending.length() > 200) pending.keys().asSequence().minByOrNull { pending.getJSONObject(it).getLong("postedAt") }?.let { pending.remove(it) }
        } else pending.remove(id)
        writeFile(context, state.put("aiPending", pending))
      }
      val previous = unmatchedTime(unmatched, provider)
      if (!synthetic && (time > previous || (time == previous && unmatched.optJSONObject(provider) == null)) &&
        (TngAlertParser.isPaymentLike(title, body) || TngAlertParser.isPaymentLike(title, fallbackBody))) {
        val notice = JSONObject().put("id", draftId(eventKey)).put("postedAt", time)
        writeFile(context, state.put("unmatchedPayments", unmatched.put(provider, notice)))
      }
      return
    }

    if (pending.has(id)) {
      pending.remove(id)
      writeFile(context, state)
    }
    val matched = !synthetic && (unmatched.optJSONObject(provider)?.let { it.optString("id") == id }
      ?: (unmatched.has(provider) && unmatchedTime(unmatched, provider) == time))
    if (matched) unmatched.remove(provider)
    if (!synthetic && seenOtherWay(state, id, provider, payment.type, payment.amountSen, time, "alert")) {
      writeFile(context, state)
      return
    }
    val drafts = state.optJSONObject("drafts") ?: JSONObject()
    if (drafts.has(id)) {
      if (matched) writeFile(context, state.put("unmatchedPayments", unmatched))
      return
    }
    drafts.put(id, JSONObject()
      .put("id", id)
      .put("amountSen", payment.amountSen)
      .put("merchant", payment.merchant ?: JSONObject.NULL)
      .put("type", payment.type)
      .put("source", provider)
      .put("postedAt", time))
    val announce = !notified(state, id)
    writeFile(context, state.put("drafts", drafts))
    if (announce) postAndRemember(context, id, provider, payment.type, payment.amountSen, payment.merchant)
  }

  // Whether this ShopeePay payment already became a draft from the other of alert and screenshot. The caller saves the state.
  private fun seenOtherWay(state: JSONObject, id: String, source: String, type: String, amountSen: Long, time: Long, via: String): Boolean {
    if (source != "shopeepay" || type !in setOf("expense", "transfer")) return false
    val saved = state.optJSONArray("recentPayments") ?: JSONArray()
    val (seen, recent) = RecentPayments.add((0 until saved.length()).map { index ->
      saved.getJSONObject(index).let {
        RecentPayment(it.getString("id"), it.getString("via"), it.getLong("amountSen"), it.getLong("time"), it.optString("pairedId").ifEmpty { null })
      }
    }, RecentPayment(id, via, amountSen, time))
    state.put("recentPayments", JSONArray(recent.map {
      JSONObject().put("id", it.id).put("via", it.via).put("amountSen", it.amountSen).put("time", it.time).put("pairedId", it.pairedId ?: "")
    }))
    return seen
  }

  private fun screenshots(state: JSONObject) = state.optJSONObject("screenshots") ?: JSONObject()

  @Synchronized
  fun screenshotsEnabled(context: Context) = screenshots(readFile(context)).optBoolean("enabled")

  // Only pictures taken after the switch was turned on are read.
  @Synchronized
  fun screenshotsSince(context: Context) = screenshots(readFile(context)).optLong("since")

  @Synchronized
  fun setScreenshotsEnabled(context: Context, enabled: Boolean) {
    val state = readFile(context)
    val settings = screenshots(state)
    if (enabled && !settings.optBoolean("enabled")) settings.put("since", System.currentTimeMillis())
    if (!enabled) settings.remove("unclearAt")
    writeFile(context, state.put("screenshots", settings.put("enabled", enabled)))
  }

  @Synchronized
  fun screenshotStatus(context: Context): Map<String, Any> {
    val settings = screenshots(readFile(context))
    return mapOf("enabled" to settings.optBoolean("enabled"), "access" to ScreenshotCapture.access(context),
      "lastReadAt" to settings.optLong("lastReadAt"), "unclearAt" to settings.optLong("unclearAt"))
  }

  @Synchronized
  fun screenshotRead(context: Context, id: Long): Boolean {
    val done = screenshots(readFile(context)).optJSONArray("done") ?: return false
    return (0 until done.length()).any { done.optLong(it) == id }
  }

  // Turns a payment read from a picture into a draft. screenshotId is set when the app found the picture itself.
  @Synchronized
  fun addReceipt(context: Context, receipt: Receipt, pictureHash: String, takenAt: Long, screenshotId: Long? = null) {
    val state = readFile(context)
    val settings = screenshots(state)
    if (screenshotId != null) {
      // Switched off, or already read, while this picture was being read.
      if (!settings.optBoolean("enabled")) return
      val done = settings.optJSONArray("done") ?: JSONArray()
      while (done.length() >= 300) done.remove(0)
      settings.put("done", done.put(screenshotId))
      state.put("screenshots", settings)
    }
    if (receipt.status != Receipt.PAYMENT) {
      val unclear = screenshotId != null && receipt.status == Receipt.UNCLEAR
      if (unclear) settings.put("unclearAt", takenAt)
      writeFile(context, state)
      if (unclear) CaptureNotifier.postUnclear(context)
      return
    }
    // The printed time names the payment, so a second picture of the same page is the same payment.
    // A time later than the picture was misread.
    val paidAt = receipt.paidAt?.takeIf { it <= takenAt + 600_000 }
    val time = paidAt ?: takenAt
    val id = draftId("shopeepay:receipt:" + (if (paidAt != null) "$paidAt:${receipt.amountSen}" else pictureHash))
    settings.put("lastReadAt", takenAt)
    settings.remove("unclearAt")
    state.put("screenshots", settings)
    val drafts = state.optJSONObject("drafts") ?: JSONObject()
    if (seenOtherWay(state, id, "shopeepay", "expense", receipt.amountSen, time, "screenshot") || drafts.has(id)) {
      writeFile(context, state)
      return
    }
    drafts.put(id, JSONObject().put("id", id).put("amountSen", receipt.amountSen)
      .put("merchant", receipt.merchant ?: JSONObject.NULL).put("type", "expense").put("source", "shopeepay").put("postedAt", time))
    val announce = !notified(state, id)
    writeFile(context, state.put("drafts", drafts))
    if (announce) postAndRemember(context, id, "shopeepay", "expense", receipt.amountSen, receipt.merchant)
  }

  // Alerts waiting for the AI, oldest first, as (id, evidence).
  @Synchronized
  fun aiPendingNotices(context: Context): List<Pair<String, String>> {
    val pending = readFile(context).optJSONObject("aiPending") ?: return emptyList()
    return pending.keys().asSequence().mapNotNull { pending.optJSONObject(it) }
      .sortedBy { it.optLong("postedAt") }.map { it.optString("id") to it.optString("evidence") }.toList()
  }

  // One daily AI limit shared by the app and the background reader: attempts per local day.
  private fun today() = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

  @Synchronized
  fun aiUsage(context: Context): String {
    val usage = readFile(context).optJSONObject("aiUsage")
    return if (usage != null && usage.optString("day") == today()) usage.toString()
    else JSONObject().put("day", today()).put("count", 0).toString()
  }

  @Synchronized
  fun consumeAiQuota(context: Context, limit: Int): Boolean {
    val state = readFile(context)
    val usage = state.optJSONObject("aiUsage")
    val count = if (usage != null && usage.optString("day") == today()) usage.optInt("count") else 0
    if (count >= limit) return false
    writeFile(context, state.put("aiUsage", JSONObject().put("day", today()).put("count", count + 1)))
    return true
  }

  @Synchronized
  fun refundAiQuota(context: Context) {
    val state = readFile(context)
    val usage = state.optJSONObject("aiUsage") ?: return
    if (usage.optString("day") != today() || usage.optInt("count") <= 0) return
    writeFile(context, state.put("aiUsage", usage.put("count", usage.optInt("count") - 1)))
  }

  // Why the background reader last stopped, shown in Settings until a run succeeds.
  @Synchronized
  fun aiError(context: Context): String? =
    readFile(context).optJSONObject("aiError")?.optString("message")?.takeIf { it.isNotEmpty() }

  @Synchronized
  fun setAiError(context: Context, message: String?) {
    val state = readFile(context)
    if (message == null) {
      if (!state.has("aiError")) return
      state.remove("aiError")
    } else state.put("aiError", JSONObject().put("message", message).put("at", System.currentTimeMillis()))
    writeFile(context, state)
  }

  private fun draftId(eventKey: String) = MessageDigest.getInstance("SHA-256").digest(eventKey.toByteArray())
    .joinToString("") { "%02x".format(it.toInt() and 0xff) }

  @Synchronized
  fun read(context: Context) = (readFile(context).optJSONObject("drafts") ?: JSONObject()).toString()

  @Synchronized
  fun acknowledge(context: Context, ids: List<String>) {
    val state = readFile(context)
    val drafts = state.optJSONObject("drafts") ?: return
    ids.forEach { drafts.remove(it) }
    writeFile(context, state)
  }

  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "tng-capture.json"))

  private fun readFile(context: Context): JSONObject = try {
    JSONObject(String(file(context).readFully(), Charsets.UTF_8))
  } catch (_: FileNotFoundException) {
    JSONObject()
  }

  private fun writeFile(context: Context, state: JSONObject) {
    val file = file(context)
    val stream = file.startWrite()
    try {
      stream.write(state.toString().toByteArray(Charsets.UTF_8))
      file.finishWrite(stream)
    } catch (error: Exception) {
      file.failWrite(stream)
      throw error
    }
  }
}
