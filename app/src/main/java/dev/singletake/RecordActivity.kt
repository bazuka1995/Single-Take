package dev.singletake

import android.app.Activity
import android.app.ActivityManager
import android.content.Intent
import android.os.Bundle

/**
 * What the Record shortcut on the app's icon opens. It shows nothing and passes it on: launchers clear the whole task a static shortcut
 * points at, which would end a take being made or a recording. So this one has a task of its own.
 */
class RecordActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A camera that's open already is only brought back. Opening the app again would close it.
        val open = getSystemService(ActivityManager::class.java).appTasks.firstOrNull { task ->
            val top = runCatching { task.taskInfo?.topActivity }.getOrNull()
            top != null && (top.className == LensActivity::class.java.name || elsewhere && top.packageName != packageName)
        }
        if (open != null) open.moveToFront()
        else startActivity(Intent(ACTION, null, this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    companion object {
        const val ACTION = "dev.singletake.RECORD"
        /** Whether the phone's own camera app is recording for us. */
        @Volatile var elsewhere = false
    }
}
