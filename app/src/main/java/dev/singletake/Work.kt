package dev.singletake

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.os.Build
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import java.io.File

/**
 * Keeps the app running while a take is being made and the person is elsewhere, with a notification that shows how far it
 * is. The work itself happens in the page (see [Studio]): this only stops Android from
 * freezing it, ending it when the app is swiped away, or letting the phone sleep.
 */
class Work : Service() {
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Stop was tapped in the notification. There may be nothing left to stop.
        if (intent?.action == STOP) { if (running != null) Studio.halt() else stopSelf(); return START_NOT_STICKY }
        val type = if (Build.VERSION.SDK_INT >= 35) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
            else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        try {
            // Not through ServiceCompat, which drops the mediaProcessing type.
            startForeground(RUNNING, running(this), type)
            running = this
            stayAwake()
        } catch (e: Exception) {
            // The app had already left the screen, or used up its six hours for the day. It still works while it's open.
            Log.w("SingleTake", "background", e); stopSelf()
        }
        return START_NOT_STICKY
    }

    /** Runs out by itself, so a take that hangs can't keep the phone awake. Each bit of progress starts it again. */
    private fun stayAwake() {
        val lock = awake ?: getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SingleTake:work")
            .apply { setReferenceCounted(false) }.also { awake = it }
        lock.acquire(15 * 60_000L)
    }

    /** Android allows six hours a day. The take is kept, and can be tried again. */
    override fun onTimeout(startId: Int, fgsType: Int) { stopSelf() }

    override fun onDestroy() {
        if (running === this) running = null
        awake?.release()
        super.onDestroy()
    }

    companion object {
        private const val RUNNING = 1
        private const val READY = 2
        private const val FAILED = 3
        private const val STOP = "stop"
        private var running: Work? = null
        private var text = ""
        private var percent = -1
        private var told = 0L

        /** Call while the app is on screen: Android refuses it otherwise. So one that's running has to go on until all the work is done. */
        fun start(c: Context) {
            if (running != null) return
            percent = -1; text = "Copying your video"
            c.getSystemService(NotificationManager::class.java).run { cancel(READY); cancel(FAILED) }
            // Not startForegroundService, which crashes the app if the work ends before the service has started.
            runCatching { c.startService(Intent(c, Work::class.java)) }.onFailure { Log.w("SingleTake", "background", it) }
        }

        /** Forgotten at once, so a start straight after it isn't taken for one that's running already. */
        fun stop(c: Context) { running = null; c.stopService(Intent(c, Work::class.java)) }

        /** [now] shows it even if one was shown a moment ago. Android drops them when they come too fast. */
        fun progress(c: Context, percent: Int, text: String, now: Boolean = false) {
            val time = System.nanoTime()
            if (percent >= 0) this.percent = percent
            val changed = text != this.text
            this.text = text
            val service = running ?: return
            if (!now && !changed && time - told < 1_000_000_000) return
            told = time
            service.stayAwake()
            show(c, RUNNING, running(c))
        }

        /** What was being made was let go, and there are only videos still being copied. */
        fun copying(c: Context) { percent = -1; progress(c, -1, "Copying your video", now = true) }

        /** Says how a take ended, for someone who has left the app. Tapping it opens that take. [thumb] is the small picture of what's ready, or null if nothing is. */
        fun ended(c: Context, id: String, title: String, thumb: File? = null) {
            fun words() = base(c, "ready", "Finished takes", NotificationManager.IMPORTANCE_DEFAULT, id).setContentTitle(title).setAutoCancel(true)
            val note = words()
            thumb?.let { BitmapFactory.decodeFile(it.path) }?.let {
                note.setLargeIcon(it).setStyle(NotificationCompat.BigPictureStyle().bigPicture(whole(it)).bigLargeIcon(null as Bitmap?))
                    // On a locked phone that hides what's private, there are only the words.
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPublicVersion(words().build())
            }
            show(c, if (thumb == null) FAILED else READY, note.build())
        }

        /** The app is on screen, so what's ready can be seen there, and the picture may be of a take that's deleted next. What failed stays: nothing else may say so. */
        fun seen(c: Context) = c.getSystemService(NotificationManager::class.java).cancel(READY)

        /** An upright picture with room beside it, or Android would only show its middle, without heads. */
        private fun whole(b: Bitmap): Bitmap {
            if (b.width >= b.height) return b
            val w = b.height * 3 / 2
            return Bitmap.createBitmap(w, b.height, Bitmap.Config.ARGB_8888).also { Canvas(it).drawBitmap(b, (w - b.width) / 2f, 0f, null) }
        }

        private fun show(c: Context, id: Int, n: Notification) =
            c.getSystemService(NotificationManager::class.java).notify(id, n) // Does nothing if notifications are off.

        private fun running(c: Context) = base(c, "working", "Making a take", NotificationManager.IMPORTANCE_LOW, null)
            .setContentTitle(text).setProgress(100, percent.coerceAtLeast(0), percent < 0)
            .apply { if (Studio.making) addAction(0, "Stop", PendingIntent.getService(c, 0, Intent(c, Work::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)) } // Not while only copying: that can't be stopped.
            .setOngoing(true).setOnlyAlertOnce(true).setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).build()

        private fun base(c: Context, channel: String, name: String, importance: Int, open: String?): NotificationCompat.Builder {
            c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(channel, name, importance))
            val intent = Intent(c, MainActivity::class.java).putExtra("open", open)
            return NotificationCompat.Builder(c, channel).setSmallIcon(R.drawable.ic_notify).setColor(c.getColor(R.color.notify))
                .setContentIntent(PendingIntent.getActivity(c, open.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        }
    }
}
