package com.screenrecorder.app;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaRecorder;
import android.os.SystemClock;
import android.util.Log;
import android.view.Surface;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;

/**
 * 基于 MediaCodec + FragmentedMp4Muxer 的流媒体式实时录屏编码器。
 *
 * <p>每隔约 1 秒（按关键帧边界）直接把可独立播放的 moof+mdat 分片写入本地文件并 fsync，
 * 即使系统突然断电、强杀进程或未发送 ACTION_SHUTDOWN 重启，已落盘的视频片段依然完整可播。
 */
public final class Fmp4ScreenRecorder {
    private static final String TAG = "Fmp4ScreenRecorder";
    private static final String VIDEO_MIME = MediaFormat.MIMETYPE_VIDEO_AVC;
    private static final String AUDIO_MIME = MediaFormat.MIMETYPE_AUDIO_AAC;
    private static final int VIDEO_FPS = 30;
    private static final int VIDEO_IFRAME_INTERVAL_SEC = 1;
    private static final long REPEAT_FRAME_AFTER_US = 100_000L; // 静止画面 100ms 补帧，保证定时出关键帧刷盘
    private static final int AUDIO_SAMPLE_RATE = 44100;
    private static final int AUDIO_CHANNELS = 1;
    private static final int AUDIO_BITRATE = 128000;

    private final File outputFile;
    private final int width;
    private final int height;
    private final boolean wantAudio;

    private FragmentedMp4Muxer muxer;
    private MediaCodec videoCodec;
    private Surface inputSurface;
    private MediaCodec audioCodec;
    private AudioRecord audioRecord;
    private boolean audioActive = false;

    private Thread videoThread;
    private Thread audioThread;
    private volatile boolean stopping = false;
    private volatile boolean started = false;

    public Fmp4ScreenRecorder(File outputFile, int width, int height, boolean wantAudio) {
        this.outputFile = outputFile;
        this.width = width;
        this.height = height;
        this.wantAudio = wantAudio;
    }

    /** 准备硬件编码器与输入 Surface，返回供 VirtualDisplay 使用的 Surface。 */
    public Surface prepare() throws IOException {
        try {
            if (wantAudio) {
                audioActive = tryPrepareAudio();
            }
            muxer = new FragmentedMp4Muxer(
                    outputFile,
                    width,
                    height,
                    audioActive,
                    AUDIO_SAMPLE_RATE,
                    AUDIO_CHANNELS,
                    AUDIO_BITRATE
            );
            prepareVideo();
            return inputSurface;
        } catch (Exception e) {
            releaseAll();
            if (e instanceof IOException) {
                throw (IOException) e;
            }
            throw new IOException("准备实时编码器失败: " + e.getMessage(), e);
        }
    }

    public boolean isAudioActive() {
        return audioActive;
    }

    public void start() {
        if (started) return;
        stopping = false;
        videoCodec.start();
        if (audioActive && audioCodec != null && audioRecord != null) {
            audioCodec.start();
            audioRecord.startRecording();
            audioThread = new Thread(this::runAudioLoop, "Fmp4AudioThread");
            audioThread.start();
        }
        videoThread = new Thread(this::runVideoDrainLoop, "Fmp4VideoThread");
        videoThread.start();
        started = true;
    }

    /**
     * 同步停止录制并刷盘收尾。
     *
     * @param maxWaitMs 等待编码线程排空尾帧的上限时间（关机场景传较短值如 500ms）
     * @return true 表示至少已有完整 fMP4 分片落盘
     */
    public boolean stopSynchronously(long maxWaitMs) {
        stopping = true;
        if (videoCodec != null) {
            try {
                videoCodec.signalEndOfInputStream();
            } catch (Exception e) {
                Log.w(TAG, "signalEndOfInputStream warning", e);
            }
        }
        long deadline = SystemClock.elapsedRealtime() + Math.max(100L, maxWaitMs);
        joinThreadUntil(videoThread, deadline);
        joinThreadUntil(audioThread, deadline);

        int flushed = 0;
        if (muxer != null) {
            muxer.finishAndClose();
            flushed = muxer.getFragmentsFlushed();
        }
        releaseAll();
        return flushed > 0 && outputFile.exists() && outputFile.length() > 0;
    }

    public void releaseOnFailedStart() {
        stopping = true;
        releaseAll();
    }

    private void prepareVideo() throws IOException {
        MediaFormat format = MediaFormat.createVideoFormat(VIDEO_MIME, width, height);
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
        int bitrate = Math.max(2_000_000, Math.min(6_000_000, width * height * 4));
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        format.setInteger(MediaFormat.KEY_FRAME_RATE, VIDEO_FPS);
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, VIDEO_IFRAME_INTERVAL_SEC);
        format.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, REPEAT_FRAME_AFTER_US);
        format.setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR);

        videoCodec = MediaCodec.createEncoderByType(VIDEO_MIME);
        videoCodec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        inputSurface = videoCodec.createInputSurface();
    }

    @SuppressLint("MissingPermission")
    private boolean tryPrepareAudio() {
        try {
            int minBuf = AudioRecord.getMinBufferSize(
                    AUDIO_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
            );
            if (minBuf <= 0) {
                Log.w(TAG, "AudioRecord invalid minBuf=" + minBuf + ", fallback to video-only");
                return false;
            }
            int bufSize = Math.max(minBuf * 2, 8192);
            AudioRecord record = new AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    AUDIO_SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufSize
            );
            if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                record.release();
                Log.w(TAG, "AudioRecord init failed, fallback to video-only");
                return false;
            }

            MediaFormat audioFormat = MediaFormat.createAudioFormat(AUDIO_MIME, AUDIO_SAMPLE_RATE, AUDIO_CHANNELS);
            audioFormat.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            audioFormat.setInteger(MediaFormat.KEY_BIT_RATE, AUDIO_BITRATE);
            audioFormat.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384);

            MediaCodec codec = MediaCodec.createEncoderByType(AUDIO_MIME);
            codec.configure(audioFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);

            this.audioRecord = record;
            this.audioCodec = codec;
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Prepare audio failed, fallback to video-only", e);
            releaseAudioQuietly();
            return false;
        }
    }

    private void runVideoDrainLoop() {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        try {
            while (true) {
                int outIndex = videoCodec.dequeueOutputBuffer(info, 50_000L);
                if (outIndex == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (stopping) {
                        // 收到停止信号后继续短暂等待 EOS；超时交给 stopSynchronously 的 join 截止控制
                        continue;
                    }
                } else if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outFormat = videoCodec.getOutputFormat();
                    byte[] csd0 = readByteBuffer(outFormat.getByteBuffer("csd-0"));
                    byte[] csd1 = readByteBuffer(outFormat.getByteBuffer("csd-1"));
                    muxer.setVideoConfig(csd0, csd1);
                } else if (outIndex >= 0) {
                    ByteBuffer buf = videoCodec.getOutputBuffer(outIndex);
                    boolean isEos = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    boolean isConfig = (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0;
                    if (buf != null && info.size > 0) {
                        byte[] data = new byte[info.size];
                        buf.position(info.offset);
                        buf.limit(info.offset + info.size);
                        buf.get(data);
                        if (isConfig) {
                            muxer.setVideoConfig(data, null);
                        } else {
                            boolean isKey = (info.flags & MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0
                                    || containsIdrNal(data);
                            muxer.writeVideoSample(data, info.presentationTimeUs, isKey);
                        }
                    }
                    videoCodec.releaseOutputBuffer(outIndex, false);
                    if (isEos) {
                        break;
                    }
                }
            }
        } catch (Exception e) {
            if (!stopping) {
                Log.e(TAG, "Video drain loop error", e);
            } else {
                Log.i(TAG, "Video drain loop stopped: " + e.getMessage());
            }
        }
    }

    private void runAudioLoop() {
        byte[] pcmBuf = new byte[2048];
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean eosQueued = false;
        try {
            while (true) {
                if (!stopping) {
                    int read = audioRecord.read(pcmBuf, 0, pcmBuf.length);
                    if (read > 0) {
                        int inIndex = audioCodec.dequeueInputBuffer(20_000L);
                        if (inIndex >= 0) {
                            ByteBuffer inBuf = audioCodec.getInputBuffer(inIndex);
                            if (inBuf != null) {
                                inBuf.clear();
                                int toCopy = Math.min(read, inBuf.remaining());
                                inBuf.put(pcmBuf, 0, toCopy);
                                long ptsUs = System.nanoTime() / 1000L;
                                audioCodec.queueInputBuffer(inIndex, 0, toCopy, ptsUs, 0);
                            }
                        }
                    }
                } else if (!eosQueued) {
                    int inIndex = audioCodec.dequeueInputBuffer(20_000L);
                    if (inIndex >= 0) {
                        long ptsUs = System.nanoTime() / 1000L;
                        audioCodec.queueInputBuffer(
                                inIndex, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM
                        );
                        eosQueued = true;
                    }
                }

                boolean sawEos = drainAudioEncoder(info);
                if (sawEos || (stopping && eosQueued)) {
                    if (sawEos) break;
                }
            }
        } catch (Exception e) {
            if (!stopping) {
                Log.e(TAG, "Audio loop error", e);
            } else {
                Log.i(TAG, "Audio loop stopped: " + e.getMessage());
            }
        }
    }

    private boolean drainAudioEncoder(MediaCodec.BufferInfo info) throws IOException {
        while (true) {
            int outIndex = audioCodec.dequeueOutputBuffer(info, 0);
            if (outIndex == MediaCodec.INFO_TRY_AGAIN_LATER) {
                return false;
            } else if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                MediaFormat outFormat = audioCodec.getOutputFormat();
                byte[] asc = readByteBuffer(outFormat.getByteBuffer("csd-0"));
                if (asc != null) {
                    muxer.setAudioConfig(asc);
                }
            } else if (outIndex >= 0) {
                ByteBuffer buf = audioCodec.getOutputBuffer(outIndex);
                boolean isEos = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                boolean isConfig = (info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0;
                if (buf != null && info.size > 0) {
                    byte[] data = new byte[info.size];
                    buf.position(info.offset);
                    buf.limit(info.offset + info.size);
                    buf.get(data);
                    if (isConfig) {
                        muxer.setAudioConfig(data);
                    } else {
                        muxer.writeAudioSample(data, info.presentationTimeUs);
                    }
                }
                audioCodec.releaseOutputBuffer(outIndex, false);
                if (isEos) {
                    return true;
                }
            }
        }
    }

    private static byte[] readByteBuffer(ByteBuffer bb) {
        if (bb == null) return null;
        ByteBuffer dup = bb.duplicate();
        byte[] bytes = new byte[dup.remaining()];
        dup.get(bytes);
        return bytes;
    }

    private static boolean containsIdrNal(byte[] data) {
        int len = data.length;
        for (int i = 0; i + 4 < len; i++) {
            if (data[i] == 0 && data[i + 1] == 0) {
                int nalPos = -1;
                if (data[i + 2] == 1) {
                    nalPos = i + 3;
                } else if (data[i + 2] == 0 && data[i + 3] == 1) {
                    nalPos = i + 4;
                }
                if (nalPos >= 0 && nalPos < len) {
                    int nalType = data[nalPos] & 0x1F;
                    if (nalType == 5) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private static void joinThreadUntil(Thread thread, long deadlineMs) {
        if (thread == null || !thread.isAlive()) return;
        long remain = deadlineMs - SystemClock.elapsedRealtime();
        if (remain <= 0L) return;
        try {
            thread.join(remain);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private void releaseAll() {
        releaseAudioQuietly();
        if (videoCodec != null) {
            try { videoCodec.stop(); } catch (Exception ignored) {}
            try { videoCodec.release(); } catch (Exception ignored) {}
            videoCodec = null;
        }
        if (inputSurface != null) {
            try { inputSurface.release(); } catch (Exception ignored) {}
            inputSurface = null;
        }
        if (muxer != null) {
            muxer.finishAndClose();
            muxer = null;
        }
        started = false;
    }

    private void releaseAudioQuietly() {
        if (audioRecord != null) {
            try { audioRecord.stop(); } catch (Exception ignored) {}
            try { audioRecord.release(); } catch (Exception ignored) {}
            audioRecord = null;
        }
        if (audioCodec != null) {
            try { audioCodec.stop(); } catch (Exception ignored) {}
            try { audioCodec.release(); } catch (Exception ignored) {}
            audioCodec = null;
        }
        audioActive = false;
    }
}
