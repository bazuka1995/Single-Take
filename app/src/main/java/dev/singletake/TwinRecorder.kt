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
 * sound goes into both. Give [surfaces] to the camera, then call [start], and [finish] when done.
 */
class TwinRecorder(private val files: List<File>, val width: Int, val height: Int, private val fps: Int, private val handler: Handler) {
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
    private var turn = 0
    private var base = 0L
    /** Added to the sound's times to put them on the camera's clock. */
    private var toCamera: Long? = null

    val frames = IntArray(2)
    private val first = LongArray(2) { -1 }
    private val last = LongArray(2)
    private val ended = CountDownLatch(2)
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
                    setInteger(MediaFormat.KEY_BIT_RATE, (width * height * fps * 0.17).toInt())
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

    private inner class Video(private val i: Int) : MediaCodec.Callback() {
        override fun onInputBufferAvailable(codec: MediaCodec, index: Int) {}
        override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) = synchronized(lock) { videoFormats[i] = format; begin() }
        override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) { Log.w("SingleTake", "lens encoder $i", e); synchronized(lock) { failed = e }; ended.countDown() }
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
            } catch (e: Exception) { synchronized(lock) { if (!over) { Log.w("SingleTake", "lens file $i", e); failed = e } } }
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) ended.countDown()
        }
    }

    /** Sound is timed by the clock that stops in deep sleep. Some cameras use the one that doesn't. */
    private fun clockGap(cameraUs: Long): Long {
        val asleep = SystemClock.elapsedRealtimeNanos() / 1000 - System.nanoTime() / 1000
        return if (abs(cameraUs - System.nanoTime() / 1000) <= abs(cameraUs - SystemClock.elapsedRealtimeNanos() / 1000)) 0 else asleep
    }

    /** Opens the files once every track is known. Call with the lock. */
    private fun begin() {
        if (muxing || over || videoFormats.any { it == null } || first.any { it < 0 } || sound && soundFormat == null) return
        base = minOf(first[0], first[1])
        for (i in files.indices) muxers[i] = MediaMuxer(files[i].path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).apply {
            setOrientationHint(turn)
            videoTracks[i] = addTrack(videoFormats[i]!!)
            if (sound) soundTracks[i] = addTrack(soundFormat!!)
            start()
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
        if (s.sound) for (i in files.indices) muxers[i]!!.writeSampleData(soundTracks[i], s.data, info)
        else muxers[s.file]!!.writeSampleData(videoTracks[s.file], s.data, info)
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
            Log.w("SingleTake", "lens sound", e)
            // Too late to take the track out once the files are open, but an empty or short one plays fine.
            synchronized(lock) { if (!muxing) { sound = false; runCatching { begin() }.onFailure { failed = it } } }
        } finally {
            runCatching { mic?.stop() }; mic?.release()
            runCatching { codec?.stop() }; codec?.release()
        }
    }

    /** Ends both files. Takes a moment, so not on the main thread. True if both are whole. */
    fun finish(): Boolean {
        listening = false
        codecs.forEach { runCatching { it.signalEndOfInputStream() }.onFailure { _ -> ended.countDown() } }
        val whole = ended.await(5, TimeUnit.SECONDS)
        listener?.join(2_000)
        val saved = synchronized(lock) {
            over = true
            // Every file is closed even if one can't be.
            muxing && muxers.map { m -> runCatching { m!!.stop() }.onFailure { Log.w("SingleTake", "lens file", it) }.also { runCatching { m!!.release() } }.isSuccess }.all { it }
        }
        release()
        val rate = frames.indices.map { if (frames[it] > 1) "%.2f".format((frames[it] - 1) * 1e6 / (last[it] - first[it])) else "0" }
        Log.i("SingleTake", "two lenses: ${width}x$height asked $fps fps, frames ${frames.toList()}, fps $rate, first frames ${first[1] - first[0]} us apart, " +
            "sound $sound, all encoded $whole, saved $saved${failed?.let { ", $it" } ?: ""}")
        return saved && frames.all { it > 0 }
    }

    fun release() {
        listening = false
        synchronized(lock) { over = true }
        codecs.forEach { runCatching { it.release() } }
        surfaces.forEach { it.release() }
    }
}
