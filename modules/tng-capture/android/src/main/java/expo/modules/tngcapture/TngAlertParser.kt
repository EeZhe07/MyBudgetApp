package expo.modules.tngcapture

internal data class CapturedPayment(val amountSen: Long, val merchant: String?, val type: String)

internal object TngAlertParser {
  private const val amount = """((?:[0-9]{1,7}|[0-9]{1,3}(?:,[0-9]{3}){1,2})\.[0-9]{2})"""
  private const val name = """([\p{L}\p{M} .’'&()-]{1,120})"""
  private const val bsnDate = """\d{1,2}/\d{1,2}/\d{4} \d{1,2}:\d{2}(?::\d{2})?(?: [AP]M)?"""
  private const val bsnRecipient = """.{1,120}?"""
  private val samplePurchase = Regex("""Paid RM([0-9]{1,7}\.[0-9]{2})(?: to ([A-Za-z ]{1,80}))?""")
  private val bankTransfer = Regex("""You have successfully transferred RM\s*$amount to $name\.?""")
  private val incomingTng = Regex(
    """$name has transferred RM\s*$amount to you[.!]?(?: Tap here to check the transaction details\.)?"""
  )
  // Touch 'n Go titles other outgoing transfers differently ("Transfer Successful" and the like);
  // the body must still be the exact "You have successfully transferred RM… to NAME." sentence.
  private val tngTransferTitle = Regex("""\btransfer\b.*\bsuccess(?:ful(?:ly)?)?\b""", RegexOption.IGNORE_CASE)
  // "Transfer not successful" also contains "success"; a title that says it failed is never a transfer.
  private val notSuccessful = Regex("""\b(?:not|never|un)\s*success""", RegexOption.IGNORE_CASE)
  private val goPlus =Regex("""\bGO\s*\+""", RegexOption.IGNORE_CASE)
  private val cashMovement = Regex("""\bcash(?:ed)?[-\s]+(?:in|out)\b""", RegexOption.IGNORE_CASE)
  private val paid = Regex("""You have successfully paid RM\s*$amount(?: to $name)?[.!]?""")
  private val alipayPaid = Regex("""You have paid RM\s*$amount at ([\p{L}\p{M}0-9 .’'&()-]{1,120})""")
  private val ifastPaid = Regex("""Payment successful\. You've paid MYR\s*$amount to ([\p{L}\p{M}0-9 .''&()-]{1,120})\.""")
  private val bsnTitle = Regex("""DuitNow (?:Transfer(?:\s*/\s*DuitNow QR)?|QR)""", RegexOption.IGNORE_CASE)
  private val bsnTransfer = Regex(
    """DuitNow to ${bsnRecipient}RM\s*$amount on $bsnDate (?:is )?succes?sful[.!]?(?: Didn['’]?t do this.*)?""",
    RegexOption.IGNORE_CASE
  )
  private val bsnQr = Regex(
    """Successful DuitNow QR to ${bsnRecipient}RM\s*$amount on $bsnDate\.? *(?:Call Contact Centre if you did not perform this (?:txn|transaction)\.?)?""",
    RegexOption.IGNORE_CASE
  )
  private val bsnReceived = Regex(
    """You['’]ve just received RM\s*$amount in your account ending [*xX•]*\d{2,6}\.?(?: *REF:.*)?""",
    RegexOption.IGNORE_CASE
  )
  // HLB Connect: "HLB: You have received a transfer of RM0.01 into your bank account ending 1234 @09/12/2026 16:46:12"
  private val hlbReceived = Regex(
    """(?:HLB:\s*)?You have received a transfer of RM\s*$amount into your (?:bank )?account ending [*xX•]*\d{2,6}(?:\s*@\s*\d{1,2}/\d{1,2}/\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?)?\.?""",
    RegexOption.IGNORE_CASE
  )
  private val unsafeTitle = Regex("""\b(?:approve|approval|pending|failed|declined|cancelled|otp|tac|reversed|refund)\b""", RegexOption.IGNORE_CASE)
  private val ringgit = Regex("""\bRM\s*[0-9]""", RegexOption.IGNORE_CASE)
  private val paymentWords = Regex("""\b(?:transfers?|transferred|duitnow|payments?|paid|transaction|debited|credited|received|pindahan|pindah|bayaran|dibayar|transaksi|diterima)\b""", RegexOption.IGNORE_CASE)
  private val promotionWords = Regex("""\b(?:offer|promo|promotion|cashback|voucher|rewards?)\b""", RegexOption.IGNORE_CASE)
  private val formatMarks = Regex("""\p{Cf}""")
  private val spaces = Regex("""[\s\p{Zs}]+""")

  // Only currency amounts and transaction vocabulary may leave the device.
  private val secret = Regex("""\b(?:otp|tac|pin|passcode|password|verification|authenticate|authentication|authori[sz]ation code|one[- ]time|security code|kod pengesahan)\b""", RegexOption.IGNORE_CASE)
  private val evidence = Regex("""\b(?:RM|MYR)\s*\d+(?:,\d{3})*(?:\.\d{1,2})?(?![\d.,]\d)|\b(?:paid|payment|purchase|spent|charged|debit(?:ed)?|credit(?:ed)?|received|sent|from|to|you|your|account|wallet|transfer(?:red)?|deposit(?:ed)?|withdrawal|top|up|reload(?:ed)?|salary|refund(?:ed)?|duitnow|qr|bill|card|balance|available|remaining|of|for|by|was|is|has|been|successful(?:ly)?|completed|unsuccessful|unpaid|not|never|will|if|please|request(?:ed)?|pending|failed|declined|rejected|cancelled|reversed|due|scheduled|offer|promo|cashback|voucher|reward|bayaran|dibayar|berjaya|diterima|terima|masuk|keluar|pindahan|dikreditkan|didebitkan|baki|gagal|belum|akan)\b""", RegexOption.IGNORE_CASE)

  fun aiEvidence(title: String, body: String): String? {
    val notice = cleanNotice("$title $body", "bsn")
    if (secret.containsMatchIn(notice) || unsafeTitle.containsMatchIn(notice) || promotionWords.containsMatchIn(notice)) return null
    val tokens = evidence.findAll(notice).map { it.value }.toList()
    if (tokens.size > 120 || tokens.none { it.first().isLetter() && it.last().isDigit() }) return null
    return tokens.joinToString(" ").takeIf { it.length <= 1600 }
  }

  fun isGoPlusCashMovement(title: String, body: String): Boolean {
    val notice = "$title $body"
    return goPlus.containsMatchIn(notice) && cashMovement.containsMatchIn(notice)
  }

  fun isPaymentLike(title: String, body: String): Boolean {
    val notice = "$title $body"
    return !unsafeTitle.containsMatchIn(notice) && !promotionWords.containsMatchIn(notice) &&
      ringgit.containsMatchIn(notice) && paymentWords.containsMatchIn(notice)
  }

  fun parse(title: String, body: String, synthetic: Boolean): CapturedPayment? =
    parseNotice(title, body, "tng", synthetic)

  fun parseNotice(rawTitle: String, rawBody: String, source: String, synthetic: Boolean): CapturedPayment? {
    val title = cleanNotice(rawTitle, source)
    val body = cleanNotice(rawBody, source)
    if (unsafeTitle.containsMatchIn(title)) return null
    if (source == "ifast") {
      if (title != "iFAST Pay: Card Payment") return null
      val match = ifastPaid.matchEntire(body) ?: return null
      val merchant = match.groupValues[2].trim()
      if (merchant.isEmpty()) return null
      return payment(match.groupValues[1], merchant, "expense")
    }
    if (source == "bsn" && title.equals("DuitNow Fund Received", ignoreCase = true)) {
      val match = bsnReceived.matchEntire(body) ?: return null
      return payment(match.groupValues[1], null, "income")
    }
    if (source == "hlb") {
      hlbReceived.matchEntire(body)?.let { return payment(it.groupValues[1], null, "income") }
    }
    if (source == "bsn" && bsnTitle.matches(title)) {
      if (title.contains("QR", ignoreCase = true)) {
        bsnQr.matchEntire(body)?.let { return payment(it.groupValues[1], null, "expense") }
      }
      val match = bsnTransfer.matchEntire(body) ?: return null
      return payment(match.groupValues[1], null, "transfer")
    }
    if (source == "tng") {
      if (title == "ALIPAY+ PAYMENT") {
        val match = alipayPaid.matchEntire(body) ?: return null
        val merchant = match.groupValues[2].trimEnd('.', ' ')
        if (merchant.isEmpty()) return null
        return payment(match.groupValues[1], merchant, "expense")
      }
      (incomingTng.matchEntire(body) ?: incomingTng.matchEntire(title))?.let { match ->
        return payment(match.groupValues[2], null, "incoming_transfer")
      }
    }
    val type: String
    val match = when {
      synthetic && source == "tng" && title == "Test purchase complete" -> {
        type = "expense"
        samplePurchase.matchEntire(body)
      }
      title == "DuitNow Transfer is successful!" ||
        (source == "tng" && tngTransferTitle.containsMatchIn(title) && !notSuccessful.containsMatchIn(title)) ||
        (source != "tng" && title.trimEnd('.', '!').equals("Transfer successful", ignoreCase = true)) -> {
        type = "transfer"
        bankTransfer.matchEntire(body)
      }
      source != "tng" && title.trimEnd('.', '!').equals("Payment successful", ignoreCase = true) -> {
        type = "expense"
        paid.matchEntire(body)
      }
      else -> return null
    } ?: return null
    val merchant = if (source == "tng") match.groups[2]?.value?.trim()?.trimEnd('.') else null
    return payment(match.groupValues[1], merchant, type)
  }

  private fun cleanNotice(value: String, source: String): String {
    val displayed = if (source == "bsn") value.replace(formatMarks, "") else value
    return displayed.replace(spaces, " ").trim()
  }

  private fun payment(amount: String, merchant: String?, type: String): CapturedPayment? {
    val amountSen = amount.replace(",", "").replace(".", "").toLongOrNull() ?: return null
    if (amountSen <= 0 || amountSen > 999999999) return null
    return CapturedPayment(amountSen, merchant, type)
  }
}
