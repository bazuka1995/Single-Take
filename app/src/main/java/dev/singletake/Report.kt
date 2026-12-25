package dev.singletake

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * What the app noted about filming and making takes, to share when something needs looking into and there's no computer
 * near. Only technical details go in: no pictures, titles, places or file names.
 */
object Report {
    private const val MOST = 60_000
    private var file: File? = null

    /** Call when a screen opens. Also notes where the app crashed, if it does. */
    @Synchronized fun open(c: Context) {
        if (file != null) return
        file = File(c.filesDir, "report.txt")
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            // Not the message, which could hold anything.
            runCatching { add("crash: ${e.javaClass.name} " + e.stackTrace.filter { "singletake" in it.className }.take(4).joinToString(" < ") { "${it.fileName}:${it.lineNumber}" }) }
            before?.uncaughtException(t, e)
        }
    }

    @Synchronized fun add(line: String) {
        Log.i("SingleTake", line)
        val f = file ?: return
        runCatching {
            if (f.length() > MOST) f.writeText(f.readText().takeLast(MOST / 2).substringAfter('\n'))
            f.appendText(SimpleDateFormat("d MMM HH:mm:ss", Locale.UK).format(Date()) + " " + line.replace('\n', ' ').take(1_500) + "\n")
        }
    }

    /** The battery's temperature and how hot Android says the phone is, from 0 (fine) to 6. */
    fun heat(c: Context): String = runCatching {
        val battery = c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))!!.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10f
        "%.1f C, heat %d".format(Locale.UK, battery, c.getSystemService(PowerManager::class.java).currentThermalStatus)
    }.getOrDefault("heat unknown")

    /** Everything, newest last, short enough to paste into a chat. */
    @Synchronized fun text(c: Context) = buildString {
        appendLine("Single Take ${BuildConfig.VERSION_NAME}, ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}")
        appendLine("Now: ${heat(c)}, ${c.filesDir.usableSpace / 1_000_000_000} GB free")
        runCatching { lenses(c) }.getOrNull()?.let(::appendLine)
        if (Build.VERSION.SDK_INT >= 30) runCatching {
            val time = SimpleDateFormat("d MMM HH:mm:ss", Locale.UK)
            c.getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(c.packageName, 0, 6)
                .forEach { appendLine("App ended ${time.format(Date(it.timestamp))}: reason ${it.reason}, status ${it.status}${it.description?.let { d -> ", " + d.take(200) }.orEmpty()}") }
        }
        appendLine()
        append(runCatching { file?.readText() }.getOrNull()?.takeLast(12_000)?.let { if (it.length == 12_000) it.substringAfter('\n') else it }.orEmpty().ifEmpty { "Nothing noted yet." })
    }

    private fun lenses(c: Context): String? {
        val m = c.getSystemService(CameraManager::class.java); val l = Lenses.find(c) ?: return "No two lenses to film with at once"
        val all = m.getCameraCharacteristics(l.camera)
        return "Lenses ${l.normal} and ${l.wide} of ${l.camera}: in step ${all[CameraCharacteristics.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE]}, steadying ${all[CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES]?.toList()}, " +
            listOf(l.normal, l.wide).joinToString { id -> m.getCameraCharacteristics(id!!).let { "lens $id moves to steady ${it[CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION]?.toList()}, steadying ${it[CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES]?.toList()}, clock ${it[CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE]}" } }
    }
}

/** When frames came, to find out why filming can be slower than asked. Times are in nanoseconds. */
class Timing(private val keep: Int, private val keepLast: Boolean) {
    private class Frame(val at: Long, val length: Long?, val normal: Long?, val wide: Long?)
    private val frames = ArrayDeque<Frame>()

    fun clear() = frames.clear()

    fun add(at: Long, length: Long?, normal: Long?, wide: Long?) {
        if (frames.size >= keep) { if (keepLast) frames.removeFirst() else return }
        frames.addLast(Frame(at, length, normal, wide))
    }

    /** One line: the real rate, how long the gaps were, what was skipped, and how frames with a normal and a long gap after them differ. */
    fun sum(fps: Int): String {
        if (frames.size < 3) return "${frames.size} frames"
        val list = frames.toList(); val usual = 1000.0 / fps
        val gaps = list.zipWithNext { a, b -> a to (b.at - a.at) / 1e6 }
        fun mid(a: List<Frame>, of: (Frame) -> Long?) = a.mapNotNull(of).sorted().let { if (it.isEmpty()) "?" else "%.1f".format(Locale.UK, it[it.size / 2] / 1e6) }
        fun about(a: List<Pair<Frame, Double>>) = a.map { it.first }.let { f -> "${f.size} (length ${mid(f) { it.length }}, exposure ${mid(f) { it.normal }} and ${mid(f) { it.wide }})" }
        val skips = gaps.filter { it.second > usual * 1.7 }
        val common = gaps.groupingBy { Math.round(it.second) }.eachCount().entries.sortedByDescending { it.value }.take(6).joinToString { "${it.key} ms x${it.value}" }
        return "%d frames at %.2f fps; gaps %s; usual %s; long %s; skipped %d%s".format(Locale.UK, list.size, gaps.size * 1e9 / (list.last().at - list.first().at), common,
            about(gaps.filter { it.second <= usual * 1.08 }), about(gaps.filter { it.second > usual * 1.08 && it.second <= usual * 1.7 }), skips.size,
            if (skips.isEmpty()) "" else skips.take(5).joinToString(prefix = " at ") { "%.1f s".format(Locale.UK, (it.first.at - list.first().at) / 1e9) })
    }
}
