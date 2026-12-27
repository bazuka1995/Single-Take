package dev.singletake

import android.annotation.SuppressLint
import android.app.Presentation
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.hardware.display.DisplayManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Base64
import android.util.Log
import android.view.ContextThemeWrapper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream

private const val HOST = "singletake.local"
private const val MAX_BYTES = 1_500_000_000L
private const val WIDE = "wide.mp4"
/** How long the page has to end what it's making after Stop. */
private const val PATIENCE = 40_000L

/** A page that isn't told it's out of sight while it's [busy], or its timers slow to a crawl and the work with them. [around] is the screen it's on, or the app when there's none. */
@SuppressLint("ViewConstructor")
internal class Page(val around: MutableContextWrapper) : WebView(around) {
    private var seen = View.VISIBLE
    var busy = false
        set(on) { field = on; super.onWindowVisibilityChanged(if (on) View.VISIBLE else seen) }

    override fun onWindowVisibilityChanged(visibility: Int) { seen = visibility; super.onWindowVisibilityChanged(if (busy) View.VISIBLE else visibility) }
}

/**
 * A display that nobody sees, for a page whose screen is gone. A page that was in a window and isn't any more counts as hidden, whatever [Page] says, and slows to a crawl.
 * It has nothing to draw on, so Android treats it as switched off, like the real one of a locked phone, and drawing costs nothing.
 * A private display takes a window of its owner without any permission.
 */
private class OwnDisplay(c: Context, w: Int, h: Int, dpi: Int) {
    private val display = checkNotNull(c.getSystemService(DisplayManager::class.java).createVirtualDisplay("making", w, h, dpi, null, DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY))
    private var window: Presentation? = null

    /** False if Android doesn't allow it. The page then goes on without a window, only slower. */
    fun show(c: Context, page: View): Boolean = runCatching {
        val w = window ?: Presentation(c, display.display).also { window = it }
        // Or the keyboard could be meant for it.
        w.window!!.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE)
        w.setContentView(page); w.show()
    }.onFailure { Log.w("SingleTake", "own display", it); Report.add("page: no window of its own, ${it.javaClass.simpleName}"); (page.parent as? ViewGroup)?.removeView(page); close() }.isSuccess

    fun close() { runCatching { window?.dismiss() }; display.release() }
}

/**
 * Where takes are made: the page, the videos on their way to it, and what it asks for. There's one for the whole app and it outlives the screen, so
 * swiping the app away doesn't end the work. [MainActivity] borrows the page while it's there. Only used on the main thread, unless it says so.
 */
@SuppressLint("StaticFieldLeak") // The app itself, and a screen only until it closes.
object Studio {
    /** Set as the first screen opens, before anything else here is used. */
    lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private val scope = MainScope()
    val takes by lazy { Takes(app) }
    val recordings by lazy { File(app.filesDir, "camera").apply { mkdirs() } }
    private val saved by lazy { app.getSharedPreferences("studio", Context.MODE_PRIVATE) }
    /** The app's screen, if there is one, for what only a screen can do. */
    private var screen: MainActivity? = null
    private var page: Page? = null
    private var own: OwnDisplay? = null
    /** Width, height and density of the last screen, so the page doesn't change when it has none. */
    private var size = Triple(1080, 2400, 420)
    private var ready = false
    private val waiting = ArrayDeque<String>()
    /** The take being made, so it can be named if the page crashes. */
    @Volatile private var working = ""
    /** Videos being copied in, and whether one is on its way to the page, which hasn't said yet that it's working on it. */
    private var copies = 0
    private var handed = false
    /** Recordings being brought in now. */
    private val copying: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()
    /** Whether the person can see the app. */
    private var shown = false
    /** The two-lens camera is open. What it recorded comes back as a result, so it isn't to be asked about as well. Nothing is made meanwhile. */
    var filming = false
        set(on) { field = on; life = SystemClock.elapsedRealtime(); send("filming", JSONObject().put("on", on)) }
    /** Leftover recordings weren't asked about, because the camera was open. */
    private var skipped = false
    /** For the emulator, which has no second lens. */
    @Volatile var pretend = false

    /** Whether there's work that should carry on when the person leaves the app, or swipes it away. */
    private val busy get() = copies > 0 || handed || working != ""
    val making get() = working != ""
    /** A page that was let go and whose process is still ending. All pages share that process, so a new one has to wait for it: beside a page that hangs it would hang too. */
    private var dying: Page? = null
    /** When Stop was tapped, for what's being made now. */
    private var halted = 0L
    /** When the page last said how far it is. */
    private var life = 0L
    /** Whether it has been silent for so long that it must be stuck: swiping the app away or opening it again then gives a new page. A whole take needs about three minutes. */
    private val stuck get() = working != "" && copies == 0 && !filming && SystemClock.elapsedRealtime() - life > 10 * 60_000

    // ---------- The screen ----------
    /** Puts the page on [a]: the one that's there, just as it is, or else a new one. [camera] is whether the two-lens camera was open when Android closed the screen before this one. */
    fun attach(a: MainActivity, camera: Boolean) {
        screen = a
        if (stuck) drop("stuck")
        page?.let { move(it, a); Report.add(if (own != null) "page: back on screen" else "page: on a new screen") }
        own?.close(); own = null
        val p = page
        if (p != null) place(p) else if (dying == null) startPage() // Or [gone] does.
        filming = camera
        crashed()
        keepGoing()
        if (filming) skipped = true else offerRecordings()
    }

    /** [a] is closing. If something is being made the page goes on without a screen. */
    fun leave(a: MainActivity) {
        if (screen !== a) return // Another one has taken over.
        screen = null; shown = false
        val p = page
        if (p != null && p.width > 0) size = Triple(p.width, p.height, a.resources.configuration.densityDpi)
        p?.let { move(it, null) }
        if (a.isFinishing) cameraGone()
        if (a.isChangingConfigurations) return // The next one is on its way.
        if (stuck) drop("stuck")
        if (!busy) { Work.stop(app); return close() }
        Report.add(if (a.isFinishing) "swiped away while making" else "screen closed by Android while making")
        p?.let(::place)
    }

    /** The two-lens camera was swiped away with the app, and there's no screen left to give its result to. A recording that's still being saved says so itself, in [missed]. */
    fun cameraGone() { if (screen == null && filming && !LensActivity.busy) filming = false }

    /** Whether the person can see [a]. */
    fun show(a: MainActivity, on: Boolean) {
        if (screen !== a) return
        shown = on
        if (!on) return send("hidden", JSONObject())
        // Android may only have frozen the app, so it gets a minute to say something.
        if (stuck) { life = SystemClock.elapsedRealtime() - 9 * 60_000; main.postDelayed({ if (stuck) { drop("stuck"); keepGoing() } }, 61_000) }
        Work.seen(app); send("shown", JSONObject())
        if (skipped && !filming) askSkipped()
    }

    /** Takes the page out of the window it's in, and only then changes what's around it, as it signs off from whoever it signed up with. */
    private fun move(p: Page, to: MainActivity?) {
        (p.parent as? ViewGroup)?.removeView(p)
        p.around.baseContext = to ?: nobody()
    }

    private fun nobody() = ContextThemeWrapper(app, R.style.App)

    /** Puts the page on the screen, or on a display of its own. */
    private fun place(p: Page) {
        val a = screen
        if (a != null) { a.setContentView(p); return suit() }
        if (own == null) own = runCatching { OwnDisplay(app, size.first, size.second, size.third) }.onFailure { Log.w("SingleTake", "own display", it); Report.add("page: no display of its own, ${it.javaClass.simpleName}") }.getOrNull()
        if (own?.show(app, p) == true) Report.add("page: off to its own display") else own = null
    }

    /** Makes the page's text as big as the phone's, and its background light or dark like the screen's. */
    fun suit() { val a = screen ?: return; page?.run { settings.textZoom = (a.resources.configuration.fontScale * 100).toInt(); setBackgroundColor(a.getColor(R.color.bg)) } }

    /** Ends what's being made at once, by ending the page's process: just closing a page that hangs does nothing. The take stays, not finished. [gone] goes on from there. */
    private fun drop(why: String) {
        val p = page ?: return
        Report.add("page: let go while making, $why")
        working = ""; handed = false; page = null; ready = false; waiting.clear()
        if (copies > 0) Work.copying(app)
        dying = p
        // Android says when it has ended. In case it doesn't, or can't end it, there's a new page anyway.
        if (runCatching { p.webViewRenderProcess?.terminate() }.getOrNull() == true) main.postDelayed({ gone(p) }, 5_000) else gone(p)
    }

    /** The process of the page [p] that was let go has ended. */
    private fun gone(p: Page) {
        if (dying !== p) return
        dying = null
        (p.parent as? ViewGroup)?.removeView(p); p.destroy()
        renew(); keepGoing()
    }

    /** For the emulator: a page that never answers again. */
    fun hang() { page?.evaluateJavascript("App.working('hang');App.progress(50,'Hanging');for(;;);", null) }

    /** Stop was tapped in the notification. The page ends it like its own Stop does, and goes on with what's waiting. */
    fun halt() {
        if (!making) return
        send("halt", JSONObject()); halting()
    }

    /** Stop was tapped. A page that hangs, or waits for something that never comes, does nothing with that, so then it's let go. Asking Nano can take 30 s. */
    private fun halting() {
        val p = page; val id = working; val at = SystemClock.elapsedRealtime(); halted = at
        fun look() {
            if (page !== p || working != id || halted != at) return
            // Not while the camera is open, as the making rests then, nor just after a sign of life.
            val left = if (filming) PATIENCE else PATIENCE - (SystemClock.elapsedRealtime() - maxOf(at, life))
            if (left > 0) main.postDelayed(::look, left) else { drop("stopped"); keepGoing() }
        }
        look()
    }

    /** A new page after one that's gone. With nobody there, it's only for videos still being copied in: the next screen starts one otherwise. */
    private fun renew() {
        if (screen == null && !busy) return
        // What has come in meanwhile is for after it knows how things are, or it could ask something with nobody there.
        val came = waiting.toList(); waiting.clear()
        startPage()
        filming = filming // The new page doesn't know.
        if (!shown) send("hidden", JSONObject()) // Or it plays the video to nobody.
        crashed()
        waiting.addAll(came)
        if (screen != null) { if (filming) skipped = true else offerRecordings() }
    }

    /** Lets the page and its display go. */
    private fun close() {
        LensActivity.missed = null; ready = false; waiting.clear()
        page?.run { (parent as? ViewGroup)?.removeView(this); destroy() }; page = null
        own?.close(); own = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun startPage() {
        ready = false
        page = Page(MutableContextWrapper(screen ?: nobody())).apply {
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            overScrollMode = WebView.OVER_SCROLL_NEVER
            addJavascriptInterface(Bridge(this), "App")
            webViewClient = Client()
            webChromeClient = object : WebChromeClient() {
                /** Until a video shows, its plain tile, not Android's big grey play button. */
                override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
                override fun onConsoleMessage(m: ConsoleMessage): Boolean { Log.i("SingleTakeWeb", m.message()); return true }
            }
            ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
                screen?.run {
                    val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                    val d = resources.displayMetrics.density
                    send("insets", JSONObject().put("keys", insets.getInsets(WindowInsetsCompat.Type.ime()).bottom / d).put("top", b.top / d).put("bottom", b.bottom / d).put("left", b.left / d).put("right", b.right / d))
                }
                insets
            }
        }
        LensActivity.missed = missed
        page?.let(::place)
        page?.loadUrl("https://$HOST/index.html")
    }

    /** For the back button. [then] gets whether the page had something to go back to. */
    fun goBack(then: (Boolean) -> Unit) { page?.evaluateJavascript("window.goBack ? window.goBack() : false") { then(it == "true") } ?: then(false) }

    private fun keepGoing() {
        page?.busy = busy
        screen?.stayOn(working != "")
        if (busy) { Work.start(app); if (shown) screen?.askNotify(); return }
        if (screen != null) return Work.stop(app)
        // With nobody there, the page gets a moment to say its last things. After that Android may end the app at any time, so the service stops last.
        main.postDelayed({ if (screen == null && !busy) { close(); Work.stop(app) } }, 1_000)
    }

    // ---------- Talking to the page ----------
    /** Sends an event to the page, holding it until the page has loaded. Any thread. */
    fun send(event: String, data: JSONObject) {
        val js = "window.fromApp && window.fromApp(${JSONObject.quote(event)}, $data)"
        ui { val p = page; if (p != null && ready) p.evaluateJavascript(js, null) else if (p != null || dying != null) waiting.add(js) }
    }

    fun problem(text: String) = send("problem", JSONObject().put("text", text))

    private fun ui(what: () -> Unit) { if (Looper.myLooper() == Looper.getMainLooper()) what() else main.post(what) }

    /** Tells the page which take was too much for the one before it. Written down, as there may be no page, or even no app, until the person is back. */
    private fun crashed() { val id = saved.getString("crashed", null) ?: return; saved.edit().remove("crashed").apply(); send("crashed", JSONObject().put("id", id)) }

    // ---------- Videos coming in ----------
    /** Anything still in the folder was recorded, but never brought in or turned down. */
    private fun offerRecordings() = recordings.listFiles().orEmpty().filter { it.name != screen?.capture?.name && it.name !in copying }
        .forEach { if (it.length() > 0) send("unsure", JSONObject().put("file", it.name)) else it.delete() }

    fun askSkipped() { if (skipped) offerRecordings(); skipped = false }

    /** [one] means the person chose or shared just this video, so the page lets them trim it first. */
    fun importVideo(uri: Uri, one: Boolean = false) {
        // Only things other apps chose to share, never a path into this app's own files.
        if (uri.scheme != "content" || uri.authority == "${app.packageName}.files") return problem("That video couldn't be opened.")
        val type = runCatching { app.contentResolver.getType(uri) }.getOrNull()
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.takeIf { it.matches(Regex("[a-z0-9]{2,4}")) } ?: "mp4"
        bringIn(ext, one = one) {
            val file = app.contentResolver.openAssetFileDescriptor(uri, "r") ?: error("Nothing there")
            if (file.length > MAX_BYTES) { file.close(); error("too long") }
            file.createInputStream()
        }
    }

    /** [shiftUs] is how much later the wide video starts, for one made with two lenses. Null if that's not known. */
    fun useRecording(file: File, shiftUs: Long? = null) = bringIn("mp4", file, shiftUs) { file.inputStream() }

    /** [left] is for a camera left with Home or the power button. One closed from outside has said already that it's gone, unless there's no screen it could tell, and by now another may be open. */
    private val missed = { name: String?, shiftUs: Long?, left: Boolean -> if (left || screen == null) filming = false; if (name == null) problem(LensActivity.FAILED) else useRecording(File(recordings, name), shiftUs) }

    /** Copies a video into a new take. A [recording] exists nowhere else, so it also goes to the gallery straight away. */
    private fun bringIn(ext: String, recording: File? = null, shiftUs: Long? = null, one: Boolean = false, open: () -> InputStream) {
        send("opening", JSONObject())
        recording?.let { copying.add(it.name) }
        copies++; keepGoing()
        scope.launch {
            var added: String? = null
            try {
                val take = withContext(Dispatchers.IO) {
                    val take = takes.add(open(), ext, recording != null)
                    val id = take.getString("id").also { added = it }
                    val item = take.getJSONArray("items").getJSONObject(0)
                    if (recording != null) {
                        runCatching { takes.saveToGallery(id, item.getString("name"), take.getLong("taken")) }
                            .onSuccess { item.put("saved", true); takes.writeMeta(id, take.toString()) }
                            .onFailure { Log.w("SingleTake", "gallery", it) }
                        val both = pair(recording).takeIf { it.exists() }?.let { addWide(take, it, shiftUs) } == true
                        recording.delete()
                        if (both) saveWide(take)
                    } else if (takes.file(id, item.getString("name")).length() > MAX_BYTES) { takes.delete(id); error("too long") }
                    take
                }
                handed = true
                added?.let(takes::ready)
                send("video", take.put("one", one)) // Only told to the page: take.json is written already.
            } catch (e: Exception) {
                Log.w("SingleTake", "import", e)
                if (recording != null) skipped = true
                val full = generateSequence<Throwable>(e) { it.cause }.any { it is ErrnoException && it.errno == OsConstants.ENOSPC }
                val why = if (e.message == "too long") "That video is too big. Trim it in your gallery app first." else if (full) "Your phone is out of space." + (if (recording != null) " Your recording is kept: free some up and open the app again." else "") else "That video couldn't be opened."
                problem(why); if (!shown) Work.ended(app, "", why)
            } finally { added?.let(takes::ready); recording?.let { copying.remove(it.name) }; copies--; keepGoing() }
        }
    }

    /** The same moment through the wide-angle lens, if the recording was made with both. */
    private fun pair(recording: File) = File(File(app.filesDir, "lenses"), recording.name)

    /** Keeps the wide-angle recording with its take. Noted before anything slow, so it's never there without the take knowing. */
    private fun addWide(take: JSONObject, wide: File, shiftUs: Long?): Boolean {
        val id = take.getString("id")
        if (!wide.renameTo(takes.file(id, WIDE))) { Log.w("SingleTake", "the wide video couldn't be moved"); return false }
        take.put("wide", JSONObject().put("name", WIDE).put("saved", false).putOpt("shift", shiftUs?.let { it / 1e6 })); takes.writeMeta(id, take.toString())
        return true
    }

    /** Puts the wide-angle recording in the gallery like the other. If it can't, Save all tries again. */
    private fun saveWide(take: JSONObject) {
        val id = take.getString("id")
        runCatching { takes.saveToGallery(id, WIDE, take.getLong("taken")); take.getJSONObject("wide").put("saved", true); takes.writeMeta(id, take.toString()) }
            .onFailure { Log.w("SingleTake", "gallery", it) }
    }

    /** Whether this phone can film with two rear lenses at once. Any thread. */
    fun hasBoth() = pretend || Lenses.find(app) != null

    /** What the page can ask for. The page only ever loads from inside the app. */
    internal class Bridge(private val from: Page) {
        /** Not for a page that has made way for another. */
        private fun ui(what: () -> Unit) = Studio.ui { if (page === from) what() }
        private fun reply(call: String, value: Any) = ui { send("reply", JSONObject().put("call", call).put("value", value)) }

        @JavascriptInterface fun ready() = ui {
            ready = true
            while (waiting.isNotEmpty()) from.evaluateJavascript(waiting.removeFirst(), null)
        }
        @JavascriptInterface fun record() = ui { screen?.record() }
        @JavascriptInterface fun recordBoth() = ui { screen?.filmBoth() }
        /** The little buzz of a long press. */
        @JavascriptInterface fun buzz() { ui { from.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS) } }
        @JavascriptInterface fun hasBoth(): Boolean = Studio.hasBoth()
        /** How long recordings can be, in seconds. The two-lens camera's own button changes the same setting. */
        @JavascriptInterface fun length(): Int = LensActivity.seconds(app)
        @JavascriptInterface fun setLength(seconds: Int) = LensActivity.settings(app).edit().putInt("seconds", seconds).apply()
        @JavascriptInterface fun pick() = ui { screen?.pick() }
        @JavascriptInterface fun list(): String = takes.list()
        @JavascriptInterface fun remove(id: String) = takes.delete(id)
        @JavascriptInterface fun write(id: String, name: String, base64: String, append: Boolean): Boolean = runCatching {
            FileOutputStream(takes.file(id, name), append).use { it.write(Base64.decode(base64, Base64.DEFAULT)) }; true
        }.getOrElse { Log.w("SingleTake", "write", it); false }
        @JavascriptInterface fun share(id: String, names: String) = ui { screen?.share(id, names.split(',')) }
        /** Opens an item's copy in the gallery in an editing app, as Google Photos refuses anything else. Replies "there" or, if it had to be saved first, "saved", or "" if it couldn't be. */
        @JavascriptInterface fun edit(call: String, id: String, name: String, taken: String) {
            scope.launch(Dispatchers.IO) {
                val there = runCatching { takes.copy(id, name) }.getOrNull()
                val uri = there ?: runCatching { takes.saveToGallery(id, name, taken.toLong()) }.onFailure { Log.w("SingleTake", "save", it) }.getOrNull()
                // Not over the camera, and Android wouldn't show it to someone who has left.
                if (uri != null) ui { if (shown && !filming) screen?.edit(uri, name) }
                reply(call, if (there != null) "there" else if (uri != null) "saved" else "")
            }
        }
        /** Technical details for the report. Nothing about what's in a video. */
        @JavascriptInterface fun note(text: String) = Report.add(text)
        @JavascriptInterface fun shareReport() = ui { screen?.shareReport() }
        @JavascriptInterface fun writeMeta(id: String, json: String): Boolean = runCatching { takes.writeMeta(id, json); true }
            .getOrElse { Log.w("SingleTake", "write", it); false }
        @JavascriptInterface fun removeFiles(id: String, names: String) = takes.deleteFiles(id, names.split(','))
        /** Whether to keep a recording the camera handed back without saying it was wanted. */
        @JavascriptInterface fun recording(name: String, use: Boolean) = ui {
            val file = File(recordings, File(name).name)
            if (file.name in copying || !file.exists()) return@ui
            if (use) useRecording(file) else { file.delete(); pair(file).delete() }
        }
        /** Replies with the names that reached the gallery. */
        @JavascriptInterface fun save(call: String, id: String, names: String, taken: String) {
            scope.launch(Dispatchers.IO) {
                reply(call, names.split(',').filter { n -> runCatching { takes.saveToGallery(id, n, taken.toLong()) }.onFailure { Log.w("SingleTake", "save", it) }.isSuccess }.joinToString(","))
            }
        }
        /** Replies with the size of each of these videos that has a copy in the gallery right now. */
        @JavascriptInterface fun inGallery(call: String, id: String, names: String) {
            scope.launch(Dispatchers.IO) {
                val sizes = JSONObject()
                for (n in names.split(',')) runCatching { takes.inGallery(id, n) }.onFailure { Log.w("SingleTake", "gallery", it) }.getOrNull()?.let { sizes.put(n, it) }
                reply(call, sizes)
            }
        }
        /** Replies with those of these items that no longer have a copy in the gallery, or null if it can't tell. */
        @JavascriptInterface fun gone(call: String, id: String, names: String) {
            scope.launch(Dispatchers.IO) {
                reply(call, runCatching { JSONArray(takes.gone(id, names.split(','))) }.onFailure { Log.w("SingleTake", "gallery", it) }.getOrDefault(JSONObject.NULL))
            }
        }
        /** The take being made, or "" when there's nothing left to do. The screen stays on meanwhile. */
        @JavascriptInterface fun working(id: String) = ui {
            working = id; halted = 0; life = SystemClock.elapsedRealtime(); if (id != "") handed = false
            keepGoing()
        }
        /** The page's own Stop was tapped. */
        @JavascriptInterface fun stopping() = ui { if (making) halting() }
        /** How far the take is, from 0 to 100, or -1 for no change. */
        @JavascriptInterface fun progress(percent: Int, text: String) = ui { life = SystemClock.elapsedRealtime(); Work.progress(app, percent, text) }
        /** A take came to an end. Someone who has left the app is told. */
        @JavascriptInterface fun ended(id: String, title: String, thumb: String) = ui { if (!shown) Work.ended(app, id, title, if (thumb == "") null else takes.file(id, thumb)) }
        @JavascriptInterface fun nanoStatus(call: String) { scope.launch(Dispatchers.IO) { reply(call, Nano.status()) } }
        @JavascriptInterface fun nanoDownload(call: String) { scope.launch(Dispatchers.IO) { reply(call, Nano.download { got, of -> send("nanoProgress", JSONObject().put("got", got).put("of", of)) }) } }
        @JavascriptInterface fun nanoWarm() { scope.launch(Dispatchers.IO) { Nano.warm() } }
        /** Replies with what Nano said, or "!" and why it couldn't. */
        @JavascriptInterface fun nanoAsk(call: String, photos: String, prompt: String) {
            scope.launch(Dispatchers.IO) {
                val bitmaps = photos.split('|').mapNotNull { p -> Base64.decode(p, Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) } }
                reply(call, Nano.ask(bitmaps, prompt))
            }
        }
        /** The phone's Material You colours, as #rrggbb. */
        @JavascriptInterface fun colours(): String {
            val out = JSONObject()
            if (Build.VERSION.SDK_INT >= 31) for (group in listOf("accent1", "accent2", "accent3", "neutral1", "neutral2")) for (tone in listOf(10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900)) {
                val id = app.resources.getIdentifier("system_${group}_$tone", "color", "android")
                if (id != 0) out.put("$group-$tone", String.format("#%06x", app.getColor(id) and 0xffffff))
            }
            return out.toString()
        }
    }

    /** Serves the page and the takes from inside the app. Nothing here goes to the internet. */
    private class Client : WebViewClient() {
        /** The page runs in its own process, which Android stops if a video needs too much memory. Start a new one. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            dying?.let { if (view === it) { gone(it); return true } }
            Report.add("page gone, crashed=${detail.didCrash()}, ${if (working != "") "while making a take" else "idle"}${if (screen == null) ", with no screen" else ""}, ${Report.heat(app)}")
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
            if (view === page) {
                val id = working; working = ""; handed = false; page = null
                if (id != "") saved.edit().putString("crashed", id).apply()
                renew()
                keepGoing()
                if (id != "" && !shown) Work.ended(app, id, "That was too much for your phone")
            }
            return true
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.host != HOST

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val path = request.url.path.orEmpty().trimStart('/')
            val stream = if (request.url.host != HOST) null else runCatching {
                if (path.startsWith("takes/")) path.split('/').let { takes.file(it[1], it[2]).inputStream() } else app.assets.open("www/$path")
            }.getOrNull()
            return if (stream == null) WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), "".byteInputStream())
            else WebResourceResponse(Takes.mimeOf(path), null, stream)
        }
    }
}
