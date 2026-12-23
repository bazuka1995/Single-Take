package dev.singletake

import android.graphics.Bitmap
import android.util.Log
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.ImagePart
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeout

/** Gemini Nano, run by the phone's AICore. Optional: everything works without it. */
object Nano {
    private val model by lazy { Generation.getClient() }

    /** "ready", "download" (can be fetched), "downloading", or "none" (this phone doesn't have it). */
    suspend fun status(): String = quietly("none") {
        when (model.checkStatus()) {
            FeatureStatus.AVAILABLE -> "ready"
            FeatureStatus.DOWNLOADABLE -> "download"
            FeatureStatus.DOWNLOADING -> "downloading"
            else -> "none"
        }
    }

    /** Asks AICore to fetch the model. Returns whether it finished. */
    suspend fun download(): Boolean = quietly(false) {
        var done = false
        model.download().collect { if (it is DownloadStatus.DownloadCompleted) done = true }
        done
    }

    /** Shows Nano the photos and returns what it says, or "" if it can't help or takes too long. */
    suspend fun ask(photos: List<Bitmap>, prompt: String): String = quietly("") {
        withTimeout(30_000) {
            val parts = photos.map { ImagePart(it) } + TextPart(prompt)
            val reply = model.generateContent(generateContentRequest(*parts.toTypedArray()) { temperature = 0.2f })
            reply.candidates.firstOrNull()?.text.orEmpty()
        }
    }

    private suspend fun <T> quietly(other: T, block: suspend () -> T): T = try {
        block()
    } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
        Log.w("SingleTake", "Nano took too long"); other
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        Log.w("SingleTake", "Nano: ${e.message}"); other
    }
}
