package dev.singletake

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap

/** Takes are folders in the app's private storage: the original video, everything made from it, and take.json. */
class Takes(private val context: Context) {
    private val root = File(context.filesDir, "takes").apply { mkdirs() }

    /** Only plain names, so a page can never reach outside its folder. */
    fun file(id: String, name: String): File {
        require(SAFE.matches(id) && SAFE.matches(name)) { "Bad name" }
        return File(File(root, id), name)
    }

    fun list(): String {
        val out = JSONArray()
        root.listFiles().orEmpty().filter { it.isDirectory }.sortedByDescending { it.name }.forEach { dir ->
            val meta = File(dir, "take.json")
            // No take.json means nothing is finished yet: still waiting its turn, or left over from when the app was last closed.
            if (meta.exists()) runCatching { out.put(JSONObject(meta.readText())) } else if (dir.name !in inProgress) dir.deleteRecursively()
        }
        return out.toString()
    }

    /** Every video brought in since the app opened. Several can be waiting at once, so all of them are kept. */
    private val inProgress = ConcurrentHashMap.newKeySet<String>()

    fun add(input: InputStream, extension: String): Pair<String, String> {
        val id = "t" + System.currentTimeMillis()
        inProgress.add(id)
        val name = "original.$extension"
        val file = file(id, name)
        file.parentFile!!.mkdirs()
        try {
            input.use { from -> file.outputStream().use { from.copyTo(it, 1 shl 20) } }
        } catch (e: Throwable) {
            delete(id); throw e
        }
        return id to name
    }

    fun delete(id: String) { file(id, "x").parentFile!!.deleteRecursively(); inProgress.remove(id) }

    /** Copies one item to Pictures/Single Take or Movies/Single Take, where the gallery shows it. */
    fun saveToGallery(id: String, name: String) {
        val file = file(id, name)
        val video = !name.endsWith(".jpg")
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, "SingleTake_${id.drop(1)}_$name")
            put(MediaStore.MediaColumns.MIME_TYPE, mimeOf(name))
            put(MediaStore.MediaColumns.RELATIVE_PATH, (if (video) Environment.DIRECTORY_MOVIES else Environment.DIRECTORY_PICTURES) + "/Single Take")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val into = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val uri: Uri = resolver.insert(into, values) ?: error("The gallery didn't accept it")
        try {
            resolver.openOutputStream(uri)!!.use { out -> file.inputStream().use { it.copyTo(out, 1 shl 20) } }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Throwable) {
            resolver.delete(uri, null, null); throw e
        }
    }

    companion object {
        private val SAFE = Regex("[A-Za-z0-9_-]+(\\.[A-Za-z0-9]+)?")
        fun mimeOf(name: String) = when (name.substringAfterLast('.')) {
            "jpg" -> "image/jpeg"; "html" -> "text/html"; "js", "mjs" -> "text/javascript"; "css" -> "text/css"
            "json" -> "application/json"; "webm" -> "video/webm"; "mov" -> "video/quicktime"; "mkv" -> "video/x-matroska"
            "3gp" -> "video/3gpp"; "mp4" -> "video/mp4"; else -> "application/octet-stream"
        }
    }
}
