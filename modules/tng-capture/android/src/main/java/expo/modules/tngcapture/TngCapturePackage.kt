package expo.modules.tngcapture

import android.app.Activity
import android.content.Context
import android.content.Intent
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

// Android often closes the app but keeps it in Recents. Tapping a notification then recreates the activity
// with its old intent and delivers the link separately, before React Native can receive it. Keeping the
// newest intent on the activity lets Linking.getInitialURL find that link once the app has loaded.
class TngCapturePackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      override fun onNewIntent(intent: Intent?): Boolean {
        if (intent != null) (activityContext as? Activity)?.intent = intent
        return false
      }
    })
}
