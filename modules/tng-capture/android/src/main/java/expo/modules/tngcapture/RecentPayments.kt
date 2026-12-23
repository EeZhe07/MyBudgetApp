package expo.modules.tngcapture

// A ShopeePay payment seen lately, by "alert" or by "screenshot". pairedId is the same payment seen the other way.
internal data class RecentPayment(val id: String, val via: String, val amountSen: Long, val time: Long, val pairedId: String? = null)

// One payment can arrive both as an alert and as a screenshot, and must become one draft. The second is
// dropped when it has the same amount within 10 minutes. Each payment is paired at most once, so paying
// the same amount twice still gives two drafts.
internal object RecentPayments {
  private const val WINDOW = 600_000L
  private const val KEEP = 50

  // Whether this payment already came the other way, and the list to remember next.
  fun add(recent: List<RecentPayment>, payment: RecentPayment): Pair<Boolean, List<RecentPayment>> {
    if (recent.any { it.pairedId == payment.id }) return true to recent
    if (recent.any { it.id == payment.id }) return false to recent
    val other = recent.filter {
      it.via != payment.via && it.pairedId == null && it.amountSen == payment.amountSen && Math.abs(it.time - payment.time) <= WINDOW
    }.minByOrNull { Math.abs(it.time - payment.time) }
    return if (other != null) true to recent.map { if (it === other) it.copy(pairedId = payment.id) else it }
      else false to (recent + payment).takeLast(KEEP)
  }
}
