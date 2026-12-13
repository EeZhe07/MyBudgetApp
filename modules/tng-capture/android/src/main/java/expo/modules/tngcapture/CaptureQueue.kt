package expo.modules.tngcapture

import android.content.Context
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.security.MessageDigest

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
    if (!enabled) state.remove("aiPending")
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
    if (type in setOf("expense", "income", "transfer", "incoming_transfer") && amountSen in 1..999999999) {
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
