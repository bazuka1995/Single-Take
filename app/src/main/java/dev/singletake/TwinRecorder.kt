package dev.singletake

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaRecorder
import android.os.Handler
import android.os.SystemClock
import android.util.Log
import android.view.Surface
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlin.math.abs

/**
 * Records two camera streams into two video files that share one clock, so the same moment has the same time in both. The
 * sound goes into both. With one file it records one stream. Give [surfaces] to the camera, then call [start], and [finish] when done.
 */
class TwinRecorder(private val files: List<File>, val width: Int, val height: Int, private val fps: Int, handler: Handler, private val onFailure: () -> Unit) {
    /** Which files are whole, and what to add to a time in the second to get the same moment in the first. */
    class Result(val whole: List<Boolean>, val shiftUs: Long)

    private class Sample(val file: Int, val sound: Boolean, val data: ByteBuffer, val info: MediaCodec.BufferInfo)

    private val codecs = ArrayList<MediaCodec>()
    val surfaces: List<Surface>

    private val lock = Any()
    private val muxers = arrayOfNulls<MediaMuxer>(2)
    private val videoFormats = arrayOfNulls<MediaFormat>(2)
    private val videoTracks = IntArray(2)
    private val soundTracks = IntArray(2)
    private var soundFormat: MediaFormat? = null
    private var sound = false
    private var muxing = false
    private var over = false
    /** What came out of the encoders before every track was known. */
    private val early = ArrayList<Sample>()
    /** Streams or files that failed. The other one goes on alone. */
    private val dead = BooleanArray(2)
    /** The earliest time in each file, which players count as zero. */
    private val starts = LongArray(2) { Long.MAX_VALUE }
    private var turn = 0
    private var base = 0L
    /** Added to the sound's times to put them on the camera's clock. */
    private var toCamera: Long? = null

    val frames = IntArray(2)
    private val first = LongArray(2) { -1 }
    private val last = LongArray(2)
    private val ended = List(files.size) { CountDownLatch(1) }
    @Volatile private var listening = false
    private var listener: Thread? = null
    private var failed: Throwable? = null

    init {
        try {
            surfaces = files.indices.map { i ->
                val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
                codecs.add(codec)
                codec.setCallback(Video(i), handler)
                codec.configure(MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
                    setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                    setInteger(MediaFormat.KEY_BIT_RATE, bitRate(width, height, fps))
                    setInteger(MediaFormat.KEY_FRAME_RATE, fps)
                    setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
                }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                codec.createInputSurface()
            }
        } catch (e: Throwable) {
            codecs.forEach { it.release() }; throw e
        }
    }

    /** [turn] is how far the picture must be turned to be upright. */
    fun start(turn: Int, withSound: Boolean) {
        this.turn = turn
        sound = withSound
        codecs.forEach { it.start() }
        if (withSound) { listening = true; listener = thread(name = "sound") { listen() } }
    }

    companion object { fun bitRate(width: Int, height: Int, fps: Int) = (width * height * fps * 0.17).toInt() }

    private inner class Video(private val i: Int) : MediaCodec.Callback() {
        override fun onInputBufferAvailable(codec: MediaCodec, index: Int) {}
        override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) = synchronized(lock) { videoFormats[i] = format; begin() }
        override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
            Log.w("SingleTake", "lens encoder $i", e)
            synchronized(lock) { failed = e; if (!muxing) kill(i) }
            ended[i].countDown(); onFailure()
        }
        override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
            try {
                if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                    val data = codec.getOutputBuffer(index)!!
                    synchronized(lock) {
                        if (toCamera == null) toCamera = clockGap(info.presentationTimeUs)
                        if (first[i] < 0) first[i] = info.presentationTimeUs
                        last[i] = info.presentationTimeUs; frames[i]++
                        write(Sample(i, false, data, info))
                        begin()
                    }
                }
                codec.releaseOutputBuffer(index, false)
            } catch (e: Exception) {
                val first = synchronized(lock) { (!over && failed == null).also { if (it) { Log.w("SingleTake", "lens file $i", e); failed = e } } }
                if (first) onFailure()
            }
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) ended[i].countDown()
        }
    }

    /** Sound is timed by the clock that stops in deep sleep. Some cameras use the one that doesn't. */
    private fun clockGap(cameraUs: Long): Long {
        val asleep = SystemClock.elapsedRealtimeNanos() / 1000 - System.nanoTime() / 1000
        return if (abs(cameraUs - System.nanoTime() / 1000) <= abs(cameraUs - SystemClock.elapsedRealtimeNanos() / 1000)) 0 else asleep
    }

    /** Gives up on a stream so the other can be saved. Call with the lock, before the files are open. */
    private fun kill(i: Int) { dead[i] = true; early.removeAll { !it.sound && it.file == i }; begin() }

    /** Call with the lock. */
    private fun broken(i: Int, e: Throwable) { Log.w("SingleTake", "lens file $i", e); failed = e; dead[i] = true; onFailure() }

    /** Opens the files once every track is known. Call with the lock. */
    private fun begin() {
        val alive = files.indices.filter { !dead[it] }
        if (muxing || over || alive.isEmpty() || alive.any { videoFormats[it] == null || first[it] < 0 } || sound && soundFormat == null) return
        base = alive.minOf { first[it] }
        for (i in alive) {
            var m: MediaMuxer? = null
            try {
                m = MediaMuxer(files[i].path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
                m.setOrientationHint(turn)
                videoTracks[i] = m.addTrack(videoFormats[i]!!)
                if (sound) soundTracks[i] = m.addTrack(soundFormat!!)
                m.start(); muxers[i] = m
            } catch (e: Exception) { runCatching { m?.release() }; broken(i, e) }
        }
        muxing = true
        early.forEach(::write); early.clear()
    }

    /** Call with the lock. */
    private fun write(s: Sample) {
        if (over) return
        if (!muxing) {
            val copy = ByteBuffer.allocateDirect(s.info.size)
            s.data.position(s.info.offset); s.data.limit(s.info.offset + s.info.size); copy.put(s.data); copy.flip()
            early.add(Sample(s.file, s.sound, copy, MediaCodec.BufferInfo().apply { set(0, s.info.size, s.info.presentationTimeUs, s.info.flags) }))
            return
        }
        val time = s.info.presentationTimeUs + (if (s.sound) toCamera ?: 0 else 0) - base
        if (time < 0) return // Sound from before the first picture.
        val info = MediaCodec.BufferInfo().apply { set(s.info.offset, s.info.size, time, s.info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM.inv()) }
        for (i in if (s.sound) files.indices else s.file..s.file) muxers[i]?.takeIf { !dead[i] }?.let {
            // One file going wrong mustn't cost the other one anything.
            try { it.writeSampleData(if (s.sound) soundTracks[i] else videoTracks[i], s.data, info); starts[i] = minOf(starts[i], time) }
            catch (e: Exception) { broken(i, e) }
        }
    }

    /** Records the sound until told to stop. If it can't, the videos are silent rather than lost. */
    @SuppressLint("MissingPermission")
    private fun listen() {
        var mic: AudioRecord? = null
        var codec: MediaCodec? = null
        try {
            val rate = 48_000
            val room = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            check(room > 0) { "No microphone" }
            mic = AudioRecord(MediaRecorder.AudioSource.CAMCORDER, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(room * 4, rate))
            check(mic.state == AudioRecord.STATE_INITIALIZED) { "The microphone didn't start" }
            codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            codec.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, rate, 1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, 128_000)
            }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start(); mic.startRecording()
            val info = MediaCodec.BufferInfo()
            val at = AudioTimestamp()
            var read = 0L
            var origin = -1L // When sample 0 was heard.
            var sentEnd = false
            while (true) {
                if (!sentEnd) {
                    val i = codec.dequeueInputBuffer(5_000)
                    if (i >= 0) {
                        val got = if (listening) mic.read(codec.getInputBuffer(i)!!, 2048) else 0
                        check(got >= 0) { "The microphone stopped ($got)" }
                        // Settled once, so small wobbles in the clock can't put samples out of order.
                        if (origin < 0) origin = if (mic.getTimestamp(at, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) at.nanoTime / 1000 - at.framePosition * 1_000_000 / rate
                            else System.nanoTime() / 1000 - (got / 2) * 1_000_000L / rate
                        sentEnd = !listening
                        codec.queueInputBuffer(i, 0, got, origin + read * 1_000_000 / rate, if (sentEnd) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                        read += got / 2
                    }
                }
                while (true) {
                    val o = codec.dequeueOutputBuffer(info, if (sentEnd) 10_000 else 0)
                    if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) { synchronized(lock) { soundFormat = codec.outputFormat; begin() }; continue }
                    if (o < 0) break
                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) synchronized(lock) { write(Sample(0, true, codec.getOutputBuffer(o)!!, info)) }
                    codec.releaseOutputBuffer(o, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                }
            }
        } catch (e: Exception) {
            Log.w("SingleTake", "lens sound", e); Report.add("sound failed: ${e.javaClass.simpleName}")
            // Too late to take the track out once the files are open, but an empty or short one plays fine.
            synchronized(lock) { if (!muxing) { sound = false; early.removeAll { it.sound }; begin() } }
        } finally {
            runCatching { mic?.stop() }; mic?.release()
            runCatching { codec?.stop() }; codec?.release()
        }
    }

    /** Ends both files. Takes a moment, so not on the main thread. */
    fun finish(): Result {
        listening = false
        codecs.forEachIndexed { i, c -> runCatching { c.signalEndOfInputStream() }.onFailure { ended[i].countDown() } }
        val all = ended.map { it.await(5, TimeUnit.SECONDS) }.all { it }
        listener?.join(2_000)
        val saved = synchronized(lock) {
            // Still waiting for something that never came: save what there is.
            if (!muxing) {
                if (soundFormat == null) { sound = false; early.removeAll { it.sound } }
                files.indices.filter { !dead[it] && (videoFormats[it] == null || first[it] < 0) }.forEach { dead[it] = true }
                begin()
            }
            over = true
            // Every file is closed even if one can't be.
            muxers.mapIndexed { i, m -> m != null && runCatching { m.stop() }.onFailure { Log.w("SingleTake", "lens file $i", it) }.also { runCatching { m.release() } }.isSuccess && frames[i] > 0 }
        }
        release()
        val shift = if (starts.any { it == Long.MAX_VALUE }) 0 else starts[1] - starts[0]
        val rate = frames.indices.map { if (frames[it] > 1) "%.2f".format((frames[it] - 1) * 1e6 / (last[it] - first[it])) else "0" }
        Report.add((if (files.size > 1) "two lenses" else "one lens") + ": ${width}x$height asked $fps fps, frames ${frames.toList()}, fps $rate, " +
            (if (files.size > 1) "first frames ${first[1] - first[0]} us apart, files $shift us apart, " else "") +
            "sound $sound, all encoded $all, saved $saved${failed?.let { ", $it" } ?: ""}")
        return Result(saved, shift)
    }

    fun release() {
        listening = false
        synchronized(lock) { over = true }
        codecs.forEach { runCatching { it.release() } }
        surfaces.forEach { it.release() }
    }
}
