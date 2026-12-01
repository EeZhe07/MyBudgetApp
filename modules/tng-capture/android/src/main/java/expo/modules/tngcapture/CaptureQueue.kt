package expo.modules.tngcapture

import android.content.Context
import android.util.AtomicFile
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
    return sources.values.associateWith { source ->
      mapOf("enabled" to enabled(state, source), "unrecognizedAt" to unmatchedTime(unrecognized, source))
    }
  }

  @Synchronized
  fun isEnabled(context: Context, packageName: String) = sources[packageName]?.let { enabled(readFile(context), it) } ?: false

  @Synchronized
  fun setEnabled(context: Context, source: String, enabled: Boolean) {
    require(source in sources.values)
    val state = readFile(context)
    val settings = state.optJSONObject("enabledSources") ?: JSONObject()
    if (!enabled) state.optJSONObject("unmatchedPayments")?.remove(source)
    writeFile(context, state.put("enabledSources", settings.put(source, enabled)))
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
    if (payment == null) {
      val previous = unmatchedTime(unmatched, provider)
      if (!synthetic && (time > previous || (time == previous && unmatched.optJSONObject(provider) == null)) &&
        (TngAlertParser.isPaymentLike(title, body) || TngAlertParser.isPaymentLike(title, fallbackBody))) {
        val notice = JSONObject().put("id", draftId(eventKey)).put("postedAt", time)
        writeFile(context, state.put("unmatchedPayments", unmatched.put(provider, notice)))
      }
      return
    }

    val id = draftId(eventKey)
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
    writeFile(context, state.put("drafts", drafts))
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
