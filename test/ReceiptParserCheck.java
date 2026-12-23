import expo.modules.tngcapture.Receipt;
import expo.modules.tngcapture.ReceiptLine;
import expo.modules.tngcapture.ReceiptParser;
import expo.modules.tngcapture.RecentPayment;
import expo.modules.tngcapture.RecentPayments;
import expo.modules.tngcapture.ScreenshotNames;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

// Run like TngParserCheck: against the compiled Kotlin classes, with a JDK. Every name and amount is made up.
class ReceiptParserCheck {
    // The page after paying a shop with Coins, laid out as on a 900 px wide phone.
    private static Page paidWithCoins() {
        return new Page()
                .add("14:25", 56, 32, 136, 60).add("59", 798, 36, 824, 56)
                .add("RM90.00", 294, 360, 606, 416).add("30 Jun 2026, 03:15PM", 292, 468, 608, 498)
                .add("Pay", 100, 610, 152, 642).add("Simple Finance.", 166, 610, 266, 624)
                .add("MANTAP", 96, 694, 214, 722).add("RM1*", 268, 694, 436, 752)
                .add("SAMPLE TEA DEAL", 64, 762, 436, 804).add("on ShopeePay App", 146, 812, 352, 836)
                .add("*Applicable storewide. Limited quantities available.", 44, 882, 524, 896)
                .add("m", 76, 976, 108, 1008).add("KEDAI CONTOH J", 158, 978, 556, 1008)
                .add("You Paid", 56, 1112, 198, 1142).add("RM77.50", 678, 1112, 844, 1140)
                .add("Purchase Amount", 56, 1226, 314, 1256).add("RM90.00", 698, 1226, 844, 1254)
                .add("Redeemed 1,250 Coins", 56, 1306, 388, 1336).add("- RM12.50", 698, 1306, 844, 1334)
                .add("Rewards", 64, 1454, 204, 1484).add("15 Coins (RM0.15)", 166, 1554, 434, 1586)
                .add("Share", 662, 1578, 732, 1604).add("Order Details", 56, 1774, 266, 1804).add("OK", 426, 1864, 474, 1892);
    }

    private static Page plain(String shop) {
        return new Page().add("RM8.50", 330, 360, 570, 416).add("3 Dec 2026, 12:05AM", 292, 468, 608, 498)
                .add(shop, 158, 578, 556, 608).add("Rewards", 64, 754, 204, 784).add("Order Details", 56, 900, 266, 930);
    }

    public static void main(String[] args) {
        Receipt coins = paidWithCoins().read();
        check(paid(coins, 7750, "KEDAI CONTOH J"), "Record what was paid, not the price before Coins: " + coins);
        check(at(2026, 6, 30, 15, 15) == coins.getPaidAt(), "Read the time printed on the page");

        Receipt noCoins = plain("KOPI CONTOH").read();
        check(paid(noCoins, 850, "KOPI CONTOH"), "Without Coins the heading is the amount: " + noCoins);
        check(at(2026, 12, 3, 0, 5) == noCoins.getPaidAt(), "12:05AM is just after midnight");

        check(unclear(paidWithCoins().without("RM77.50").read()), "You Paid without an amount is not guessed");
        check(unclear(paidWithCoins().without("You Paid").without("RM77.50").read()), "A price with Coins taken off is not the amount paid");
        check(none(paidWithCoins().change("RM77.50", "RM0.00").read()), "Coins paid for everything");
        check(paid(paidWithCoins().change("RM77.50", "RM 1,077.50").read(), 107750, "KEDAI CONTOH J"), "Amount with thousands");
        check(unclear(paidWithCoins().change("RM77.50", "RM77.5").read()), "A cut-off amount is not guessed");
        check(unclear(paidWithCoins().change("Rewards", "Refunded").read()), "A refunded payment is not recorded by itself");
        Receipt noTime = paidWithCoins().without("30 Jun 2026, 03:15PM").read();
        check(noTime.getPaidAt() == null && paid(noTime, 7750, "KEDAI CONTOH J"), "No printed time still records the payment");
        Receipt badTime = paidWithCoins().change("30 Jun 2026, 03:15PM", "30 Feb 2026, 03:15PM").read();
        check(badTime.getPaidAt() == null && paid(badTime, 7750, "KEDAI CONTOH J"), "Not a real date still records the payment");

        Page longName = plain("KEDAI MAKANAN DAN MINUMAN").add("CONTOH SDN BHD", 158, 616, 420, 646);
        check(paid(longName.read(), 850, "KEDAI MAKANAN DAN MINUMAN CONTOH SDN BHD"), "A shop name on two lines");
        check(plain("Top Up").read().getStatus().equals("unclear"), "A top-up is not a purchase");
        check(plain("Transfer to SAMPLE PERSON").read().getStatus().equals("unclear"), "A transfer is not a purchase");
        check(none(plain("KOPI CONTOH").add("Payment Failed", 300, 520, 600, 550).read()), "A failed payment");
        check(none(new Page().add("Pay To", 200, 30, 300, 60).add("KOPI CONTOH", 300, 180, 500, 210)
                .add("Pay Amount", 30, 250, 200, 280).add("RM8.50", 30, 300, 200, 350).add("Next", 400, 870, 480, 900).read()),
                "The page before paying");
        check(none(new Page().add("RM8.50", 30, 300, 200, 350).add("SAMPLE PHONE CASE", 30, 400, 400, 430)
                .add("Buy Now", 400, 870, 480, 900).read()), "A shopping page");
        check(none(new Page().read()), "A picture without text");

        for (String name : new String[] {"Screenshot_2026-12-23-10-20-30-123_com.shopeepay.my.jpg", "Screenshot_20261223_102030_ShopeePay.jpg",
                "Screenshot_2026-12-23-10-20-30-123_com.shopee.my.png"}) {
            check(ScreenshotNames.INSTANCE.isShopeePay(name), "ShopeePay screenshot: " + name);
        }
        for (String name : new String[] {"Screenshot_2026-12-23-10-20-30-123_com.whatsapp.jpg", "Screenshot_20261223-102030.png", "IMG_shopee.jpg", "shopeepay.png"}) {
            check(!ScreenshotNames.INSTANCE.isShopeePay(name), "Other picture: " + name);
        }
        checkSamePayment();
        System.out.println("Receipt parser checks passed");
    }

    // A payment seen both as an alert and as a screenshot is one draft; two payments are always two.
    private static void checkSamePayment() {
        Seen seen = new Seen();
        check(!seen.add("alert-1", "alert", 850, 0), "The first alert is a draft");
        check(seen.add("shot-1", "screenshot", 850, 5), "Its screenshot is the same payment");
        check(seen.add("shot-1", "screenshot", 850, 5), "That screenshot read again is still the same payment");
        check(!seen.add("alert-1", "alert", 850, 0), "An alert read again keeps its own draft");
        check(!seen.add("shot-2", "screenshot", 850, 7), "A second payment of the same amount is another draft");
        check(seen.add("alert-2", "alert", 850, 8), "Its alert comes after the screenshot");
        check(!seen.add("alert-3", "alert", 850, 9), "A third payment is not dropped");
        check(!seen.add("alert-4", "alert", 850, 9), "Two alerts are two payments");
        Seen apart = new Seen();
        check(!apart.add("alert-1", "alert", 850, 0) && !apart.add("shot-1", "screenshot", 850, 11), "Too far apart");
        check(!apart.add("shot-2", "screenshot", 860, 0), "Another amount");
    }

    private static final class Seen {
        private List<RecentPayment> recent = new ArrayList<>();
        boolean add(String id, String via, long sen, int minute) {
            kotlin.Pair<Boolean, List<RecentPayment>> result = RecentPayments.INSTANCE.add(recent, new RecentPayment(id, via, sen, minute * 60_000L, null));
            recent = result.getSecond();
            return result.getFirst();
        }
    }

    private static final class Page {
        private final List<ReceiptLine> lines = new ArrayList<>();
        Page add(String text, int left, int top, int right, int bottom) { lines.add(new ReceiptLine(text, left, top, right, bottom)); return this; }
        Page without(String text) {
            check(lines.removeIf(line -> line.getText().equals(text)), "Line to remove: " + text);
            return this;
        }
        Page change(String from, String to) {
            boolean found = false;
            for (int index = 0; index < lines.size(); index++) {
                ReceiptLine line = lines.get(index);
                if (!line.getText().equals(from)) continue;
                lines.set(index, new ReceiptLine(to, line.getLeft(), line.getTop(), line.getRight(), line.getBottom()));
                found = true;
            }
            check(found, "Line to change: " + from);
            return this;
        }
        // The text recogniser gives lines in no fixed order.
        Receipt read() { List<ReceiptLine> mixed = new ArrayList<>(lines); java.util.Collections.reverse(mixed); return ReceiptParser.INSTANCE.read(mixed); }
    }

    private static boolean paid(Receipt receipt, long sen, String merchant) {
        return receipt.getStatus().equals("payment") && receipt.getAmountSen() == sen && merchant.equals(receipt.getMerchant());
    }
    private static boolean unclear(Receipt receipt) { return receipt.getStatus().equals("unclear"); }
    private static boolean none(Receipt receipt) { return receipt.getStatus().equals("none"); }
    private static long at(int year, int month, int day, int hour, int minute) {
        return LocalDateTime.of(year, month, day, hour, minute).atZone(ZoneId.of("Asia/Kuala_Lumpur")).toInstant().toEpochMilli();
    }
    private static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }
}
