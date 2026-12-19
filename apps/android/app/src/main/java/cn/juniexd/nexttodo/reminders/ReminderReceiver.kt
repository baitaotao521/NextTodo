package cn.juniexd.nexttodo.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import cn.juniexd.nexttodo.AppActivity
import cn.juniexd.nexttodo.Changes
import cn.juniexd.nexttodo.HttpError
import cn.juniexd.nexttodo.Occurrence
import cn.juniexd.nexttodo.Server
import cn.juniexd.nexttodo.widget.Widget
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** The reminders' alarm, the phone starting or the app updated, which may have missed some; the phone
 * unlocked, for the card to show what came due while it was locked; and “完成” on a reminder. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ALARM, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                // On the screen, the app hands them over as they change.
                val asking = Reminders.asking(context)
                if (asking == null || AppActivity.visible || !Reminders.due(context)) return Card.show(context, Reminders.show(context))
                val pending = goAsync()
                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        val card = latest(context, asking)?.let { Reminders.fetched(context, it, asking) } ?: Reminders.show(context)
                        withContext(Dispatchers.Main) { Card.show(context, card) }
                    } finally {
                        pending.finish()
                    }
                }
            }
            Intent.ACTION_USER_PRESENT -> Card.show(context, Reminders.unlocked(context))
            DONE -> {
                val task = intent.data!!.lastPathSegment!!
                // Gone at once; should the server turn it down, a toast says why.
                Reminders.withdraw(context, task)
                val pending = goAsync()
                CoroutineScope(Dispatchers.IO).launch {
                    try {
                        val occurrence = intent.getStringExtra(OCCURRENCE)?.let { Occurrence.from(JSONObject(it)) }
                        val outcome = Changes.complete(context, task, intent.getStringExtra(TITLE)!!, occurrence)
                        if (outcome is Changes.Outcome.Refused) withContext(Dispatchers.Main) { Toast.makeText(context, outcome.message, Toast.LENGTH_LONG).show() }
                    } finally {
                        pending.finish()
                    }
                }
            }
        }
    }

    /** The reminders as the server has them now, what changed elsewhere since the app last ran counted
     * (docs/android/reminders.md#弹出前先取最新的): none offline, kept off the network, from an older
     * server, or when it does not say within `FETCH_MS`; nor once it says the session has ended, its reminders gone then. */
    private suspend fun latest(context: Context, asking: Reminders.Asking): JSONObject? {
        val token = Server.token(context) ?: return null
        Widget.pull(context, PULL_MS)
        // Not waited for longer, though it may go on: a reminder should come when it is due.
        val got = CoroutineScope(Dispatchers.IO).async {
            try {
                Server.reminders(context, token, asking.telling, asking.digest)
            } catch (_: IOException) {
                null
            } catch (e: HttpError) {
                // The session ended: its reminders go, and none shows.
                if (e.status == 401) Widget.ended(context, token)
                null
            }
        }
        return withTimeoutOrNull(FETCH_MS) { got.await() }
    }

    companion object {
        const val ALARM = "cn.juniexd.nexttodo.REMINDER"
        const val DONE = "cn.juniexd.nexttodo.DONE"
        const val TITLE = "title"

        /** The time the reminder is of, should the task repeat; none from an earlier version. */
        const val OCCURRENCE = "occurrence"

        /** How long a reminder waits for the server, and in local mode, for the drive before it. */
        private const val FETCH_MS = 5_000L
        private const val PULL_MS = 10_000L
    }
}
