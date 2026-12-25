// Draws the camera's screen in many situations and checks that nothing overlaps or is cut off. Run by draw_camera.sh, not part of the app.
package dev.singletake
import android.app.Activity
import android.app.Application
import android.graphics.*
import android.view.*
import android.widget.ImageView
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.annotation.*
import org.robolectric.shadows.*
import java.io.File
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = Application::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DrawTest {
    private val out = File(System.getProperty("draw.out")!!)
    private fun picture(name: String) = System.getProperty("draw.scene")?.takeIf { it != "" && name != "white" }?.let { BitmapFactory.decodeFile(it) }
        ?: Bitmap.createBitmap(1080, 1920, Bitmap.Config.ARGB_8888).also { Canvas(it).drawPaint(Paint().apply { if (name == "white") color = Color.WHITE else shader = LinearGradient(0f, 0f, 1080f, 1920f, 0xFF7FB2D9.toInt(), 0xFF6B7F4A.toInt(), Shader.TileMode.CLAMP) }) }
    private fun shot(name: String, w: Int, h: Int, held: Int = 0, whole: Boolean = false, film: Long = -1, text: String = "", scene: String = "scene", seconds: Int = 15, both: Boolean = true, steady: Boolean = true, fast: Boolean = false, scale: Float = 1f, window: Int = 0, from: Pair<Int, Int>? = null) {
        RuntimeEnvironment.setQualifiers("w${w}dp-h${h}dp-${if (w > h) "land" else "port"}-xhdpi"); RuntimeEnvironment.setFontScale(scale)
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        val pic = ImageView(a).apply { scaleType = ImageView.ScaleType.FIT_XY; setImageBitmap(picture(scene)) }
        var fill = !whole
        val s = LensScreen(a, pic, object : LensScreen.Actions {
            override fun close() {}
            override fun shutter() {}
            override fun quality() {}
            override fun steady() {}
            override fun lenses(both: Boolean) {}
            override fun length(seconds: Int) {}
            override fun fit() { fill = !fill }
            override fun phone() {}
            override fun longer() {}
            override fun sideways() = window % 180 != 0
            override fun whole(w: Int, h: Int, sideways: Boolean) = !fill
            override fun lies() = false
        })
        a.setContentView(s); s.show(fast, steady, both, seconds); s.edge((32 * 2)); s.turned(window, held, false)
        val v = a.window.decorView
        fun lay() { repeat(3) { v.measure(View.MeasureSpec.makeMeasureSpec(w * 2, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h * 2, View.MeasureSpec.EXACTLY)); v.layout(0, 0, w * 2, h * 2); ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS) } }
        // Folded or unfolded with the camera open.
        from?.let { (a1, b1) -> v.measure(View.MeasureSpec.makeMeasureSpec(a1 * 2, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(b1 * 2, View.MeasureSpec.EXACTLY)); v.layout(0, 0, a1 * 2, b1 * 2); ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS) }
        lay(); s.say(text, true)
        if (film >= 0) { s.starting(); s.filming(true); ShadowLooper.idleMainLooper(1, TimeUnit.SECONDS); s.longer(seconds < 60); s.time(film, seconds * 1000L) }
        lay()
        val b = Bitmap.createBitmap(w * 2, h * 2, Bitmap.Config.ARGB_8888); v.draw(Canvas(b))
        File(out, "shots/$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 90, it) }
        // Nothing may overlap or leave the screen.
        fun all(x: View): List<View> = listOf(x) + ((x as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { all(g.getChildAt(it)) } } ?: emptyList())
        val seen = all(s).filter { (it.isClickable || it is android.widget.TextView) && it.isShown && it !== s && it.width > 0 }.map { x ->
            val q = floatArrayOf(0f, 0f, x.width.toFloat(), x.height.toFloat()); val r = RectF(q[0], q[1], q[2], q[3]); val m = Matrix(); var y: View = x
            while (y !== s) { val c = Matrix(y.matrix); c.postTranslate(y.left.toFloat(), y.top.toFloat()); m.postConcat(c); y = y.parent as View }
            m.mapRect(r); (x.contentDescription ?: (x as? android.widget.TextView)?.text ?: "?").toString() to r }
        val bad = ArrayList<String>()
        // A key placed outside what holds it is cut off and gets no taps.
        for (x in all(s)) (x.parent as? ViewGroup)?.let { p -> if (x.isClickable && x.isShown && (x.left < 0 || x.top < 0 || x.right > p.width || x.bottom > p.height)) bad.add("${x.contentDescription} cut off") }
        for ((n, r) in seen) if (r.left < (if (window % 180 == 0) 0 else 60) || r.top < (if (window % 180 == 0) 60 else 0) || r.right > w * 2 - (if (window % 180 == 0) 0 else 60) || r.bottom > h * 2 - (if (window % 180 == 0) 60 else 0)) bad.add("$n off screen $r")
        for (i in seen.indices) for (j in 0 until i) { val p = RectF(seen[i].second); if (p.intersect(seen[j].second) && p.width() > 2 && p.height() > 2) bad.add("${seen[i].first} over ${seen[j].first}") }
        // Where each thing is on the phone itself, whichever way the window is turned.
        val where = seen.joinToString("; ") { (n, r) -> val x = r.centerX(); val y = r.centerY(); val (a1, b1) = when (window) { 90 -> h * 2 - y to x; 270 -> y to w * 2 - x; 180 -> w * 2 - x to h * 2 - y; else -> x to y }; "$n ${a1.toInt()},${b1.toInt()}" }
        println("WHERE $name $where")
        println("SHOT $name ${seen.size} things ${if (bad.isEmpty()) "fine" else "BAD " + bad}")
    }
    private val warn = "The wide-angle lens isn't available, so only the normal one films. No sound, as the microphone isn't allowed"
    @Test fun all() {
        shot("folded", 411, 901, text = "Both lenses")
        shot("folded-filming", 411, 901, film = 6400)
        shot("folded-30", 411, 901, seconds = 30, both = false, steady = false, fast = true, text = "Normal lens only")
        shot("folded-side", 411, 901, held = 90, text = warn)
        shot("folded-side2", 411, 901, held = 270, film = 9000)
        shot("folded-down", 411, 901, held = 180, text = warn)
        shot("folded-white", 411, 901, scene = "white", text = warn)
        shot("folded-white-filming", 411, 901, scene = "white", film = 21000, seconds = 30)
        shot("folded-60", 411, 901, seconds = 60, text = "Stops after 60 seconds"); shot("folded-60-filming", 411, 901, film = 59_000, seconds = 60); shot("folded-60-white", 411, 901, scene = "white", film = 21000, seconds = 60)
        shot("small", 320, 640, text = warn, scale = 2f)
        shot("small-side", 320, 640, held = 90, text = warn, scale = 2f)
        shot("open", 791, 820, whole = true, text = "Both lenses")
        shot("open-filming", 791, 820, whole = true, film = 6400)
        shot("open-side", 791, 820, held = 90, whole = true, text = warn)
        shot("open-side2", 791, 820, held = 270, whole = true, text = warn, scale = 2f)
        shot("open-60", 791, 820, whole = true, seconds = 60, text = "Stops after 60 seconds")
        shot("open-fill", 791, 820, text = warn)
        shot("unfolded", 791, 820, whole = true, text = "Both lenses", from = 411 to 901); shot("folded-again", 411, 901, text = "Both lenses", from = 791 to 820)
        for (held in listOf(0, 90, 270)) for ((win, a, b) in listOf(Triple(0, 411, 901), Triple(90, 901, 411), Triple(270, 901, 411), Triple(180, 411, 901))) shot("turn-$held-$win", a, b, held = held, text = "Both lenses", window = win)
        for (held in listOf(0, 90)) for ((win, a, b) in listOf(Triple(0, 791, 820), Triple(90, 820, 791), Triple(270, 820, 791))) shot("wide-$held-$win", a, b, held = held, whole = true, text = "Both lenses", window = win)
        shot("open-down", 791, 820, held = 180, whole = true, text = warn)
    }
}
