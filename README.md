![MyBudgetApp — From your first kopi to your monthly budget.](docs/screenshots/readme-cover.png)

<p align="center"><a href="https://github.com/EeZhe07/MyBudgetApp/releases/download/v1.0.0-preview.1/MyBudgetApp.apk"><strong>Download MyBudgetApp for Android ↓</strong></a> &nbsp; · &nbsp; <a href="https://github.com/EeZhe07/MyBudgetApp/releases/tag/v1.0.0-preview.1">Preview release notes</a></p>

<p align="center"><a href="https://github.com/EeZhe07/MyBudgetApp/actions/workflows/tests.yml"><img src="https://github.com/EeZhe07/MyBudgetApp/actions/workflows/tests.yml/badge.svg" alt="tests"></a> <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a></p>

Your cash, bank accounts and e-wallets sit side by side in one Android app. Open it at breakfast to jot down RM5. Come back on Monday to see how much you spent eating out and which payments explain the change.

**Let payment notifications do the typing.** MyBudgetApp turns supported Android payment alerts into drafts in your payment inbox. Check the amount, choose the account and category, then record the payment with a tap.

| Your month at a glance | Record it in your own words | Where the money went |
| :---: | :---: | :---: |
| [![Monthly ledger with a budget, daily allowance and recent records](docs/screenshots/monthly-ledger.png)](docs/screenshots/monthly-ledger.png) | [![The helper showing a recorded RM5 breakfast in TnG and an Undo action](docs/screenshots/record-with-ask.png)](docs/screenshots/record-with-ask.png) | [![Insights showing spending by category and a breakdown chart](docs/screenshots/spending-insights.png)](docs/screenshots/spending-insights.png) |

*Android emulator previews with demo records. Tap an image for the full-size view.*

## From “breakfast 5, tng” to a balanced wallet

1. **Set up your wallets.** Add cash, a bank or an e-wallet in **Assets**, enter an opening balance, then choose **Helper default**. The helper uses that account when you leave the wallet out.
2. **Tap Ask and type as you speak.** Try `breakfast 5, tng`, `sarapan RM5, TNG` or `早餐 5，TNG`. You can also dictate with your phone keyboard. Meals and coffee fill in a slip as you type, so you can check the wallet and category before tapping **Record**. A clear entry saves immediately and stays on its slip: tap it to edit, or **Undo** to reverse the message. Ask keeps up to 10 messages from the past three days.
3. **Tell it when money moves.** A salary credits the receiving account. A top-up between two of your own wallets moves the balance across both. If the source is unclear, the helper asks which wallet funded it.
4. **Find the habit behind the total.** Open **Insights → Weekly review** for the last Monday–Sunday, or **Monthly review** for the last calendar month. See which category changed, read a suggestion based on recorded spending, and open the individual payments.

> **Try it in your own words**
>
> `午餐 RM12，Grab RM8，都是 TNG` · Record two expenses from the same wallet.
>
> `Kenapa bulan ni belanja banyak?` · Compare spending with the previous period.
>
> `How much did I spend eating out this week?` · See the total and the records behind it.

## Automatically capture payments from notifications

1. In **Settings**, grant **Notification access**. Open **Payment apps** and enable the providers you use.
2. When a supported payment alert arrives, open **Payment inbox** to review, edit or decline the draft.
3. Record the draft to update the relevant account and ledger.

Capture runs on your device and works without an ILMU key. Supported apps include Touch ’n Go, myBSN, HLB Connect, ShopeePay and iFAST Pay. Each provider matches specific notification wording. The latest source also recognizes TNG **ALIPAY+ PAYMENT** alerts such as `You have paid RM0.13 at PINDUODUO` as purchase drafts. The preview APK above predates that rule and the redesigned Settings.

Alerts with other wording can go to ILMU when **AI for unfamiliar alerts** is on. Only filtered transaction words and RM amounts are sent, and an answer only counts if its amount appears in the alert. In Direct mode this happens as soon as the alert arrives, even with the app closed: Android keeps its own copy of your key, encrypted with Android Keystore and left out of backups, and retries when the phone is back online. With the USB helper, queued alerts are sent the next time you open the app.

### ShopeePay payments, from a screenshot

ShopeePay may not send an Android notification after you pay a shop's QR. Screenshot the page it shows after paying instead:

1. Turn on **Settings → ShopeePay screenshots** and choose **Allow all** when Android asks about photos. With limited access, Android hides new screenshots from the app. Allow notifications too, so you get an alert to tap.
2. Pay as usual and screenshot the page with the amount. A draft arrives in **Payment inbox** with the shop, the time and what you paid. If you used Coins, that is the **You Paid** amount, not the price.

This needs a phone that puts the app's name in the screenshot's file name, such as `Screenshot_…_com.shopeepay.my.jpg`. The app passes over every other picture by name, without opening it. On other phones, or without photo access, share the screenshot and choose **ShopeePay receipt**.

Pictures are read on the phone by Google's ML Kit, which works offline. The app never uploads them; ML Kit itself may send Google [usage and performance data](https://developers.google.com/ml-kit/android-data-disclosure). If the amount is unclear, the app says so instead of guessing.

## What else fits in the ledger?

| If you want to… | Open… |
| --- | --- |
| See what you can spend today | **Home** for the monthly budget, remaining balance and daily allowance. |
| Keep up with subscriptions and bills | **Settings → Scheduled transactions**. It points out payments that repeat weekly, monthly or yearly, and you choose whether to schedule them. A schedule can record a fixed amount for you, or wait for the payment when the bill changes. A payment already in the ledger is linked, not recorded twice. |
| Remember credit-card payments | The card’s page in **Assets** (add it as a liability). Enter its statement day and due day, and it shows what is left to pay, reminds you, and stops once the full amount is recorded as paid. You can type the bank’s amount if it differs. **Record payment** only adds a record; the app never moves money. |
| Track savings, debts and balances | **Assets** for accounts and liabilities, or **Savings goals** on Home to track a goal. |
| Take your data with you | **Settings → Backups and exports** for a JSON backup, restore or CSV export. |
| Enter a purchase from the launcher | The Android quick-entry widget or an app shortcut. |
| Change how the app looks | **Settings → Appearance** to follow the phone, or to stay on Light or Dark. Home screen widgets always follow the phone. |

Existing installations migrate older AsyncStorage and SQLite records on first launch. If your records are only in Supabase, download them with the old installation before switching. Settings accepts versions 1–5 of the JSON backup and exports version 5, which app versions before 1.3.0 cannot restore. Keep exported files private because they contain readable financial records.

### How balances and imports work

- Home, Assets, Insights, the widget and spending reviews count activity through today. Future entries stay available in **Records**. A repayment reduces the original purchase's spending as soon as its date arrives. Cash flow shows the money on the date it moved.
- For a transfer, the helper asks for any missing source or destination. The default account still applies to income and expenses.
- **Settings → Import transactions** accepts CSV, XML and Excel files up to 20 MB and 60 transaction rows per batch. Check the credit and debit columns, review any direction warnings and switch on excluded duplicates only if they are separate payments.
- Before replacing an existing ledger from a file, the app saves one recovery copy in its local database. **Settings → Backups and exports → Undo last restore** returns to that ledger and its pending payment reviews. Undo discards subsequent changes and consumes the copy. Export a backup first to preserve those changes.

### SQLite migration

Accounts, transactions, goals and recurring rules are stored as individual rows. Each row preserves the original record and has an integer amount in sen. Account and date indexes support transaction queries. Categories and budget settings remain in the budget table. Writes check the displayed ledger revision, and transaction deletion rechecks the selected record against current data. Existing JSON exports remain portable. Export a backup before updating if you may need to return to an earlier app build, which cannot read the new database layout.

## What works offline?

The ledger and its SQLite database live on your phone. Manual recording, simple meal and coffee shorthand, spending calculations, and the built-in review shortcuts work offline.

Free-form messages in English, Malay, Chinese or a mix use **ILMU GLM‑5.3‑Flash**. Choose how the app reaches it in **Settings → AI helper**:

- **Direct.** Paste your own ILMU API key. The app keeps it in Android secure storage and calls ILMU itself, up to 200 AI requests a day, shared with background alert reading. Nothing needs to run on your computer.
- **USB helper.** A small Node.js backend on your computer holds the key, so it never reaches the phone. The app can also use a helper at another HTTPS address.

Either way, a request sends the message, any clarification turns, the date, and account and category names and IDs. Your balances and transaction history stay on the phone. Direct mode is in the latest source; the preview APK above predates it and supports the USB helper only.

## How it's built

```mermaid
flowchart LR
  subgraph Phone["Android phone"]
    UI["React Native UI<br/>(Expo SDK 54)"] --> Ledger["Ledger logic<br/>lib/budget-store.js"]
    Ledger --> DB[("SQLite<br/>mybudget.db")]
    Alerts["Payment notifications"] --> Listener["Kotlin listener<br/>modules/tng-capture"]
    Listener --> Inbox["Payment inbox drafts"]
    Inbox --> UI
    DB --> Widget["Home-screen widgets"]
  end
  UI -- "Direct mode" --> ILMU["ILMU API"]
  UI -- "USB helper mode" --> Helper["Node.js helper<br/>backend/server.mjs"]
  Helper --> ILMU
```

| Part | What it does |
| --- | --- |
| `App.js`, `screens/` | React Native screens for the ledger, entry keypad, insights, assets and settings. |
| `lib/budget-store.js`, `lib/budget-db.js` | Balance, transfer and budget rules on top of an on-device SQLite database, including migration from older AsyncStorage records. |
| `modules/tng-capture/` | A native Expo module in Kotlin. An Android `NotificationListenerService` matches supported payment alerts and queues them as drafts until you accept, edit or decline them. In Direct mode, `AiBackground` sends alerts it cannot read to ILMU with the same instructions and checks as `lib/ai-core.js`. `ScreenshotCapture` finds or receives ShopeePay screenshots, and `ReceiptParser` reads the payment from their text. |
| `lib/import-transactions.js` | Reads bank-statement spreadsheets and AI-extracted receipt or statement images into reviewable drafts, flagging duplicates. |
| `lib/ai-core.js`, `lib/ilmu-client.js`, `backend/server.mjs` | The AI helper in Direct or USB helper mode. Requests are validated before they reach ILMU, and Direct mode has a daily request cap. |
| `widgets/` | Android home-screen widgets for the budget overview and quick entry. |
| `test/` | Node.js tests (`node:test` with `node:sqlite`) for the ledger, import, backup and AI request logic. GitHub Actions runs them on every push to `main` and every pull request. |

## Run it on Android

Download the latest **MyBudget-v….apk** from [Releases](https://github.com/EeZhe07/MyBudgetApp/releases) on an ARM64 Android phone and open it. Android asks once to allow installs from your browser. The app checks for a newer release once a day (**Settings → App updates**), and installing the new APK over the old one keeps your records.

**Coming from the v1.0.0 preview?** The preview APK (2 December 2026) was signed with a different key, so Android won't install a newer release over it. Move your records across first:

1. In the preview, open **Settings → Backups and exports** and export a JSON backup. Keep the file somewhere outside the app.
2. Uninstall the preview. This deletes its records from the phone.
3. Install the latest **MyBudget-v….apk**, open **Settings → Backups and exports** and restore the backup.

Releases from v1.1.0 on are signed with the same key, so later updates install over them and keep your records.

To build it yourself, follow the development instructions below. Test builds install as a separate app (`com.shingyeeang.mybudgetapp.test`) with their own data.

<details>
<summary><strong>Connect the free-form AI helper over USB</strong></summary>

With Node.js 22.13 or newer installed, create `backend/.env` in the checkout. The file is ignored by Git.

```dotenv
ILMU_API_KEY=your_key_here
ILMU_MODEL=ilmu-glm-5.3-flash
ILMU_VISION_MODEL=ilmu-vision-v1.3
```

The text helper uses `ILMU_MODEL`; receipt and statement images use the separate vision model. The default is `ilmu-vision-v1.3`.

Connect your phone with USB debugging enabled. In PowerShell, forward the local port and start the server.

```powershell
adb -d reverse tcp:4319 tcp:4319
npm.cmd run helper
```

Keep the server running and the phone connected for free-form requests. Repeat the forwarding command after reconnecting. For an emulator, use `adb -e reverse tcp:4319 tcp:4319`.

</details>

<details>
<summary><strong>Build from source and run the developer checks</strong></summary>

### Development build

Install Node.js 20.19 or newer, Android Studio with SDK Platform 36 and Platform-Tools, and a compatible JDK (17 is recommended). Put `adb` on PATH. Open an emulator in Android Studio or connect an Android phone with USB debugging enabled. Use a data cable and accept the debugging prompt on the phone. [Expo Android setup](https://docs.expo.dev/get-started/set-up-your-environment/?platform=android&device=physical&mode=development-build&buildEnv=local)

Run from the project directory in PowerShell.

```powershell
npm.cmd ci
adb devices
$env:MYBUDGETAPP_TEST_BUILD = '1'
npx.cmd expo prebuild --platform android
npm.cmd run android -- --device
```

Select the emulator first. The environment variable generates **MyBudgetApp**, which installs under `com.shingyeeang.mybudgetapp.test` with its own data. Keep the original app installed if it has records you want to preserve. If switching between variants in an existing generated `android` directory, regenerate it with `npx.cmd expo prebuild --clean --platform android` after checking it contains no manual native edits. The app uses a native build and Metro serves JavaScript during debug runs.

If CMake reports paths longer than 260 characters on Windows, use shorter paths for the checkout and Gradle cache. Mapping the folder *above* the project to a drive letter works without moving anything; mapping the project itself breaks Expo autolinking, which stops searching at the drive root.

```powershell
subst M: (Split-Path (Get-Location))   # project is now M:\MyBudgetApp; undo with: subst M: /D
```

Gradle 8.14 cannot run on Java 25, including the JDK bundled with recent Android Studio releases. Point `JAVA_HOME` at a JDK 17 or 21 for the build.

Run the JavaScript tests with `npm.cmd test`.

### Emulator checks

1. Restore `redesign-preview.json` on the test installation, or add one account named **Touch ’n Go**. Open **Settings → Payment apps → Replay synthetic TNG samples**. The sample action produces three pending drafts, including two distinct RM8 Demo Cafe payments. Spending changes only after you record a draft.
2. Tap **Accept** on one RM8 sample. Tap **Decline** on the other. Open **Edit** on the Demo Bookshop sample and close it to check that the draft stays pending. Open it again, change the amount or category and confirm it. Compare Records, the TNG wallet and the **Budget Overview** widget.
3. Add a manual RM50 transfer from another account to TNG. Spending should still show RM8. Export a JSON backup via the Android share sheet and restore it on the test installation. Compare balances, transfers, categories, goals and the budget.

### Phone checks

Connect the phone over USB and run the same command with the side-by-side build selected. In Settings, enable Touch ’n Go under **Payment apps** and grant access under **Enable notification access**. Return to the home screen before your next TNG payment.

The capture card should read **Listening for payment alerts** and, after a payment, show when the last alert arrived. If it says Android is not sending alerts, tap **Reconnect alert reading**; if that does not help, turn notification access off and on. Set the app's battery usage to **Unrestricted** when prompted. **Settings → AI helper → Test connection** checks the helper and explains what to start if it is offline.

Live capture recognizes the English **DuitNow Transfer is successful!** notification and creates a pending transfer with the captured amount and recipient. Add the TNG wallet and receiving bank as accounts, then choose the destination before confirming. The transfer moves balances and preserves spending totals. A supported TNG **ALIPAY+ PAYMENT** alert creates an expense draft with the amount and merchant. Active notifications are checked when the listener reconnects, including after an app update.

Additional purchase and transfer wording needs a redacted notification sample. An unrecognized alert timestamp means the listener received an alert whose wording has no matching rule yet.

For previews with Metro and the laptop off, build and install a release APK for the test application ID. Synthetic replay is available in debug builds.

```powershell
npm.cmd run android -- --device --variant release
```

Run the SQLite migration, backup and draft checks from the terminal with Node.js 22.13 or newer.

```powershell
node --test test/*.test.mjs
node test/redesign-fixtures.mjs
```

After building the native module, run its parser checks in PowerShell.

```powershell
$classes = (Resolve-Path 'modules/tng-capture/android/build/tmp/kotlin-classes/release').Path
$stdlib = (Get-ChildItem '.expo/android-test/gradle-cache/caches/modules-2/files-2.1/org.jetbrains.kotlin/kotlin-stdlib/2.1.20' -Recurse -Filter 'kotlin-stdlib-2.1.20.jar' | Select-Object -First 1).FullName
java --class-path "$classes;$stdlib" test/TngParserCheck.java
java --class-path "$classes;$stdlib" test/ReceiptParserCheck.java
```

The fixture script writes fictional JSON backups to `.expo/redesign-review/fixtures`. Restore them on **MyBudgetApp**. Use the synthetic replay for payment drafts, which are cleared when a backup replaces the ledger.

</details>

<details>
<summary><strong>Publish a release</strong></summary>

Pushing a tag such as `v1.2.0` runs [release.yml](.github/workflows/release.yml). It runs the tests and builds an unsigned ARM64 APK of the real app (`com.shingyeeang.mybudgetapp`) with no access to the release key. A separate job with no project code signs it with `apksigner`, checks the signature, and a last job publishes **MyBudget-v1.2.0.apk** as a GitHub Release. Only that last job can write to the repository. The version comes from the tag; Android's version code is derived from it (1.2.0 → 10200), so every release needs a higher version. Minor and patch numbers go up to 99.

**One-time setup.** Create the release key outside the checkout. `keytool` asks for a password: use a long one and save the file and password in your password manager. Every update must be signed with this key, so if it is lost, the app can only be reinstalled from a backup, not updated.

```powershell
keytool -genkeypair -v -storetype PKCS12 -keystore "$HOME\mybudget-release.jks" -alias mybudget -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=MyBudget"
```

Store it as repository secrets with the [GitHub CLI](https://cli.github.com/). The two password commands prompt for the value; both are the password you chose, because a PKCS12 key shares its store's password.

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\mybudget-release.jks")) | gh secret set MYBUDGET_KEYSTORE_BASE64
gh secret set MYBUDGET_KEYSTORE_PASSWORD
gh secret set MYBUDGET_KEY_PASSWORD
gh secret set MYBUDGET_KEY_ALIAS --body mybudget
```

Then save the certificate's SHA-256 fingerprint as a repository variable. The workflow refuses to publish an APK signed with any other key.

```powershell
keytool -list -v -keystore "$HOME\mybudget-release.jks" -alias mybudget | Select-String 'SHA256:'
gh variable set MYBUDGET_CERT_SHA256 --body "<the SHA256 value>"
```

To check the setup without publishing, open **Actions → release → Run workflow**; the APK is kept as a workflow artifact for 7 days.

**Release.** From an up-to-date `main`:

```powershell
git tag v1.2.0
git push origin v1.2.0
```

A local release build of the real app reads the key from `MYBUDGET_KEYSTORE`, `MYBUDGET_KEYSTORE_PASSWORD`, `MYBUDGET_KEY_ALIAS` and `MYBUDGET_KEY_PASSWORD` and stops with an error when they are missing. `MYBUDGET_UNSIGNED=1` builds an unsigned release APK instead, which is what the workflow does. Test builds (`MYBUDGETAPP_TEST_BUILD=1`) keep the debug key and never check for updates.

</details>
