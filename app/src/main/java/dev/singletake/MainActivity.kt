package dev.singletake

import android.annotation.SuppressLint
import android.Manifest
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.system.ErrnoException
import android.system.OsConstants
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
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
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

/** Recordings being brought in now. Outlives the screen, which Android may recreate meanwhile. */
private val copying: MutableSet<String> = java.util.concurrent.ConcurrentHashMap.newKeySet()

/** A page that isn't told it's out of sight while it's [busy], or its timers slow to a crawl and the work with them. */
@SuppressLint("ViewConstructor")
private class Page(context: Context) : WebView(context) {
    private var seen = View.VISIBLE
    var busy = false
        set(on) { field = on; super.onWindowVisibilityChanged(if (on) View.VISIBLE else seen) }

    override fun onWindowVisibilityChanged(visibility: Int) { seen = visibility; super.onWindowVisibilityChanged(if (busy) View.VISIBLE else visibility) }
}

class MainActivity : ComponentActivity() {
    private val scope: CoroutineScope = MainScope()
    private val takes by lazy { Takes(applicationContext) }
    private lateinit var web: Page
    private var ready = false
    private val waiting = ArrayDeque<String>()
    private val recordings by lazy { File(filesDir, "camera").apply { mkdirs() } }
    /** What the camera app is writing to. Each recording has its own file, so nothing else can delete it. */
    private var capture: File? = null
        set(file) { field = file; RecordActivity.elsewhere = file != null }
    /** The take being made, so it can be named if the page crashes. */
    @Volatile private var working = ""
    /** Videos being copied in, and whether one is on its way to the page, which hasn't said yet that it's working on it. */
    private var copies = 0
    private var handed = false
    private var shown = false
    /** The two-lens camera is open. What it recorded comes back as a result, so it isn't to be asked about as well. Nothing is made meanwhile. */
    private var filming = false
        set(on) { field = on; send("filming", JSONObject().put("on", on)) }
    /** For the emulator, which has no second lens. */
    private var pretend = false
    /** Leftover recordings weren't asked about, because the camera was open. */
    private var skipped = false
    /** Which button is waiting for the camera to be allowed: "record" or "both". */
    private var wanted: String? = null
    /** The Record shortcut was tapped. */
    private var toRecord = false

    private val picker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let { uri -> importVideo(uri, one = true) } }
    private val mayFilm = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val then = wanted; wanted = null
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { if (then == "both") openLenses() else if (then == "record") openCamera() }
        else problem("Recording needs the camera. Allow it for Single Take in your phone's settings.")
    }
    private val twoLenses = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        filming = false
        val name = result.data?.getStringExtra("file")
        if (name != null) useRecording(File(recordings, File(name).name), result.data!!.getLongExtra("shift", 0))
        if (result.data?.getBooleanExtra("hot", false) == true) send("say", JSONObject().put("text", "Your phone got too hot, so filming stopped early. What you filmed is saved."))
        if (skipped) offerRecordings()
        skipped = false
        result.data?.getStringExtra("problem")?.let(::problem)
        if (result.data?.getBooleanExtra("phone", false) == true) record()
    }
    private val mayNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) Work.progress(this, -1, "Making your take", now = true) }
    private val camera = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val file = capture; capture = null
        val elsewhere = result.data?.data
        when {
            file != null && file.length() > 0 -> if (result.resultCode == RESULT_OK) useRecording(file) else send("unsure", JSONObject().put("file", file.name))
            // Some camera apps save it themselves and only say where.
            result.resultCode == RESULT_OK && elsewhere != null -> importVideo(elsewhere)
            result.resultCode == RESULT_OK -> problem("The camera didn't return a video.")
        }
        if (file != null && file.length() == 0L) file.delete()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        Report.open(this)
        val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        WebView.setWebContentsDebuggingEnabled(debug)
        capture = savedInstanceState?.getString("capture")?.let { File(recordings, it) }
        filming = savedInstanceState?.getBoolean("filming") == true
        wanted = savedInstanceState?.getString("wanted")
        pretend = debug && (intent.getBooleanExtra("testLenses", false) || intent.getBooleanExtra("pretendLenses", false))
        LensActivity.tidy(this)
        LensActivity.missed = missed
        startPage()
        if (filming) skipped = true else offerRecordings()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.goBack ? window.goBack() : false") { if (it != "true") moveTaskToBack(true) }
            }
        })
        if (savedInstanceState == null) {
            take(intent)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun startPage() {
        ready = false
        web = Page(this).apply {
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.textZoom = (resources.configuration.fontScale * 100).toInt()
            setBackgroundColor(getColor(R.color.bg))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            addJavascriptInterface(Bridge(), "App")
            webViewClient = Client()
            webChromeClient = object : WebChromeClient() {
                /** Until a video shows, its plain tile, not Android's big grey play button. */
                override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
                override fun onConsoleMessage(m: ConsoleMessage): Boolean { Log.i("SingleTakeWeb", m.message()); return true }
            }
        }
        setContentView(web)
        ViewCompat.setOnApplyWindowInsetsListener(web) { _, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val d = resources.displayMetrics.density
            send("insets", JSONObject().put("keys", insets.getInsets(WindowInsetsCompat.Type.ime()).bottom / d).put("top", b.top / d).put("bottom", b.bottom / d).put("left", b.left / d).put("right", b.right / d))
            insets
        }
        web.loadUrl("https://$HOST/index.html")
    }

    /** Anything still in the folder was recorded, but never brought in or turned down. */
    private fun offerRecordings() = recordings.listFiles().orEmpty().filter { it.name != capture?.name && it.name !in copying }
        .forEach { if (it.length() > 0) send("unsure", JSONObject().put("file", it.name)) else it.delete() }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); capture?.let { outState.putString("capture", it.name) }; outState.putBoolean("filming", filming); outState.putString("wanted", wanted) }

    override fun onStart() {
        super.onStart(); shown = true; Work.seen(this); send("shown", JSONObject())
        if (skipped && !filming) { skipped = false; offerRecordings() }
    }

    /** Only here, as whatever a new intent closed (the camera, a question about permission) has given its result by now. */
    override fun onResume() {
        super.onResume()
        if (toRecord) { toRecord = false; if (hasBoth()) filmBoth() else record() }
    }

    override fun onStop() { shown = false; send("hidden", JSONObject()); super.onStop() }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        web.settings.textZoom = (newConfig.fontScale * 100).toInt()
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); take(intent) }

    override fun onDestroy() { if (LensActivity.missed === missed) LensActivity.missed = null; scope.cancel(); Work.stop(this); web.destroy(); super.onDestroy() }

    /** Whether there's work that should carry on when the person leaves the app. */
    private fun keepGoing() {
        val busy = copies > 0 || handed || working != ""
        web.busy = busy
        window.run { if (working != "") addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        if (!busy) return Work.stop(this)
        Work.start(this)
        val asked = getPreferences(MODE_PRIVATE)
        if (Build.VERSION.SDK_INT >= 33 && shown && !asked.getBoolean("notify", false) && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            asked.edit().putBoolean("notify", true).apply()
            mayNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    /** Videos shared to the app, a tap on "Your take is ready", or the Record shortcut. */
    private fun take(intent: Intent) {
        // Reopening from Recents replays these; they have already been handled.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        if (BuildConfig.DEBUG && intent.getBooleanExtra("testLenses", false)) { pretend = true; filmBoth() }
        // Any app could send this. It only opens the camera, which films nothing until its button is tapped.
        if (intent.action == RecordActivity.ACTION) toRecord = true
        intent.getStringExtra("open")?.let { send("open", JSONObject().put("id", it)) }
        if (intent.action == Intent.ACTION_SEND_MULTIPLE)
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty().filterNotNull().let { all -> all.forEach { importVideo(it, one = all.size == 1) } }
        if (intent.action != Intent.ACTION_SEND) return
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { importVideo(it, one = true) }
        val test = intent.getStringExtra("testFile")
        if (BuildConfig.DEBUG && test != null) {
            // Goes the way a finished recording does.
            val file = File(recordings, "recording-test.mp4")
            File(getExternalFilesDir(null), test).copyTo(file, overwrite = true)
            useRecording(file)
        }
    }

    /** [one] means the person chose or shared just this video, so the page lets them trim it first. */
    private fun importVideo(uri: Uri, one: Boolean = false) {
        // Only things other apps chose to share, never a path into this app's own files.
        if (uri.scheme != "content" || uri.authority == "$packageName.files") return problem("That video couldn't be opened.")
        val type = runCatching { contentResolver.getType(uri) }.getOrNull()
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.takeIf { it.matches(Regex("[a-z0-9]{2,4}")) } ?: "mp4"
        bringIn(ext, one = one) {
            val file = contentResolver.openAssetFileDescriptor(uri, "r") ?: error("Nothing there")
            if (file.length > MAX_BYTES) { file.close(); error("too long") }
            file.createInputStream()
        }
    }

    private fun problem(text: String) = send("problem", JSONObject().put("text", text))

    /** [shiftUs] is how much later the wide video starts, for one made with two lenses. Null if that's not known. */
    private fun useRecording(file: File, shiftUs: Long? = null) = bringIn("mp4", file, shiftUs) { file.inputStream() }

    /** [left] is for a camera left with Home or the power button. One closed from outside has said already that it's gone, and by now another may be open. */
    private val missed = { name: String?, shiftUs: Long?, left: Boolean -> if (left) filming = false; if (name == null) problem(LensActivity.FAILED) else useRecording(File(recordings, name), shiftUs) }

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
                problem(if (e.message == "too long") "That video is too big. Trim it in your gallery app first." else if (full) "Your phone is out of space." + (if (recording != null) " Your recording is kept: free some up and open the app again." else "") else "That video couldn't be opened.")
            } finally { added?.let(takes::ready); recording?.let { copying.remove(it.name) }; copies--; if (!isDestroyed) keepGoing() }
        }
    }

    /** The same moment through the wide-angle lens, if the recording was made with both. */
    private fun pair(recording: File) = File(File(filesDir, "lenses"), recording.name)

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

    /**
     * Whether [button] can go ahead now. If not, it asks, and carries on from there once the camera is allowed; without the
     * microphone the videos are silent. Having the permission in the manifest at all means even the camera app needs it.
     */
    private fun allowed(button: String, vararg needs: String): Boolean {
        if (wanted != null) return false // Already asking.
        val missing = needs.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) { wanted = button; mayFilm.launch(missing.toTypedArray()) }
        return missing.isEmpty()
    }

    /** Whether this phone can film with two rear lenses at once. */
    private fun hasBoth() = pretend || Lenses.find(this) != null

    private fun filmBoth() { if (!filming && allowed("both", Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) openLenses() }

    private fun openLenses() {
        filming = true
        twoLenses.launch(Intent(this, LensActivity::class.java).putExtra("pretend", pretend))
    }

    private fun record() { if (capture == null && !filming && allowed("record", Manifest.permission.CAMERA)) openCamera() }

    private fun openCamera() {
        // What the camera app will use isn't known, so this is generous.
        if (filesDir.usableSpace < 300_000_000 + 20_000_000L * LensActivity.seconds(this)) return problem("Your phone is nearly out of space. Free some up before recording.")
        val file = File(recordings, "recording-${System.currentTimeMillis()}.mp4").apply { createNewFile() }
        capture = file
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val intent = Intent(MediaStore.ACTION_VIDEO_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri).putExtra(MediaStore.EXTRA_DURATION_LIMIT, LensActivity.seconds(this)).putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        runCatching { camera.launch(intent) }.onFailure { capture = null; file.delete(); problem("No camera app answered.") }
    }

    /** Opens one item in an editing app, which saves its own copy. */
    private fun edit(id: String, name: String) {
        val uri = FileProvider.getUriForFile(this, "$packageName.files", takes.file(id, name))
        val intent = Intent(Intent.ACTION_EDIT).setDataAndType(uri, Takes.mimeOf(name)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        runCatching { startActivity(Intent.createChooser(intent, null)) }.onFailure { problem("No app on this phone can edit that.") }
    }

    private fun shareReport() = startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, Report.text(this)), null))

    private fun share(id: String, names: List<String>) {
        val uris = ArrayList(names.map { FileProvider.getUriForFile(this, "$packageName.files", takes.file(id, it)) })
        val types = names.map { Takes.mimeOf(it).substringBefore('/') }.distinct()
        val intent = (if (uris.size == 1) Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
            else Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris))
            .setType(if (names.size == 1) Takes.mimeOf(names[0]) else if (types.size == 1) types[0] + "/*" else "*/*")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
        startActivity(Intent.createChooser(intent, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(componentName)))
    }

    /** Sends an event to the page, holding it until the page has loaded. */
    private fun send(event: String, data: JSONObject) {
        val js = "window.fromApp && window.fromApp(${JSONObject.quote(event)}, $data)"
        runOnUiThread { if (ready) web.evaluateJavascript(js, null) else waiting.add(js) }
    }

    private fun reply(call: String, value: Any) = send("reply", JSONObject().put("call", call).put("value", value))

    /** What the page can ask for. The page only ever loads from inside the app. */
    inner class Bridge {
        @JavascriptInterface fun ready() = runOnUiThread {
            ready = true
            while (waiting.isNotEmpty()) web.evaluateJavascript(waiting.removeFirst(), null)
        }
        @JavascriptInterface fun record() = runOnUiThread { this@MainActivity.record() }
        @JavascriptInterface fun recordBoth() = runOnUiThread { filmBoth() }
        /** The little buzz of a long press. */
        @JavascriptInterface fun buzz() { runOnUiThread { web.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS) } }
        @JavascriptInterface fun hasBoth(): Boolean = this@MainActivity.hasBoth()
        /** How long recordings can be, in seconds. The two-lens camera's own button changes the same setting. */
        @JavascriptInterface fun length(): Int = LensActivity.seconds(this@MainActivity)
        @JavascriptInterface fun setLength(seconds: Int) = LensActivity.settings(this@MainActivity).edit().putInt("seconds", seconds).apply()
        @JavascriptInterface fun pick() = runOnUiThread { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) }
        @JavascriptInterface fun list(): String = takes.list()
        @JavascriptInterface fun remove(id: String) = takes.delete(id)
        @JavascriptInterface fun write(id: String, name: String, base64: String, append: Boolean): Boolean = runCatching {
            FileOutputStream(takes.file(id, name), append).use { it.write(Base64.decode(base64, Base64.DEFAULT)) }; true
        }.getOrElse { Log.w("SingleTake", "write", it); false }
        @JavascriptInterface fun share(id: String, names: String) = runOnUiThread { this@MainActivity.share(id, names.split(',')) }
        @JavascriptInterface fun edit(id: String, name: String) = runOnUiThread { this@MainActivity.edit(id, name) }
        /** Technical details for the report. Nothing about what's in a video. */
        @JavascriptInterface fun note(text: String) = Report.add(text)
        @JavascriptInterface fun shareReport() = runOnUiThread { this@MainActivity.shareReport() }
        @JavascriptInterface fun writeMeta(id: String, json: String): Boolean = runCatching { takes.writeMeta(id, json); true }
            .getOrElse { Log.w("SingleTake", "write", it); false }
        @JavascriptInterface fun removeFiles(id: String, names: String) = takes.deleteFiles(id, names.split(','))
        /** Whether to keep a recording the camera handed back without saying it was wanted. */
        @JavascriptInterface fun recording(name: String, use: Boolean) = runOnUiThread {
            val file = File(recordings, File(name).name)
            if (file.name in copying || !file.exists()) return@runOnUiThread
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
        @JavascriptInterface fun working(id: String) = runOnUiThread {
            working = id; if (id != "") handed = false
            keepGoing()
        }
        /** How far the take is, from 0 to 100, or -1 for no change. */
        @JavascriptInterface fun progress(percent: Int, text: String) = runOnUiThread { Work.progress(this@MainActivity, percent, text) }
        /** A take came to an end. Someone who has left the app is told. */
        @JavascriptInterface fun ended(id: String, title: String, thumb: String) = runOnUiThread { if (!shown) Work.ended(this@MainActivity, id, title, if (thumb == "") null else takes.file(id, thumb)) }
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
                val id = resources.getIdentifier("system_${group}_$tone", "color", "android")
                if (id != 0) out.put("$group-$tone", String.format("#%06x", getColor(id) and 0xffffff))
            }
            return out.toString()
        }
    }

    /** Serves the page and the takes from inside the app. Nothing here goes to the internet. */
    private inner class Client : WebViewClient() {
        /** The page runs in its own process, which Android stops if a video needs too much memory. Start a new one. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Report.add("page gone, crashed=${detail.didCrash()}, ${if (working != "") "while making a take" else "idle"}, ${Report.heat(this@MainActivity)}")
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
            if (view === web) {
                val id = working; working = ""; handed = false
                startPage()
                filming = filming // The new page doesn't know.
                if (!shown) send("hidden", JSONObject()) // Or it plays the video to nobody.
                keepGoing()
                if (id != "" && !shown) Work.ended(this@MainActivity, id, "That was too much for your phone")
                send("crashed", JSONObject().put("id", id))
                if (filming) skipped = true else offerRecordings()
            }
            return true
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.host != HOST

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val path = request.url.path.orEmpty().trimStart('/')
            val stream = if (request.url.host != HOST) null else runCatching {
                if (path.startsWith("takes/")) path.split('/').let { takes.file(it[1], it[2]).inputStream() } else assets.open("www/$path")
            }.getOrNull()
            return if (stream == null) WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), "".byteInputStream())
            else WebResourceResponse(Takes.mimeOf(path), null, stream)
        }
    }
}
