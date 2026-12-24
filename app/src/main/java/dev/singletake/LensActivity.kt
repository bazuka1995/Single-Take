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
import android.os.SystemClock
import android.util.Log
import android.util.Range
import android.util.Size
import android.util.TypedValue
import android.view.Display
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

/** Fills its space with one child, turned in quarter turns. Touches follow it. */
private class Turned(c: Context) : FrameLayout(c) {
    private var turn = 0
    fun turn(degrees: Int) { turn = Math.floorMod(degrees, 360); requestLayout() }
    override fun onMeasure(w: Int, h: Int) {
        val a = MeasureSpec.getSize(w); val b = MeasureSpec.getSize(h); val side = turn % 180 != 0
        getChildAt(0).measure(MeasureSpec.makeMeasureSpec(if (side) b else a, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(if (side) a else b, MeasureSpec.EXACTLY))
        setMeasuredDimension(a, b)
    }
    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        val v = getChildAt(0); val x = (r - l - v.measuredWidth) / 2; val y = (b - t - v.measuredHeight) / 2
        v.layout(x, y, x + v.measuredWidth, y + v.measuredHeight)
        v.pivotX = v.measuredWidth / 2f; v.pivotY = v.measuredHeight / 2f; v.rotation = turn.toFloat()
    }
}

/** A small upright drawing of the recording, with the part that's on the screen filled in. */
private class Guide(c: Context) : View(c) {
    private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    private var x = 1f
    private var y = 1f
    fun show(x: Float, y: Float) {
        this.x = x; this.y = y
        contentDescription = if (x > 0.98f && y > 0.98f) "Showing all of the picture. Fill the screen instead" else "Showing ${(x * y * 100).toInt()} percent of the picture. Show all of it instead"
        invalidate()
    }
    override fun onDraw(canvas: android.graphics.Canvas) {
        val h = height * 0.96f; val w = h * 9 / 16; val l = (width - w) / 2; val t = (height - h) / 2; val r = width * 0.05f
        paint.style = android.graphics.Paint.Style.FILL; paint.color = 0x73000000; canvas.drawRoundRect(l, t, l + w, t + h, r, r, paint)
        paint.color = 0x99FFFFFF.toInt(); canvas.drawRect(l + w * (1 - x) / 2, t + h * (1 - y) / 2, l + w * (1 + x) / 2, t + h * (1 + y) / 2, paint)
        paint.style = android.graphics.Paint.Style.STROKE; paint.strokeWidth = width * 0.03f; paint.color = Color.WHITE; canvas.drawRoundRect(l, t, l + w, t + h, r, r, paint)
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
    private var tilt = OrientationEventListener.ORIENTATION_UNKNOWN

    private lateinit var picture: SurfaceView
    private lateinit var stage: ViewGroup
    /** Stays where it is on the phone, however Android turns the window. The words have a layer that follows the hand. */
    private lateinit var controls: Turned
    private lateinit var words: Turned
    private lateinit var guide: Guide
    private lateinit var length: TextView
    /** Which way the phone is held, for the words and for the recording alike. */
    private var held = 0
    private val saved by lazy { settings(this) }
    private lateinit var button: View
    private lateinit var status: TextView
    private lateinit var quality: TextView
    private lateinit var steadyChip: TextView
    private lateinit var dualChip: TextView
    private lateinit var phone: TextView
    private lateinit var close: TextView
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

    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    private fun label(text: String, size: Float) = TextView(this).apply {
        this.text = text; setTextColor(Color.WHITE); setTextSize(TypedValue.COMPLEX_UNIT_SP, size); gravity = Gravity.CENTER
    }

    /** A round button that can turn on the spot, so its words are short. */
    private fun chip(text: String, tap: () -> Unit) = label(text, 13f).apply {
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0x73000000) }
        setAutoSizeTextTypeUniformWithConfiguration(9, 14, 1, TypedValue.COMPLEX_UNIT_DIP); maxLines = 2
        setPadding(dp(8), dp(8), dp(8), dp(8)); setOnClickListener { tap() }
    }

    private fun chips() = listOf(close, dualChip, steadyChip, quality, length, phone)

    private fun relabel() {
        close.text = "Close"; phone.text = "Phone\ncamera"; phone.contentDescription = "Phone camera"
        dualChip.text = if (dual) "Dual\non" else "Dual\noff"; dualChip.contentDescription = if (dual) "Dual on, the wide-angle lens films too" else "Dual off, only the normal lens films"
        quality.text = if (fast) "1080p\n60" else "4K\n30"; quality.contentDescription = "Quality, " + if (fast) "1080p, 60 frames a second" else "4K, 30 frames a second"
        steadyChip.text = if (steady) "Steady\non" else "Steady\noff"; steadyChip.contentDescription = if (steady) "Steady on" else "Steady off"
        val s = seconds(this); length.text = "$s s"; length.contentDescription = "Stops after $s seconds"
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
        guide = Guide(this)
        stage = object : FrameLayout(this) {
            /** The picture in the shape the camera gives: covering the screen, or all of it with bars. */
            override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
                val w = r - l; val h = b - t
                if (w == 0 || h == 0) return
                val sideways = sideways()
                val (pw, ph) = pictureSize(w, h, sideways, whole(w, h, sideways))
                picture.measure(View.MeasureSpec.makeMeasureSpec(pw, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(ph, View.MeasureSpec.EXACTLY))
                picture.layout((w - pw) / 2, (h - ph) / 2, (w - pw) / 2 + pw, (h - ph) / 2 + ph)
                // How much of the recording's width and height can be seen, the way the phone stands upright.
                val x = minOf(1f, w.toFloat() / pw); val y = minOf(1f, h.toFloat() / ph)
                guide.show(if (sideways == (sensorTurn % 180 == 0)) x else y, if (sideways == (sensorTurn % 180 == 0)) y else x)
            }
        }.apply { addView(picture) }
        status = label("Starting the camera", 15f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE; setPadding(dp(16), dp(8), dp(16), dp(8)); background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(0x73000000) } }
        button = View(this).apply { contentDescription = "Record"; isEnabled = false; alpha = 0.4f; setOnClickListener { if (recording) stop() else record() } }
        look(false)
        close = chip("") { finish() }
        quality = chip("") { fast = !fast; saved.edit().putBoolean("fast", fast).apply(); relabel(); restart() }
        steadyChip = chip("") { steady = !steady; saved.edit().putInt("steady", if (steady) 1 else 0).apply(); relabel(); restart() }
        dualChip = chip("") { dual = !dual; saved.edit().putBoolean("dual", dual).apply(); relabel(); restart() }
        phone = chip("") { usePhone() }
        length = chip("") { val at = LENGTHS.indexOf(seconds(this)); saved.edit().putInt("seconds", LENGTHS[(at + 1) % LENGTHS.size]).apply(); relabel() }
        guide.setOnClickListener { saved.edit().putBoolean(wholeKey(), !whole(stage.width, stage.height, sideways())).apply(); stage.requestLayout() }
        relabel(); for (v in chips()) v.rotation = -held.toFloat()
        fun row(vararg v: View) = LinearLayout(this).apply {
            gravity = Gravity.CENTER
            v.forEachIndexed { i, c -> addView(c, LinearLayout.LayoutParams(dp(if (c === button) 72 else 60), dp(if (c === button) 72 else 60)).apply { if (i > 0) marginStart = dp(if (c === button || v[i - 1] === button) 40 else 5) }) }
        }
        val inner = FrameLayout(this).apply {
            fun at(gravity: Int) = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, gravity)
            addView(row(close, dualChip, steadyChip, quality, length), at(Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = dp(8) })
            addView(guide, FrameLayout.LayoutParams(dp(60), dp(60), Gravity.BOTTOM or Gravity.START).apply { bottomMargin = dp(30); marginStart = dp(24) })
            addView(phone, FrameLayout.LayoutParams(dp(60), dp(60), Gravity.BOTTOM or Gravity.END).apply { bottomMargin = dp(30); marginEnd = dp(24) })
            addView(button, FrameLayout.LayoutParams(dp(72), dp(72), Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = dp(24) })
        }
        controls = Turned(this).apply { addView(inner) }
        val line = FrameLayout(this).apply { addView(status, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = dp(112); marginStart = dp(16); marginEnd = dp(16) }) }
        words = Turned(this).apply { addView(line) }
        val all = FrameLayout(this).apply { setBackgroundColor(Color.BLACK); addView(stage); addView(words); addView(controls) }
        setContentView(all)
        ViewCompat.setOnApplyWindowInsetsListener(all) { _, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            // The same all round, so nothing moves when the window turns and the bars change sides.
            val edge = maxOf(maxOf(b.left, b.right), maxOf(b.top, b.bottom))
            inner.setPadding(0, edge, 0, edge); line.setPadding(0, edge, 0, edge); this.edge = edge; arrange(); insets
        }
        arrange()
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

    private fun look(on: Boolean) {
        button.background = GradientDrawable().apply { cornerRadius = dp(if (on) 20 else 36).toFloat(); setColor(0xFFE5484D.toInt()); setStroke(dp(4), Color.WHITE) }
        button.contentDescription = if (on) "Stop" else "Record"
    }

    private fun say(text: String, ready: Boolean = false) = runOnUiThread { if (!isDestroyed) { status.text = text; button.isEnabled = ready; button.alpha = if (ready) 1f else 0.4f } }

    private fun screenTurn() = when (((if (Build.VERSION.SDK_INT >= 30) runCatching { display }.getOrNull() else null) ?: getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY))?.rotation) { Surface.ROTATION_90 -> 90; Surface.ROTATION_180 -> 180; Surface.ROTATION_270 -> 270; else -> 0 }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (!::stage.isInitialized) return
        arrange()
        work.post { sensor() }
        Report.add("screen ${newConfig.screenWidthDp}x${newConfig.screenHeightDp} dp, turned ${screenTurn()}, recording $recording")
    }

    /** Puts the controls where they are on the phone itself, and the words upright. */
    private fun arrange() {
        // Held sideways, the buttons are at both ends of the line of text, so it has to wrap between them.
        val side = if (held % 180 != 0) edge + dp(112) else dp(16)
        status.layoutParams = (status.layoutParams as FrameLayout.LayoutParams).apply { marginStart = side; marginEnd = side }
        controls.turn(-screenTurn()); words.turn(-screenTurn() - held); stage.requestLayout()
    }
    private var edge = 0

    /** Turns only the words and symbols when the phone is turned. Past 50 degrees, so it doesn't flicker at the halfway point. Not while filming, as the recording can't turn either. */
    private fun follow() {
        val off = Math.floorMod(tilt - held + 180, 360) - 180
        if (recording || kotlin.math.abs(off) <= 50) return
        val before = held; held = (tilt + 45) / 90 % 4 * 90
        val by = Math.floorMod(before - held + 180, 360) - 180
        for (v in chips()) v.animate().rotationBy(by.toFloat()).setDuration(200).withEndAction { v.rotation = -held.toFloat() }.start()
        arrange()
    }

    /** On the camera's thread. */
    private fun sensor() {
        val now = runCatching { about(null)[CameraCharacteristics.SENSOR_ORIENTATION] }.getOrNull() ?: return
        if (now != sensorTurn) { sensorTurn = now; runOnUiThread { stage.requestLayout() } }
    }

    override fun onStart() { super.onStart(); if (::lenses.isInitialized) { turning.enable(); restart() } }

    override fun onStop() {
        if (::lenses.isInitialized) { turning.disable(); if (recording || ending) stop() else work.post { round++; shut() } }
        super.onStop()
    }

    override fun onDestroy() {
        // Something being saved finishes first, and tidies up itself.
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
        say("Starting the camera")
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
        } catch (e: Exception) { Log.w("SingleTake", "camera", e); say("The camera didn't open") }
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
                        say(ready(p), ready = true)
                    } catch (e: Exception) { session = null; next(e) }
                }
                override fun onConfigureFailed(s: CameraCaptureSession) { if (mine == round) next("refused") }
            })
            setup.sessionParameters = request(camera, p, emptyList())
            // Not every phone can say beforehand. Then the attempt itself decides.
            if (runCatching { camera.isSessionConfigurationSupported(setup) }.getOrDefault(true)) camera.createCaptureSession(setup) else next("not supported")
        } catch (e: Exception) { next(e) }
    }

    private fun ready(p: Plan) = (if (p.size.width == 3840) "4K" else "${p.size.height}p") + " ${p.fps} fps" + (if (steady && p.steady == OFF) ", not steadied" else "") +
        (if (p.wide) ". The wide-angle lens records too" else if (dual) ". The wide-angle lens couldn't join in" else "") +
        // Neither way of steadying does anything to the wide lens on a Pixel 10 Pro Fold.
        (if (p.wide && p.steady != OFF && lenses.wide != null) ", but isn't steadied" else "") +
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) "" else ". No sound: the microphone isn't allowed"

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

    private fun record() {
        if (recording || ending) return
        longest = seconds(this) * 1000L
        // Each video is kept in the app and in the gallery, and what's made from them needs room too.
        val room = (if (dual) 4 else 2) * (if (fast) TwinRecorder.bitRate(1920, 1080, 60) else TwinRecorder.bitRate(3840, 2160, 30)) / 8L * seconds(this) + 300_000_000
        if (filesDir.usableSpace < room) { say("Not enough space for ${seconds(this)} seconds. Free up %.1f GB".format((room - filesDir.usableSpace) / 1e9 + 0.05), ready = true); return }
        recording = true; button.isEnabled = false
        status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_NONE // Or the time is read out into the recording.
        for (c in chips() + guide) c.visibility = View.INVISIBLE
        val turn = turn(); val sound = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        work.post {
            val s = session; val r = recorder; val p = plan; val screen = preview
            try {
                check(s != null && r != null && p != null && screen != null) { "The camera isn't ready" }
                Report.add("filming, turned $turn, ${Report.heat(this)}")
                r.start(turn, sound)
                s.setRepeatingRequest(request(s.device, p, listOf(screen) + r.surfaces), counter, work)
                runOnUiThread { began = SystemClock.elapsedRealtime(); look(true); tick() }
            } catch (e: Exception) { Log.w("SingleTake", "two lenses", e); recording = false; problem() }
        }
    }

    private fun tick() {
        if (!recording || ending) return
        val gone = SystemClock.elapsedRealtime() - began
        if (gone >= longest) return stop()
        // Not before there's something to keep.
        if (gone > 1_000) { button.isEnabled = true; button.alpha = 1f }
        status.text = "%d:%02d of %d:%02d".format(gone / 60_000, gone / 1000 % 60, longest / 60_000, longest / 1000 % 60)
        status.postDelayed(::tick, 200)
    }

    /** Ends the recording and hands it over, also when the app is left or the camera is taken away. */
    private fun stop() {
        if (!recording || ending) return
        ending = true
        status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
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
                    when {
                        // Closed from outside, by a tap on a notification or the app's icon. Too late for a result.
                        isFinishing || isDestroyed -> missed?.invoke(name.takeIf { kept }, result?.shiftUs)
                        !kept -> problem()
                        else -> { setResult(Activity.RESULT_OK, Intent().putExtra("file", name).putExtra("shift", result!!.shiftUs)); finish() }
                    }
                }
            }
        }
    }

    /** Lets go of the camera first, as the phone's own needs it. */
    private fun usePhone() {
        if (recording || ending) return
        for (c in chips() + button) c.isEnabled = false
        work.post { round++; shut(); runOnUiThread { setResult(Activity.RESULT_OK, Intent().putExtra("phone", true)); finish() } }
    }

    private fun problem() = runOnUiThread { setResult(Activity.RESULT_OK, Intent().putExtra("problem", FAILED)); finish() }

    companion object {
        const val FAILED = "That recording didn't work. Try again, or use the phone camera."
        /** How long a recording can be, in seconds. The home screen offers the same ones. */
        val LENGTHS = listOf(15, 30)
        fun settings(c: Context): android.content.SharedPreferences = c.getSharedPreferences("filming", Context.MODE_PRIVATE)
        fun seconds(c: Context) = settings(c).getInt("seconds", 15).takeIf { it in LENGTHS } ?: 15

        /** The preview's size on a w by h screen: covering it, or whole inside it. */
        fun pictureSize(w: Int, h: Int, sideways: Boolean, whole: Boolean): Pair<Int, Int> {
            val a = if (sideways) 16L else 9L; val b = if (sideways) 9L else 16L
            val byWidth = (w * b <= h * a) == whole
            return if (byWidth) w to Math.round(w * b / a.toDouble()).toInt() else Math.round(h * a / b.toDouble()).toInt() to h
        }
        private const val OFF = CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF

        /** Where a finished recording goes when the camera screen was closed before it could answer. No name means it failed. Main thread only. */
        var missed: ((name: String?, shiftUs: Long?) -> Unit)? = null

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
