package dev.singletake

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureFailure
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import android.util.Range
import android.util.Size
import android.util.TypedValue
import android.view.Display
import android.view.KeyEvent
import android.view.Gravity
import android.view.OrientationEventListener
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import java.io.File
import kotlin.concurrent.thread

/** The rear camera that groups the lenses, and the two in it to record: [normal] and [wide]. */
class Lenses(val camera: String, val normal: String?, val wide: String?) {
    companion object {
        /** Null when this phone can't use two rear lenses at once. Needs no permission. */
        fun find(c: Context): Lenses? = runCatching {
            val m = c.getSystemService(CameraManager::class.java)
            for (id in m.cameraIdList) {
                val about = m.getCameraCharacteristics(id)
                if (about[CameraCharacteristics.LENS_FACING] != CameraMetadata.LENS_FACING_BACK) continue
                if (about[CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES]?.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA) != true) continue
                // Widest view first: the wide-angle lens, then the normal one, then any telephoto.
                val lenses = about.physicalCameraIds.mapNotNull { p -> view(m.getCameraCharacteristics(p))?.let { p to it } }.sortedByDescending { it.second }
                if (lenses.size < 2 || lenses[0].second < lenses[1].second * 1.25) continue
                return Lenses(id, lenses[1].first, lenses[0].first)
            }
            null
        }.onFailure { Log.w("SingleTake", "lenses", it) }.getOrNull()

        /** How much a lens takes in: the sensor's width over the focal length. */
        private fun view(about: CameraCharacteristics): Float? {
            val focal = about[CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS]?.minOrNull() ?: return null
            return (about[CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE] ?: return null).width / focal
        }
    }
}

/**
 * Records the normal and the wide-angle lens at the same time, or only the normal one. That one ends up in files/camera,
 * like any other recording, and the wide one in files/lenses under the same name. The result's "file" is that name, or
 * its "phone" says to open the phone's own camera instead.
 */
class LensActivity : ComponentActivity() {
    private class Plan(val size: Size, val fps: Int, val steady: Int, val shared: Boolean, val wide: Boolean) {
        override fun toString() = "$size $fps fps, steady ${mapOf(OFF to "off", 1 to "by recording", 2 to "by preview")[steady] ?: steady}, ${if (shared) "shared" else "own"} preview${if (wide) "" else ", one lens"}"
    }

    private val manager by lazy { getSystemService(CameraManager::class.java) }
    private lateinit var lenses: Lenses
    /** Kept, so the screen never waits for the camera service. Read again on folding, as Android says it can change then. */
    @Volatile private var sensorTurn = 90
    private val cameraThread = HandlerThread("camera").apply { start() }
    private val work = Handler(cameraThread.looper)
    private val encoderThread = HandlerThread("encoders").apply { start() }
    private val encoders = Handler(encoderThread.looper)

    // Only touched on the camera thread.
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var recorder: TwinRecorder? = null
    private var plan: Plan? = null
    private var preview: Surface? = null
    /** Goes up whenever what's being set up is out of date, so late answers can be ignored. */
    private var round = 0
    private var name = ""
    private var lost = 0
    private var steadied: Int? = null
    private var wideSteadied: Int? = null
    /** The preview's last few seconds, to compare with the recording. */
    private val before = Timing(240, true)
    private val during = Timing(4_000, false)

    @Volatile private var recording = false
    private var ending = false
    private var dropped = false
    private var fast = false
    private var steady = true
    /** Whether the wide-angle lens should film too. */
    private var dual = true
    private var began = 0L
    private var longest = 15_000L
    private val power by lazy { getSystemService(PowerManager::class.java) }
    /** Told on the main thread how hot Android says the phone is. Only while filming. */
    private val heat = PowerManager.OnThermalStatusChangedListener { status ->
        if (recording && !ending) { tooHot = status >= HOT; if (status > 0) Report.add("heat $status while filming") }
    }
    private var watching = false
    private var tooHot = false
    /** The heat ended this recording. */
    private var overheated = false
    private var tilt = OrientationEventListener.ORIENTATION_UNKNOWN

    private lateinit var picture: SurfaceView
    private lateinit var screen: LensScreen
    /** Which way the phone is held, for the words and for the recording alike. */
    private var held = 0
    private val saved by lazy { settings(this) }
    /** What was just changed, said once the camera is back. */
    private var news = ""
    /** What isn't as it was asked for. Stays on the screen. */
    private var warning = ""
    private val turning by lazy { object : OrientationEventListener(this) { override fun onOrientationChanged(degrees: Int) { if (degrees >= 0) { tilt = degrees; follow() } } } }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        Report.open(this)
        tidy(this)
        val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        // For the emulator, which has no second lens: one camera into both files.
        val found = if (debug && intent.getBooleanExtra("pretend", false)) Lenses(manager.cameraIdList[0], null, null) else Lenses.find(this)
        if (found == null || checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return finish()
        lenses = found
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // Android ignores "portrait" on the unfolded screen, but not this one. If it turns anyway, the layout still holds still.
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LOCKED
        fast = saved.getBoolean("fast", false); steady = saved.getInt("steady", 1) > 0; dual = saved.getBoolean("dual", true)
        held = (360 - screenTurn()) % 360
        build()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (recording || ending) stop() else finish() }
        })
    }

    // ---------- The screen ----------

    private fun show() = screen.show(fast, steady, dual, seconds(this))

    /** Changes a setting that the camera has to be set up again for. */
    private fun change(news: String, set: android.content.SharedPreferences.Editor.() -> Unit) {
        if (recording || ending) return
        this.news = news; saved.edit().apply(set).apply(); show(); restart()
    }

    /** Whether to show all of the picture, with bars, rather than fill the screen. Chosen apart for the folded and unfolded screens. */
    private fun whole(w: Int, h: Int, sideways: Boolean): Boolean {
        val (pw, ph) = pictureSize(w, h, sideways, false)
        // Until it's chosen: not filled if that would hide more than a quarter of what's recorded.
        return saved.getBoolean(wholeKey(), w.toLong() * h < pw.toLong() * ph * 3 / 4)
    }
    private fun wholeKey() = if (resources.configuration.smallestScreenWidthDp >= 600) "whole-large" else "whole-small"
    private fun sideways() = (sensorTurn + screenTurn()) % 180 == 0

    private fun build() {
        picture = SurfaceView(this)
        screen = LensScreen(this, picture, object : LensScreen.Actions {
            override fun close() = finish()
            override fun shutter() { if (recording) stop() else record() }
            override fun quality() { fast = !fast; change(if (fast) "HD 60: best for slow motion" else "4K 30: sharpest photos") { putBoolean("fast", fast) } }
            override fun longer() {
                if (!recording || ending || !canLonger()) return
                longest += MORE * 1000L; screen.pieces((longest / 1000).toInt()); screen.longer(canLonger()); Report.add("filming on, to ${longest / 1000} s")
            }
            override fun steady() { steady = !steady; change(if (steady) "Steady on" else "Steady off") { putInt("steady", if (steady) 1 else 0) } }
            override fun lenses(both: Boolean) { if (both != dual) { dual = both; change(if (both) "Both lenses" else "Normal lens only") { putBoolean("dual", both) } } }
            override fun length(seconds: Int) { saved.edit().putInt("seconds", seconds).apply(); show(); if (ready) screen.say("Stops after $seconds seconds" + if (warning == "") "" else ". $warning", ready = true, brief = warning == "") }
            override fun fit() { saved.edit().putBoolean(wholeKey(), !whole(this@LensActivity.screen.width, this@LensActivity.screen.height, sideways())).apply(); this@LensActivity.screen.arrange() }
            override fun phone() = usePhone()
            override fun sideways() = this@LensActivity.sideways()
            override fun whole(w: Int, h: Int, sideways: Boolean) = this@LensActivity.whole(w, h, sideways)
            override fun lies() = sensorTurn % 180 == 0
        })
        show(); screen.turned(screenTurn(), held, moving = false)
        setContentView(screen)
        ViewCompat.setOnApplyWindowInsetsListener(screen) { _, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            screen.edge(maxOf(maxOf(b.left, b.right), maxOf(b.top, b.bottom))); insets
        }
        picture.holder.addCallback(object : SurfaceHolder.Callback {
            override fun surfaceCreated(h: SurfaceHolder) { if (dropped) { dropped = false; restart() } }
            // Fires again when setFixedSize has taken effect, which is what setUp waits for.
            override fun surfaceChanged(h: SurfaceHolder, format: Int, width: Int, height: Int) { work.post { preview = h.surface; previewSize = Size(width, height); waiting?.let { waiting = null; it() } } }
            override fun surfaceDestroyed(h: SurfaceHolder) {
                // Folding the phone can take it away with the screen still open.
                dropped = lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
                // The surface must not be in use once this returns.
                stop()
                val done = java.util.concurrent.CountDownLatch(1)
                work.post { preview = null; round++; if (!recording) shut(); runCatching { session?.stopRepeating() }; done.countDown() }
                done.await(1, java.util.concurrent.TimeUnit.SECONDS)
            }
        })
    }

    /** Whether it can film now. */
    private var ready = false
    private fun say(text: String, ready: Boolean = false, brief: Boolean = false) = runOnUiThread { if (!isDestroyed) { this.ready = ready; screen.say(text, ready, brief) } }

    /** The volume buttons film too, as in other camera apps. So do Bluetooth remotes, which send the same key. */
    private val films = setOf(KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_CAMERA)
    override fun onKeyDown(code: Int, event: KeyEvent): Boolean {
        if (code !in films) return super.onKeyDown(code, event)
        if (event.repeatCount == 0 && ::screen.isInitialized) screen.press()
        return true
    }
    override fun onKeyUp(code: Int, event: KeyEvent) = code in films || super.onKeyUp(code, event)

    private fun screenTurn() = when (((if (Build.VERSION.SDK_INT >= 30) runCatching { display }.getOrNull() else null) ?: getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY))?.rotation) { Surface.ROTATION_90 -> 90; Surface.ROTATION_180 -> 180; Surface.ROTATION_270 -> 270; else -> 0 }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!::screen.isInitialized) return
        screen.turned(screenTurn(), held, moving = false)
        work.post { sensor() }
        Report.add("screen ${newConfig.screenWidthDp}x${newConfig.screenHeightDp} dp, turned ${screenTurn()}, recording $recording")
    }

    /** Turns only the words and symbols when the phone is turned. Past 50 degrees, so it doesn't flicker at the halfway point. Not while filming, as the recording can't turn either. */
    private fun follow() {
        val off = Math.floorMod(tilt - held + 180, 360) - 180
        if (recording || kotlin.math.abs(off) <= 50) return
        held = (tilt + 45) / 90 % 4 * 90
        screen.turned(screenTurn(), held, moving = true)
    }

    /** On the camera's thread. */
    private fun sensor() {
        val now = runCatching { about(null)[CameraCharacteristics.SENSOR_ORIENTATION] }.getOrNull() ?: return
        if (now != sensorTurn) { sensorTurn = now; runOnUiThread { screen.arrange() } }
    }

    override fun onStart() { super.onStart(); if (::lenses.isInitialized) { turning.enable(); restart() } }

    override fun onStop() {
        if (::lenses.isInitialized) { turning.disable(); if (recording || ending) stop() else work.post { round++; shut() } }
        super.onStop()
    }

    override fun onDestroy() {
        // Something being saved finishes first, and tidies up itself.
        watchHeat(false)
        if (isFinishing) Studio.cameraGone()
        if (!recording) { work.post { shut(); encoderThread.quitSafely() }; cameraThread.quitSafely() }
        super.onDestroy()
    }

    // ---------- The camera ----------

    private var previewSize: Size? = null
    private var waiting: (() -> Unit)? = null

    private fun shut() {
        runCatching { session?.close() }; session = null
        runCatching { device?.close() }; device = null
        recorder?.release(); recorder = null
        waiting = null
    }

    /** Sets the camera up from the start, with the best settings it takes. */
    private fun restart() {
        if (recording || ending) return
        say(news.ifEmpty { "Starting the camera" })
        val fast = fast; val steady = steady; val dual = dual
        work.post {
            val mine = ++round
            shut(); sensor()
            val sizes = listOf(Size(3840, 2160) to 30, Size(1920, 1080) to 60, Size(1920, 1080) to 30, Size(1280, 720) to 30).drop(if (fast) 1 else 0)
            // One lens is better than none, if the phone won't take both.
            val plans = (if (dual) listOf(true, false) else listOf(false)).flatMap { wide -> sizes.flatMap { (size, fps) -> (stabilisers(steady) + OFF).flatMap { s -> listOf(false, true).map { Plan(size, fps, s, it, wide) } } } }
                // 60 isn't what someone who asked for 4K wants next.
                .filter { fast || it.fps == 30 }.filter { fits(it) }
            open(mine, plans)
        }
    }

    private fun about(id: String?) = manager.getCameraCharacteristics(id ?: lenses.camera)

    /** Whether the lenses offer this size and rate by themselves. Together is only known by trying. */
    private fun fits(p: Plan) = (if (p.wide) listOf(lenses.normal, lenses.wide) else listOf(lenses.normal)).all { id ->
        val c = about(id); val map = c[CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP]
        map?.getOutputSizes(android.media.MediaCodec::class.java)?.contains(p.size) == true && rate(p.fps) != null &&
            map.getOutputMinFrameDuration(android.media.MediaCodec::class.java, p.size) <= 1_010_000_000L / p.fps
    }

    private fun rate(fps: Int) = about(null)[CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES]?.filter { it.upper == fps }?.maxByOrNull { it.lower }

    /** Best first: steadying the recording and the preview alike, then only the recording. */
    private fun stabilisers(steady: Boolean): List<Int> {
        if (!steady) return emptyList()
        val modes = about(null)[CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES] ?: return emptyList()
        return listOf(CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_PREVIEW_STABILIZATION, CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_ON).filter { it in modes }
    }

    @SuppressLint("MissingPermission") // Checked in onCreate.
    private fun open(mine: Int, plans: List<Plan>) {
        try {
            manager.openCamera(lenses.camera, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) { if (mine != round) camera.close() else { device = camera; setUp(mine, camera, plans) } }
                override fun onDisconnected(camera: CameraDevice) = gone(mine, camera, "Another app is using the camera")
                override fun onError(camera: CameraDevice, error: Int) { Report.add("camera error $error"); gone(mine, camera, "The camera stopped. Close this and try again") }
            }, work)
        } catch (e: Exception) { Log.w("SingleTake", "camera", e); say("The camera didn't open. Close this and try again") }
    }

    private fun gone(mine: Int, camera: CameraDevice, why: String) {
        camera.close()
        // It can also fail before it has opened.
        if (camera !== device && (device != null || mine != round)) return
        device = null; session = null
        if (recording) runOnUiThread { stop() } else { round++; shut(); say(why) }
    }

    /** Tries each plan until the phone accepts one. */
    private fun setUp(mine: Int, camera: CameraDevice, plans: List<Plan>) {
        if (mine != round) return
        val p = plans.firstOrNull() ?: return say("The camera didn't start. Use the phone camera instead")
        val next = { why: Any? -> Report.add("lenses: no to $p ($why)"); recorder?.release(); recorder = null; setUp(mine, camera, plans.drop(1)) }
        // A shared preview has to be the same size as the recording.
        val size = if (p.shared) p.size else about(lenses.normal)[CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP]!!.getOutputSizes(SurfaceHolder::class.java)
            .filter { it.width * 9 == it.height * 16 && it.width <= 1920 }.maxByOrNull { it.width } ?: return next("no preview size")
        val screen = preview
        if (screen == null || previewSize != size) {
            waiting = { setUp(mine, camera, plans) }
            runOnUiThread { picture.holder.setFixedSize(size.width, size.height) }
            return
        }
        try {
            val folder = File(filesDir, "lenses").apply { mkdirs() }
            name = "recording-${System.currentTimeMillis()}.mp4"
            val r = TwinRecorder(listOfNotNull(File(folder, "$name.normal.part"), if (p.wide) File(folder, "$name.wide.part") else null), p.size.width, p.size.height, p.fps, encoders) { runOnUiThread { stop() } }.also { recorder = it }
            fun output(surface: Surface, lens: String?) = OutputConfiguration(surface).apply { lens?.let { setPhysicalCameraId(it) } }
            val normal = output(r.surfaces[0], lenses.normal); val wide = if (p.wide) listOf(output(r.surfaces[1], lenses.wide)) else emptyList()
            val outputs = if (p.shared) listOf(normal.apply { enableSurfaceSharing(); addSurface(screen) }) + wide else listOf(output(screen, lenses.normal), normal) + wide
            val setup = SessionConfiguration(SessionConfiguration.SESSION_REGULAR, outputs, { work.post(it) }, object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    if (mine != round) return s.close()
                    session = s; plan = p; lost = 0; steadied = null; wideSteadied = null; before.clear(); during.clear()
                    try {
                        s.setRepeatingRequest(request(camera, p, listOf(screen)), counter, work)
                        Report.add("lenses: using $p, lenses ${lenses.normal} and ${lenses.wide}")
                        runOnUiThread { warning = trouble(p); say(warning.ifEmpty { news.ifEmpty(::tip) }, ready = true, brief = warning == ""); news = "" }
                    } catch (e: Exception) { session = null; next(e) }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) { if (mine == round) next("refused") }
            })
            setup.sessionParameters = request(camera, p, emptyList())
            // Not every phone can say beforehand. Then the attempt itself decides.
            if (runCatching { camera.isSessionConfigurationSupported(setup) }.getOrDefault(true)) camera.createCaptureSession(setup) else next("not supported")
        } catch (e: Exception) { next(e) }
    }

    /** Said the first three times there's nothing else to say. */
    private fun tip(): String {
        val n = saved.getInt("tips", 0); if (n >= 3) return ""
        saved.edit().putInt("tips", n + 1).apply(); return "A volume button films too"
    }

    /** What isn't as it was asked for, or nothing. */
    private fun trouble(p: Plan) = listOfNotNull(
        "The wide-angle lens isn't available, so only the normal one films".takeIf { dual && !p.wide },
        "The most this phone can do here is ${when (p.size.height) { 2160 -> "4K"; 1080 -> "HD"; else -> "${p.size.height}p" }} ${p.fps}".takeIf { p.fps != (if (fast) 60 else 30) || p.size.height != (if (fast) 1080 else 2160) },
        "Not steadied".takeIf { steady && p.steady == OFF },
        "No sound, as the microphone isn't allowed".takeIf { checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED },
    ).joinToString(". ")

    private fun request(camera: CameraDevice, p: Plan, targets: List<Surface>) = camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
        targets.forEach(::addTarget); setTag(targets.size > 1)
        set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, rate(p.fps) ?: Range(p.fps, p.fps))
        set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, p.steady)
        if (about(null)[CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES]?.contains(CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO) == true)
            set(CaptureRequest.CONTROL_AF_MODE, CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
    }.build()

    /** Counts what went missing, and notes whether the phone really steadied the video. */
    private val counter = object : CameraCaptureSession.CaptureCallback() {
        override fun onCaptureCompleted(s: CameraCaptureSession, r: CaptureRequest, result: TotalCaptureResult) {
            steadied = result[CaptureResult.CONTROL_VIDEO_STABILIZATION_MODE]
            runCatching { // Only for the report, so it mustn't break anything.
                val each = if (Build.VERSION.SDK_INT >= 31) result.physicalCameraTotalResults else emptyMap()
                each[lenses.wide]?.get(CaptureResult.CONTROL_VIDEO_STABILIZATION_MODE)?.let { wideSteadied = it }
                (if (r.tag == true) during else before).add(result[CaptureResult.SENSOR_TIMESTAMP]!!, result[CaptureResult.SENSOR_FRAME_DURATION],
                    (each[lenses.normal] ?: result)[CaptureResult.SENSOR_EXPOSURE_TIME], each[lenses.wide]?.get(CaptureResult.SENSOR_EXPOSURE_TIME))
            }
        }
        override fun onCaptureFailed(s: CameraCaptureSession, r: CaptureRequest, f: CaptureFailure) { if (recording) lost++ }
        override fun onCaptureBufferLost(s: CameraCaptureSession, r: CaptureRequest, target: Surface, frame: Long) { if (recording) lost++ }
    }

    // ---------- Recording ----------

    /** How far to turn the picture so it's upright the way the phone is held now, even with auto-rotate off. */
    private fun turn(): Int {
        return (sensorTurn + held) % 360
    }

    /** The room that filming for this long needs. Each video is kept in the app and in the gallery, and the page puts a third copy on disk while it works. What's made needs room too. */
    private fun room(seconds: Int) = (if (dual) 6 else 3) * (if (fast) TwinRecorder.bitRate(1920, 1080, 60) else TwinRecorder.bitRate(3840, 2160, 30)) / 8L * seconds + 300_000_000

    /** Whether filming can go on for longer than it will. Never past the longest length, as that's what a take can be made of. */
    private fun canLonger() = (longest / 1000).toInt() + MORE <= LENGTHS.last() && filesDir.usableSpace >= room((longest / 1000).toInt() + MORE)

    private fun record() {
        if (recording || ending) return
        longest = seconds(this) * 1000L
        if (runCatching { power.currentThermalStatus }.getOrDefault(0) >= HOT) { Report.add("too hot to film, ${Report.heat(this)}"); say("Your phone is too hot to film. Let it cool down first", ready = true); return }
        val room = room(seconds(this))
        if (filesDir.usableSpace < room) { say("Not enough space for ${seconds(this)} seconds. Free up %.1f GB".format((room - filesDir.usableSpace) / 1e9 + 0.05) + if (seconds(this) > LENGTHS[0]) " or choose a shorter time" else "", ready = true); return }
        recording = true; ready = false
        busy = true; watchHeat(true) // From here on it always ends in stop or problem.
        screen.starting()
        val turn = turn(); val sound = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        work.post {
            val s = session; val r = recorder; val p = plan; val screen = preview
            try {
                check(s != null && r != null && p != null && screen != null) { "The camera isn't ready" }
                Report.add("filming, turned $turn, ${Report.heat(this)}")
                if (Build.VERSION.SDK_INT >= 30) runCatching { s.device.cameraAudioRestriction = CameraDevice.AUDIO_RESTRICTION_VIBRATION_SOUND }
                r.start(turn, sound)
                s.setRepeatingRequest(request(s.device, p, listOf(screen) + r.surfaces), counter, work)
                runOnUiThread { began = SystemClock.elapsedRealtime(); this.screen.filming(true); this.screen.longer(canLonger()); tick() }
            } catch (e: Exception) { Log.w("SingleTake", "two lenses", e); recording = false; problem() }
        }
    }

    /** Main thread only. */
    private fun watchHeat(on: Boolean) {
        if (on == watching) return
        watching = on; tooHot = false
        runCatching { if (on) power.addThermalStatusListener(heat) else power.removeThermalStatusListener(heat) }.onFailure { Log.w("SingleTake", "heat", it) }
    }

    private fun tick() {
        if (!recording || ending) return
        val gone = SystemClock.elapsedRealtime() - began
        if (gone >= longest) return stop()
        // Not before there's something to keep, like the button.
        if (tooHot && gone > 1_000) { overheated = true; Report.add("too hot, so filming stopped after ${gone / 1000} s"); return stop() }
        screen.time(gone, longest)
        screen.postDelayed(::tick, 100)
    }

    /** Ends the recording and hands it over, also when the app is left or the camera is taken away. */
    private fun stop() {
        if (!recording || ending) return
        ending = true
        watchHeat(false)
        screen.filming(false)
        say("Saving")
        work.post {
            runCatching { session?.stopRepeating() }
            val r = recorder; recorder = null
            Report.add("lenses: $plan, stabilisation reported $steadied, by the wide lens $wideSteadied, lost $lost, ${Report.heat(this)}")
            plan?.let { Report.add("before: ${before.sum(it.fps)}"); Report.add("filming: ${during.sum(it.fps)}") }
            // On its own thread, because the camera has to go on emptying its queue.
            thread {
                Thread.sleep(200) // The last frames are still on their way to the encoders.
                val result = r?.finish()
                val from = File(filesDir, "lenses"); val normal = File(from, "$name.normal.part"); val wide = File(from, "$name.wide.part")
                // The wide one first: a file in camera counts as a whole recording.
                // The normal one is kept even if the wide one didn't work.
                if (result?.whole?.get(1) != true || !wide.renameTo(File(from, name))) wide.delete()
                val kept = result?.whole?.get(0) == true && normal.renameTo(File(File(filesDir, "camera").apply { mkdirs() }, name))
                if (!kept) { normal.delete(); File(from, name).delete() }
                work.post { round++; recording = false; shut(); encoderThread.quitSafely(); if (isDestroyed) cameraThread.quitSafely() }
                runOnUiThread {
                    busy = false
                    if (kept && !isDestroyed) screen.felt() // The microphone is off by now. It's still on when Stop is tapped.
                    when {
                        // Closed from outside, by a tap on a notification or the app's icon. Too late for a result.
                        isFinishing || isDestroyed -> missed?.invoke(name.takeIf { kept }, result?.shiftUs, false)
                        kept && missed != null && !lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) -> { missed?.invoke(name, result!!.shiftUs, true); finish() }
                        !kept -> problem()
                        else -> { setResult(Activity.RESULT_OK, Intent().putExtra("file", name).putExtra("shift", result!!.shiftUs).putExtra("hot", overheated)); finish() }
                    }
                }
            }
        }
    }

    /** Lets go of the camera first, as the phone's own needs it. */
    private fun usePhone() {
        if (recording || ending) return
        screen.off()
        work.post { round++; shut(); runOnUiThread { setResult(Activity.RESULT_OK, Intent().putExtra("phone", true)); finish() } }
    }

    private fun problem() = runOnUiThread { busy = false; watchHeat(false); if (isFinishing || isDestroyed) missed?.invoke(null, null, false); setResult(Activity.RESULT_OK, Intent().putExtra("problem", FAILED)); finish() }

    companion object {
        const val FAILED = "That recording didn't work. Try again, or use the phone camera."
        /** How long a recording can be, in seconds. The home screen offers the same ones. */
        val LENGTHS = listOf(15, 30, 60)
        fun settings(c: Context): android.content.SharedPreferences = c.getSharedPreferences("filming", Context.MODE_PRIVATE)
        fun seconds(c: Context) = settings(c).getInt("seconds", 15).takeIf { it in LENGTHS } ?: 15

        /** The preview's size on a w by h screen: covering it, or whole inside it. */
        fun pictureSize(w: Int, h: Int, sideways: Boolean, whole: Boolean): Pair<Int, Int> {
            val a = if (sideways) 16L else 9L; val b = if (sideways) 9L else 16L
            val byWidth = (w * b <= h * a) == whole
            return if (byWidth) w to Math.round(w * b / a.toDouble()).toInt() else Math.round(h * a / b.toDouble()).toInt() to h
        }
        /** One step before Android does all it can to cool down, which can cost the recording. */
        private const val HOT = PowerManager.THERMAL_STATUS_SEVERE
        private const val OFF = CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF

        /** Where a finished recording goes when the camera screen was closed before it could answer. No name means it failed. Main thread only. */
        var missed: ((name: String?, shiftUs: Long?, left: Boolean) -> Unit)? = null
        /** Something is being recorded, or saved after it. Main thread only. */
        var busy = false
            private set

        private var tidied = false

        /** Clears what a recording that was cut off left behind. Only when the app has just started, as nothing can be filming then. */
        fun tidy(c: Context) {
            if (tidied) return
            tidied = true
            val camera = File(c.filesDir, "camera")
            // The wide one gets its name first, so this normal one is whole.
            File(c.filesDir, "lenses").listFiles().orEmpty().filter { it.name.endsWith(".mp4") && !File(camera, it.name).exists() }
                .forEach { camera.mkdirs(); File(it.path + ".normal.part").renameTo(File(camera, it.name)) }
            File(c.filesDir, "lenses").listFiles().orEmpty().filter { !File(camera, it.name).exists() }.forEach { it.delete() }
        }
    }
}
