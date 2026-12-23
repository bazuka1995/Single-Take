package dev.singletake

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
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
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream

private const val HOST = "singletake.local"
private const val MAX_BYTES = 1_500_000_000L

class MainActivity : ComponentActivity() {
    private val scope: CoroutineScope = MainScope()
    private val takes by lazy { Takes(applicationContext) }
    private lateinit var web: WebView
    private var ready = false
    private val waiting = ArrayDeque<String>()
    private val capture by lazy { File(File(cacheDir, "camera").apply { mkdirs() }, "recording.mp4") }

    private val picker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let(::importVideo) }
    private val camera = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        when {
            capture.length() > 0 -> bringIn("mp4") { capture.inputStream() }
            // Some camera apps save it themselves and only say where.
            result.resultCode == RESULT_OK && result.data?.data != null -> importVideo(result.data!!.data!!)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        WebView.setWebContentsDebuggingEnabled(debug)
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.textZoom = (resources.configuration.fontScale * 100).toInt()
            setBackgroundColor(getColor(R.color.bg))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            addJavascriptInterface(Bridge(), "App")
            webViewClient = Client()
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(m: ConsoleMessage): Boolean { Log.i("SingleTakeWeb", m.message()); return true }
            }
        }
        setContentView(web)
        ViewCompat.setOnApplyWindowInsetsListener(web) { _, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val d = resources.displayMetrics.density
            send("insets", JSONObject().put("top", b.top / d).put("bottom", b.bottom / d).put("left", b.left / d).put("right", b.right / d))
            insets
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("window.goBack ? window.goBack() : false") { if (it != "true") moveTaskToBack(true) }
            }
        })
        web.loadUrl("https://$HOST/index.html")
        if (savedInstanceState == null) take(intent)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); take(intent) }

    override fun onDestroy() { scope.cancel(); web.destroy(); super.onDestroy() }

    /** A video shared to the app. */
    private fun take(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND) return
        // Reopening from Recents replays the share; it has already been handled.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let(::importVideo)
        val test = intent.getStringExtra("testFile")
        if (BuildConfig.DEBUG && test != null) bringIn("mp4") { File(getExternalFilesDir(null), test).inputStream() }
    }

    private fun importVideo(uri: Uri) {
        // Only things other apps chose to share, never a path into this app's own files.
        if (uri.scheme != "content" || uri.authority == "$packageName.files") return send("problem", JSONObject().put("text", "That video couldn't be opened."))
        val type = runCatching { contentResolver.getType(uri) }.getOrNull()
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.takeIf { it.matches(Regex("[a-z0-9]{2,4}")) } ?: "mp4"
        bringIn(ext) { contentResolver.openInputStream(uri) ?: error("Nothing there") }
    }

    private fun bringIn(ext: String, open: () -> InputStream) {
        send("opening", JSONObject())
        scope.launch {
            try {
                val (id, name) = withContext(Dispatchers.IO) {
                    takes.add(open(), ext).also { (i, n) ->
                        capture.delete()
                        if (takes.file(i, n).length() > MAX_BYTES) { takes.delete(i); error("too long") }
                    }
                }
                send("video", JSONObject().put("id", id).put("name", name))
            } catch (e: Exception) {
                Log.w("SingleTake", "import", e)
                send("problem", JSONObject().put("text", if (e.message == "too long") "That video is too big. Trim it first." else "That video couldn't be opened."))
            }
        }
    }

    private fun record() {
        capture.delete(); capture.createNewFile()
        val uri = FileProvider.getUriForFile(this, "$packageName.files", capture)
        val intent = Intent(MediaStore.ACTION_VIDEO_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri).putExtra(MediaStore.EXTRA_DURATION_LIMIT, 15).putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        runCatching { camera.launch(intent) }.onFailure { send("problem", JSONObject().put("text", "No camera app answered.")) }
    }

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
        @JavascriptInterface fun pick() = runOnUiThread { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) }
        @JavascriptInterface fun list(): String = takes.list()
        @JavascriptInterface fun remove(id: String) = takes.delete(id)
        @JavascriptInterface fun write(id: String, name: String, base64: String, append: Boolean): Boolean = runCatching {
            FileOutputStream(takes.file(id, name), append).use { it.write(Base64.decode(base64, Base64.DEFAULT)) }; true
        }.getOrElse { Log.w("SingleTake", "write", it); false }
        @JavascriptInterface fun share(id: String, names: String) = runOnUiThread { this@MainActivity.share(id, names.split(',')) }
        @JavascriptInterface fun save(call: String, id: String, names: String) {
            scope.launch(Dispatchers.IO) { reply(call, names.split(',').count { n -> runCatching { takes.saveToGallery(id, n) }.onFailure { Log.w("SingleTake", "save", it) }.isSuccess }) }
        }
        @JavascriptInterface fun keepAwake(on: Boolean) = runOnUiThread {
            window.run { if (on) addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        }
        @JavascriptInterface fun nanoStatus(call: String) { scope.launch(Dispatchers.IO) { reply(call, Nano.status()) } }
        @JavascriptInterface fun nanoDownload(call: String) { scope.launch(Dispatchers.IO) { reply(call, Nano.download()) } }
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
