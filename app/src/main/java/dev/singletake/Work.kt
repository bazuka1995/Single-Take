package dev.singletake

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat

/**
 * Keeps the app running while a take is being made and the person is elsewhere, with a notification that shows how far it
 * is. The work itself happens in the page: this only stops Android from freezing it or letting the phone sleep.
 */
class Work : Service() {
    private var awake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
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
        private var running: Work? = null
        private var text = ""
        private var percent = -1
        private var told = 0L

        /** Call while the app is on screen: Android refuses it otherwise. */
        fun start(c: Context) {
            if (running != null) return
            percent = -1; text = "Copying your video"
            c.getSystemService(NotificationManager::class.java).cancel(READY)
            // Not startForegroundService, which crashes the app if the work ends before the service has started.
            runCatching { c.startService(Intent(c, Work::class.java)) }.onFailure { Log.w("SingleTake", "background", it) }
        }

        fun stop(c: Context) { c.stopService(Intent(c, Work::class.java)) }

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

        /** Says how a take ended, for someone who has left the app. Tapping it opens that take. */
        fun ended(c: Context, id: String, title: String) = show(c, READY, base(c, "ready", "Finished takes", NotificationManager.IMPORTANCE_DEFAULT, id)
            .setContentTitle(title).setAutoCancel(true).build())

        private fun show(c: Context, id: Int, n: Notification) =
            c.getSystemService(NotificationManager::class.java).notify(id, n) // Does nothing if notifications are off.

        private fun running(c: Context) = base(c, "working", "Making a take", NotificationManager.IMPORTANCE_LOW, null)
            .setContentTitle("Making your take").setContentText(text).setProgress(100, percent.coerceAtLeast(0), percent < 0)
            .setOngoing(true).setOnlyAlertOnce(true).setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE).build()

        private fun base(c: Context, channel: String, name: String, importance: Int, open: String?): NotificationCompat.Builder {
            c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(channel, name, importance))
            val intent = Intent(c, MainActivity::class.java).putExtra("open", open)
            return NotificationCompat.Builder(c, channel).setSmallIcon(R.drawable.ic_notify).setColor(c.getColor(R.color.notify))
                .setContentIntent(PendingIntent.getActivity(c, if (open == null) 0 else 1, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        }
    }
}
