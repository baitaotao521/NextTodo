package cn.juniexd.nexttodo

import android.content.Context

/** For the plugins' safe mode (docs/design/plugins/fallback.md#出错和安全模式): the app's pages that got stuck or whose
 * renderer went, by the ids they go by. The page notes the plugins it runs while in front, and a note its
 * page didn't take away pauses them at the next start; but the page can't tell a stuck or crashed page from
 * one killed while fine, swiped away from the recent apps, where it runs on, visible and unaware. So the app
 * watches its page (`AppActivity`), and the pages take such a note only from a page found in trouble. */
object Safety {
    private const val PAGES = "troubled"

    /** Page `page` found in trouble, written at once: the app may be killed the next moment. */
    fun troubled(context: Context, page: String) = change(context) { it + page }

    /** The page found stuck came through. */
    fun over(context: Context, page: String) = change(context) { it - page }

    /** Of `pages`, those found in trouble; the others are forgotten, no note being left of them. */
    fun of(context: Context, pages: Set<String>): Set<String> = change(context) { it intersect pages }

    @Synchronized
    private fun change(context: Context, how: (Set<String>) -> Set<String>): Set<String> {
        val prefs = context.getSharedPreferences("safety", Context.MODE_PRIVATE)
        return how(prefs.getStringSet(PAGES, emptySet())!!).also { prefs.edit().putStringSet(PAGES, it).commit() }
    }
}
