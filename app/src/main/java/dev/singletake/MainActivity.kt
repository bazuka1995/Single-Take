package dev.singletake

import android.Manifest
import android.content.ClipData
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import org.json.JSONObject
import java.io.File

/** The app's screen. It only borrows the page: see [Studio], where the work goes on without it. */
class MainActivity : ComponentActivity() {
    /** What the camera app is writing to. Each recording has its own file, so nothing else can delete it. */
    var capture: File? = null
        private set(file) { field = file; RecordActivity.elsewhere = file != null }
    /** Which button is waiting for the camera to be allowed: "record" or "both". */
    private var wanted: String? = null
    /** The Record shortcut was tapped. */
    private var toRecord = false

    private val picker = registerForActivityResult(ActivityResultContracts.PickVisualMedia()) { it?.let { uri -> Studio.importVideo(uri, one = true) } }
    private val mayFilm = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val then = wanted; wanted = null
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { if (then == "both") openLenses() else if (then == "record") openCamera() }
        else Studio.problem("Recording needs the camera. Allow it for Single Take in your phone's settings.")
    }
    private val twoLenses = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        Studio.filming = false
        val name = result.data?.getStringExtra("file")
        if (name != null) Studio.useRecording(File(Studio.recordings, File(name).name), result.data!!.getLongExtra("shift", 0))
        if (result.data?.getBooleanExtra("hot", false) == true) Studio.send("say", JSONObject().put("text", "Your phone got too hot, so filming stopped early. What you filmed is saved."))
        Studio.askSkipped()
        result.data?.getStringExtra("problem")?.let(Studio::problem)
        if (result.data?.getBooleanExtra("phone", false) == true) record()
    }
    private val mayNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) Work.progress(this, -1, "Making your take", now = true) }
    private val camera = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val file = capture; capture = null
        val elsewhere = result.data?.data
        when {
            file != null && file.length() > 0 -> if (result.resultCode == RESULT_OK) Studio.useRecording(file) else Studio.send("unsure", JSONObject().put("file", file.name))
            // Some camera apps save it themselves and only say where.
            result.resultCode == RESULT_OK && elsewhere != null -> Studio.importVideo(elsewhere)
            result.resultCode == RESULT_OK -> Studio.problem("The camera didn't return a video.")
        }
        if (file != null && file.length() == 0L) file.delete()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        Report.open(this)
        Studio.app = applicationContext
        val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        WebView.setWebContentsDebuggingEnabled(debug)
        capture = savedInstanceState?.getString("capture")?.let { File(Studio.recordings, it) }
        wanted = savedInstanceState?.getString("wanted")
        Studio.pretend = debug && (intent.getBooleanExtra("testLenses", false) || intent.getBooleanExtra("pretendLenses", false))
        LensActivity.tidy(this)
        Studio.attach(this, savedInstanceState?.getBoolean("filming") == true)
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = Studio.goBack { if (!it) moveTaskToBack(true) }
        })
        if (savedInstanceState == null) {
            take(intent)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); capture?.let { outState.putString("capture", it.name) }; outState.putBoolean("filming", Studio.filming); outState.putString("wanted", wanted) }

    override fun onStart() { super.onStart(); Studio.show(this, true) }

    /** Only here, as whatever a new intent closed (the camera, a question about permission) has given its result by now. */
    override fun onResume() {
        super.onResume()
        if (toRecord) { toRecord = false; if (Studio.hasBoth()) filmBoth() else record() }
    }

    override fun onStop() { Studio.show(this, false); super.onStop() }

    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); Studio.suit() }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); take(intent) }

    override fun onDestroy() { Studio.leave(this); super.onDestroy() }

    /** Keeps the screen on while a take is being made. */
    fun stayOn(on: Boolean) = window.run { if (on) addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }

    /** Asks once whether the app may say how far it is, and when it's done. */
    fun askNotify() {
        val asked = getPreferences(MODE_PRIVATE)
        if (Build.VERSION.SDK_INT >= 33 && !asked.getBoolean("notify", false) && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            asked.edit().putBoolean("notify", true).apply()
            mayNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    /** Videos shared to the app, a tap on "Your take is ready", or the Record shortcut. */
    private fun take(intent: Intent) {
        // Reopening from Recents replays these; they have already been handled.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        if (BuildConfig.DEBUG && intent.getBooleanExtra("testLenses", false)) { Studio.pretend = true; filmBoth() }
        // Any app could send this. It only opens the camera, which films nothing until its button is tapped.
        if (intent.action == RecordActivity.ACTION) toRecord = true
        intent.getStringExtra("open")?.let { Studio.send("open", JSONObject().put("id", it)) }
        if (intent.action == Intent.ACTION_SEND_MULTIPLE)
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty().filterNotNull().let { all -> all.forEach { Studio.importVideo(it, one = all.size == 1) } }
        if (intent.action != Intent.ACTION_SEND) return
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let { Studio.importVideo(it, one = true) }
        val test = intent.getStringExtra("testFile")
        if (BuildConfig.DEBUG && test != null) {
            // Goes the way a finished recording does.
            val file = File(Studio.recordings, "recording-test.mp4")
            File(getExternalFilesDir(null), test).copyTo(file, overwrite = true)
            Studio.useRecording(file)
        }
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

    fun pick() = picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly))

    fun filmBoth() { if (!Studio.filming && allowed("both", Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)) openLenses() }

    private fun openLenses() {
        Studio.filming = true
        twoLenses.launch(Intent(this, LensActivity::class.java).putExtra("pretend", Studio.pretend))
    }

    fun record() { if (capture == null && !Studio.filming && allowed("record", Manifest.permission.CAMERA)) openCamera() }

    private fun openCamera() {
        // What the camera app will use isn't known, so this is generous.
        if (filesDir.usableSpace < 300_000_000 + 20_000_000L * LensActivity.seconds(this)) return Studio.problem("Your phone is nearly out of space. Free some up before recording.")
        val file = File(Studio.recordings, "recording-${System.currentTimeMillis()}.mp4").apply { createNewFile() }
        capture = file
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val intent = Intent(MediaStore.ACTION_VIDEO_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri).putExtra(MediaStore.EXTRA_DURATION_LIMIT, LensActivity.seconds(this)).putExtra(MediaStore.EXTRA_VIDEO_QUALITY, 1)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        runCatching { camera.launch(intent) }.onFailure { capture = null; file.delete(); Studio.problem("No camera app answered.") }
    }

    /** Opens one item in an editing app, which saves its own copy. */
    fun edit(id: String, name: String) {
        val uri = FileProvider.getUriForFile(this, "$packageName.files", Studio.takes.file(id, name))
        val intent = Intent(Intent.ACTION_EDIT).setDataAndType(uri, Takes.mimeOf(name)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uri)
        runCatching { startActivity(Intent.createChooser(intent, null)) }.onFailure { Studio.problem("No app on this phone can edit that.") }
    }

    fun shareReport() = startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, Report.text(this)), null))

    fun share(id: String, names: List<String>) {
        val uris = ArrayList(names.map { FileProvider.getUriForFile(this, "$packageName.files", Studio.takes.file(id, it)) })
        val types = names.map { Takes.mimeOf(it).substringBefore('/') }.distinct()
        val intent = (if (uris.size == 1) Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris[0])
            else Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris))
            .setType(if (names.size == 1) Takes.mimeOf(names[0]) else if (types.size == 1) types[0] + "/*" else "*/*")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        intent.clipData = ClipData.newRawUri("", uris[0]).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
        startActivity(Intent.createChooser(intent, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(componentName)))
    }
}
