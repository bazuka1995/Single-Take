package dev.singletake

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.media.ExifInterface
import android.media.MediaMetadataRetriever
import android.media.ThumbnailUtils
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import android.util.Size
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap

/**
 * Takes are folders in the app's private storage: the original video, everything made from it, and take.json.
 * take.json is written as soon as the video is in, with done = false, so nothing is lost if the app is closed.
 */
class Takes(private val context: Context) {
    private val root = File(context.filesDir, "takes").apply { mkdirs() }

    /** Only plain names, so a page can never reach outside its folder. */
    fun file(id: String, name: String): File {
        require(SAFE.matches(id) && SAFE.matches(name)) { "Bad name" }
        return File(File(root, id), name)
    }

    fun list(): String {
        val out = JSONArray()
        root.listFiles().orEmpty().filter { it.isDirectory && it.name !in copying }.sortedByDescending { it.name }.forEach { dir ->
            val meta = File(dir, META)
            val take = if (meta.exists()) runCatching { JSONObject(meta.readText()) }.getOrNull() else null
            when {
                take != null -> out.put(take)
                // Unreadable: start again from the original rather than hide it.
                meta.exists() -> runCatching { out.put(describe(dir.name, camera = true)) }
                // The copy was cut short, so there's no whole video here.
                else -> dir.deleteRecursively()
            }
        }
        return out.toString()
    }

    /** Copies a video in and returns its take.json. */
    fun add(input: InputStream, extension: String, camera: Boolean): JSONObject {
        val id = newId()
        copying.add(id)
        try {
            val file = file(id, "original.$extension")
            file.parentFile!!.mkdirs()
            input.use { from -> file.outputStream().use { from.copyTo(it, 1 shl 20) } }
            runCatching {
                val picture = ThumbnailUtils.createVideoThumbnail(file, Size(512, 512), null)
                file(id, ORIGINAL_THUMB).outputStream().use { picture.compress(Bitmap.CompressFormat.JPEG, 82, it) }
            }.onFailure { Log.w("SingleTake", "thumbnail", it) }
            val take = describe(id, camera)
            writeMeta(id, take.toString())
            return take
        } catch (e: Throwable) {
            delete(id); copying.remove(id); throw e
        }
    }

    /** The take [add] made may be listed now: nothing more is being copied for it. */
    fun ready(id: String) { copying.remove(id) }

    /** A take.json with nothing made yet. */
    private fun describe(id: String, camera: Boolean): JSONObject {
        val original = File(root, id).listFiles().orEmpty().first { it.name.startsWith("original.") && it.extension != "jpg" }
        val item = JSONObject().put("name", original.name).put("kind", "original").put("title", "Original video").put("type", "video")
        if (file(id, ORIGINAL_THUMB).exists()) item.put("thumb", ORIGINAL_THUMB)
        val created = id.drop(1).toLong()
        return JSONObject().put("id", id).put("created", created).put("taken", takenAt(original) ?: created)
            .put("camera", camera).put("seconds", secondsOf(original)).put("bytes", original.length()).put("done", false).put("title", "").put("items", JSONArray().put(item))
    }

    /** How long it is, or 0 if it doesn't say. */
    private fun secondsOf(video: File): Long = runCatching {
        val r = MediaMetadataRetriever()
        try { r.setDataSource(video.path); r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong() / 1000 } finally { r.release() }
    }.getOrDefault(0)

    /** When the video was filmed, if it says. */
    private fun takenAt(video: File): Long? = runCatching {
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(video.path)
            val text = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE) ?: return null
            val format = SimpleDateFormat("yyyyMMdd'T'HHmmss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            // Videos with no date come out as 1904 or 1970.
            format.parse(text)!!.time.takeIf { it in 946_684_800_000..System.currentTimeMillis() }
        } finally { r.release() }
    }.getOrNull()

    /** Written beside the old one and swapped in, so running out of space can't leave half a file. */
    fun writeMeta(id: String, json: String) {
        val next = file(id, "next.json")
        next.writeText(json)
        check(next.renameTo(file(id, META))) { "Couldn't write take.json" }
    }

    fun delete(id: String) { file(id, "x").parentFile!!.deleteRecursively() }

    fun deleteFiles(id: String, names: List<String>) = names.forEach { file(id, it).delete() }

    /** Copies one item to DCIM/Single Take, dated when the video was filmed so the gallery files it there. Gives its place there. */
    fun saveToGallery(id: String, name: String, taken: Long): Uri {
        val file = file(id, name)
        val photo = name.endsWith(".jpg")
        if (photo) runCatching { stamp(file, taken) }.onFailure { Log.w("SingleTake", "date", it) }
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, "SingleTake_${id.drop(1)}_$name")
            put(MediaStore.MediaColumns.MIME_TYPE, mimeOf(name))
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/Single Take")
            put(MediaStore.MediaColumns.DATE_TAKEN, taken)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val into = if (photo) MediaStore.Images.Media.EXTERNAL_CONTENT_URI else MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        val uri: Uri = resolver.insert(into, values) ?: error("The gallery didn't accept it")
        try {
            resolver.openOutputStream(uri)!!.use { out -> file.inputStream().use { it.copyTo(out, 1 shl 20) } }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Throwable) {
            resolver.delete(uri, null, null); throw e
        }
        return uri
    }

    /**
     * The size of this video if a copy that [saveToGallery] made is in the gallery now, as big and possible to open, or null.
     * Without permission to see other apps' videos, Android only lists our own.
     */
    fun inGallery(id: String, name: String): Long? = if (copy(id, name) == null) null else file(id, name).length()

    /** Where that copy is, for a photo too. */
    fun copy(id: String, name: String): Uri? {
        val size = file(id, name).length()
        if (size == 0L) return null
        val ours = copyOf(id, name)
        val all = if (name.endsWith(".jpg")) MediaStore.Images.Media.EXTERNAL_CONTENT_URI else MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        val which = "${MediaStore.MediaColumns.RELATIVE_PATH}=? AND $WHOLE"
        context.contentResolver.query(all, arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME), which, arrayOf(Environment.DIRECTORY_DCIM + "/Single Take/"), null)?.use { row ->
            while (row.moveToNext()) {
                if (!ours.matches(row.getString(1).orEmpty())) continue
                // The gallery's list can be behind, so the size comes from the file itself.
                val at = ContentUris.withAppendedId(all, row.getLong(0))
                if (runCatching { context.contentResolver.openFileDescriptor(at, "r")?.use { it.statSize } }.getOrNull() == size) return at
            }
        }
        return null
    }

    /**
     * Those of these items that no longer have a copy in the gallery. Unlike [inGallery] this counts a copy that was edited or moved
     * to another folder, so it's only for offering to save again, never for removing anything.
     */
    fun gone(id: String, names: List<String>): List<String> {
        val left = names.associateWith { copyOf(id, it) }.toMutableMap()
        for (from in listOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)) {
            val rows = context.contentResolver.query(from, arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME), "${MediaStore.MediaColumns.DISPLAY_NAME} LIKE ? AND $WHOLE", arrayOf("SingleTake_${id.drop(1)}_%"), null)
            (rows ?: error("The gallery didn't answer")).use { row ->
                while (row.moveToNext()) {
                    val name = left.entries.find { it.value.matches(row.getString(1).orEmpty()) }?.key ?: continue
                    // The gallery's list can be behind, so the file has to open.
                    if (runCatching { context.contentResolver.openFileDescriptor(ContentUris.withAppendedId(from, row.getLong(0)), "r")?.use { it.statSize > 0 } }.getOrNull() == true) left -= name
                }
            }
        }
        return left.keys.toList()
    }

    /** What [saveToGallery] calls a copy. Saved twice, the second is called "name (1).mp4". */
    private fun copyOf(id: String, name: String) =
        Regex(Regex.escape("SingleTake_${id.drop(1)}_${name.substringBeforeLast('.')}") + "( \\(\\d+\\))?" + Regex.escape("." + name.substringAfterLast('.')))

    private fun stamp(photo: File, taken: Long) {
        val exif = ExifInterface(photo.path)
        if (exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL) != null) return
        val at = Date(taken)
        val text = SimpleDateFormat("yyyy:MM:dd HH:mm:ss", Locale.US).format(at)
        exif.setAttribute(ExifInterface.TAG_DATETIME, text)
        exif.setAttribute(ExifInterface.TAG_DATETIME_ORIGINAL, text)
        exif.setAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL, SimpleDateFormat("XXX", Locale.US).format(at))
        exif.saveAttributes()
    }

    companion object {
        private const val META = "take.json"
        /** Copies in the gallery that are finished and not in its bin. */
        private val WHOLE = "${MediaStore.MediaColumns.IS_PENDING}=0" + if (Build.VERSION.SDK_INT >= 30) " AND ${MediaStore.MediaColumns.IS_TRASHED}=0" else ""
        /** Videos still being copied in. They have no take.json yet. Outlives the screen, which Android may recreate meanwhile. */
        private val copying = ConcurrentHashMap.newKeySet<String>()
        private var last = 0L
        /** Never the same twice: videos shared together are copied in at the same moment. */
        @Synchronized private fun newId(): String { last = maxOf(System.currentTimeMillis(), last + 1); return "t$last" }
        private const val ORIGINAL_THUMB = "original-t.jpg"
        private val SAFE = Regex("[A-Za-z0-9_-]+(\\.[A-Za-z0-9]+)?")
        fun mimeOf(name: String) = when (name.substringAfterLast('.')) {
            "jpg" -> "image/jpeg"; "html" -> "text/html"; "js", "mjs" -> "text/javascript"; "css" -> "text/css"
            "json" -> "application/json"; "webm" -> "video/webm"; "mov" -> "video/quicktime"; "mkv" -> "video/x-matroska"
            "3gp" -> "video/3gpp"; "mp4" -> "video/mp4"; else -> "application/octet-stream"
        }
    }
}
