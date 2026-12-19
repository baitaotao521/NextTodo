package cn.juniexd.nexttodo.reminders

import android.app.AlarmManager
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.ui.graphics.toArgb
import cn.juniexd.nexttodo.AppActivity
import cn.juniexd.nexttodo.Channels
import cn.juniexd.nexttodo.Due
import cn.juniexd.nexttodo.Language
import cn.juniexd.nexttodo.Occurrence
import cn.juniexd.nexttodo.R
import cn.juniexd.nexttodo.Server
import cn.juniexd.nexttodo.covers
import cn.juniexd.nexttodo.hhmm
import cn.juniexd.nexttodo.upperFirst
import cn.juniexd.nexttodo.widget.Widget
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import org.json.JSONArray
import org.json.JSONObject

/** What the reminder card shows: a task's reminder, or a plugin's notification (docs/android/reminders.md#弹窗提醒). */
sealed interface OnCard

/** A task's reminder, as the app hands them over (`apps/web/src/mobile.ts`): at `at`, in
 * milliseconds; `occurrence`, the time it is of should the task repeat, the same for a task's reminders
 * of one time; `completable`, whether it can be done from the reminder, which a repeating task's at a
 * time of its own can't, being of none of its times; `note`, the line of the task's description it
 * shows, when the settings say so; `waiting`, how many of its prerequisites are not done; `start` and
 * `startTime`, when it starts, at the start of the day without a time; `until`, when it was put off to
 * elsewhere (docs/design/dates.md#提醒), as handed over, not kept with the list. */
data class Reminder(
    val task: String,
    val at: Long,
    val occurrence: Occurrence?,
    val completable: Boolean,
    val title: String,
    val body: String,
    val note: String?,
    val waiting: Int,
    val start: LocalDate?,
    val startTime: LocalTime?,
    val until: Long? = null,
) : OnCard {
    /** What the notification says under the title, expanded. */
    val text get() = listOfNotNull(body, note).joinToString("\n")

    /** Whether it can be done straight from the reminder `now`: it can be, and waits for nothing. */
    fun ready(now: LocalDateTime) = completable && waiting == 0 && !starts(now)

    /** Whether it is still to start `now`. */
    private fun starts(now: LocalDateTime) = start?.atTime(startTime ?: LocalTime.MIDNIGHT)?.isAfter(now) == true

    /** What the reminder card says under the title, in `context`'s language: what the notification says,
     * and what it waits for. */
    fun meta(context: Context, now: LocalDateTime): String {
        val waits = if (waiting > 0) context.resources.getQuantityString(R.plurals.waits_for, waiting, waiting) else toStart(context, now)?.upperFirst()
        return listOfNotNull(body, waits).joinToString(" · ")
    }

    /** When it can be done from (`start`, docs/design/dates.md#可做时间), if still to come `now`, as the app writes it:
     * `20:00 起可做`, `明天起可做`, `周五 09:30 起可做`. */
    private fun toStart(context: Context, now: LocalDateTime): String? {
        if (!starts(now)) return null
        val day = Due(start!!, startTime)
        return when {
            startTime == null -> context.getString(R.string.available_on, day.label(context, now))
            day.today(now) -> context.getString(R.string.available_at, startTime.hhmm())
            else -> context.getString(R.string.available_at, day.label(context, now))
        }
    }

    companion object {
        fun from(o: JSONObject) = Reminder(
            o.getString("task"),
            o.getLong("at"),
            Occurrence.from(o.optJSONObject("occurrence")),
            // Handed over by an earlier version, without it.
            o.optBoolean("completable", true),
            o.getString("title"),
            o.getString("body"),
            o.optString("note").takeIf { it.isNotEmpty() },
            o.getInt("waiting"),
            if (o.isNull("start")) null else LocalDate.parse(o.getString("start")),
            o.optString("start_time").takeIf { it.isNotEmpty() }?.let(LocalTime::parse),
            if (o.isNull("until")) null else o.getLong("until"),
        )
    }
}

/**
 * The reminders, scheduled and shown here (docs/android/reminders.md#提醒): the list the app hands over,
 * kept in preferences, and one alarm at the next of them. Each time the alarm goes off or a list comes,
 * the reminders due since the last time are shown. Everything here runs in turn.
 */
object Reminders {
    private fun prefs(context: Context) = context.getSharedPreferences("reminders", Context.MODE_PRIVATE)

    /** The reminders handed over, as JSON. */
    private const val LIST = "list"

    /** Up to when reminders have been shown, in milliseconds. */
    private const val MARK = "mark"

    /** How long after its time a reminder missed is still shown (docs/design/dates.md#提醒). */
    private const val CATCH_UP_MS = 72 * 3600 * 1000L

    /** Reminders put off, by task: `{at, until, listed?}`, the time of the reminder, when to show it again, and
     * whether that was taken from the list. One a task: the next of its reminders to come takes the place of the one
     * put off. */
    private const val SNOOZED = "snoozed"

    /** Reminders handled here, by the changes telling the other devices, as `DONE` has those done: `{id, task,
     * seq}`, `seq` once sent. While a list handed over is behind one, the task's put off here stands. */
    private const val HANDLED = "handled"

    /** Minutes after which a reminder shown and not handled comes again; none for never
     * (docs/android/reminders.md#再次提醒). */
    private const val EVERY = "every"

    /** Reminders to come again, by task: `{at, until, n}`, the time of the reminder, when to show it again
     * and the how manyth time that is. One a task, as with those put off. */
    private const val AGAIN = "again"

    /** How many times a reminder comes again at most. */
    private const val MOST_AGAIN = 5

    /** Whether the reminder card is on (docs/android/reminders.md#弹窗提醒). */
    private const val CARD = "card"

    /** Whether reminders' notifications stay when notifications are cleared (docs/android/reminders.md#通知). */
    private const val ONGOING = "ongoing"

    /** Whether reminders' notifications sound until seen (docs/android/reminders.md#通知). */
    private const val INSISTENT = "insistent"

    /** Whether reminders are set as alarm clocks (docs/android/reminders.md#提醒). */
    private const val ALARM_CLOCK = "alarm-clock"

    /** Reminders that came due for the card while the phone was locked or its screen off, by task:
     * their time. The card shows them once it is unlocked. */
    private const val LOCKED = "locked"

    /** The reminder each task showed last, by task: its time. A later one takes the place of the one
     * before, in the notification and on the card. */
    private const val SHOWN = "shown"

    /** The daily digests handed over, as JSON `{hide, list: [{at, tasks: [{task, occurrence, title}]}]}`, less
     * the tasks done here since (docs/android/reminders.md#提醒). */
    private const val DIGEST = "digest"

    /** The daily digest's notification: one at a time, the next day's in place of the one before. */
    private const val DIGEST_TAG = "digest"

    /** The times of tasks done here, as JSON `[{id, task, occurrence, seq}]`: `id` the change, `seq`
     * what it became, none while not sent. A list handed over behind one leaves it out
     * (docs/android/reminders.md#提醒). */
    private const val DONE = "done"

    /** Whether the app has asked for notifications, which it does once. */
    private const val ASKED = "asked"

    /** How the reminders handed over say what they are of, and when the daily digest comes, none while
     * off: what fetching the reminders asks for (docs/android/reminders.md#弹出前先取最新的). None from a
     * build of the web app before it. */
    private const val TELLING = "telling"
    private const val DIGEST_TIME = "digestTime"

    /** The tasks the number on the app's icon counts and when, as JSON `[{task, occurrence?, at, until?}]` in ms
     * (docs/ui.md#应用图标上的数字). */
    private const val BADGE = "badge"

    /** How many lists the app has handed over, or taken away: one fetched meanwhile is behind them. */
    private const val HANDED = "handed"

    /** Notification extras: which task and reminder time a notification is of, and when that time of
     * the task is due. */
    private const val TASK = "nexttodo.task"
    private const val AT = "nexttodo.at"
    private const val OCCURRENCE = "nexttodo.occurrence"

    /** And whether it has “完成”. */
    private const val READY = "nexttodo.ready"

    /** The language its words are in: its buttons' too, which nothing else shown tells. */
    private const val LANGUAGE = "nexttodo.language"

    /** The plugins' notifications handed over, as JSON `[{key, at, made, title, body, from, open, actions}]`
     * (docs/design/plugins/runtime.md). */
    private const val NOTICES = "notices"

    /** The latest `made` on the device as the list was last handed over: one later and due already was scheduled
     * for now since. Kept on signing out, lest those handed back on signing in again come again. */
    private const val NOTICED = "noticed"

    /** And which of them a notification is, and what tapping it and its buttons opens. */
    private const val NOTICE = "nexttodo.notice"
    private const val OPEN = "nexttodo.open"
    private const val ACTIONS = "nexttodo.actions"

    /** A daily digest: at `at`, of `tasks`, each with its time, as a reminder has it. */
    private class Digest(val at: Long, val tasks: List<Left>)

    /** A plugin's notification: `key`, which it is; `made`, when it was scheduled; `from`, the plugin's name, none
     * where the content is hidden; `open`, the address tapping it opens; `actions`, its buttons, `{title, open}`;
     * `card`, whether it goes on the reminder card, as a reminder does, or is a notification only. */
    class Notice(val key: String, val at: Long, val made: Long, val title: String, val body: String, val from: String?, val open: String, val actions: JSONArray?, val card: Boolean) : OnCard

    private fun notices(context: Context): List<Notice> {
        val list = JSONArray(prefs(context).getString(NOTICES, "[]"))
        return (0 until list.length()).map { i ->
            list.getJSONObject(i).run {
                Notice(getString("key"), getLong("at"), getLong("made"), getString("title"), getString("body"), if (has("from")) getString("from") else null, getString("open"), optJSONArray("actions"), optBoolean("card", true))
            }
        }
    }

    private class Left(val task: String, val occurrence: Occurrence?, val title: String)

    private fun badge(context: Context) = JSONArray(prefs(context).getString(BADGE, "[]")).let { a -> (0 until a.length()).map(a::getJSONObject) }

    /** How many of the tasks counted count at `now`: none signed out. */
    private fun counted(context: Context, now: Long) =
        if (Server.token(context) == null) 0 else badge(context).count { it.getLong("at") <= now && (!it.has("until") || now < it.getLong("until")) }

    /** When the number changes, for the alarm: where the launcher shows one. */
    private fun recounts(context: Context) = if (Badge.here(context)) badge(context).flatMap { listOfNotNull(it.getLong("at"), if (it.has("until")) it.getLong("until") else null) } else emptyList()

    private fun digest(context: Context) = JSONObject(prefs(context).getString(DIGEST, null) ?: """{"hide":false,"list":[]}""")

    private fun digests(context: Context): List<Digest> {
        val list = digest(context).getJSONArray("list")
        return (0 until list.length()).map { i ->
            val d = list.getJSONObject(i)
            val tasks = d.getJSONArray("tasks")
            Digest(d.getLong("at"), (0 until tasks.length()).map { tasks.getJSONObject(it).run { Left(getString("task"), Occurrence.from(optJSONObject("occurrence")), getString("title")) } })
        }
    }

    private fun keepDigests(context: Context, list: List<Digest>) {
        val json = list.map { d ->
            JSONObject().put("at", d.at).put("tasks", JSONArray(d.tasks.map { JSONObject().put("task", it.task).put("occurrence", it.occurrence?.json()).put("title", it.title) }))
        }
        prefs(context).edit().putString(DIGEST, digest(context).put("list", JSONArray(json)).toString()).commit()
    }

    fun list(context: Context): List<Reminder> {
        val list = JSONArray(prefs(context).getString(LIST, "[]"))
        return (0 until list.length()).map { Reminder.from(list.getJSONObject(it)) }
    }

    /** `task`'s reminder shown last, that at `at` or one shown since in its place; none once done,
     * deleted, moved or put off. */
    fun shown(context: Context, task: String, at: Long): Reminder? {
        val last = maxOf(at, shown(context).optLong(task, at))
        return current(context).find { it.task == task && it.at == last }
    }

    private fun shown(context: Context) = JSONObject(prefs(context).getString(SHOWN, "{}"))

    /** The time of the reminder `task`'s notification shows, while it does. */
    fun notified(context: Context, task: String) = context.getSystemService(NotificationManager::class.java).activeNotifications
        .find { it.notification.extras.getString(TASK) == task }?.notification?.extras?.getLong(AT)

    private fun marks(context: Context) = JSONArray(prefs(context).getString(DONE, "[]")).let { a -> (0 until a.length()).map(a::getJSONObject) }

    private fun mark(context: Context, marks: List<JSONObject>) {
        prefs(context).edit().putString(DONE, JSONArray(marks).toString()).commit()
    }

    /** `task`'s time `occurrence`, every time of it without one, is being done here, by change `id`. */
    @Synchronized
    fun completing(context: Context, id: String, task: String, occurrence: Occurrence?) {
        mark(context, marks(context) + JSONObject().put("id", id).put("task", task).put("occurrence", occurrence?.json()))
        // Its reminders go from now, put off or coming again, not once the server has heard.
        keep(context, JSONArray(list(context).filter { it.task != task || !occurrence.covers(it.occurrence) }.map(::json)).toString())
    }

    private fun handled(context: Context) = JSONArray(prefs(context).getString(HANDLED, "[]")).let { a -> (0 until a.length()).map(a::getJSONObject) }

    private fun keepHandled(context: Context, handled: List<JSONObject>) {
        prefs(context).edit().putString(HANDLED, JSONArray(handled).toString()).commit()
    }

    /** A reminder of `task` is being handled here, told the other devices by change `id`. */
    @Synchronized
    fun handling(context: Context, id: String, task: String) = keepHandled(context, handled(context) + JSONObject().put("id", id).put("task", task))

    /** Change `id` became change `seq` on the server. */
    @Synchronized
    fun sent(context: Context, id: String, seq: Long) {
        mark(context, marks(context).onEach { if (it.getString("id") == id) it.put("seq", seq) })
        keepHandled(context, handled(context).onEach { if (it.getString("id") == id) it.put("seq", seq) })
    }

    /** Change `id` was turned down, or gone with the user's others: its time is to be done still. */
    @Synchronized
    fun unmark(context: Context, id: String) {
        mark(context, marks(context).filter { it.getString("id") != id })
        keepHandled(context, handled(context).filter { it.getString("id") != id })
    }

    private fun snoozed(context: Context) = JSONObject(prefs(context).getString(SNOOZED, "{}"))

    /** Whether `r` is the reminder put off, of those in `snoozed`. */
    private fun JSONObject.puts(r: Reminder) = optJSONObject(r.task)?.getLong("at") == r.at

    /** Whether `r` is one before the reminder of its task put off: past, its place taken. */
    private fun JSONObject.passes(r: Reminder) = optJSONObject(r.task)?.let { it.getLong("at") > r.at } == true

    /** The reminders still to show: none done, deleted or put off since. */
    fun current(context: Context): List<Reminder> {
        val snoozed = snoozed(context)
        return list(context).filter { !snoozed.puts(it) && !snoozed.passes(it) }
    }

    /** Calls `changed`, on the main thread, each time the reminders change; returns how to stop. */
    fun watch(context: Context, changed: () -> Unit): () -> Unit {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, _ -> changed() }
        prefs(context).registerOnSharedPreferenceChangeListener(listener)
        return { prefs(context).unregisterOnSharedPreferenceChangeListener(listener) }
    }

    private fun JSONObject.entries() = keys().asSequence().toList().map { it to getJSONObject(it) }

    /** Keeps `list` and `digest`, as JSON of the app's copy as of change `seq`, from now on, and shows
     * what came due of what was scheduled already: the alarm may have come late, or been held back. One
     * just set in the app, already past, is not shown. The times done here that the copy may not have
     * yet, sent after `seq` or not sent, are left out. Returns the reminders for the card, as `show` does.
     * `telling`, how they say what they are of, and `digestTime`, when the digest comes, are for fetching
     * them; no `telling` from an older web app, and then none are fetched. */
    @Synchronized
    fun update(context: Context, list: String, digest: String, notices: String, made: Long, seq: Long?, every: Int?, telling: String?, digestTime: String?, badge: String): List<OnCard> {
        prefs(context).edit().putLong(HANDED, prefs(context).getLong(HANDED, 0) + 1)
            .putString(TELLING, telling).putString(DIGEST_TIME, digestTime).putString(BADGE, badge).commit()
        return take(context, list, digest, notices to made, seq, every)
    }

    /** How the reminders handed over say what they are of and when the digest comes, and how many lists
     * have been handed over by now; none before a web app that tells. */
    class Asking(val telling: String, val digest: String?, val handed: Long)

    @Synchronized
    fun asking(context: Context): Asking? {
        val prefs = prefs(context)
        return prefs.getString(TELLING, null)?.let { Asking(it, prefs.getString(DIGEST_TIME, null), prefs.getLong(HANDED, 0)) }
    }

    /** Takes the reminders fetched from the server, `{reminders, digest, seq}`, as a list handed over,
     * unless the app handed one over, signed out or another fetched was taken since `asking`
     * (docs/android/reminders.md#弹出前先取最新的): what `update` returns, or none. The times done here
     * stay kept: the app may hand over a list behind this one yet. */
    @Synchronized
    fun fetched(context: Context, got: JSONObject, asking: Asking): List<OnCard>? {
        if (prefs(context).getLong(HANDED, 0) != asking.handed) return null
        prefs(context).edit().putLong(HANDED, asking.handed + 1).commit()
        val every = prefs(context).getInt(EVERY, 0).takeIf { it > 0 }
        return take(context, got.getJSONArray("reminders").toString(), got.getJSONObject("digest").toString(), null, got.getLong("seq"), every)
    }

    /** Whether a reminder or a digest comes due now, the alarm having gone off. */
    @Synchronized
    fun due(context: Context): Boolean {
        val now = System.currentTimeMillis()
        val mark = mark(context, now)
        return (times(context).map { it.second } + digests(context).map { it.at }).any { it in (mark + 1)..now }
    }

    /** `notices`, with the latest `made` on the device then, none where fetched: the server has none of them. */
    private fun take(context: Context, list: String, digest: String, notices: Pair<String, Long>?, seq: Long?, every: Int?): List<OnCard> {
        val fetched = notices == null
        // Which reminder, and when it was to show: by its time, put off, or again.
        val scheduled = times(context).map { (r, at) -> Triple(r.task, r.at, at) }.toSet()
        // Off or another interval: those coming again stop, counting afresh from the next shown.
        val was = prefs(context).getInt(EVERY, 0)
        prefs(context).edit().apply {
            if (every == null) remove(EVERY) else putInt(EVERY, every)
            if ((every ?: 0) != was) remove(AGAIN)
        }.commit()
        val digested = digests(context).map { it.at }.toSet()
        // Without `seq`, from a build of the web app before it, the copy may have any sent: only those
        // not sent are left out, lest one reopened since stay hidden.
        val ahead = marks(context).filter { !it.has("seq") || (seq != null && it.getLong("seq") > seq) }
        if (!fetched) mark(context, ahead)
        val done = ahead.map { it.getString("task") to Occurrence.from(it.optJSONObject("occurrence")) }
        val handing = handled(context).filter { !it.has("seq") || (seq != null && it.getLong("seq") > seq) }
        if (!fetched) keepHandled(context, handing)
        val left = { task: String, o: Occurrence? -> done.none { (t, d) -> t == task && d.covers(o) } }
        // Not those done here that the copy has not had yet.
        val counted = badge(context).filter { left(it.getString("task"), Occurrence.from(it.optJSONObject("occurrence"))) }
        prefs(context).edit().putString(DIGEST, digest).putString(BADGE, JSONArray(counted).toString()).commit()
        keepDigests(context, digests(context).map { d -> Digest(d.at, d.tasks.filter { left(it.task, it.occurrence) }) }.filter { it.tasks.isNotEmpty() })
        // Hidden since one was shown: it may list titles still.
        if (JSONObject(digest).getBoolean("hide")) {
            val manager = context.getSystemService(NotificationManager::class.java)
            val shown = manager.activeNotifications.find { it.tag == DIGEST_TAG }
            if (!shown?.notification?.extras?.getCharSequence(Notification.EXTRA_TEXT).isNullOrEmpty()) manager.cancel(DIGEST_TAG, 0)
        }
        // A plugin's due shows as it came due since the last time, a reminder's way, or was scheduled since the
        // last list: for now.
        val had = notices(context).map { it.key to it.at }.toSet()
        val since = prefs(context).getLong(NOTICED, 0)
        notices?.let { (list, made) -> keepNotices(context, list, made) }
        val handed = JSONArray(list).let { a -> (0 until a.length()).map { Reminder.from(a.getJSONObject(it)) } }
        putOff(context, handed, handing.map { it.getString("task") }.toSet())
        keep(context, JSONArray(handed.filter { left(it.task, it.occurrence) }.map(::json)).toString())
        return show(context, { r, at -> Triple(r.task, r.at, at) in scheduled }, { it.at in digested }, { n, mark -> n.made > since || n.at > mark && (n.key to n.at) in had })
    }

    /** Those of `handed` put off elsewhere are so here (docs/design/dates.md#提醒), not coming again, as if put off
     * here; unless one of `mine` has been handled here since. Not once that time has gone by: shown then, or set
     * elsewhere too late to be. Taken so from the list, it goes as the list does; put off here, it stays as it was,
     * the list saying so or not. */
    private fun putOff(context: Context, handed: List<Reminder>, mine: Set<String>) {
        val now = System.currentTimeMillis()
        val snoozed = snoozed(context)
        val again = again(context)
        for (r in handed.filter { it.task !in mine }) {
            val s = snoozed.optJSONObject(r.task)?.takeIf { it.getLong("at") == r.at }
            val until = r.until
            if (until == null || until <= now) {
                if (s != null && s.optBoolean("listed") && s.getLong("until") != until) snoozed.remove(r.task)
            } else if (s?.getLong("until") != until) {
                snoozed.put(r.task, JSONObject().put("at", r.at).put("until", until).put("listed", true))
                again.remove(r.task)
            }
        }
        prefs(context).edit().putString(SNOOZED, snoozed.toString()).putString(AGAIN, again.toString()).commit()
    }

    /** Keeps `list`, as JSON. A reminder put off stays so while its time is the same. Notifications
     * shown for reminders gone or moved go; one shown otherwise than it is now, its task renamed, come
     * to wait for another or its start come, shows as it is, without a sound. The alarm moves to
     * the next. */
    private fun keep(context: Context, list: String) {
        val now = LocalDateTime.now()
        val wanted = JSONArray(list).let { a -> (0 until a.length()).map { Reminder.from(a.getJSONObject(it)) } }.associateBy { it.task to it.at }
        val snoozed = snoozed(context)
        for ((task, s) in snoozed.entries()) if ((task to s.getLong("at")) !in wanted) snoozed.remove(task)
        val shown = shown(context)
        for (task in shown.keys().asSequence().toList()) if ((task to shown.getLong(task)) !in wanted) shown.remove(task)
        val again = again(context)
        for ((task, a) in again.entries()) if ((task to a.getLong("at")) !in wanted) again.remove(task)
        prefs(context).edit().putString(LIST, list).putString(SNOOZED, snoozed.toString()).putString(SHOWN, shown.toString()).putString(AGAIN, again.toString()).commit()
        val manager = context.getSystemService(NotificationManager::class.java)
        for (shown in manager.activeNotifications) {
            // Reminders only, as in `withdraw`.
            val extras = shown.notification.extras
            val task = extras.getString(TASK) ?: continue
            val r = wanted[task to extras.getLong(AT)]
            // Of a time done since, should the next have a reminder at the same moment. Shown without one,
            // by an earlier version or before the task repeated, it is put right below.
            // Put off, here or elsewhere, it shows again then; one before it, its place taken, goes.
            if (r == null || snoozed.puts(r) || snoozed.passes(r) || !occurrence(extras).covers(r.occurrence)) {
                manager.cancel(shown.tag, shown.id)
            } else if (shown.tag != task) {
                // Shown by an earlier version, by the task's number: again by its id, without a sound.
                manager.cancel(shown.tag, shown.id)
                post(context, r, quiet = true, again = true, ongoing = shown.isOngoing)
            } else if (
                extras.getCharSequence(Notification.EXTRA_TITLE).toString() != r.title ||
                extras.getCharSequence(Notification.EXTRA_TEXT).toString() != r.body ||
                extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString() != r.text ||
                extras.getBoolean(READY) != r.ready(now) ||
                occurrence(extras) != r.occurrence ||
                extras.getString(LANGUAGE) != Language.of(context)
            ) {
                post(context, r, quiet = shown.notification.channelId == Channels.DUE_QUIET, again = true, ongoing = shown.isOngoing)
            }
        }
        schedule(context)
    }

    /** Keeps the plugins' notifications `list`, as JSON. Those shown that are gone or moved go; one shown
     * otherwise than it is now, its content hidden since say, shows as it is, without a sound. */
    private fun keepNotices(context: Context, list: String, made: Long) {
        prefs(context).edit().putString(NOTICES, list).commit()
        noticed(context, made)
        val wanted = notices(context).associateBy { it.key to it.at }
        val manager = context.getSystemService(NotificationManager::class.java)
        for (shown in manager.activeNotifications) {
            val extras = shown.notification.extras
            val key = extras.getString(NOTICE) ?: continue
            val n = wanted[key to extras.getLong(AT)]
            if (n == null) {
                manager.cancel(shown.tag, shown.id)
            } else if (
                extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() != n.title ||
                extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty() != n.body ||
                extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString() != n.from ||
                extras.getString(OPEN) != n.open ||
                extras.getString(ACTIONS) != n.actions?.toString()
            ) {
                post(context, n, quiet = shown.notification.channelId == Channels.PLUGINS_QUIET, again = true)
            }
        }
    }

    /** Shows everything that came due since the last time: the alarm went off, the phone started, or the
     * app was updated. */
    fun show(context: Context) = show(context, { _, _ -> true }, { true }, { n, mark -> n.at > mark })

    /** Shows the reminders that came due since the last time, those put off too, of those `which` picks,
     * the daily digest of those `digested` picks, and the plugins' notifications due that `noticed` picks, by the
     * last time; sets the alarm for the next. Returns the reminders and plugins' notifications
     * to show on the reminder card as well, when it is to be: with those that came due while the phone
     * was locked, should it have been unlocked unheard. */
    @Synchronized
    private fun show(context: Context, which: (Reminder, at: Long) -> Boolean, digested: (Digest) -> Boolean, noticed: (Notice, mark: Long) -> Boolean): List<OnCard> {
        val now = System.currentTimeMillis()
        Badge.show(context, counted(context, now))
        val mark = mark(context, now)
        val snoozed = snoozed(context)
        val came = times(context).filter { (r, at) -> at in (mark + 1)..now && which(r, at) }
        // A task's latest only, once: the next of its reminders takes the place of the one before, come
        // again or not.
        val due = came.map { it.first }.groupBy { it.task }.values.map { rs -> rs.maxBy { it.at } }
        // Of several days', as after days switched off, the last.
        val digest = digests(context).filter { it.at in (mark + 1)..now && digested(it) }.maxByOrNull { it.at }
        val shown = shown(context)
        val again = again(context)
        val every = prefs(context).getInt(EVERY, 0)
        for ((r, _) in came) {
            snoozed.remove(r.task)
            shown.put(r.task, maxOf(r.at, shown.optLong(r.task, r.at)))
        }
        for (r in due) {
            // Shown again already this many times: it came by its time, or as put off, the first.
            val n = came.filter { it.first == r }.maxOf { (_, at) -> again.optJSONObject(r.task)?.takeIf { it.getLong("at") == r.at && it.getLong("until") == at }?.getInt("n") ?: 0 }
            if (every > 0 && n < MOST_AGAIN) again.put(r.task, JSONObject().put("at", r.at).put("until", now + every * 60_000L).put("n", n + 1)) else again.remove(r.task)
        }
        prefs(context).edit().putLong(MARK, now).putString(SNOOZED, snoozed.toString()).putString(SHOWN, shown.toString()).putString(AGAIN, again.toString()).commit()
        schedule(context)
        val card = card(context)
        val present = present(context)
        for (r in due) post(context, r, quiet = card && present, again = false, ongoing = ongoingOn(context))
        digest?.let { post(context, it, digest(context).getBoolean("hide")) }
        val pluginsDue = notices(context).filter { it.at <= now && noticed(it, mark) }
        for (n in pluginsDue) post(context, n, quiet = card && present && n.card, again = false)
        val carded = pluginsDue.filter { it.card }
        if (!card) return emptyList()
        if (present) return unlocked(context) + due + carded
        val locked = locked(context)
        for (r in due) locked.put(r.task, r.at)
        for (n in carded) locked.put(lockedKey(n), n.at)
        prefs(context).edit().putString(LOCKED, locked.toString()).commit()
        return emptyList()
    }

    /** Which plugin's notification it is among the reminders come due while the phone was locked, which are by task. */
    private fun lockedKey(n: Notice) = "$NOTICE ${n.key}"

    /** The phone has been unlocked: the reminders and plugins' notifications that came due while it was locked, for
     * the card. Only those still in a notification, and not done, deleted, moved, put off, cancelled or scheduled
     * anew since. */
    @Synchronized
    fun unlocked(context: Context): List<OnCard> {
        val locked = locked(context)
        if (locked.length() == 0) return emptyList()
        prefs(context).edit().remove(LOCKED).commit()
        if (!card(context)) return emptyList()
        val shown = context.getSystemService(NotificationManager::class.java).activeNotifications.map { it.notification.extras }
        val reminders = shown.mapNotNull { e -> e.getString(TASK)?.let { it to e.getLong(AT) } }.toSet()
        val posted = shown.mapNotNull { e -> e.getString(NOTICE)?.let { it to e.getLong(AT) } }.toSet()
        return current(context).filter { locked.optLong(it.task) == it.at && (it.task to it.at) in reminders } +
            notices(context).filter { it.card && locked.optLong(lockedKey(it)) == it.at && (it.key to it.at) in posted }
    }

    /** Plugin notification `key` scheduled as `made`, as it is now, for the card; none once cancelled, scheduled anew
     * or taken away with its plugin. */
    @Synchronized
    fun notice(context: Context, key: String, made: Long): Notice? = notices(context).find { it.key == key && it.made == made }

    /** Plugin notification `n` seen and let go on the card (“知道了”): its notification goes; the plugin is not told. */
    fun dismiss(context: Context, n: Notice) = context.getSystemService(NotificationManager::class.java).cancel("$NOTICE ${n.key}", 0)

    private fun locked(context: Context) = JSONObject(prefs(context).getString(LOCKED, "{}"))

    /** Puts reminder `r` off `until` (ms): its notification goes, and comes again then. */
    @Synchronized
    fun snooze(context: Context, r: Reminder, until: Long) {
        val snoozed = snoozed(context).put(r.task, JSONObject().put("at", r.at).put("until", until))
        prefs(context).edit().putString(SNOOZED, snoozed.toString()).putString(AGAIN, again(context).apply { remove(r.task) }.toString()).commit()
        withdraw(context, r.task)
        schedule(context)
    }

    private fun again(context: Context) = JSONObject(prefs(context).getString(AGAIN, "{}"))

    /** `task` opened, from its reminder's notification or elsewhere: its reminder no longer comes again. */
    @Synchronized
    fun opened(context: Context, task: String) {
        val again = again(context)
        if (again.remove(task) == null) return
        prefs(context).edit().putString(AGAIN, again.toString()).commit()
        schedule(context)
    }

    /** Reminder `r` seen and let go (“知道了”): it leaves the list, its notification with it, and so the
     * cards showing it; the task and its other reminders stay. Handed over again, it is not shown again:
     * its time has passed. */
    @Synchronized
    fun dismiss(context: Context, r: Reminder) {
        keep(context, JSONArray(list(context).filter { it.task != r.task || it.at != r.at }.map(::json)).toString())
    }

    /** `task` is done, its time `occurrence`, every time of it without one: those reminders go, shown or
     * not, put off or not, and the daily digests to come no longer list it. Those the app has handed
     * over since, of a repeating task's next time, stay. */
    @Synchronized
    fun completed(context: Context, task: String, occurrence: Occurrence?) {
        val left = { t: String, o: Occurrence? -> t != task || !occurrence.covers(o) }
        keepDigests(context, digests(context).map { d -> Digest(d.at, d.tasks.filter { left(it.task, it.occurrence) }) }.filter { it.tasks.isNotEmpty() })
        keep(context, JSONArray(list(context).filter { left(it.task, it.occurrence) }.map(::json)).toString())
        prefs(context).edit().putString(BADGE, JSONArray(badge(context).filter { left(it.getString("task"), Occurrence.from(it.optJSONObject("occurrence"))) }).toString()).commit()
        Badge.show(context, counted(context, System.currentTimeMillis()))
    }

    /** The time a reminder's notification is of; none shown by an earlier version, nor of a task that
     * does not repeat. */
    private fun occurrence(extras: Bundle) = extras.getString(OCCURRENCE)?.let { Occurrence.from(JSONObject(it)) }

    private fun json(r: Reminder) = JSONObject().put("task", r.task).put("at", r.at).put("occurrence", r.occurrence?.json())
        .put("completable", r.completable).put("title", r.title)
        .put("body", r.body).put("note", r.note).put("waiting", r.waiting).put("start", r.start?.toString()).put("start_time", r.startTime?.toString())

    /** `made`, the latest on the device as the list was handed over or taken away. Never back, as from a web app
     * before `made`, which hands over none. */
    @Synchronized
    fun noticed(context: Context, made: Long) {
        prefs(context).edit().putLong(NOTICED, maxOf(made, prefs(context).getLong(NOTICED, 0))).commit()
    }

    /** Signed out, or the data is gone: no reminders, none put off, none shown. */
    @Synchronized
    fun clear(context: Context) {
        prefs(context).edit().remove(LIST).remove(SNOOZED).remove(AGAIN).remove(LOCKED).remove(SHOWN).remove(DIGEST).remove(DONE).remove(HANDLED).remove(NOTICES)
            .remove(TELLING).remove(DIGEST_TIME).remove(BADGE).putLong(HANDED, prefs(context).getLong(HANDED, 0) + 1).commit()
        schedule(context)
        Badge.show(context, 0)
        withdraw(context) { true }
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.cancel(DIGEST_TAG, 0)
        for (shown in manager.activeNotifications) if (shown.notification.extras.getString(NOTICE) != null) manager.cancel(shown.tag, shown.id)
    }

    /** Takes back the reminders shown of `task`, as when it is done from one. */
    fun withdraw(context: Context, task: String) = withdraw(context) { it == task }

    /** Takes back the reminders shown of the tasks `which` picks. */
    private fun withdraw(context: Context, which: (task: String) -> Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        for (shown in manager.activeNotifications) {
            // Only reminders carry a task. The summary the system groups several under has none:
            // cancelling it would take them all, and it goes with the last of them anyway.
            val task = shown.notification.extras.getString(TASK) ?: continue
            if (which(task)) manager.cancel(shown.tag, shown.id)
        }
    }

    /** Whether the alarm can be exact; without the permission it may come a few minutes late. */
    fun exact(context: Context) = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    /** Up to when reminders have been shown: from now, should the clock have gone back, or nothing
     * have been shown yet; at most `CATCH_UP_MS` ago, as when the phone was off for days. */
    private fun mark(context: Context, now: Long) = minOf(prefs(context).getLong(MARK, now), now).coerceAtLeast(now - CATCH_UP_MS)

    /** When each reminder is to show: at its time, or when it was put off to; and again, not handled. Not one before
     * its task's put off: past, its place taken. */
    private fun times(context: Context): List<Pair<Reminder, Long>> {
        val snoozed = snoozed(context)
        val again = again(context)
        return list(context).filter { !snoozed.passes(it) }.flatMap { r ->
            listOfNotNull(
                r to if (snoozed.puts(r)) snoozed.getJSONObject(r.task).getLong("until") else r.at,
                again.optJSONObject(r.task)?.takeIf { it.getLong("at") == r.at }?.let { r to it.getLong("until") },
            )
        }
    }

    /** Sets the alarm for the next reminder not shown yet, which may be due already: it goes off at
     * once and `show` shows it, the card too; and another for the number on the icon to change before then. */
    private fun schedule(context: Context) {
        val mark = mark(context, System.currentTimeMillis())
        val shows = (times(context).map { it.second } + digests(context).map { it.at } + notices(context).map { it.at }).filter { it > mark }.minOrNull()
        val recount = recounts(context).filter { it > mark && (shows == null || it < shows) }.minOrNull()
        val alarms = context.getSystemService(AlarmManager::class.java)
        val set = { code: Int, at: Long?, clock: Boolean ->
            val intent = PendingIntent.getBroadcast(context, code, Intent(context, ReminderReceiver::class.java).setAction(ReminderReceiver.ALARM), PendingIntent.FLAG_IMMUTABLE)
            when {
                at == null -> alarms.cancel(intent)
                !exact(context) -> alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
                // Which phones that hold back other alarms let ring on time.
                clock -> alarms.setAlarmClock(AlarmManager.AlarmClockInfo(at, PendingIntent.getActivity(context, 0, home(context), PendingIntent.FLAG_IMMUTABLE)), intent)
                else -> alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
            }
        }
        set(0, shows, alarmClockOn(context))
        // Apart, not shown as the next alarm.
        set(1, recount, false)
    }

    /** Opens the app on “接下来”. */
    private fun home(context: Context) = Intent(Intent.ACTION_VIEW, Uri.parse("nexttodo://home"), context, AppActivity::class.java)

    fun cardOn(context: Context) = prefs(context).getBoolean(CARD, false)

    fun setCard(context: Context, on: Boolean) {
        prefs(context).edit().putBoolean(CARD, on).commit()
    }

    fun ongoingOn(context: Context) = prefs(context).getBoolean(ONGOING, false)

    fun setOngoing(context: Context, on: Boolean) {
        prefs(context).edit().putBoolean(ONGOING, on).commit()
    }

    fun insistentOn(context: Context) = prefs(context).getBoolean(INSISTENT, false)

    fun alarmClockOn(context: Context) = prefs(context).getBoolean(ALARM_CLOCK, false)

    @Synchronized
    fun setAlarmClock(context: Context, on: Boolean) {
        prefs(context).edit().putBoolean(ALARM_CLOCK, on).commit()
        schedule(context)
    }

    fun setInsistent(context: Context, on: Boolean) {
        prefs(context).edit().putBoolean(INSISTENT, on).commit()
    }

    /** Whether reminders go on the card: on, allowed, and not to disturb. Otherwise the banner does. */
    private fun card(context: Context) =
        cardOn(context) && Settings.canDrawOverlays(context) &&
            context.getSystemService(NotificationManager::class.java).currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL

    /** Whether the user is at the phone: its screen on and unlocked. */
    private fun present(context: Context) =
        context.getSystemService(PowerManager::class.java).isInteractive && !context.getSystemService(KeyguardManager::class.java).isKeyguardLocked

    /** Whether to ask for notifications now: the first time there are reminders. */
    fun ask(context: Context): Boolean {
        if (prefs(context).getBoolean(ASKED, false)) return false
        prefs(context).edit().putBoolean(ASKED, true).commit()
        return true
    }

    /** Shows `r`; `quiet` while the card shows it, without a banner; `again`, shown already and only
     * brought up to date, without a sound. Its tag is the task's id: numbers are each owner's, and those
     * in shared folders may be the same as the user's own. So a task's next reminder takes the place of
     * the one shown before, and sounds. */
    /** Shows daily digest `d`, in place of the one before, as `digestText` in apps/web/src/domain/reminders.ts
     * says it; `hide`, without the titles. Tapping it opens 接下来. */
    private fun post(context: Context, d: Digest, hide: Boolean) {
        val speaking = Language.speaking(context)
        val title = speaking.resources.getQuantityString(R.plurals.digest_title, d.tasks.size, d.tasks.size)
        val body = if (hide) "" else d.tasks.joinToString(speaking.getString(R.string.list_separator)) { it.title }
        val notification = Notification.Builder(context, Channels.DIGEST)
            .setSmallIcon(R.drawable.ic_stat_nexttodo)
            .setColor(Widget.palettes(context).light.primary.toArgb())
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setWhen(d.at)
            .setShowWhen(true)
            .setContentIntent(PendingIntent.getActivity(context, 0, home(context), PendingIntent.FLAG_IMMUTABLE))
            .setAutoCancel(true)
            .build()
        context.getSystemService(NotificationManager::class.java).notify(DIGEST_TAG, 0, notification)
    }

    private fun post(context: Context, r: Reminder, quiet: Boolean, again: Boolean, ongoing: Boolean) {
        val uri = Uri.parse("nexttodo://task/${r.task}")
        val open = PendingIntent.getActivity(context, 0, Intent(Intent.ACTION_VIEW, uri, context, AppActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val builder = Notification.Builder(context, if (quiet) Channels.DUE_QUIET else Channels.DUE)
            .setSmallIcon(R.drawable.ic_stat_nexttodo)
            .setColor(Widget.palettes(context).light.primary.toArgb())
            .setContentTitle(r.title)
            .setContentText(r.body)
            .setStyle(Notification.BigTextStyle().bigText(r.text))
            .setCategory(Notification.CATEGORY_REMINDER)
            .setWhen(r.at)
            .setShowWhen(true)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setOngoing(ongoing)
            .setOnlyAlertOnce(again)
        val ready = r.ready(LocalDateTime.now())
        val speaking = Language.speaking(context)
        builder.addExtras(Bundle().apply { putString(TASK, r.task); putLong(AT, r.at); putString(OCCURRENCE, r.occurrence?.json()?.toString()); putBoolean(READY, ready); putString(LANGUAGE, Language.of(context)) })
        if (ready) {
            val done = Intent(context, ReminderReceiver::class.java).setAction(ReminderReceiver.DONE).setData(uri)
                .putExtra(ReminderReceiver.TITLE, r.title).putExtra(ReminderReceiver.OCCURRENCE, r.occurrence?.json()?.toString())
            builder.addAction(Notification.Action.Builder(null, speaking.getString(R.string.complete), PendingIntent.getBroadcast(context, 0, done, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)).build())
        }
        val snooze = Intent(context, SnoozeActivity::class.java).setData(uri)
        builder.addAction(Notification.Action.Builder(null, speaking.getString(R.string.snooze), PendingIntent.getActivity(context, 0, snooze, PendingIntent.FLAG_IMMUTABLE)).build())
        val notification = builder.build()
        // Sounding over and over till the notification is opened, tapped, cleared or handled; not while the
        // card, on the screen in use, shows it.
        // Only as it comes: shown again as it is now, it stays silent.
        if (!quiet && !again && insistentOn(context)) notification.flags = notification.flags or Notification.FLAG_INSISTENT
        context.getSystemService(NotificationManager::class.java).notify(r.task, 0, notification)
    }

    /** Shows plugin notification `n`, in place of one shown before; `quiet` while the card shows it, without a banner;
     * `again`, shown already and only brought up to date, without a sound. */
    private fun post(context: Context, n: Notice, quiet: Boolean, again: Boolean) {
        // The intents differ by their address, so one request code does for all. Opened from a button, the page takes the
        // notification off the list it hands over, which takes it away here.
        val opening = { url: String -> PendingIntent.getActivity(context, 0, Intent(Intent.ACTION_VIEW, Uri.parse(url), context, AppActivity::class.java), PendingIntent.FLAG_IMMUTABLE) }
        val builder = Notification.Builder(context, if (quiet) Channels.PLUGINS_QUIET else Channels.PLUGINS)
            .setSmallIcon(R.drawable.ic_stat_nexttodo)
            .setColor(Widget.palettes(context).light.primary.toArgb())
            .setContentTitle(n.title)
            .setContentText(n.body)
            .setStyle(Notification.BigTextStyle().bigText(n.body))
            .setSubText(n.from)
            .setWhen(n.at)
            .setShowWhen(true)
            .setContentIntent(opening(n.open))
            .setAutoCancel(true)
            .setOnlyAlertOnce(again)
            .addExtras(Bundle().apply { putString(NOTICE, n.key); putLong(AT, n.at); putString(OPEN, n.open); putString(ACTIONS, n.actions?.toString()) })
        n.actions?.let { actions ->
            for (i in 0 until actions.length()) {
                val a = actions.getJSONObject(i)
                builder.addAction(Notification.Action.Builder(null, a.getString("title"), opening(a.getString("open"))).build())
            }
        }
        context.getSystemService(NotificationManager::class.java).notify("$NOTICE ${n.key}", 0, builder.build())
    }
}
