package dev.singletake

import android.graphics.Bitmap
import android.util.Log
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.prompt.Content
import com.google.mlkit.genai.prompt.Generation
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

    /** Asks AICore to fetch the model, saying how many bytes are in so far, and of how many (0 if unknown). Returns whether it finished. */
    suspend fun download(progress: (Long, Long) -> Unit): Boolean = quietly(false) {
        var done = false
        var total = 0L
        var told = 0L
        model.download().collect {
            when (it) {
                is DownloadStatus.DownloadStarted -> { total = it.bytesToDownload; progress(0, total) }
                is DownloadStatus.DownloadProgress -> {
                    // Updates can come far faster than a screen needs them.
                    val now = System.nanoTime()
                    if (now - told > 250_000_000) { told = now; progress(it.totalBytesDownloaded, total) }
                }
                is DownloadStatus.DownloadFailed -> Log.w("SingleTake", "Nano download", it.e)
                is DownloadStatus.DownloadCompleted -> done = true
            }
        }
        done
    }

    /** Loads the model ahead of time, so the first question doesn't have to wait for it. */
    suspend fun warm() { quietly(Unit) { model.warmup() } }

    /** Shows Nano the photos and returns what it says, or "!" and the reason if it can't help or takes too long. */
    suspend fun ask(photos: List<Bitmap>, prompt: String): String = try {
        withTimeout(30_000) {
            val content = Content.Builder().apply { photos.forEach { image(it) }; text(prompt) }.build()
            val reply = model.generateContent(generateContentRequest(content) { temperature = 0.2f })
            reply.candidates.firstOrNull()?.text?.trim().orEmpty().ifEmpty { "!it gave no answer" }
        }
    } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
        Log.w("SingleTake", "Nano took too long"); "!it took too long"
    } catch (e: CancellationException) {
        throw e
    } catch (e: Throwable) {
        Log.w("SingleTake", "Nano", e)
        if (e is GenAiException && e.errorCode == GenAiException.ErrorCode.BACKGROUND_USE_BLOCKED) "!it only works with the app on screen"
        else "!" + (e.message ?: e.javaClass.simpleName).take(120)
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
