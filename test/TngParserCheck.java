import expo.modules.tngcapture.AiClassifier;
import expo.modules.tngcapture.CapturedPayment;
import expo.modules.tngcapture.TngAlertParser;

class TngParserCheck {
    public static void main(String[] args) {
        check("account credited RM 39.20".equals(TngAlertParser.INSTANCE.aiEvidence("Alex 123456", "account 1234 credited RM 39.20")), "Only transaction words and amounts reach AI");
        check(TngAlertParser.INSTANCE.aiEvidence("OTP", "Pay RM 39.20 with 123456") == null, "Skip code notices");
        check(TngAlertParser.INSTANCE.aiEvidence("Promotion", "Get RM 8.00") == null, "Skip promotions");
        String alipayBody = "You have paid RM0.13 at PINDUODUO";
        CapturedPayment alipay = parse("ALIPAY+ PAYMENT", alipayBody, false);
        check(alipay != null && alipay.getAmountSen() == 13 && "expense".equals(alipay.getType())
                && "PINDUODUO".equals(alipay.getMerchant()), "TNG Alipay+ purchase");
        check(parse("ALIPAY+ PAYMENT FAILED", alipayBody, false) == null, "Reject failed Alipay+ title");
        check(TngAlertParser.INSTANCE.parseNotice("ALIPAY+ PAYMENT", alipayBody, "bsn", false) == null,
                "Alipay+ alert is scoped to TNG");
        CapturedPayment transfer = parse("DuitNow Transfer is successful!",
                "You have successfully transferred RM 1.00 to TEST RECIPIENT.", false);
        check(transfer != null && transfer.getAmountSen() == 100, "Real transfer amount");
        check("transfer".equals(transfer.getType()), "Real transfer type");
        check("TEST RECIPIENT".equals(transfer.getMerchant()), "Recipient");
        CapturedPayment titled = parse("Transfer Successful", "You have successfully transferred RM 18.00 to TEST RECIPIENT.", false);
        check(titled != null && titled.getAmountSen() == 1800 && "transfer".equals(titled.getType())
                && "TEST RECIPIENT".equals(titled.getMerchant()), "Other TNG transfer titles keep the recipient");
        check(parse("Transfer unsuccessful", "You have successfully transferred RM 18.00 to TEST RECIPIENT.", false) == null,
                "Reject unsuccessful transfer titles");
        for (String title : new String[] {"Transfer not successful", "Transfer Not Successful!", "Transfer was not successful"}) {
            check(parse(title, "You have successfully transferred RM 18.00 to TEST RECIPIENT.", false) == null,
                    "Reject transfer titles that say it was not successful");
        }
        check(parse("Transfer Successful", "Transfer RM 18.00 and earn rewards!", false) == null,
                "Other TNG transfer titles still need the exact sentence");
        check(parse("DuitNow Transfer is successful!",
                "You have successfully transferred RM 1,234.56 to TEST RECIPIENT.", false).getAmountSen() == 123456,
                "Grouped amount in sen");
        check(parse("DuitNow Transfer is successful!",
                "You have successfully transferred RM 1.00 to \u6d4b\u8bd5\u7528\u6237.", false) != null, "Unicode recipient");
        String[] rejected = {
                "You have successfully transferred RM 0.00 to TEST RECIPIENT.",
                "You have successfully transferred RM 1.0 to TEST RECIPIENT.",
                "You have successfully transferred RM 12,34.56 to TEST RECIPIENT.",
                "You have received RM 1.00 from TEST RECIPIENT.",
                "Please approve your RM 1.00 transfer.",
                "Transfer RM 1.00 and earn rewards!"
        };
        for (String body : rejected) {
            check(parse("DuitNow Transfer is successful!", body, false) == null, "Reject ambiguous wording");
        }
        check(parse("Transfer failed", "You have successfully transferred RM 1.00 to TEST RECIPIENT.", false) == null,
                "Reject failed title");
        check(parse("Test purchase complete", "Paid RM8.00 to Demo Cafe", false) == null, "Keep fixtures synthetic");
        check(parse("Test purchase complete", "Paid RM8.00 to Demo Cafe", true).getAmountSen() == 800,
                "Preserve synthetic purchase");
        CapturedPayment incoming = parse("Money received", "TEST SENDER has transferred RM500.00 to you", false);
        check(incoming != null && incoming.getAmountSen() == 50000 && "incoming_transfer".equals(incoming.getType()),
                "Incoming Touch 'n Go transfer");
        check(incoming.getMerchant() == null, "Sender name stays out of storage");
        String incomingTitle = "You’ve received money!";
        String expanded = "TEST SENDER has transferred RM 500.00 to you.\nTap here to check the transaction details.";
        CapturedPayment withFooter = parse(incomingTitle, expanded, false);
        check(withFooter != null && withFooter.getAmountSen() == 50000 && "incoming_transfer".equals(withFooter.getType()),
                "Incoming Touch 'n Go alert with transaction-details footer");
        check(!TngAlertParser.INSTANCE.isGoPlusCashMovement(incomingTitle, expanded), "Incoming transfer stays eligible");
        check(TngAlertParser.INSTANCE.isGoPlusCashMovement("Cash In Successful",
                "You have successfully cashed in RM500.00 into your GO+ account."), "Ignore GO+ cash-in alert");
        check(TngAlertParser.INSTANCE.isGoPlusCashMovement("Cash-out transaction", "GO+ cash out of RM 500.00 completed."),
                "Ignore GO+ cash-out alert even when it contains transaction keywords");
        check(!TngAlertParser.INSTANCE.isGoPlusCashMovement("Cash In Successful", "RM500.00 added to your wallet."),
                "GO+ filter is scoped to GO+");
        check(parse("TEST SENDER has transferred RM500.00 to you", "", false).getAmountSen() == 50000,
                "Incoming transfer wording in notification title");
        check(parse("Transfer pending", "TEST SENDER has transferred RM500.00 to you", false) == null,
                "Pending outside the ledger");
        check(!TngAlertParser.INSTANCE.isPaymentLike("App update", "New features are available"), "Ignore ordinary alerts");
        check(!TngAlertParser.INSTANCE.isPaymentLike("Cashback offer", "Earn RM 10 on your next payment"), "Ignore promotions");
        check(!TngAlertParser.INSTANCE.isPaymentLike("Transfer approval", "TAC for RM 500.00"), "Ignore approval alerts");
        check(TngAlertParser.INSTANCE.isPaymentLike("Transfer notification", "RM 500.00 sent"), "Flag payment-like alerts for diagnosis");
        String bsnBody = "DuitNow to TEST RECIPIENT - RM 500.00 on 02/01/2020 11:00 PM successful. Didn't do this? Contact the bank.";
        for (String title : new String[] {"DuitNow Transfer", "DuitNow QR", "Duitnow Transfer/ DuitNow QR"}) {
            CapturedPayment bsn = TngAlertParser.INSTANCE.parseNotice(title, bsnBody, "bsn", false);
            check(bsn != null && bsn.getAmountSen() == 50000 && "transfer".equals(bsn.getType()) && bsn.getMerchant() == null,
                    "Completed myBSN notification");
        }
        check(TngAlertParser.INSTANCE.parseNotice("DuitNow Transfer", bsnBody.replace("successful", "pending"), "bsn", false) == null,
                "Ignore unfinished myBSN transfers");
        check(TngAlertParser.INSTANCE.parseNotice("DuitNow Transfer", bsnBody.replace("successful", "was not successful"), "bsn", false) == null,
                "Ignore unsuccessful myBSN transfers");
        check(TngAlertParser.INSTANCE.parseNotice("DuitNow Transfer",
                "DuitNow to TEST RECIPIENT-RM500.00 on\n02/01/2020 01:02:03 AM successful. Didn't do this? Call Contact Centre.",
                "bsn", false).getAmountSen() == 50000, "Expanded myBSN transfer");
        check(TngAlertParser.INSTANCE.parseNotice("DuitNow Transfer",
                "DuitNow to TEST RECIPIENT\u200ERM500.00 on 02/01/2020 01:02:03 AM successful. Didn't do this? Call Contact Centre.",
                "bsn", false).getAmountSen() == 50000, "Transfer without a visible separator before the amount");
        CapturedPayment qr = TngAlertParser.INSTANCE.parseNotice("DuitNow QR",
                "Successful DuitNow QR to TEST MERCHANT\n- RM6.00 on 03/01/2020 10:20:30 PM. Call Contact Centre if you did not perform this txn",
                "bsn", false);
        check(qr != null && qr.getAmountSen() == 600 && "expense".equals(qr.getType()), "Expanded myBSN QR payment");
        CapturedPayment received = TngAlertParser.INSTANCE.parseNotice("Duitnow Fund Received",
                "You've just received RM 1,000.00 in your account ending ***1234. REF:\nTEST REFERENCE",
                "bsn", false);
        check(received != null && received.getAmountSen() == 100000 && "income".equals(received.getType()) && received.getMerchant() == null,
                "myBSN funds received keeps only the amount and direction");
        check(TngAlertParser.INSTANCE.parseNotice("DuitNow Transfer", bsnBody, "hlb", false) == null,
                "myBSN wording is specific to myBSN");
        for (String provider : new String[] {"bsn", "hlb", "shopeepay"}) {
            CapturedPayment paid = TngAlertParser.INSTANCE.parseNotice(
                    "Payment successful", "You have successfully paid RM 12.70 to TEST STORE.", provider, false);
            check(paid != null && paid.getAmountSen() == 1270 && "expense".equals(paid.getType()), "Completed payment");
            check(TngAlertParser.INSTANCE.parseNotice("Approve payment", "Approve payment of RM 12.70.", provider, false) == null,
                    "Approvals are excluded");
        }
        CapturedPayment ifast1 = TngAlertParser.INSTANCE.parseNotice("iFAST Pay: Card Payment",
                "Payment successful. You've paid MYR 12.34 to DEMO-CAFE.", "ifast", false);
        check(ifast1 != null && ifast1.getAmountSen() == 1234 && "DEMO-CAFE".equals(ifast1.getMerchant())
                && "expense".equals(ifast1.getType()), "iFAST card payment keeps merchant and amount in sen");
        CapturedPayment ifast2 = TngAlertParser.INSTANCE.parseNotice("iFAST Pay: Card Payment",
                "Payment successful. You've paid MYR 56.78 to TEST- SHOP.", "ifast", false);
        check(ifast2 != null && ifast2.getAmountSen() == 5678 && "TEST- SHOP".equals(ifast2.getMerchant())
                && "expense".equals(ifast2.getType()), "iFAST merchant spacing is retained");
        check(TngAlertParser.INSTANCE.parseNotice("Promo: iFAST Pay: Card Payment",
                "Payment successful. You've paid MYR 12.34 to DEMO-CAFE.", "ifast", false) == null,
                "iFAST capture requires exact provider title");
        for (String body : new String[] {
                "Payment successful. You've paid USD 12.34 to DEMO-CAFE.",
                "Payment failed. You've paid MYR 12.34 to DEMO-CAFE.",
                "Payment successful. You've paid MYR 12.34 to DEMO-CAFE. Promo offer",
                "Payment successful. You've paid MYR 12.34 to DEMO-CAFE"
        }) {
            check(TngAlertParser.INSTANCE.parseNotice("iFAST Pay: Card Payment", body, "ifast", false) == null,
                    "iFAST excludes nonmatching card alerts");
        }
        check(TngAlertParser.INSTANCE.parseNotice("Payment successful",
                "You have successfully paid RM 12.34 to DEMO-CAFE.", "ifast", false) == null,
                "iFAST doesn't fall through to generic payment matching");
        String hlbBody = "HLB: You have received a transfer of RM0.01 into your bank account ending 1234 @09/12/2026 16:46:12";
        CapturedPayment hlb = TngAlertParser.INSTANCE.parseNotice("Transaction Notice", hlbBody, "hlb", false);
        check(hlb != null && hlb.getAmountSen() == 1 && "income".equals(hlb.getType()) && hlb.getMerchant() == null,
                "HLB Connect money received");
        check(TngAlertParser.INSTANCE.parseNotice("Transaction Notice",
                hlbBody.replace("RM0.01", "RM1,250.00"), "hlb", false).getAmountSen() == 125000, "HLB amount with thousands");
        check(TngAlertParser.INSTANCE.parseNotice("Transaction Notice", hlbBody, "bsn", false) == null,
                "HLB wording only counts for HLB Connect");
        check(TngAlertParser.INSTANCE.parseNotice("Transaction pending", hlbBody, "hlb", false) == null,
                "Ignore unfinished HLB transfers");
        checkAiReplies();
        System.out.println("TNG parser checks passed");
    }

    // The background reader must read ILMU's replies as the app does: test/fixtures/notice-replies.tsv
    // is also checked against lib/ai-core.js by test/background-ai.test.mjs.
    private static void checkAiReplies() {
        java.util.List<String> lines;
        try {
            lines = java.nio.file.Files.readAllLines(java.nio.file.Paths.get("test", "fixtures", "notice-replies.tsv"));
        } catch (java.io.IOException error) {
            throw new AssertionError("Run from the project folder: " + error);
        }
        int rows = 0;
        for (String line : lines) {
            if (line.isEmpty() || line.startsWith("#")) continue;
            String[] column = line.split("\t", -1);
            Object type = column[2].equals("-") ? null : column[2];
            String raw = column[3];
            Object amount = raw.equals("-") || raw.equals("null") ? null
                    : raw.startsWith("\"") ? raw.substring(1, raw.length() - 1)
                    : raw.contains(".") ? (Object) Double.parseDouble(raw) : (Object) Long.parseLong(raw);
            String got = AiClassifier.INSTANCE.decide(column[1], type, amount).getLabel();
            check(got.equals(column[4]), "AI reply '" + column[0] + "': expected " + column[4] + ", got " + got);
            rows++;
        }
        check(rows >= 15, "AI reply examples found");
    }

    private static CapturedPayment parse(String title, String body, boolean synthetic) {
        return TngAlertParser.INSTANCE.parse(title, body, synthetic);
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
}
