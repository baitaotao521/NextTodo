package cn.juniexd.nexttodo

import android.content.Context
import android.content.SharedPreferences
import cn.juniexd.nexttodo.widget.Filter
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import java.nio.ByteBuffer
import java.security.SecureRandom
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** A request the server answered with an error, with its message. */
class HttpError(val status: Int, message: String) : Exception(message) {
    /** Whether it may pass, asked again later: a timeout, a limit, or the server failing. */
    val passing get() = status == 408 || status == 429 || status >= 500
}

/** Where the app connects, and the session's token; none when signed out. */
data class Session(val server: String, val token: String?)

/** The server, reached with the address and session token the app keeps in Capacitor Preferences. */
object Server {
    /** The session as the page keeps it, `{server, token?, computer?}` in one entry it writes whole
     * (docs/android.md#连接服务器). */
    private const val SESSION = "session"

    fun prefs(context: Context) = context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)

    /** Moves the session from where versions before kept it, an entry each, into its one entry, before anything of
     * the app reads it: the address and the token, not the computer, which may be the session's before; the page
     * learns it again. */
    fun migrate(context: Context) {
        val prefs = prefs(context)
        // Removing what is not there writes nothing.
        val edit = prefs.edit().remove("server").remove("token").remove("computer")
        prefs.getString("server", null)?.let { edit.putString(SESSION, JSONObject().put("server", it).put("token", prefs.getString("token", null)).toString()) }
        edit.commit()
    }

    /** The session kept as `one`, its entry. */
    private fun session(one: String?): Session? = one?.let(::JSONObject)?.let { Session(it.getString("server"), it.optString("token").ifEmpty { null }) }

    /** The session's token; `null` when signed out. */
    fun token(context: Context): String? = session(prefs(context).getString(SESSION, null))?.token

    /** Keeps `session` in place of any before. */
    fun keep(edit: SharedPreferences.Editor, session: Session?): SharedPreferences.Editor =
        if (session == null) edit.remove(SESSION) else edit.putString(SESSION, JSONObject().put("server", session.server).put("token", session.token).toString())

    /** Signs out after the server said the session `token` has ended, unless the app has signed in
     * again since. Returns whether it did. */
    fun ended(context: Context, token: String): Boolean {
        val prefs = prefs(context)
        val one = JSONObject(prefs.getString(SESSION, null) ?: return false)
        if (one.optString("token") != token) return false
        prefs.edit().putString(SESSION, one.apply { remove("token") }.toString()).apply()
        return true
    }

    /** The first `limit` of the ready tasks `filter` lets through, and how many there are, as the
     * `next` tool's data gives them, `{tasks, total}`, with the badges of `plugins`, and the change they are as of. */
    suspend fun next(context: Context, token: String, limit: Int, filter: Filter, plugins: String?): Pair<JSONObject, Long> =
        read(context, token, "next", filter.on(JSONObject().put("limit", limit)), plugins)

    /** What is due each of the `days` days from today and what is overdue, of what `filter` lets
     * through, as the `agenda` tool's data gives them, `{overdue, days}`, with the badges and marks of `plugins`, and
     * the change they are as of. */
    suspend fun agenda(context: Context, token: String, from: LocalDate, days: Int, filter: Filter, plugins: String?): Pair<JSONObject, Long> =
        read(context, token, "agenda", filter.on(JSONObject().put("from", from.toString()).put("days", days).put("done", true)), plugins)

    /** The data of the read tool `tool` given `args` and `plugins`, a JSON array, and the change it is as of. */
    private suspend fun read(context: Context, token: String, tool: String, args: JSONObject, plugins: String?): Pair<JSONObject, Long> {
        // Today and when tasks can be done from go by the day and time here (docs/design/dates.md#可做时间).
        val now = LocalDateTime.now().truncatedTo(ChronoUnit.MINUTES)
        args.put("today", now.toLocalDate().toString()).put("time", now.toLocalTime().toString())
        // Only with some: servers before it turn down arguments they don't know.
        plugins?.let(::JSONArray)?.takeIf { it.length() > 0 }?.let { args.put("plugins", it) }
        val reply = JSONObject(post(context, token, "/tools/$tool", args))
        return reply.getJSONObject("data") to reply.getLong("seq")
    }

    /** The user's reminders and daily digests as the app hands them over, and the change they are as of,
     * `{reminders, digest, seq}`: of the device's zone and time now, said as `telling` says, the digests
     * at `digest`, none for none (docs/api.md#端点). */
    suspend fun reminders(context: Context, token: String, telling: String, digest: String?): JSONObject {
        val asked = JSONObject().put("zone", ZoneId.systemDefault().id).put("now", System.currentTimeMillis()).put("telling", telling).put("digest", digest ?: JSONObject.NULL)
        return JSONObject(post(context, token, "/reminders", asked))
    }

    /** Submits the change `id`, made of `ops`; one submitted before gives what it did then. Returns
     * the change's sequence number. */
    suspend fun mutate(context: Context, token: String, id: String, ops: JSONArray): Long =
        JSONObject(post(context, token, "/mutations", JSONObject().put("id", id).put("ops", ops))).getLong("seq")

    /** Throws `HttpError` with the server's message when the server turns the request down. */
    private suspend fun post(context: Context, token: String, path: String, body: JSONObject): String = withContext(Dispatchers.IO) {
        // All read at once. Only to the server of session `token`: the app may have signed in to another since it was
        // read, which ended it, as the server would say.
        val kept = prefs(context).all
        val session = session(kept[SESSION] as String?)
        if (session?.token != token) throw HttpError(401, Language.speaking(context).getString(R.string.server_error, 401))
        val url = URL("${session.server}/api/v1$path")
        // The system's proxy would get the token for local mode's server, in the app (docs/local.md#页面直连).
        val c = (if (Local.on(kept)) url.openConnection(Proxy.NO_PROXY) else url.openConnection()) as HttpURLConnection
        try {
            c.requestMethod = "POST"
            c.connectTimeout = 10_000
            c.readTimeout = 10_000
            c.setRequestProperty("Authorization", "Bearer $token")
            // What the server writes for the user, in the app's language should the account follow the system's.
            c.setRequestProperty("Accept-Language", Language.of(context))
            c.setRequestProperty("Content-Type", "application/json")
            c.doOutput = true
            c.outputStream.use { it.write(body.toString().toByteArray()) }
            if (c.responseCode !in 200..299) {
                val error = c.errorStream?.bufferedReader()?.use { it.readText() }
                throw HttpError(c.responseCode, error?.let { runCatching { JSONObject(it).getString("message") }.getOrNull() } ?: Language.speaking(context).getString(R.string.server_error, c.responseCode))
            }
            c.inputStream.bufferedReader().use { it.readText() }
        } finally {
            c.disconnect()
        }
    }

    /** Ids of changes, tasks and AI jobs are UUIDv7: the time in milliseconds, then random bits. */
    fun uuid7(): String {
        val bytes = ByteArray(16).also(SecureRandom()::nextBytes)
        val ms = System.currentTimeMillis()
        for (i in 0..5) bytes[i] = (ms shr (40 - 8 * i)).toByte()
        bytes[6] = (bytes[6].toInt() and 0x0F or 0x70).toByte()
        bytes[8] = (bytes[8].toInt() and 0x3F or 0x80).toByte()
        val b = ByteBuffer.wrap(bytes)
        return UUID(b.long, b.long).toString()
    }
}
