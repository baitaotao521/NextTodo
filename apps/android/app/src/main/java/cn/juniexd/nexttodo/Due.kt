package cn.juniexd.nexttodo

import android.content.Context
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import org.json.JSONObject

/** A due date with an optional time, read the way the web app reads it (`apps/web/src/domain/dates.ts`), and where its
 * span starts, `spanStart`, `due.from` in the data (docs/design/dates.md#时段). */
data class Due(val date: LocalDate, val time: LocalTime?, val spanStart: Due? = null) {
    /** A date alone is due at the end of that day. */
    val deadline: LocalDateTime get() = time?.let(date::atTime) ?: date.plusDays(1).atStartOfDay()

    fun overdue(now: LocalDateTime) = !deadline.isAfter(now)

    fun today(now: LocalDateTime) = date == now.toLocalDate()

    /** `今天 18:00`, `明天`, `周五`, `11月20日 18:00`, `2027年3月15日`, in `context`'s language, as within a
     * sentence (`upperFirst` standing alone); one with a span from its start, `周一 14:00–15:00`, `12月1日–15日`, as
     * `formatSpan`; with `countdown` (“倒数日”, docs/ui.md#事项行), past tomorrow and before yesterday `还有 20 天`,
     * `逾期 3 天`, as `dueLabel` in the web app. */
    fun label(context: Context, now: LocalDateTime, countdown: Boolean = false): String {
        val days = ChronoUnit.DAYS.between(now.toLocalDate(), date)
        val daysText = { n: Long -> context.resources.getQuantityString(R.plurals.days, n.toInt(), n) }
        return when {
            countdown && (days > 1 || days < -1) -> if (days > 0) context.getString(R.string.left, daysText(days)) else context.getString(R.string.overdue_by, daysText(-days))
            spanStart != null -> span(context, now, spanStart)
            else -> moment(context, now)
        }
    }

    /** `今天 18:00`, `周五`, `11月20日 18:00`: the day as near ones are named, and the time if there is one. */
    private fun moment(context: Context, now: LocalDateTime): String {
        val at = time?.let { " ${it.hhmm()}" } ?: ""
        val today = now.toLocalDate()
        val days = ChronoUnit.DAYS.between(today, date)
        return when {
            days == 0L -> context.getString(R.string.due_today, at)
            days == -1L -> context.getString(R.string.due_yesterday, at)
            days == 1L -> context.getString(R.string.due_tomorrow, at)
            days in 2 until 8 - today.dayOfWeek.value -> context.formatDate("EEE", date) + at
            else -> context.dateOf(date, today) + at
        }
    }

    /** From `from` to the due date, as `formatSpan` writes it: the end on the day it starts as its time alone, in the
     * month of a start written by its date as its day. */
    private fun span(context: Context, now: LocalDateTime, from: Due): String {
        val start = from.moment(context, now)
        if (from.date == date) return "$start–${time?.hhmm()}"
        val dated = Due(from.date, null).moment(context, now) == context.dateOf(from.date, now.toLocalDate())
        val short = dated && from.date.year == date.year && from.date.month == date.month
        return "$start–" + if (short) context.formatDate("d", date) + (time?.let { " ${it.hhmm()}" } ?: "") else Due(date, time).moment(context, now)
    }

    /** What a list of a day writes for it under the day's heading (docs/android/widgets.md#日程): its time alone,
     * `18:00`, or a span's within the day, `14:00–15:00`; a span over more days as `label` writes it, `今天 22:00–明天
     * 02:00`, or `short`, its time alone. None for a date alone. */
    fun timeLabel(context: Context, now: LocalDateTime, short: Boolean = false): String? = when {
        spanStart == null || (short && spanStart.date != date) -> time?.hhmm()
        spanStart.date == date -> "${spanStart.time?.hhmm()}–${time?.hhmm()}"
        else -> label(context, now)
    }

    /** As `label`, short, for a narrow widget (docs/android/widgets.md#小组件): today's time alone, `18:00`, or the
     * times of a span within it, `14:00–15:00`, and no other day's. */
    fun shortLabel(context: Context, now: LocalDateTime, countdown: Boolean = false): String {
        val starts = spanStart?.takeIf { it.date == date }?.time
        return when {
            time != null && today(now) -> starts?.let { "${it.hhmm()}–${time.hhmm()}" } ?: time.hhmm()
            else -> Due(date, null).label(context, now, countdown)
        }
    }

    companion object {
        /** From the web app's `Due`, as JSON. */
        fun from(d: JSONObject): Due = Due(LocalDate.parse(d.getString("date")), d.optString("time").takeIf { it.isNotEmpty() }?.let(LocalTime::parse), d.optJSONObject("from")?.let(::from))
    }
}

/** A time of a repeating task, as `Occurrence` in `apps/web/src/api/types`: the one due on `due` after
 * it was done `completions` times (docs/api.md#改动). */
data class Occurrence(val due: String, val completions: Int) {
    fun json(): JSONObject = JSONObject().put("due", due).put("completions", completions)

    companion object {
        fun from(o: JSONObject?) = o?.let { Occurrence(it.getString("due"), it.getInt("completions")) }

        /** The time `task`, as JSON in the shape of `Task`, is due now, should it repeat. */
        fun of(task: JSONObject) = task.optJSONObject("due")?.takeIf { it.optJSONObject("repeat") != null }
            ?.let { Occurrence(it.getString("date"), task.optJSONObject("completions")?.getInt("count") ?: 0) }
    }
}

/** Whether a time marked `this`, every time of the task without one, is time `o`. */
fun Occurrence?.covers(o: Occurrence?) = this == null || this == o
