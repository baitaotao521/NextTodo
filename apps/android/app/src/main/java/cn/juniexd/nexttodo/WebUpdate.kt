package cn.juniexd.nexttodo

import android.content.Context
import android.os.SystemClock
import android.util.Log
import com.getcapacitor.plugin.WebView
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Newer builds of the web app from the server, used from the next start (docs/android.md#更新).
 * A build is downloaded into `files/web/<version>/`, reusing the files the one running has, and is
 * tried at the next start; one that does not report ready in time is given up.
 */
object WebUpdate {
    /** The build served now: a downloaded one's version, or the APK's. */
    @Volatile
    var running: String? = null
        private set

    private val busy = AtomicBoolean(false)

    /** The native version of the first builds that keep the session in one entry (docs/android.md#更新): one
     * before it keeps it as this app no longer reads it, and runs signed out. */
    private const val SESSION_WHOLE = 153

    private fun prefs(context: Context) = context.getSharedPreferences("WebUpdate", Context.MODE_PRIVATE)
    private fun builds(context: Context) = File(context.filesDir, "web")

    /** Before the bridge starts: picks the build to serve, and has Capacitor serve it. */
    @Synchronized
    fun start(context: Context) {
        val prefs = prefs(context)
        // In local mode, the APK's: it was made with the server the APK has (docs/local.md#android).
        if (Local.on(context)) {
            builds(context).deleteRecursively()
            prefs.edit().clear().commit()
            serve(context, null)
            return
        }
        // Builds downloaded for another APK may need what this one lacks, and Capacitor serves the
        // APK's after an update anyway.
        val sameApk = prefs.getInt("apk", -1) == BuildConfig.VERSION_CODE
        if (!sameApk) builds(context).deleteRecursively()
        fun built(version: String?) = version?.takeIf { sameApk && File(builds(context), it).isDirectory }
        // Tried at the last start without reporting ready: back to the one before, for good.
        val failed = built(prefs.getString("trying", null))
        failed?.let { File(builds(context), it).deleteRecursively() }
        val bad = if (sameApk) prefs.getStringSet("bad", null).orEmpty() else emptySet()
        val trying = built(prefs.getString("staged", null))
        val good = built(prefs.getString("good", null))
        prefs.edit().clear()
            .putInt("apk", BuildConfig.VERSION_CODE)
            .putString("good", good)
            .putString("trying", trying)
            .putStringSet("bad", failed?.let { bad + it } ?: bad)
            .commit()
        serve(context, trying ?: good)
    }

    /** Whether the build served is being tried, and has yet to report ready. */
    fun trying(context: Context) = prefs(context).contains("trying")

    /** The build tried has not reported ready in time: given up for good, back to the one it was to
     * replace, which `load` gets: its directory, or null for the APK's. A build downloaded meanwhile
     * waits for the next start. Nothing happens should the build have reported ready since. */
    @Synchronized
    fun giveUp(context: Context, load: (File?) -> Unit) {
        val prefs = prefs(context)
        val failed = prefs.getString("trying", null) ?: return
        File(builds(context), failed).deleteRecursively()
        prefs.edit().remove("trying").putStringSet("bad", prefs.getStringSet("bad", null).orEmpty() + failed).commit()
        load(serve(context, prefs.getString("good", null)))
    }

    /** Has Capacitor serve build `version`, or the APK's, from its next start; returns the directory. */
    private fun serve(context: Context, version: String?): File? {
        val dir = version?.let { File(builds(context), it) }
        context.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putString(WebView.CAP_SERVER_PATH, dir?.path ?: "")
            .commit()
        running = version ?: bundled(context)
        return dir
    }

    /** The web app started: the build being tried works, and the ones before it can go. */
    @Synchronized
    fun ready(context: Context) {
        val prefs = prefs(context)
        val trying = prefs.getString("trying", null) ?: return
        prefs.edit().putString("good", trying).remove("trying").commit()
        val keep = setOf(trying, prefs.getString("staged", null))
        builds(context).listFiles()?.filter { it.name !in keep }?.forEach { it.deleteRecursively() }
    }

    /** Downloads `server`'s build when it is another one that this APK can run, and returns its
     * version; nothing when there is none to download. Fails while another download is under way,
     * one the page before a recreated activity started say, so that this check is not taken as done. */
    suspend fun update(context: Context, server: String): String? = withContext(Dispatchers.IO) {
        if (!busy.compareAndSet(false, true)) throw Unavailable("another version is downloading")
        try {
            val info = JSONObject(String(download("$server/app/web.json")))
            // A commit, which names a directory here.
            val version = info.getString("version").takeIf { it.matches(Regex("[0-9a-f]{7,40}")) } ?: throw Unavailable("the version given is not a commit")
            val prefs = prefs(context)
            val known = setOf(running, prefs.getString("staged", null)) + prefs.getStringSet("bad", null).orEmpty()
            if (version in known || info.getInt("native") !in SESSION_WHOLE..BuildConfig.NATIVE) return@withContext null
            val part = File(context.filesDir, "web-part").apply { deleteRecursively() }
            val files = info.getJSONArray("files")
            for (i in 0 until files.length()) {
                val path = files.getString(i)
                if (path.split('/').any { it.isEmpty() || it == "." || it == ".." }) throw Unavailable("file path $path is not one inside")
                val to = File(part, path).apply { parentFile!!.mkdirs() }
                // Vite names these after their content: the same name is the same file.
                val have = if (path.startsWith("assets/")) current(context, path) else null
                if (have != null) {
                    have.use { input -> to.outputStream().use { input.copyTo(it) } }
                } else {
                    to.writeBytes(download("$server/$path"))
                }
            }
            // Released again meanwhile, the server may have given files of the next build.
            if (JSONObject(String(download("$server/app/web.json"))).getString("version") != version) throw Unavailable("the server's version has changed since; next time")
            File(part, "app").mkdirs()
            File(part, "app/web.json").writeText(info.toString())
            stage(context, part, version)
            version
        } finally {
            busy.set(false)
        }
    }

    /** Puts a downloaded build in place to be tried at the next start, instead of one staged before. */
    @Synchronized
    private fun stage(context: Context, part: File, version: String) {
        val prefs = prefs(context)
        val into = File(builds(context), version)
        into.deleteRecursively()
        into.parentFile!!.mkdirs()
        if (!part.renameTo(into)) throw UserError(Language.speaking(context).getString(R.string.version_not_saved))
        prefs.getString("staged", null)?.let { File(builds(context), it).deleteRecursively() }
        prefs.edit().putString("staged", version).commit()
    }

    /** A file of the build running, if it has one at `path`. */
    private fun current(context: Context, path: String): InputStream? {
        val dir = running?.let { File(builds(context), it) }?.takeIf { it.isDirectory }
        if (dir != null) return File(dir, path).takeIf { it.isFile }?.inputStream()
        return runCatching { context.assets.open("public/$path") }.getOrNull()
    }

    /** The version of the build in the APK. */
    private fun bundled(context: Context): String? =
        runCatching { JSONObject(context.assets.open("public/app/web.json").bufferedReader().use { it.readText() }).getString("version") }.getOrNull()
}

/** An update not to be had for now: a file the server did not give, say, or gave of another build.
 * What the message says goes to the log only. */
class Unavailable(message: String) : IOException(message)

/** The file at `url`; throws `Unavailable` when the server does not give it. */
fun download(url: String): ByteArray = download(url, hurried = false) {}

/** The file at the first of `urls`, the same file in other places, that gives it in good time; and
 * which that was. One that fails, sends nothing for 20 s, or after 10 s would at its pace take over two
 * minutes more, gives way to the next; the last is waited for (docs/design/updates.md#下载源). Tells
 * `percent` how much of the one downloading has come, as it grows, should its size be known; and that
 * it is not, `null`, on going to the next. */
fun downloadFirst(urls: List<String>, percent: (Int?) -> Unit): Pair<ByteArray, Int> {
    for ((i, url) in urls.withIndex().toList().dropLast(1)) {
        try {
            return download(url, hurried = true, percent) to i
        } catch (e: IOException) {
            Log.w(NextTodoApp.TAG, "downloading $url given up, trying the next", e)
            percent(null)
        }
    }
    return download(urls.last(), hurried = false, percent) to urls.lastIndex
}

private fun download(url: String, hurried: Boolean, percent: (Int?) -> Unit): ByteArray {
    val c = URL(url).openConnection() as HttpURLConnection
    try {
        c.connectTimeout = 10_000
        c.readTimeout = if (hurried) 20_000 else 30_000
        if (c.responseCode != 200) throw Unavailable("${c.responseCode}：$url")
        val total = c.contentLengthLong
        val out = ByteArrayOutputStream(maxOf(total, 0).toInt())
        val start = SystemClock.elapsedRealtime()
        var told = -1
        c.inputStream.use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                val done = if (total > 0) (out.size() * 100L / total).toInt() else -1
                if (done != told) {
                    told = done
                    percent(done)
                }
                val ms = SystemClock.elapsedRealtime() - start
                if (hurried && total > 0 && ms > 10_000 && (total - out.size()) * ms / out.size() > 120_000) {
                    throw IOException("too slow: ${out.size()} of $total bytes in $ms ms")
                }
            }
        }
        return out.toByteArray()
    } finally {
        c.disconnect()
    }
}
