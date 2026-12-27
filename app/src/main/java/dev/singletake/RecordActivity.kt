package dev.singletake

import android.app.Activity
import android.app.ActivityManager
import android.content.Intent
import android.os.Bundle
import java.io.File

/**
 * What the Record shortcut on the app's icon opens. It shows nothing and passes it on: launchers clear the whole task a static shortcut
 * points at, which would end a recording, and close whatever was on the screen. So this one has a task of its own.
 */
class RecordActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A camera that's open already is only brought back. Opening the app again would close it.
        // In a process that doesn't know, the file the camera app was given still tells: it's there until the result is back.
        val filming = elsewhere ?: File(filesDir, "camera").list().orEmpty().isNotEmpty()
        val open = getSystemService(ActivityManager::class.java).appTasks.firstOrNull { task ->
            val top = runCatching { task.taskInfo?.topActivity }.getOrNull()
            top != null && (top.className == LensActivity::class.java.name || filming && top.packageName != packageName)
        }
        if (open != null) open.moveToFront()
        else startActivity(Intent(ACTION, null, this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    companion object {
        const val ACTION = "dev.singletake.RECORD"
        /** Whether the phone's own camera app is recording for us. Null until [MainActivity] has said, as Android may have stopped the app behind that camera. */
        @Volatile var elsewhere: Boolean? = null
    }
}
