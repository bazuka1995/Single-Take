package dev.singletake

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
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
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import android.util.Range
import android.util.Size
import android.util.TypedValue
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
 * Records the normal and the wide-angle lens at the same time. The normal one ends up in files/camera, like any other
 * recording, and the wide one in files/lenses under the same name. The result's "file" is that name.
 */
class LensActivity : ComponentActivity() {
    private class Plan(val size: Size, val fps: Int, val steady: Int, val shared: Boolean) {
        override fun toString() = "$size $fps fps, steady $steady, ${if (shared) "shared" else "own"} preview"
    }

    private val manager by lazy { getSystemService(CameraManager::class.java) }
    private lateinit var lenses: Lenses
    /** Kept, so the screen never waits for the camera service. */
    private val sensorTurn by lazy { manager.getCameraCharacteristics(lenses.camera)[CameraCharacteristics.SENSOR_ORIENTATION] ?: 90 }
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

    @Volatile private var recording = false
    private var ending = false
    private var dropped = false
    private var fast = false
    private var steady = true
    private var began = 0L
    private var tilt = OrientationEventListener.ORIENTATION_UNKNOWN

    private lateinit var picture: SurfaceView
    private lateinit var stage: ViewGroup
    private lateinit var button: View
    private lateinit var status: TextView
    private lateinit var quality: TextView
    private lateinit var steadyChip: TextView
    private lateinit var close: TextView
    private val turning by lazy { object : OrientationEventListener(this) { override fun onOrientationChanged(degrees: Int) { if (degrees >= 0) tilt = degrees } } }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        tidy(this)
        val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        // For the emulator, which has no second lens: one camera into both files.
        val found = if (debug && intent.getBooleanExtra("pretend", false)) Lenses(manager.cameraIdList[0], null, null) else Lenses.find(this)
        if (found == null || checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return finish()
        lenses = found
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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

    private fun chip(text: String, tap: () -> Unit) = label(text, 14f).apply {
        background = GradientDrawable().apply { cornerRadius = dp(24).toFloat(); setColor(0x33FFFFFF) }
        minHeight = dp(48); setPadding(dp(16), 0, dp(16), 0)
        setOnClickListener { tap() }
    }

    private fun build() {
        picture = SurfaceView(this)
        stage = object : FrameLayout(this) {
            /** The picture as big as it fits, in the shape the camera gives. */
            override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
                val w = r - l; val h = b - t
                val turned = sensorTurn + screenTurn()
                val shape = if (turned % 180 != 0) 9f / 16 else 16f / 9
                val pw = minOf(w, (h * shape).toInt()); val ph = (pw / shape).toInt()
                picture.measure(View.MeasureSpec.makeMeasureSpec(pw, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(ph, View.MeasureSpec.EXACTLY))
                picture.layout((w - pw) / 2, (h - ph) / 2, (w + pw) / 2, (h + ph) / 2)
            }
        }.apply { addView(picture) }
        status = label("Starting the camera", 15f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE; setPadding(dp(16), dp(8), dp(16), dp(8)) }
        button = View(this).apply { contentDescription = "Record"; isEnabled = false; alpha = 0.4f; setOnClickListener { if (recording) stop() else record() } }
        look(false)
        close = chip("Close") { finish() }
        quality = chip("4K") { fast = !fast; quality.text = if (fast) "1080p 60" else "4K"; quality.contentDescription = "Quality, ${quality.text}"; restart() }.apply { contentDescription = "Quality, 4K" }
        steadyChip = chip("Steady on") { steady = !steady; steadyChip.text = if (steady) "Steady on" else "Steady off"; restart() }
        val top = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL; setPadding(dp(16), dp(8), dp(16), dp(8))
            addView(close); addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
            addView(steadyChip); addView(quality, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(8) })
        }
        val all = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setBackgroundColor(Color.BLACK)
            addView(top, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(stage, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(status)
            addView(button, LinearLayout.LayoutParams(dp(72), dp(72)).apply { bottomMargin = dp(20); topMargin = dp(4) })
        }
        setContentView(all)
        ViewCompat.setOnApplyWindowInsetsListener(all) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(b.left, b.top, b.right, b.bottom); insets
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

    private fun look(on: Boolean) {
        button.background = GradientDrawable().apply { cornerRadius = dp(if (on) 20 else 36).toFloat(); setColor(0xFFE5484D.toInt()); setStroke(dp(4), Color.WHITE) }
        button.contentDescription = if (on) "Stop" else "Record"
    }

    private fun say(text: String, ready: Boolean = false) = runOnUiThread { if (!isDestroyed) { status.text = text; button.isEnabled = ready; button.alpha = if (ready) 1f else 0.4f } }

    private fun screenTurn() = when (display?.rotation) { Surface.ROTATION_90 -> 90; Surface.ROTATION_180 -> 180; Surface.ROTATION_270 -> 270; else -> 0 }

    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); if (::stage.isInitialized) stage.requestLayout() }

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
        val fast = fast; val steady = steady
        work.post {
            val mine = ++round
            shut()
            val sizes = listOf(Size(3840, 2160) to 30, Size(1920, 1080) to 60, Size(1920, 1080) to 30, Size(1280, 720) to 30).drop(if (fast) 1 else 0)
            val plans = sizes.flatMap { (size, fps) -> (if (steady) stabilisers() + OFF else listOf(OFF)).flatMap { s -> listOf(false, true).map { Plan(size, fps, s, it) } } }
                // 60 isn't what someone who asked for 4K wants next.
                .filter { fast || it.fps == 30 }.filter { fits(it) }
            open(mine, plans)
        }
    }

    private fun about(id: String?) = manager.getCameraCharacteristics(id ?: lenses.camera)

    /** Whether both lenses offer this size and rate by themselves. Together is only known by trying. */
    private fun fits(p: Plan) = listOf(lenses.normal, lenses.wide).all { id ->
        val c = about(id); val map = c[CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP]
        map?.getOutputSizes(android.media.MediaCodec::class.java)?.contains(p.size) == true && rate(p.fps) != null &&
            map.getOutputMinFrameDuration(android.media.MediaCodec::class.java, p.size) <= 1_010_000_000L / p.fps
    }

    private fun rate(fps: Int) = about(null)[CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES]?.filter { it.upper == fps }?.maxByOrNull { it.lower }

    /** Best first: steadying the recording and the preview alike, then only the recording. */
    private fun stabilisers(): List<Int> {
        val modes = about(null)[CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES] ?: return emptyList()
        return listOf(CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_PREVIEW_STABILIZATION, CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_ON).filter { it in modes }
    }

    @SuppressLint("MissingPermission") // Checked in onCreate.
    private fun open(mine: Int, plans: List<Plan>) {
        try {
            manager.openCamera(lenses.camera, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) { if (mine != round) camera.close() else { device = camera; setUp(mine, camera, plans) } }
                override fun onDisconnected(camera: CameraDevice) = gone(mine, camera, "Another app is using the camera")
                override fun onError(camera: CameraDevice, error: Int) { Log.w("SingleTake", "camera error $error"); gone(mine, camera, "The camera stopped. Close this and try again") }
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
        val p = plans.firstOrNull() ?: return say("This phone can't record both lenses together")
        val next = { why: Any? -> Log.i("SingleTake", "two lenses: no to $p ($why)"); recorder?.release(); recorder = null; setUp(mine, camera, plans.drop(1)) }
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
            val r = TwinRecorder(listOf(File(folder, "$name.normal.part"), File(folder, "$name.wide.part")), p.size.width, p.size.height, p.fps, encoders) { runOnUiThread { stop() } }.also { recorder = it }
            fun output(surface: Surface, lens: String?) = OutputConfiguration(surface).apply { lens?.let { setPhysicalCameraId(it) } }
            val normal = output(r.surfaces[0], lenses.normal); val wide = output(r.surfaces[1], lenses.wide)
            val outputs = if (p.shared) listOf(normal.apply { enableSurfaceSharing(); addSurface(screen) }, wide) else listOf(output(screen, lenses.normal), normal, wide)
            val setup = SessionConfiguration(SessionConfiguration.SESSION_REGULAR, outputs, { work.post(it) }, object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    if (mine != round) return s.close()
                    session = s; plan = p; lost = 0; steadied = null
                    try {
                        s.setRepeatingRequest(request(camera, p, listOf(screen)), counter, work)
                        Log.i("SingleTake", "two lenses: using $p, lenses ${lenses.normal} and ${lenses.wide}")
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

    private fun ready(p: Plan) = (if (p.size.width == 3840) "4K" else "${p.size.height}p") + " ${p.fps} fps" + (if (steady && p.steady == OFF) ", not steadied" else "") + ". The wide-angle lens records too" +
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) "" else ". No sound: the microphone isn't allowed"

    private fun request(camera: CameraDevice, p: Plan, targets: List<Surface>) = camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
        targets.forEach(::addTarget)
        set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, rate(p.fps) ?: Range(p.fps, p.fps))
        set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, p.steady)
        if (about(null)[CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES]?.contains(CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO) == true)
            set(CaptureRequest.CONTROL_AF_MODE, CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
    }.build()

    /** Counts what went missing, and notes whether the phone really steadied the video. */
    private val counter = object : CameraCaptureSession.CaptureCallback() {
        override fun onCaptureCompleted(s: CameraCaptureSession, r: CaptureRequest, result: TotalCaptureResult) { steadied = result[CaptureResult.CONTROL_VIDEO_STABILIZATION_MODE] }
        override fun onCaptureFailed(s: CameraCaptureSession, r: CaptureRequest, f: CaptureFailure) { if (recording) lost++ }
        override fun onCaptureBufferLost(s: CameraCaptureSession, r: CaptureRequest, target: Surface, frame: Long) { if (recording) lost++ }
    }

    // ---------- Recording ----------

    /** How far to turn the picture so it's upright the way the phone is held now, even with auto-rotate off. */
    private fun turn(): Int {
        val held = if (tilt >= 0) (tilt + 45) / 90 * 90 else (360 - screenTurn())
        return (sensorTurn + held) % 360
    }

    private fun record() {
        if (recording || ending) return
        if (filesDir.usableSpace < 600_000_000) return say("Your phone is out of space")
        recording = true; button.isEnabled = false
        status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_NONE // Or the time is read out into the recording.
        for (c in listOf(close, quality, steadyChip)) c.visibility = View.INVISIBLE
        val turn = turn(); val sound = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        work.post {
            val s = session; val r = recorder; val p = plan; val screen = preview
            try {
                check(s != null && r != null && p != null && screen != null) { "The camera isn't ready" }
                r.start(turn, sound)
                s.setRepeatingRequest(request(s.device, p, listOf(screen) + r.surfaces), counter, work)
                runOnUiThread { began = SystemClock.elapsedRealtime(); look(true); tick() }
            } catch (e: Exception) { Log.w("SingleTake", "two lenses", e); recording = false; problem() }
        }
    }

    private fun tick() {
        if (!recording || ending) return
        val gone = SystemClock.elapsedRealtime() - began
        if (gone >= LONGEST) return stop()
        // Not before there's something to keep.
        if (gone > 1_000) { button.isEnabled = true; button.alpha = 1f }
        status.text = "%d:%02d of 0:%02d".format(gone / 60_000, gone / 1000 % 60, LONGEST / 1000)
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
            Log.i("SingleTake", "two lenses: $plan, stabilisation reported $steadied, lost $lost")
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

    private fun problem() = runOnUiThread { setResult(Activity.RESULT_OK, Intent().putExtra("problem", FAILED)); finish() }

    companion object {
        const val FAILED = "That recording didn't work. Try again, or use Record."
        private const val LONGEST = 15_000L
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
