package expo.modules.tngcapture

import java.util.GregorianCalendar
import java.util.TimeZone

// One line of text found in a picture, with its place in pixels.
internal data class ReceiptLine(val text: String, val left: Int, val top: Int, val right: Int, val bottom: Int)

// PAYMENT: a finished payment. UNCLEAR: looks like one, but the amount paid cannot be told for sure.
// NONE: some other picture, or nothing was paid.
internal data class Receipt(val status: String, val amountSen: Long = 0, val merchant: String? = null, val paidAt: Long? = null) {
  companion object {
    const val PAYMENT = "payment"
    const val UNCLEAR = "unclear"
    const val NONE = "none"
  }
}

// Reads the page ShopeePay shows after paying a shop. It never says "successful"; from top to bottom it has:
//   RM90.00                       the price, in large text
//   30 Jun 2026, 03:15PM
//   (an advert, which can name another shop and another price)
//   KEDAI CONTOH                  the shop
//   You Paid            RM77.50   what left the wallet
//   Purchase Amount     RM90.00
//   Redeemed 1,250 Coins -RM12.50
//   Rewards, Order Details, OK
// So the amount comes from "You Paid", never from the largest number on the page.
internal object ReceiptParser {
  private const val money = """RM\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,7})\.[0-9]{2})"""
  private val amountText = Regex(money, RegexOption.IGNORE_CASE)
  private val youPaid = Regex("""^You\s+Paid\b""", RegexOption.IGNORE_CASE)
  // Coins and vouchers make the amount paid lower than the price.
  private val reduction = Regex("""\bredeemed\b|[-−–]\s*RM\s*[0-9]""", RegexOption.IGNORE_CASE)
  // Pages before paying, and payments that did not go through or were given back.
  private val notPaid = Regex(
    """\b(?:pay now|enter (?:your )?(?:shopeepay )?pin|fail(?:ed|ure)?|unsuccessful|not successful|pending|processing|declined|cancell?ed|expired|refund(?:ed)?|gagal|tidak berjaya|dibatalkan)\b""",
    RegexOption.IGNORE_CASE
  )
  // Wallet pages that are not a purchase. Adverts use these words too, so they only count without "You Paid".
  private val notPurchase = Regex("""\b(?:top[\s-]?up|reload|cash[\s-]?(?:in|out)|withdraw(?:al)?|received|transfer(?:red)?|tambah nilai|pindahan)\b""", RegexOption.IGNORE_CASE)
  private val section = Regex("""^(?:Rewards|Order Details|Payment (?:Method|Details)|Transaction (?:Details|SN|ID))\b""", RegexOption.IGNORE_CASE)
  private val namedDate = Regex("""\b(\d{1,2})\s*([A-Za-z]{3,9})\.?\s*(\d{4}),?\s*(\d{1,2})[:.](\d{2})(?:[:.]\d{2})?\s*([AP]M)?\b""", RegexOption.IGNORE_CASE)
  private val numberDate = Regex("""\b(\d{1,2})[-/](\d{1,2})[-/](\d{4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\b""", RegexOption.IGNORE_CASE)
  private val months = listOf("jan", "feb", "mar|mac", "apr", "may|mei", "jun", "jul", "aug|ogo", "sep", "oct|okt", "nov", "dec|dis")
  private val spaces = Regex("""[\s\p{Zs}]+""")
  // ShopeePay Malaysia prints Malaysian time, wherever the phone is.
  private val malaysia = TimeZone.getTimeZone("Asia/Kuala_Lumpur")

  private class Row(val lines: List<ReceiptLine>) {
    val text = lines.joinToString(" ") { it.text }
    val top = lines.minOf { it.top }
    val bottom = lines.maxOf { it.bottom }
    val height get() = bottom - top
    // The line with the most letters, so a shop icon read as a stray character is left out.
    val main = lines.maxByOrNull { line -> line.text.count(Char::isLetter) }!!
  }

  fun read(lines: List<ReceiptLine>): Receipt {
    val rows = rows(lines)
    val paidRow = rows.indexOfFirst { youPaid.containsMatchIn(it.text) }
    if (rows.any { notPaid.containsMatchIn(it.text) }) return Receipt(if (paidRow >= 0) Receipt.UNCLEAR else Receipt.NONE)

    // The heading: a line with only an amount, then a line with the payment's date and time.
    val heading = rows.indices.firstOrNull { index ->
      amountText.matches(rows[index].text) && index + 1 < rows.size && time(rows[index + 1].text) != null
    }
    val paidAt = heading?.let { time(rows[it + 1].text) }

    if (paidRow >= 0) {
      val amount = amountText.findAll(rows[paidRow].text).singleOrNull()?.let { sen(it.groupValues[1]) }
        ?: return Receipt(Receipt.UNCLEAR)
      // Coins can cover the whole price; then no money left the wallet.
      if (amount == 0L) return Receipt(Receipt.NONE)
      return Receipt(Receipt.PAYMENT, amount, merchantAbove(rows, paidRow, heading), paidAt)
    }

    if (heading == null) return Receipt(Receipt.NONE)
    // Without "You Paid" the heading is what was paid, unless something was taken off the price
    // or the page is about a top-up or a transfer.
    if (rows.any { reduction.containsMatchIn(it.text) || notPurchase.containsMatchIn(it.text) }) return Receipt(Receipt.UNCLEAR)
    val amount = amountText.matchEntire(rows[heading].text)?.let { sen(it.groupValues[1]) } ?: 0L
    if (amount == 0L) return Receipt(Receipt.NONE)
    val details = (heading + 2 until rows.size).firstOrNull { section.containsMatchIn(rows[it].text) }
    return Receipt(Receipt.PAYMENT, amount, details?.let { merchantAbove(rows, it, heading) }, paidAt)
  }

  // Text on the same level belongs together: "You Paid" on the left and its amount on the right.
  private fun rows(lines: List<ReceiptLine>): List<Row> {
    val rows = mutableListOf<MutableList<ReceiptLine>>()
    lines.map { it.copy(text = it.text.replace(spaces, " ").trim()) }.filter { it.text.isNotEmpty() }
      .sortedBy { it.top + it.bottom }.forEach { line ->
        val middle = (line.top + line.bottom) / 2
        val row = rows.lastOrNull()?.takeIf { last -> last.any { middle in it.top..it.bottom && (it.top + it.bottom) / 2 in line.top..line.bottom } }
        if (row != null) row.add(line) else rows.add(mutableListOf(line))
      }
    return rows.map { row -> Row(row.sortedBy { it.left }) }
  }

  // The shop is the last thing printed above the amounts. A long name can take two lines.
  private fun merchantAbove(rows: List<Row>, index: Int, heading: Int?): String? {
    val first = if (heading == null) 0 else heading + 2
    val row = rows.getOrNull(index - 1)?.takeIf { index - 1 >= first && isName(it.main.text) } ?: return null
    val above = rows.getOrNull(index - 2)?.takeIf {
      index - 2 >= first && isName(it.main.text) && row.top - it.bottom < row.height * 0.6 &&
        kotlin.math.abs(it.main.left - row.main.left) <= row.height / 2 && it.height in (row.height * 3 / 4)..(row.height * 4 / 3)
    }
    return listOfNotNull(above, row).joinToString(" ") { it.main.text }.take(120)
  }

  private fun isName(text: String) = text.count(Char::isLetter) >= 2 && !amountText.containsMatchIn(text) && time(text) == null

  private fun time(text: String): Long? {
    namedDate.find(text)?.let { match ->
      val (day, name, year, hour, minute, half) = match.destructured
      val month = months.indexOfFirst { names -> names.split('|').any { name.lowercase().startsWith(it) } }
      return if (month < 0) null else moment(year, month, day, hour, minute, half)
    }
    numberDate.find(text)?.let { match ->
      val (day, month, year, hour, minute, half) = match.destructured
      return moment(year, month.toInt() - 1, day, hour, minute, half)
    }
    return null
  }

  private fun moment(year: String, month: Int, day: String, hour: String, minute: String, half: String): Long? {
    val clock = hour.toInt()
    if (half.isNotEmpty() && clock !in 1..12) return null
    val hour24 = if (half.isEmpty()) clock else clock % 12 + if (half.equals("PM", ignoreCase = true)) 12 else 0
    return try {
      GregorianCalendar(malaysia).apply {
        isLenient = false // 31 Feb is not a date.
        clear()
        set(year.toInt(), month, day.toInt(), hour24, minute.toInt())
      }.timeInMillis
    } catch (_: IllegalArgumentException) {
      null
    }
  }

  private fun sen(amount: String) = amount.replace(",", "").replace(".", "").toLongOrNull()?.takeIf { it <= 999999999 }
}

// Xiaomi names screenshots after the app's package and Samsung after its name:
// Screenshot_2026-12-23-10-20-30-123_com.shopeepay.my.jpg, Screenshot_20261223_102030_ShopeePay.jpg.
// ShopeePay also runs inside the Shopee app. Phones that leave the app out can share the picture instead.
internal object ScreenshotNames {
  fun isShopeePay(name: String) = name.startsWith("screenshot", ignoreCase = true) && name.contains("shopee", ignoreCase = true)
}
