package cn.juniexd.nexttodo.reminders

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.util.Log
import cn.juniexd.nexttodo.AppIcon

/** The number on the app's icon where the launcher takes one, Huawei's and Honor's (docs/ui.md#应用图标上的数字).
 * The others count the notifications shown, or show a dot. */
object Badge {
    private val LAUNCHERS = listOf("com.huawei.android.launcher.settings", "com.hihonor.android.launcher.settings")

    /** The badge provider of the launcher the home screen is: one of the system's, not an app's under the same name. */
    private fun launcher(context: Context): String? {
        val home = context.packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        return LAUNCHERS.firstOrNull {
            val provider = context.packageManager.resolveContentProvider(it, 0)
            provider != null && provider.packageName == home && provider.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM != 0
        }
    }

    /** Whether the launcher here takes a number. */
    fun here(context: Context) = launcher(context) != null

    fun show(context: Context, count: Int) {
        val launcher = launcher(context) ?: return
        val extras = Bundle()
        extras.putString("package", context.packageName)
        extras.putString("class", AppIcon.shown(context).className)
        extras.putInt("badgenumber", count)
        // Refused, as by a launcher of another version, there is no number: reminders go on all the same.
        try {
            context.contentResolver.call(Uri.parse("content://$launcher/badge/"), "change_badge", null, extras)
        } catch (e: Exception) {
            Log.w("NextTodo", "the launcher took no number", e)
        }
    }
}
