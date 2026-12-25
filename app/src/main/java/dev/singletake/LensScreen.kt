package dev.singletake

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView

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

/** The phone's own light accent colour, so the camera matches the rest of the app, and a dark one to write on it with. */
private fun accent(c: Context) = if (Build.VERSION.SDK_INT >= 31) c.getColor(android.R.color.system_accent1_200) else 0xFFBFC2FF.toInt()
private fun onAccent(c: Context) = if (Build.VERSION.SDK_INT >= 31) c.getColor(android.R.color.system_accent1_800) else 0xFF1B1F78.toInt()
private const val SHADE = 0x8C000000.toInt()
/** The same for buttons beside the picture, where shading black shows nothing. */
private const val PLAIN = 0xFF29292E.toInt()
private const val RED = 0xFFE5484D.toInt()
/** How many seconds a tap adds while filming. */
const val MORE = 5
/** Dark enough for white words on it. */
private const val DEEP = 0xFFC4302B.toInt()

/** A round button drawn by [face] in a square 24 units wide. It can turn on the spot, as a circle looks the same any way up. */
@SuppressLint("ViewConstructor")
private class Key(c: Context, private val shaded: Boolean, tap: () -> Unit, private val face: Key.(Canvas, Paint) -> Unit) : View(c) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val lit = accent(c)
    private val ink = onAccent(c)
    /** Written under the symbol, for the ones a symbol alone doesn't explain. */
    var caption: String? = null
        set(v) { field = v; invalidate() }
    var shade = SHADE
        set(v) { field = v; invalidate() }
    var on = false
        set(v) { field = v; isSelected = v; invalidate() }

    init { isClickable = true; isFocusable = true; setOnClickListener { performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK); tap() } }

    override fun drawableStateChanged() { super.drawableStateChanged(); invalidate() }

    override fun getAccessibilityClassName(): CharSequence = android.widget.Button::class.java.name

    override fun onDraw(canvas: Canvas) {
        val r = width / 2f
        if (on || shaded || isPressed) { paint.style = Paint.Style.FILL; paint.color = if (on) lit else shade; canvas.drawCircle(r, r, r, paint) }
        if (isPressed || isFocused) { paint.style = Paint.Style.FILL; paint.color = 0x33FFFFFF; canvas.drawCircle(r, r, r, paint) }
        val colour = if (on) ink else Color.WHITE
        canvas.save()
        val unit = resources.displayMetrics.density * if (caption == null) 1f else 0.92f
        canvas.translate(r - 12 * unit, r - 12 * unit - if (caption == null) 0f else 7 * resources.displayMetrics.density); canvas.scale(unit, unit)
        paint.color = colour; paint.strokeWidth = 1.9f; paint.strokeCap = Paint.Cap.ROUND; paint.strokeJoin = Paint.Join.ROUND; paint.style = Paint.Style.STROKE
        face(canvas, paint)
        canvas.restore()
        caption?.let { write(canvas, paint, it, r, r + 17 * resources.displayMetrics.density, 11 * resources.displayMetrics.density, colour) }
    }

    fun write(canvas: Canvas, p: Paint, text: String, x: Float, base: Float, size: Float, colour: Int = p.color) {
        p.style = Paint.Style.FILL; p.color = colour; p.textAlign = Paint.Align.CENTER; p.textSize = size; p.typeface = MEDIUM
        canvas.drawText(text, x, base, p)
    }
    companion object { val MEDIUM: Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }
}

/** Keys side by side or one above the other, of which one is on. */
private class Choice(c: Context, private val keys: List<Key>, private val size: Int, private val pad: Int) : ViewGroup(c) {
    var upright = false
        // The parent measures it the same way every time, which Android would take to mean nothing has changed.
        set(v) { if (field != v) { field = v; forceLayout() } }
    private val back = GradientDrawable().apply { cornerRadius = size / 2f + pad; setColor(SHADE) }
    init { keys.forEach(::addView); background = back }
    fun shade(colour: Int) = back.setColor(colour)
    override fun onMeasure(w: Int, h: Int) {
        for (k in keys) k.measure(MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(size, MeasureSpec.EXACTLY))
        val long = keys.size * (size + pad) + pad; val short = size + pad * 2
        setMeasuredDimension(if (upright) short else long, if (upright) long else short)
    }
    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, bottom: Int) {
        keys.forEachIndexed { i, k ->
            val on = pad + i * (size + pad); val x = if (upright) pad else on; val y = if (upright) on else pad
            k.layout(x, y, x + size, y + size)
        }
    }
}

/** The record button. Its ring has a piece for each second the recording can last, and they fill up while filming. */
private class Shutter(c: Context) : View(c) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var pieces = 15
    /** How much of the ring has been drawn, for when the length changes. */
    private var drawn = 1f
    /** 0 is ready, 1 is filming. */
    private var shape = 0f
    private var gone = 0f
    private var sweep: ValueAnimator? = null
    private var morph: ValueAnimator? = null

    fun pieces(n: Int) {
        if (n == pieces) return
        pieces = n; sweep?.cancel()
        sweep = ValueAnimator.ofFloat(0f, 1f).apply { duration = 420; addUpdateListener { drawn = it.animatedValue as Float; invalidate() }; start() }
    }
    fun filming(on: Boolean) {
        gone = 0f; morph?.cancel()
        morph = ValueAnimator.ofFloat(shape, if (on) 1f else 0f).apply { duration = 220; addUpdateListener { shape = it.animatedValue as Float; invalidate() }; start() }
    }
    fun gone(seconds: Float) { gone = seconds; invalidate() }

    override fun getAccessibilityClassName(): CharSequence = android.widget.Button::class.java.name

    override fun drawableStateChanged() { super.drawableStateChanged(); invalidate() }

    override fun onDraw(canvas: Canvas) {
        val d = resources.displayMetrics.density; val mid = width / 2f; val r = mid - 6 * d
        paint.style = Paint.Style.STROKE; paint.strokeCap = Paint.Cap.BUTT
        // A dark edge, or the ring is lost against a white wall. Darker while filming, when it has to say how far it is in bright light.
        paint.color = if (shape > 0) SHADE else 0x4D000000; paint.strokeWidth = (8 + 2 * shape) * d; canvas.drawCircle(mid, mid, r, paint)
        val each = 360f / pieces; val gap = if (pieces > 40) 2.4f else if (pieces > 20) 3.6f else 5f
        paint.strokeWidth = (if (shape > 0) 4 + shape else 4f) * d
        for (i in 0 until pieces) {
            val full = if (shape == 0f) if (i < drawn * pieces) 1f else 0f else (gone - i).coerceIn(0f, 1f)
            val from = -90 + i * each + gap / 2; val long = each - gap
            if (full < 1) { paint.color = if (shape > 0) 0x47FFFFFF else 0x59FFFFFF; canvas.drawArc(mid - r, mid - r, mid + r, mid + r, from, long, false, paint) }
            if (full > 0) { paint.color = Color.WHITE; canvas.drawArc(mid - r, mid - r, mid + r, mid + r, from, long * full, false, paint) }
        }
        paint.style = Paint.Style.FILL; paint.color = RED
        val half = (30 - if (isPressed) 2 else 0) * d; canvas.drawCircle(mid, mid, half, paint)
        // White on red shows on any background. Red alone is lost on grass.
        val stop = 11 * d * shape; paint.color = Color.WHITE; canvas.drawRoundRect(mid - stop, mid - stop, mid + stop, mid + stop, 4 * d * shape, 4 * d * shape, paint)
        if (isFocused) { paint.style = Paint.Style.STROKE; paint.color = Color.WHITE; paint.strokeWidth = 2 * d; canvas.drawCircle(mid, mid, mid - d, paint) }
    }
}

/**
 * Everything on the camera's screen: the picture, the buttons and the words. It only draws and reports taps; [LensActivity]
 * decides. The buttons stay where they are on the phone itself, however Android turns the window, and turn on the spot
 * when the phone is turned. The words have a layer of their own that follows the hand.
 */
@SuppressLint("ViewConstructor")
class LensScreen(c: Context, private val picture: View, private val does: Actions) : FrameLayout(c) {
    interface Actions {
        fun close()
        fun shutter()
        fun quality()
        fun steady()
        fun lenses(both: Boolean)
        fun length(seconds: Int)
        fun fit()
        fun phone()
        /** Films [MORE] seconds longer than was asked for. */
        fun longer()
        /** Whether the camera's picture lies on its side in the window. */
        fun sideways(): Boolean
        /** Whether to show all of the picture, with bars, on a w by h screen. */
        fun whole(w: Int, h: Int, sideways: Boolean): Boolean
        /** Whether the picture lies on its side when the phone stands upright. */
        fun lies(): Boolean
    }

    private val d = resources.displayMetrics.density
    private fun dp(n: Int) = (n * d).toInt()
    private var edge = 0
    private var held = 0
    private var filming = false
    private var fast = false
    private var steady = true
    private var shownX = 1f
    private var shownY = 1f

    private val close = Key(c, true, { does.close() }) { v, p -> v.drawLine(6f, 6f, 18f, 18f, p); v.drawLine(18f, 6f, 6f, 18f, p) }.apply { contentDescription = "Close" }
    private val quality = Key(c, true, { does.quality() }) { v, p -> write(v, p, if (fast) "HD" else "4K", 12f, 11.5f, 12.5f); write(v, p, if (fast) "60" else "30", 12f, 22f, 10.5f) }
    /** A phone with a shake on either side, crossed out while that's let through. */
    private val steadyKey = Key(c, true, { does.steady() }) { v, p ->
        v.drawRoundRect(8.5f, 5f, 15.5f, 19f, 2f, 2f, p)
        v.drawLine(5f, 9f, 5f, 15f, p); v.drawLine(19f, 9f, 19f, 15f, p); v.drawLine(2f, 11f, 2f, 13f, p); v.drawLine(22f, 11f, 22f, 13f, p)
        if (!steady) v.drawLine(3f, 21f, 21f, 3f, p)
    }
    /** One frame, and a frame inside a wider one: what gets filmed. */
    private val one = Key(c, false, { does.lenses(false) }) { v, p -> v.drawRoundRect(7.5f, 5.5f, 16.5f, 18.5f, 2f, 2f, p) }
    private val two = Key(c, false, { does.lenses(true) }) { v, p ->
        v.drawRoundRect(3.5f, 2f, 20.5f, 22f, 3f, 3f, p); p.style = Paint.Style.FILL; v.drawRoundRect(8.5f, 7.5f, 15.5f, 16.5f, 1.5f, 1.5f, p)
    }
    private val lengths = LensActivity.LENGTHS.associateWith { n ->
        Key(c, false, { does.length(n) }) { v, p -> write(v, p, "$n", 11f, 17f, 14f); write(v, p, "s", 21.5f, 17f, 11f) }.apply { contentDescription = "Stop after $n seconds" }
    }
    /** The recording, with the part that's on the screen filled in. */
    private val fit = Key(c, true, { does.fit() }) { v, p ->
        v.drawRoundRect(6.5f, 3f, 17.5f, 21f, 2f, 2f, p)
        p.style = Paint.Style.FILL; p.alpha = 140; v.drawRect(12 - 5.5f * shownX, 12 - 9 * shownY, 12 + 5.5f * shownX, 12 + 9 * shownY, p)
    }
    private val phone = Key(c, true, { does.phone() }) { v, p ->
        v.drawRoundRect(2.5f, 7f, 21.5f, 20f, 3f, 3f, p); v.drawLine(8.5f, 7f, 10f, 4f, p); v.drawLine(10f, 4f, 14f, 4f, p); v.drawLine(14f, 4f, 15.5f, 7f, p); v.drawCircle(12f, 13.3f, 3.6f, p)
    }.apply { caption = "Phone"; contentDescription = "Phone camera" }
    private val shutter = Shutter(c).apply { isClickable = true; isFocusable = true; contentDescription = "Record"; isSoundEffectsEnabled = false; setOnClickListener { if (!filming) felt(); does.shutter() } }
    private val lenses = Choice(c, listOf(one, two), dp(48), dp(3))
    private val length = Choice(c, lengths.values.toList(), dp(48), dp(3))
    /** Takes the place of the phone's camera while filming. Without Android's click and the tick in the hand, as the microphone is on. */
    private val more = Key(c, true, { does.longer() }) { v, p -> write(v, p, "+$MORE s", 12f, 16.7f, 13f) }.apply { contentDescription = "Film $MORE seconds longer"; visibility = INVISIBLE; isSoundEffectsEnabled = false; isHapticFeedbackEnabled = false }
    private val keys = listOf(close, quality, steadyKey, one, two, fit, phone, more) + lengths.values
    private val extras = listOf(close, quality, steadyKey, lenses, length, fit, phone)

    private val pill = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(SHADE) }
    private val status = TextView(c).apply {
        setTextColor(Color.WHITE); gravity = Gravity.CENTER; typeface = Key.MEDIUM; fontFeatureSettings = "tnum"
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE; setPadding(dp(18), dp(9), dp(18), dp(9))
        background = pill
    }
    private val hush = Runnable { status.animate().alpha(0f).setDuration(250).withEndAction { status.visibility = INVISIBLE }.start() }

    private val stage = object : FrameLayout(c) {
        /** The picture in the shape the camera gives: covering the screen, or all of it with bars. */
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val w = r - l; val h = b - t
            if (w == 0 || h == 0) return
            val sideways = does.sideways()
            val whole = does.whole(w, h, sideways)
            val (pw, ph) = LensActivity.pictureSize(w, h, sideways, whole)
            picture.measure(MeasureSpec.makeMeasureSpec(pw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(ph, MeasureSpec.EXACTLY))
            picture.layout((w - pw) / 2, (h - ph) / 2, (w - pw) / 2 + pw, (h - ph) / 2 + ph)
            // How much of the recording's width and height can be seen, the way the phone stands upright.
            val x = minOf(1f, w.toFloat() / pw); val y = minOf(1f, h.toFloat() / ph); val same = sideways == does.lies()
            shownX = if (same) x else y; shownY = if (same) y else x
            // Only the unfolded screen has its buttons in the bars, which are there when it's all shown.
            val shade = if (whole && roomy(w, h)) PLAIN else SHADE
            for (k in listOf(close, quality, steadyKey, fit, phone, more)) k.shade = shade
            lenses.shade(shade); length.shade(shade)
            fit.caption = if (whole) "Fill" else "Fit"
            fit.contentDescription = if (whole) "Showing all of the picture. Fill the screen instead" else "Showing ${(x * y * 100).toInt()} percent of the picture. Show all of it instead"
        }
    }.apply { addView(picture) }

    /** Places the buttons. On a wide screen they go in the bars on either side of the picture, elsewhere round the shutter. */
    private val board = object : ViewGroup(c) {
        override fun onMeasure(w: Int, h: Int) {
            val a = MeasureSpec.getSize(w); val b = MeasureSpec.getSize(h)
            lenses.upright = roomy(a, b); length.upright = roomy(a, b)
            fun size(v: View, n: Int) = v.measure(MeasureSpec.makeMeasureSpec(dp(n), MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(dp(n), MeasureSpec.EXACTLY))
            for (v in listOf(close, quality, steadyKey)) size(v, 48)
            for (v in listOf(fit, phone, more)) size(v, 60)
            size(shutter, 96)
            for (v in listOf(lenses, length)) v.measure(MeasureSpec.UNSPECIFIED, MeasureSpec.UNSPECIFIED)
            setMeasuredDimension(a, b)
        }
        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val w = r - l; val h = b - t
            fun put(v: View, x: Int, y: Int) = v.layout(x - v.measuredWidth / 2, y - v.measuredHeight / 2, x - v.measuredWidth / 2 + v.measuredWidth, y - v.measuredHeight / 2 + v.measuredHeight)
            val top = edge + dp(36)
            if (roomy(w, h)) {
                val x = column(w, h); val mid = h / 2; val half = (lenses.measuredHeight + dp(16) + length.measuredHeight) / 2
                put(close, x, top); put(steadyKey, w - x - dp(28), top); put(quality, w - x + dp(28), top)
                put(lenses, x, mid - half + lenses.measuredHeight / 2); put(length, x, mid + half - length.measuredHeight / 2)
                put(shutter, w - x, mid); put(fit, w - x, mid - dp(110)); for (v in listOf(phone, more)) put(v, w - x, mid + dp(110))
            } else {
                val y = h - edge - dp(68); val side = minOf(w / 2 - dp(46), dp(140))
                put(close, dp(40), top); put(quality, w - dp(40), top); put(steadyKey, w - dp(96), top)
                put(shutter, w / 2, y); put(fit, w / 2 - side + dp(12), y); for (v in listOf(phone, more)) put(v, w / 2 + side - dp(12), y)
                val above = y - dp(96); val half = (lenses.measuredWidth + dp(12) + length.measuredWidth) / 2
                put(lenses, w / 2 - half + lenses.measuredWidth / 2, above); put(length, w / 2 + half - length.measuredWidth / 2, above)
            }
        }
    }.apply { for (v in extras + shutter + more) addView(v) }

    private val line = FrameLayout(c).apply { addView(status, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.CENTER_HORIZONTAL)) }
    private val controls = Turned(c).apply { addView(board) }
    private val words = Turned(c).apply { addView(line) }

    init {
        setBackgroundColor(Color.BLACK); addView(stage); addView(words); addView(controls)
        say("Starting the camera", false)
    }

    /** An unfolded phone: nearly square, so there are bars beside the picture. */
    private fun roomy(w: Int, h: Int) = minOf(w, h) >= dp(600) && maxOf(w, h) < minOf(w, h) * 1.34f
    /** How far the middle of the side buttons is from the edge. */
    private fun column(w: Int, h: Int) = ((w - h * 9 / 16) / 4).coerceIn(dp(68), dp(110))

    /** The settings as they are now. */
    fun show(fast: Boolean, steady: Boolean, both: Boolean, seconds: Int) {
        this.fast = fast; this.steady = steady
        quality.contentDescription = "Quality, " + if (fast) "1080p, 60 frames a second" else "4K, 30 frames a second"; quality.invalidate()
        steadyKey.contentDescription = if (steady) "Steady on" else "Steady off"; steadyKey.on = steady // Lit, or it looks like Android's sign for vibrating.
        one.on = !both; two.on = both
        one.contentDescription = "Normal lens only"; two.contentDescription = "Both lenses"
        for ((n, key) in lengths) key.on = seconds == n
        shutter.pieces(seconds)
    }

    /** Says something. If it's [brief] it goes away again, so it only covers the picture while it's news. */
    fun say(text: String, ready: Boolean, brief: Boolean = false) {
        shutter.isEnabled = ready; shutter.alpha = if (ready) 1f else 0.45f
        status.removeCallbacks(hush); status.animate().cancel()
        pill.setColor(SHADE); size(15f); status.text = text; status.alpha = 1f; status.visibility = if (text == "") INVISIBLE else VISIBLE
        if (brief) status.postDelayed(hush, 2_200)
    }

    /** Follows the phone's text size, but only so far, or a sentence covers the picture. */
    private fun size(n: Float) = status.setTextSize(TypedValue.COMPLEX_UNIT_DIP, n * resources.configuration.fontScale.coerceAtMost(1.4f))

    /** Between tapping the shutter and the first frame. */
    fun starting() {
        filming = true; shutter.isEnabled = false
        status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_NONE // Or the time is read out into the recording.
        for (v in extras) v.visibility = INVISIBLE
        arrange()
    }

    fun filming(on: Boolean) {
        shutter.filming(on); shutter.contentDescription = if (on) "Stop" else "Record"; longer(on)
        if (!on) status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    /** Whether it can film for longer than it's going to. */
    fun longer(can: Boolean) { more.visibility = if (can) VISIBLE else INVISIBLE }
    fun pieces(seconds: Int) = shutter.pieces(seconds)

    /** The volume button, which does what the record button would. */
    fun press() { if (shutter.isEnabled) shutter.performClick() }
    /** A tick in the hand, for whoever is watching the child and not the screen. */
    fun felt() { performHapticFeedback(if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.CONTEXT_CLICK) }

    /** How long it has been filming, and when it stops. It can be stopped once there's something to keep. */
    fun time(ms: Long, longest: Long) {
        shutter.gone(ms / 1000f)
        if (ms > 1_000) { shutter.isEnabled = true; shutter.alpha = 1f }
        status.removeCallbacks(hush); status.animate().cancel(); status.alpha = 1f; status.visibility = VISIBLE
        fun clock(ms: Long) = "%d:%02d".format(ms / 60_000, ms / 1000 % 60)
        pill.setColor(DEEP); size(20f); status.text = "${clock(ms)} / ${clock(longest)}"
        status.contentDescription = null
    }

    fun off() { for (v in keys + shutter) v.isEnabled = false }

    /** [screen] is how far Android has turned the window, and [held] which way the phone is held. Turns the symbols by the shorter way round. */
    fun turned(screen: Int, held: Int, moving: Boolean) {
        val by = Math.floorMod(this.held - held + 180, 360) - 180
        this.held = held; this.screen = screen
        for (v in keys) if (moving && by != 0) v.animate().rotationBy(by.toFloat()).setDuration(200).withEndAction { v.rotation = -held.toFloat() }.start() else if (by != 0 || !moving) v.rotation = -held.toFloat()
        arrange()
    }
    private var screen = 0

    /** [px] is kept clear all round, the same on every side, so nothing moves when the window turns and the system's bars change sides. */
    fun edge(px: Int) { edge = px; board.requestLayout(); arrange() }

    override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) { super.onSizeChanged(w, h, oldW, oldH); post { arrange() } }

    /** Puts the buttons where they are on the phone itself, and the words upright, clear of the buttons. */
    fun arrange() {
        val turnedWindow = screen % 180 != 0
        val w = if (turnedWindow) height else width; val h = if (turnedWindow) width else height // As the phone stands upright.
        val big = roomy(w, h)
        val top = when {
            // The shutter's side of the phone is, or may be, on top.
            big -> if (held % 180 == 0) edge + dp(16) else column(w, h) + dp(64)
            held == 0 -> edge + if (filming) dp(16) else dp(72)
            held == 180 -> edge + dp(208)
            else -> edge + dp(16)
        }
        val side = if (big) dp(150) else if (held % 180 != 0) edge + dp(200) else dp(16)
        status.layoutParams = (status.layoutParams as LayoutParams).apply { topMargin = top; marginStart = side; marginEnd = side }
        controls.turn(-screen); words.turn(-screen - held); stage.requestLayout()
    }
}
